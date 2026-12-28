import { BillGroup, BillSession, LineItem, Participant } from '../../types/bill';
import { getSupabaseClient } from '../supabase/supabaseClient';
import { billPayout, organizerPayoutFields, payoutOrganizerId } from '../payment/organizerPayout';
import { remoteReceiptUrl } from '../../utils/receiptUrl';
import {
  applySettlementInvalidation,
  calculateBillAllocation, sameReceiptRows,
  clearRejoinRemovalFlags,
  projectBillSplit,
} from '../../utils/settlementIntegrity';

import { roundToCurrency } from '../../utils/formatCurrency';
import { guestSession, storedSeatKey } from '../storage/guestSession';
import {
  RETIREMENT_CHECK_BATCH_SIZE,
  isAuthoritativeRetirementError,
  isMissingRetirementRpcError,
  normalizeCandidateSyncIds,
  parseRetiredBillCheckResponse,
} from './retiredBillContract';

function guestSeatKey(billId: string, actor?: string) {
  if (!actor) return;
  const name = `quota_seat_${billId}_${actor}`;
  const existing = guestSession.get(name);
  if (existing) return existing;
  const rng = typeof globalThis.crypto?.getRandomValues === 'function' ? globalThis.crypto : require('expo-crypto');
  if (!rng?.getRandomValues) return;
  const bytes = new Uint8Array(32);
  rng.getRandomValues(bytes);
  const key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  guestSession.set(name, key);
  return key;
}


export type InvitationRead = { kind: 'live'; bill: BillSession } |
  { kind: 'unavailable' | 'retry' | 'expired' };

interface SaveOptions {
  receiptOnly?: boolean;
  account?: string | null;
  create?: boolean;
  onRejected?: (status: number) => void;
  onRetired?: (billId: string, generation?: string) => void;
  onRetirementDeferred?: (billId: string) => void;
  prepare?: () => BillSession | undefined;
  onCommitted?: (bill: BillSession) => void;
  onAccepted?: (bill: BillSession) => void;
  writeId?: string;
  membershipId?: string;
  claimRevision?: number;
}

export type SyncableBillSession = BillSession & {
  updatedAt?: string;
  organizerEmail?: string;
  deletedAt?: string;
  expiresAt?: string;
};

export function isLiveInvitation(bill: SyncableBillSession | null | undefined, id: string): bill is BillSession {
  return !!bill && bill.id === id && !bill.deletedAt && !!bill.organizerId &&
    Array.isArray(bill.items) && Array.isArray(bill.participants) &&
    (!bill.expiresAt || Date.parse(bill.expiresAt) > Date.now());
}

export function isBillOrganizedByUser(
  bill: BillSession | null | undefined,
  userId: string | null | undefined,
  _userEmail?: string | null
): boolean {
  return Boolean(bill && !bill.viewer && userId && bill.organizerId === userId);
}

export function isBillOwnedByUser(
  bill: BillSession | null | undefined,
  userId: string | null | undefined,
  _userEmail?: string | null
): boolean {
  if (!bill) return false;
  if (bill.viewer) return Boolean(userId && bill.viewer.role === 'guest' && bill.viewer.account === userId &&
    bill.participants.some(p => p.id === bill.viewer?.participantId && !p.isOrganizer && (p.userId || p.id) === userId));
  if (isBillOrganizedByUser(bill, userId)) return true;
  return Boolean(
    Array.isArray(bill.participants) &&
      bill.participants.some((p) => {
        const pExt = p as Participant & { userId?: string; email?: string };
        if (bill.removedParticipantIds?.[p.id]) return false;
        if (pExt.userId) return pExt.userId === userId;
        if (userId && p.id === userId) return true;
        return false;
      })
  );
}

// A host edit replaces structure. A concurrent guest may only have changed
// membership, their assignments, or a payment report since the host read it.
function rebaseHost(remote: BillSession, edit: BillSession): BillSession | null {
  if ((remote.hostRevision ?? 0) !== (edit.hostRevision ?? 0)) return null;
  if ((remote.syncRevision ?? 0) === (edit.syncRevision ?? 0)) return edit;
  const removed = { ...edit.removedParticipantIds, ...remote.removedParticipantIds };
  const changed = new Set<string>();
  const seats = new Map(edit.participants.filter(p => !removed[p.id]).map(p => [p.id, p]));
  const included = new Set(edit.includedParticipantIds ?? [...seats.keys()]);
  for (const p of remote.participants) {
    if (removed[p.id]) continue;
    const local = seats.get(p.id);
    if (!local || local.claimRevision !== p.claimRevision || local.membershipId !== p.membershipId) {
      changed.add(p.id);
      if (!local && (!remote.includedParticipantIds || remote.includedParticipantIds.includes(p.id))) included.add(p.id);
      seats.set(p.id, p);
    } else if (local.status === 'paid' && p.status === 'pending_confirmation') {
      if (local.paidAmount !== p.paidAmount || local.paidCurrency !== p.paidCurrency) return null;
    } else if (p.status === 'pending_confirmation') {
      seats.set(p.id, p);
    }
  }
  const items: LineItem[] = [];
  for (const item of edit.items) {
    const source = remote.items.find(i => i.id === item.id);
    const assigned = new Set(item.assignedParticipantIds);
    const claims = { ...item.claimedQuantities };
    for (const key of [...changed, ...Object.keys(removed)]) {
      assigned.delete(key);
      delete claims[key];
      if (!removed[key] && source?.assignedParticipantIds.includes(key)) {
        assigned.add(key);
        if (source.claimedQuantities?.[key]) claims[key] = source.claimedQuantities[key];
      }
    }
    if (Object.values(claims).reduce((a,b) => a+b, 0) > item.quantity ||
        (Object.keys(claims).length && [...assigned].some(pid => !claims[pid]))) return null;
    items.push({ ...item, assignedParticipantIds: [...assigned], claimedQuantities: claims });
  }
  return applySettlementInvalidation(remote, { ...remote, ...edit, items, participants: [...seats.values()],
    removedParticipantIds: removed, includedParticipantIds: [...included].filter(key => seats.has(key)),
  }, { markStructuralChange: true }).bill;
}

export class BillSyncServiceImpl {
  private channel: any = null;
  private listeners: Set<(bill: BillSession) => void> = new Set();
  private splitListeners: Map<string, Set<(split: any) => void>> = new Map();
  private splitChannels: Map<string, any> = new Map();
  private inFlightFetches: Map<string, Promise<BillSession | null>> = new Map();
  private localSaveGen: Map<string, number> = new Map();
  private epoch = 0;
  private activeSaveLoops = new Map<string, Promise<boolean>>();
  private recentlyWrittenPayloads: Map<string, string[]> = new Map();
  private inFlightActors: Map<string, { actorId: string; billSnapshot: BillSession }> = new Map();
  private lastLocalMutationAt: Map<string, number> = new Map();
  private lastSyncedAt: string | null = null;
  private lastSyncError: string | null = null;
  private syncStatusListeners: Set<(status: { lastSyncedAt: string | null; lastSyncError: string | null }) => void> = new Set();

  public getLastSyncedAt(): string | null {
    return this.lastSyncedAt;
  }

  public getLastSyncError(): string | null {
    return this.lastSyncError;
  }

  public subscribeToSyncStatus(
    listener: (status: { lastSyncedAt: string | null; lastSyncError: string | null }) => void
  ): () => void {
    this.syncStatusListeners.add(listener);
    return () => {
      this.syncStatusListeners.delete(listener);
    };
  }

  private updateSyncStatus(syncedAt: string | null, error: string | null): void {
    if (syncedAt) {
      this.lastSyncedAt = syncedAt;
    }
    this.lastSyncError = error;
    const snapshot = { lastSyncedAt: this.lastSyncedAt, lastSyncError: this.lastSyncError };
    this.syncStatusListeners.forEach((cb) => {
      try {
        cb(snapshot);
      } catch {}
    });
  }

  private recordWrittenPayload(billId: string, payloadStr: string): void {
    if (!billId || !payloadStr) return;
    const list = this.recentlyWrittenPayloads.get(billId) || [];
    list.push(payloadStr);
    if (list.length > 24) {
      list.splice(0, list.length - 24);
    }
    this.recentlyWrittenPayloads.set(billId, list);
  }

  private isOwnWrittenPayload(billId: string, payloadStr: string): boolean {
    if (!billId || !payloadStr) return false;
    const list = this.recentlyWrittenPayloads.get(billId);
    return Boolean(list && list.includes(payloadStr));
  }

  public hasPendingLocalSave(billId: string): boolean {
    return this.activeSaveLoops.has(billId);
  }

  public teardownChannels(): void {
    const supabase = this.client();
    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      if (supabase) {
        try {
          supabase.removeChannel(ch);
        } catch {}
      }
    }
    if (this.splitChannels.size > 0) {
      const channels = Array.from(this.splitChannels.values());
      this.splitChannels.clear();
      if (supabase) {
        for (const ch of channels) {
          try {
            supabase.removeChannel(ch);
          } catch {}
        }
      }
    }
    this.listeners.clear();
    this.splitListeners.clear();
  }

  public resetSyncState(): void {
    this.epoch++;
    this.activeSaveLoops.clear();
    this.lastSyncedAt = this.lastSyncError = null;
    this.inFlightActors.clear();
    this.recentlyWrittenPayloads.clear();
    this.localSaveGen.clear();
    this.lastLocalMutationAt.clear();
    this.inFlightFetches.clear();
  }

  private isGuestRouteActive(): boolean {
    if (typeof window === 'undefined' || !window.location) return false;
    const path = window.location.pathname || '';
    const search = window.location.search || '';
    return (
      search.includes('bill=') ||
      search.includes('claim=') ||
      search.includes('split=') ||
      path.includes('/pay/')
    );
  }

  /**
   * Preserves in-flight local actor claims if an older cloud snapshot arrives before CAS/retry converges.
   */
  public applyPendingLocalActor(incomingBill: BillSession): BillSession {
    if (!incomingBill?.id) return incomingBill;
    const pending = this.inFlightActors.get(incomingBill.id);
    if (!pending) return incomingBill;
    return this.mergeBillSessions(incomingBill, pending.billSnapshot, pending.actorId);
  }

  constructor(private readonly client = getSupabaseClient) {
    // Channels are lazily initialized on first subscription and torn down via supabase.removeChannel(channel) on unmount
  }

  private async canAccessBillsRest(allowGuestRoute = true): Promise<boolean> {
    if (typeof window !== 'undefined' && window.location) {
      const path = window.location.pathname || '';
      if (
        path === '/login' ||
        path.startsWith('/auth/callback') ||
        path.startsWith('/auth/confirm')
      ) {
        return false;
      }
      if (allowGuestRoute) {
        const search = window.location.search || '';
        if (
          search.includes('bill=') ||
          search.includes('claim=') ||
          search.includes('split=') ||
          path.includes('/pay/') ||
          path.includes('/bill/')
        ) {
          return true;
        }
      }
    }

    const supabase = this.client();
    if (!supabase) return false;
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.user?.id) {
        return true;
      }
    } catch {}

    return false;
  }

  /**
   * Conflict-free multi-guest bill merger for concurrent diners + host edits.
   * Ensures that:
   * 1. Explicitly removed participants (`removedParticipantIds`) are not resurrected
   *    unless they rejoin with a newer `joinedAt` timestamp.
   * 2. Payment statuses are preserved unless a newer structural edit
   *    (`structuralUpdatedAt`) invalidated a stale settlement (`needsAdjustment`).
   * 3. Explicit manual-mode `includedParticipantIds` exclusions are honored.
   * 4. Claims from concurrent participants are preserved alongside local updates.
   */
  public mergeBillSessions(
    cloudBill: BillSession | null,
    localBill: BillSession,
    actorParticipantId?: string
  ): BillSession {
    if (!cloudBill || cloudBill.id !== localBill.id) {
      return localBill;
    }

    if (cloudBill.viewer || localBill.viewer || cloudBill.syncRevision !== undefined || localBill.syncRevision !== undefined) {
      // Read reconciliation only. Local edits are reapplied separately at the CAS boundary.
      return (cloudBill.syncRevision ?? 0) > (localBill.syncRevision ?? 0) ? cloudBill : localBill;
    }

    const cloudStructTs = cloudBill.structuralUpdatedAt
      ? Date.parse(cloudBill.structuralUpdatedAt)
      : 0;
    const localStructTs = localBill.structuralUpdatedAt
      ? Date.parse(localBill.structuralUpdatedAt)
      : 0;
    const cloudUpdatedTs = (cloudBill as SyncableBillSession).updatedAt
      ? Date.parse((cloudBill as SyncableBillSession).updatedAt!)
      : Date.parse(cloudBill.createdAt || '0');
    const localUpdatedTs = (localBill as SyncableBillSession).updatedAt
      ? Date.parse((localBill as SyncableBillSession).updatedAt!)
      : Date.parse(localBill.createdAt || '0');
    const localIsNewer = localUpdatedTs >= cloudUpdatedTs;
    const winningStructTs = Math.max(cloudStructTs, localStructTs);
    const localHasNewerStruct = localStructTs > cloudStructTs;
    const cloudHasNewerStruct = cloudStructTs > localStructTs;
    const structuralWinner =
      localHasNewerStruct
        ? localBill
        : cloudHasNewerStruct
        ? cloudBill
        : localIsNewer
        ? localBill
        : cloudBill;

    // 0. Merge explicit participant removals (`removedParticipantIds`: id -> ISO timestamp)
    const mergedRemoved: Record<string, string> = {};
    for (const src of [cloudBill.removedParticipantIds, localBill.removedParticipantIds]) {
      if (!src) continue;
      for (const [pId, iso] of Object.entries(src)) {
        const prevIso = mergedRemoved[pId];
        if (!prevIso || Date.parse(iso) > Date.parse(prevIso)) {
          mergedRemoved[pId] = iso;
        }
      }
    }

    const isRemovedByTombstone = (p: Participant): boolean => {
      const removedIso = mergedRemoved[p.id];
      if (!removedIso) return false;
      const removedMs = Date.parse(removedIso);
      const joinedMs = p.joinedAt ? Date.parse(p.joinedAt) : 0;
      if (joinedMs > removedMs) {
        delete mergedRemoved[p.id];
        return false;
      }
      return true;
    };

    const paidAfterStructuralEdit = (p: Participant): boolean => {
      const isPaidLike =
        !p.needsAdjustment &&
        (p.status === 'paid' || p.status === 'pending_confirmation' || p.paid === true);
      if (!isPaidLike) return false;
      if (winningStructTs <= 0) return true;
      const paidMs = p.paidAt ? Date.parse(p.paidAt) : 0;
      return paidMs > winningStructTs;
    };

    // 1. Merge participants (respect removals, preserve slot identity claims, respect structural invalidation)
    const mergedParticipantsMap = new Map<string, Participant>();

    for (const p of cloudBill.participants || []) {
      if (isRemovedByTombstone(p)) continue;
      mergedParticipantsMap.set(p.id, { ...p });
    }

    for (const localP of localBill.participants || []) {
      if (isRemovedByTombstone(localP)) continue;

      let existingKey = mergedParticipantsMap.has(localP.id) ? localP.id : null;
      if (!existingKey && !localP.isOrganizer) {
        for (const [k, v] of mergedParticipantsMap.entries()) {
          if (v.isOrganizer) continue;
          // Never merge two distinct signed-in accounts that happen to share a first name
          if (v.userId && localP.userId && v.userId !== localP.userId) continue;
          if (v.name.trim().toLowerCase() === localP.name.trim().toLowerCase()) {
            existingKey = k;
            break;
          }
        }
      }

      if (existingKey) {
        const cloudP = mergedParticipantsMap.get(existingKey)!;
        const isOrg = Boolean(localP.isOrganizer || cloudP.isOrganizer || existingKey === 'user_me');

        // Determine authoritative identity binding (first non-empty userId claim wins on conflict)
        const resolvedUserId =
          cloudP.userId && localP.userId && cloudP.userId !== localP.userId
            ? cloudP.userId
            : localP.userId || cloudP.userId;
        const resolvedEmail =
          cloudP.userId && localP.userId && cloudP.userId !== localP.userId
            ? cloudP.email
            : localP.email || cloudP.email;
        const resolvedAvatarUrl =
          cloudP.userId && localP.userId && cloudP.userId !== localP.userId
            ? cloudP.avatarUrl
            : localP.avatarUrl || cloudP.avatarUrl;
        const resolvedName =
          cloudP.userId && localP.userId && cloudP.userId !== localP.userId
            ? cloudP.name
            : localP.userId && !cloudP.userId
            ? localP.name
            : localUpdatedTs >= cloudUpdatedTs
            ? localP.name
            : cloudP.name;

        const cloudValidPaid = paidAfterStructuralEdit(cloudP);
        const localValidPaid = paidAfterStructuralEdit(localP);

        let resolvedStatus = localP.status;
        let resolvedPaid = localP.paid;
        let resolvedPaidAmount = localP.paidAmount;
        let resolvedPaidAt = localP.paidAt || cloudP.paidAt;
        let resolvedNeedsAdjustment = localP.needsAdjustment;
        let resolvedPreviouslyPaidAmount = localP.previouslyPaidAmount;
        let resolvedPreviouslyPaidCurrency =
          localP.previouslyPaidCurrency || cloudP.previouslyPaidCurrency;
        let resolvedPaidCurrency = localP.paidCurrency ?? cloudP.paidCurrency;
        let resolvedPreviousPaidAt = localP.previousPaidAt || cloudP.previousPaidAt;
        let resolvedPreviousPaymentStatus =
          localP.previousPaymentStatus || cloudP.previousPaymentStatus;
        let resolvedPreviousPaymentMethod =
          localP.previousPaymentMethod || cloudP.previousPaymentMethod;
        let resolvedAdjustmentReason = localP.adjustmentReason || cloudP.adjustmentReason;
        let resolvedOwedAmount = localP.owedAmount ?? cloudP.owedAmount;

        if (localHasNewerStruct && !cloudValidPaid) {
          resolvedStatus = localP.status;
          resolvedPaid = localP.paid;
          resolvedPaidAmount = localP.paidAmount;
          resolvedNeedsAdjustment = localP.needsAdjustment;
          resolvedPreviouslyPaidAmount =
            localP.previouslyPaidAmount ?? cloudP.previouslyPaidAmount;
          resolvedPreviouslyPaidCurrency =
            localP.previouslyPaidCurrency ?? cloudP.previouslyPaidCurrency;
          resolvedPaidCurrency = localP.paidCurrency;
          resolvedOwedAmount = localP.owedAmount;
          resolvedAdjustmentReason = localP.adjustmentReason;
          if (localP.needsAdjustment) {
            resolvedPaidAt = localP.paidAt;
          }
        } else if (cloudHasNewerStruct && !localValidPaid) {
          resolvedStatus = cloudP.status;
          resolvedPaid = cloudP.paid;
          resolvedPaidAmount = cloudP.paidAmount;
          resolvedNeedsAdjustment = cloudP.needsAdjustment;
          resolvedPreviouslyPaidAmount =
            cloudP.previouslyPaidAmount ?? localP.previouslyPaidAmount;
          resolvedPreviouslyPaidCurrency =
            cloudP.previouslyPaidCurrency ?? localP.previouslyPaidCurrency;
          resolvedPaidCurrency = cloudP.paidCurrency;
          resolvedOwedAmount = cloudP.owedAmount;
          resolvedAdjustmentReason = cloudP.adjustmentReason;
          if (cloudP.needsAdjustment) {
            resolvedPaidAt = cloudP.paidAt;
          }
        } else {
          const isCloudPaid =
            !cloudP.needsAdjustment && (cloudP.status === 'paid' || cloudP.paid === true);
          const isLocalPaid =
            !localP.needsAdjustment && (localP.status === 'paid' || localP.paid === true);
          const isPaid = isOrg
            ? Boolean(
                isLocalPaid ||
                  isCloudPaid ||
                  (!localP.needsAdjustment && (localP.paidAmount || 0) > 0) ||
                  (!cloudP.needsAdjustment && (cloudP.paidAmount || 0) > 0)
              )
            : Boolean(isCloudPaid || isLocalPaid);
          const isPendingConfirmation =
            !isPaid &&
            !localP.needsAdjustment &&
            !cloudP.needsAdjustment &&
            (cloudP.status === 'pending_confirmation' || localP.status === 'pending_confirmation');
          resolvedStatus = isPaid
            ? ('paid' as const)
            : isPendingConfirmation
            ? ('pending_confirmation' as const)
            : localP.needsAdjustment || cloudP.needsAdjustment
            ? ('pending' as const)
            : localP.status;
          resolvedPaid = isPaid ? true : false;
          resolvedPaidAmount = isOrg
            ? (localP.paidAmount && localP.paidAmount > 0
                ? localP.paidAmount
                : cloudP.paidAmount || localP.paidAmount || 0)
            : isPaid || isPendingConfirmation
            ? Math.max(cloudP.paidAmount || 0, localP.paidAmount || 0)
            : localP.paidAmount;
          resolvedNeedsAdjustment = isPaid
            ? false
            : Boolean(localP.needsAdjustment || cloudP.needsAdjustment);
          resolvedPreviouslyPaidAmount =
            localP.previouslyPaidAmount ?? cloudP.previouslyPaidAmount;
        }

        mergedParticipantsMap.set(existingKey, {
          ...cloudP,
          ...localP,
          id: existingKey,
          name: resolvedName,
          userId: resolvedUserId,
          email: resolvedEmail,
          avatarUrl: resolvedAvatarUrl,
          joinedAt: localP.joinedAt || cloudP.joinedAt,
          status: resolvedStatus,
          paid: resolvedPaid,
          paidAmount: resolvedPaidAmount,
          paidCurrency: resolvedPaidCurrency,
          paidAt: resolvedPaidAt,
          owedAmount: resolvedOwedAmount,
          needsAdjustment: resolvedNeedsAdjustment,
          previouslyPaidAmount: resolvedPreviouslyPaidAmount,
          previouslyPaidCurrency: resolvedPreviouslyPaidCurrency,
          previousPaidAt: resolvedPreviousPaidAt,
          previousPaymentStatus: resolvedPreviousPaymentStatus,
          previousPaymentMethod: resolvedPreviousPaymentMethod,
          adjustmentReason: resolvedAdjustmentReason,
          paymentMethod: localP.paymentMethod || cloudP.paymentMethod,
          paymentMethodUsed: localP.paymentMethodUsed || cloudP.paymentMethodUsed,
        });
      } else {
        mergedParticipantsMap.set(localP.id, { ...localP });
      }
    }

    const mergedParticipants = Array.from(mergedParticipantsMap.values());
    const mergedParticipantIds = new Set(mergedParticipants.map((p) => p.id));

    // 2. Merge includedParticipantIds — honor explicit exclusions from the structurally newer snapshot
    const otherSnapshot = structuralWinner === localBill ? cloudBill : localBill;
    const winnerKnownParticipantIds = new Set(
      (structuralWinner.participants || []).map((p) => p.id)
    );
    const baseIncluded =
      structuralWinner.includedParticipantIds !== undefined
        ? structuralWinner.includedParticipantIds
        : mergedParticipants.map((p) => p.id);
    const includedSet = new Set<string>(
      baseIncluded.filter((id) => mergedParticipantIds.has(id))
    );
    for (const otherP of otherSnapshot.participants || []) {
      if (
        mergedParticipantIds.has(otherP.id) &&
        !winnerKnownParticipantIds.has(otherP.id) &&
        (otherSnapshot.includedParticipantIds === undefined ||
          otherSnapshot.includedParticipantIds.includes(otherP.id))
      ) {
        includedSet.add(otherP.id);
      }
    }

    // 3. Merge Line Items & Participant Claims
    const cloudPaidGuestIds = new Set(
      (cloudBill.participants || [])
        .filter((p) => !p.isOrganizer && p.id !== 'user_me' && paidAfterStructuralEdit(p) && p.status === 'paid')
        .map((p) => p.id)
    );
    const paidGuestIds = new Set(
      mergedParticipants
        .filter((p) => !p.isOrganizer && p.id !== 'user_me' && paidAfterStructuralEdit(p) && p.status === 'paid')
        .map((p) => p.id)
    );

    const useCloudItemsAsBase =
      cloudHasNewerStruct && Boolean(actorParticipantId) && (cloudBill.items || []).length > 0;
    const baseItems = useCloudItemsAsBase
      ? cloudBill.items || []
      : localHasNewerStruct
      ? localBill.items || []
      : localBill.items && localBill.items.length > 0
      ? localBill.items
      : cloudBill.items || [];

    const secondaryItemsById = new Map<string, LineItem>();
    for (const sItem of (useCloudItemsAsBase ? localBill.items : cloudBill.items) || []) {
      secondaryItemsById.set(sItem.id, sItem);
    }

    const mergedItems: LineItem[] = baseItems.map((baseItem) => {
      const effectiveCategory =
        structuralWinner.receiptCategory ??
        localBill.receiptCategory ??
        cloudBill.receiptCategory;
      if (baseItem.isCoperto && (!effectiveCategory || effectiveCategory === 'restaurant')) {
        return {
          ...baseItem,
          assignedParticipantIds: mergedParticipants.map((p) => p.id),
        };
      }

      const otherItem = secondaryItemsById.get(baseItem.id);
      if (!otherItem) {
        const cleanedClaimed: Record<string, number> = {};
        for (const [pId, qty] of Object.entries(baseItem.claimedQuantities || {})) {
          if (mergedParticipantIds.has(pId) && qty > 0) cleanedClaimed[pId] = qty;
        }
        return {
          ...baseItem,
          claimedQuantities: cleanedClaimed,
          assignedParticipantIds: (baseItem.assignedParticipantIds || []).filter((id) =>
            mergedParticipantIds.has(id)
          ),
        };
      }

      const cloudItem = useCloudItemsAsBase ? baseItem : otherItem;
      const localItem = useCloudItemsAsBase ? otherItem : baseItem;

      const mergedClaimed: Record<string, number> = {};

      if (actorParticipantId) {
        for (const [pId, qty] of Object.entries(cloudItem.claimedQuantities || {})) {
          if (pId !== actorParticipantId && mergedParticipantIds.has(pId) && qty > 0) {
            mergedClaimed[pId] = qty;
          }
        }
        const othersTotal = Object.values(mergedClaimed).reduce((sum, q) => sum + (q || 0), 0);
        if (mergedParticipantIds.has(actorParticipantId)) {
          if (cloudPaidGuestIds.has(actorParticipantId)) {
            const frozenQty = cloudItem.claimedQuantities?.[actorParticipantId] || 0;
            if (frozenQty > 0) {
              mergedClaimed[actorParticipantId] = frozenQty;
            }
          } else {
            const desiredActorQty = localItem.claimedQuantities?.[actorParticipantId] || 0;
            const maxAllowed = Math.max(0, (baseItem.quantity || 1) - othersTotal);
            const boundedActorQty = Math.min(desiredActorQty, maxAllowed);
            if (boundedActorQty > 0) {
              mergedClaimed[actorParticipantId] = boundedActorQty;
            }
          }
        }
      } else {
        for (const [pId, qty] of Object.entries(baseItem.claimedQuantities || {})) {
          if (mergedParticipantIds.has(pId) && qty > 0) {
            mergedClaimed[pId] = qty;
          }
        }
        for (const [pId, qty] of Object.entries(otherItem.claimedQuantities || {})) {
          if (paidGuestIds.has(pId) && mergedParticipantIds.has(pId) && qty > 0) {
            mergedClaimed[pId] = qty;
          }
        }
      }

      const assignedSet = new Set<string>();
      if (actorParticipantId) {
        for (const pId of cloudItem.assignedParticipantIds || []) {
          if (pId !== actorParticipantId && mergedParticipantIds.has(pId)) {
            assignedSet.add(pId);
          }
        }
        if (mergedParticipantIds.has(actorParticipantId)) {
          if (cloudPaidGuestIds.has(actorParticipantId)) {
            if ((cloudItem.assignedParticipantIds || []).includes(actorParticipantId)) {
              assignedSet.add(actorParticipantId);
            }
          } else if ((localItem.assignedParticipantIds || []).includes(actorParticipantId)) {
            const hasQtyClaims =
              Object.keys(mergedClaimed).length > 0 || (baseItem.quantity || 1) > 1;
            if (!hasQtyClaims || (mergedClaimed[actorParticipantId] || 0) > 0) {
              assignedSet.add(actorParticipantId);
            }
          }
        }
      } else {
        for (const pId of baseItem.assignedParticipantIds || []) {
          if (mergedParticipantIds.has(pId)) {
            assignedSet.add(pId);
          }
        }
        for (const pId of otherItem.assignedParticipantIds || []) {
          if (paidGuestIds.has(pId) && mergedParticipantIds.has(pId)) {
            assignedSet.add(pId);
          }
        }
      }
      for (const [pId, qty] of Object.entries(mergedClaimed)) {
        if (qty > 0 && mergedParticipantIds.has(pId)) assignedSet.add(pId);
      }

      return {
        ...baseItem,
        claimedQuantities: mergedClaimed,
        assignedParticipantIds: Array.from(assignedSet).sort(),
      };
    });

    const primaryTax = structuralWinner.taxSummary;
    const priorTax = otherSnapshot.taxSummary;
    const missingTaxEvidence =
      localStructTs === cloudStructTs &&
      structuralWinner.currency === otherSnapshot.currency &&
      primaryTax?.grandTotal === priorTax?.grandTotal &&
      primaryTax?.discount === priorTax?.discount &&
      sameReceiptRows(structuralWinner.items, otherSnapshot.items) &&
      ((primaryTax?.taxPrinted === undefined && !primaryTax?.totalVat && priorTax?.taxPrinted === true) ||
        (primaryTax?.receiptRounding === undefined &&
          priorTax?.receiptRounding !== undefined &&
          primaryTax?.serviceCharge === priorTax.serviceCharge));
    const winningTaxSummary = missingTaxEvidence ? priorTax : primaryTax || priorTax;
    const winningManualTotal = structuralWinner.manualTotalAmount ?? localBill.manualTotalAmount ?? cloudBill.manualTotalAmount;
    const winningSplitMode = structuralWinner.splitMode ?? localBill.splitMode ?? cloudBill.splitMode;
    const winningCurrency = structuralWinner.currency || localBill.currency || cloudBill.currency || 'EUR';
    const winningOriginalCurrency = structuralWinner.originalCurrency;
    const winningExchangeRate = structuralWinner.exchangeRate;
    const winningConvertedAt = structuralWinner.convertedAt;
    const winningTipPercentage = structuralWinner.tipPercentage ?? localBill.tipPercentage ?? cloudBill.tipPercentage ?? 0;
    const winningTipCustomAmount = structuralWinner.tipCustomAmount;
    const winningTitle = structuralWinner.title || localBill.title || cloudBill.title;
    const winningRestaurantName = structuralWinner.restaurantName || localBill.restaurantName || cloudBill.restaurantName;
    const winningReceiptCategory =
      structuralWinner.receiptCategory ??
      localBill.receiptCategory ??
      cloudBill.receiptCategory;
    // Explicit null, zero or an empty row set clears discounts. Do not mix
    // old rows into the winning financial snapshot via object spread.
    const hasRows = structuralWinner.billDiscounts !== undefined;
    const cleared = (hasRows && !structuralWinner.billDiscounts?.length) ||
      structuralWinner.discountTotal === 0 || structuralWinner.discountTotal === null;
    const sameDiscount = localStructTs === cloudStructTs && structuralWinner.currency === otherSnapshot.currency &&
      primaryTax?.discount === priorTax?.discount && primaryTax?.grandTotal === priorTax?.grandTotal &&
      sameReceiptRows(structuralWinner.items, otherSnapshot.items);
    const winningBillDiscounts = cleared ? [] : structuralWinner.billDiscounts ??
      (sameDiscount ? otherSnapshot.billDiscounts : undefined);
    const winningDiscountTotal = cleared ? 0 : structuralWinner.discountTotal ?? winningTaxSummary?.discount;

    // Recalculate copertoPerPerson based on covers or seated participants
    const copertoItem = mergedItems.find((it) => it.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? copertoItem.quantity
        : Math.max(mergedParticipants.length, 1);
    const copertoTotal =
      winningTaxSummary?.copertoTotal ?? (copertoItem ? copertoItem.totalPrice : 0);
    const copertoPerPerson =
      copertoTotal > 0 ? roundToCurrency(copertoTotal / coversCount, winningCurrency) : 0;

    const winningAllocation = calculateBillAllocation({
      ...cloudBill,
      ...localBill,
      currency: winningCurrency,
      tipPercentage: winningTipPercentage,
      tipCustomAmount: winningTipCustomAmount,
      splitMode: winningSplitMode,
      manualTotalAmount: winningManualTotal,
      taxSummary: winningTaxSummary,
      participants: mergedParticipants,
      includedParticipantIds: Array.from(includedSet),
      items: mergedItems,
      billDiscounts: winningBillDiscounts,
      ...(winningDiscountTotal !== undefined ? { discountTotal: winningDiscountTotal } : {}),
    });
    const mergedStatus = winningAllocation.isFullySettled
      ? ('settled' as const)
      : localBill.status === 'settled' || cloudBill.status === 'settled'
      ? ('collecting' as const)
      : structuralWinner.status;

    const cleanReceiptUrl = remoteReceiptUrl(localBill.receiptImageUrl) ?? remoteReceiptUrl(cloudBill.receiptImageUrl);

    // A guest edit can be newer than the organizer's bank edit. Never mix fields
    // from two payout snapshots or reintroduce a removed method on a later save.
    const guestEdit = actorParticipantId && actorParticipantId !== payoutOrganizerId(localBill);
    const payoutSource = cloudBill.organizerId === localBill.organizerId &&
      (guestEdit || (cloudBill.organizerPayoutUpdatedAt || '') > (localBill.organizerPayoutUpdatedAt || ''))
      ? cloudBill
      : localBill;

    return {
      ...cloudBill,
      ...localBill,
      isManual:
        localBill.isManual !== undefined ? localBill.isManual : cloudBill.isManual,
      title: winningTitle,
      restaurantName: winningRestaurantName,
      ...(winningReceiptCategory ? { receiptCategory: winningReceiptCategory } : {}),
      currency: winningCurrency,
      originalCurrency: winningOriginalCurrency,
      exchangeRate: winningExchangeRate,
      convertedAt: winningConvertedAt,
      tipPercentage: winningTipPercentage,
      tipCustomAmount: winningTipCustomAmount,
      splitMode: winningSplitMode,
      manualTotalAmount: winningManualTotal,
      taxSummary: winningTaxSummary,
      structuralUpdatedAt:
        winningStructTs > 0 ? new Date(winningStructTs).toISOString() : undefined,
      removedParticipantIds:
        Object.keys(mergedRemoved).length > 0 ? mergedRemoved : undefined,
      groupId: localBill.groupId ?? cloudBill.groupId,
      groupName: localBill.groupName ?? cloudBill.groupName,
      ...organizerPayoutFields(billPayout(payoutSource)),
      organizerPayoutUpdatedAt: payoutSource.organizerPayoutUpdatedAt,
      receiptImageUrl: cleanReceiptUrl,
      status: mergedStatus,
      participants: mergedParticipants,
      includedParticipantIds: Array.from(includedSet),
      items: mergedItems,
      billDiscounts: winningBillDiscounts,
      ...(winningDiscountTotal !== undefined ? { discountTotal: winningDiscountTotal } : {}),
      copertoPerPerson,
    };
  }

  private notifyListeners(bill: BillSession) {
    this.listeners.forEach((listener) => {
      try {
        listener(bill);
      } catch (err) {
        console.warn('[BillSync] Listener error:', err);
      }
    });
  }

  private initRealtimeChannel() {
    if (this.channel) return;
    const supabase = this.client();
    if (!supabase) return;

    try {
      const channel = supabase.channel('quota_bill_sync');
      this.channel = channel;

      channel
        // Never announce invitation IDs on a global public broadcast channel.
        // Guests refresh via the scoped invitation monitor.
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'bills',
          },
          (payload: any) => {
            if (this.channel !== channel) return;
            try {
              if (payload?.eventType === 'DELETE') {
                const oldRow = payload?.old;
                let deletedId: string | undefined;
                if (oldRow && typeof oldRow.title === 'string' && oldRow.title.startsWith('{')) {
                  try {
                    const parsedOld = JSON.parse(oldRow.title);
                    deletedId = parsedOld?.q_id || parsedOld?.bill?.id;
                  } catch {}
                }
                if (deletedId) {
                  this.notifyListeners({
                    id: deletedId,
                    deletedAt: new Date().toISOString(),
                  } as SyncableBillSession);
                }
                return;
              }
              const row = payload?.new;
              if (row && typeof row.title === 'string' && row.title.startsWith('{')) {
                const parsed = JSON.parse(row.title);
                if (parsed?.bill) {
                  const incoming = parsed.bill as SyncableBillSession;
                  if ((parsed.deletedAt || row.deleted_at) && !incoming.deletedAt) {
                    incoming.deletedAt = parsed.deletedAt || row.deleted_at;
                  }
                  if (
                    !incoming.deletedAt && incoming?.id &&
                    (this.isOwnWrittenPayload(incoming.id, row.title) ||
                      this.hasPendingLocalSave(incoming.id))
                  ) {
                    return;
                  }
                  incoming.receiptImageUrl = remoteReceiptUrl(incoming.receiptImageUrl);
                  this.notifyListeners(incoming);
                }
              }
            } catch {
              // ignore non-JSON title rows
            }
          }
        )
        .subscribe();
    } catch (err) {
      console.warn('[BillSync] Channel init error:', err);
    }
  }

  /**
   * Persists a conflict-free merged snapshot to Supabase cloud storage.
   */
  public async broadcastBillUpdate(
    bill: BillSession,
    actorParticipantId?: string
  ): Promise<void> {
    if (!bill || !bill.id) return;
    this.lastLocalMutationAt.set(bill.id, Date.now());

    // Coalesce rapid local taps before publishing via Postgres Changes.
    this.saveBillToCloud(bill, actorParticipantId).catch((err) => {
      console.warn('[BillSync] Cloud save error:', err);
    });
  }

  /**
   * Coalesces pending writes per billId through a single drain loop so intermediate taps
   * never build a stale serial backlog or overwrite newer local mutations.
   */
  // Each caller owns its acknowledgement. Different actors and revisions are
  // serialized, never folded into another caller's result.
  public saveBillToCloud(
    bill: BillSession,
    actorParticipantId?: string,
    options: SaveOptions = {}
  ): Promise<boolean> {
    if (!bill?.id || (bill as SyncableBillSession).deletedAt) return Promise.resolve(false);
    const id = bill.id;
    const epoch = this.epoch;
    const gen = (this.localSaveGen.get(id) || 0) + 1;
    this.localSaveGen.set(id, gen);
    if (actorParticipantId) this.inFlightActors.set(id, { actorId: actorParticipantId, billSnapshot: bill });
    const tail = this.activeSaveLoops.get(id) ?? Promise.resolve();
    const current = () => epoch === this.epoch;
    const task = tail.then(async () => {
      if (!current()) return false;
      try {
        const snapshot = options.prepare ? options.prepare() : bill;
        if (!snapshot) return false;
        const ok = await this.performSaveBillToCloud(snapshot, actorParticipantId, gen, current, options);
        if (!current()) return false;
        if (this.localSaveGen.get(id) === gen) {
          this.updateSyncStatus(ok ? new Date().toISOString() : null, ok ? null : 'Bill save failed');
        }
        return ok;
      } catch (error) {
        if (current()) this.updateSyncStatus(null, error instanceof Error ? error.message : 'Save failed');
        return false;
      }
    }).finally(() => {
      if (this.activeSaveLoops.get(id) === task) {
        this.activeSaveLoops.delete(id);
        this.inFlightActors.delete(id);
        this.localSaveGen.delete(id);
      }
    });
    this.activeSaveLoops.set(id, task);
    return task;
  }

  /**
   * Waits for all in-flight bill save loops to drain before pulling from cloud.
   */
  public async waitForPendingSaves(): Promise<void> {
    const epoch = this.epoch;
    while (this.activeSaveLoops.size && epoch === this.epoch) {
      await Promise.allSettled(this.activeSaveLoops.values());
    }
  }

  /**
   * Persists a serialized bill session snapshot, merging with any prior guest joins/claims
   * already stored in Supabase and verifying read-back so concurrent writes converge.
   */
  private async performSaveBillToCloud(
    bill: BillSession,
    actorParticipantId?: string,
    saveGen: number = 0,
    current: () => boolean = () => true,
    options: SaveOptions = {}
  ): Promise<boolean> {
    const supabase = this.client();
    if (!supabase || !bill || !bill.id) {
      return false;
    }

    // Guard upward syncs: resolve active auth user; route unauthenticated or non-owner
    // guest claims through the validated `guest-bill-sync` Edge Function.
    let activeAuthUserId: string | undefined;
    let activeAuthEmail: string | undefined;
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) return false;
      activeAuthUserId = sessionData?.session?.user?.id;
      activeAuthEmail = sessionData?.session?.user?.email?.trim().toLowerCase();
    } catch (err) {
      return false;
    }
    if (!current() || (options.account !== undefined && options.account !== (activeAuthUserId ?? null))) return false;

    // An email match or a joined seat allows participation, never an owner write.
    const resolvedOrganizerId = payoutOrganizerId(bill);
    const isOwner = !bill.viewer && resolvedOrganizerId && resolvedOrganizerId === activeAuthUserId;

    if (!isOwner) {
      const joined = activeAuthUserId && isBillOwnedByUser(bill, activeAuthUserId, activeAuthEmail);
      if (this.isGuestRouteActive() || actorParticipantId || joined) {
        try {
          const actor = actorParticipantId || bill.participants.find(p => p.userId === activeAuthUserId && activeAuthUserId)?.id;
          const participant = bill.participants.find(p => p.id === actor);
          if (!actor || (bill.viewer && bill.viewer.account !== (activeAuthUserId ?? null)) ||
              (bill.viewer?.role === 'guest' && bill.viewer.participantId !== actor)) return false;
          const anonymousKey = !activeAuthUserId ? guestSeatKey(bill.id, actor) : undefined;
          const { data: fnData, error: fnErr } = await supabase.functions.invoke('guest-bill-sync', {
            body: {
              action: 'claim_or_update',
              billId: bill.id,
              actorParticipantId: actor,
              seatKey: anonymousKey, membershipId: options.membershipId, claimRevision: options.claimRevision,
              claimSeat: participant?.status === 'pending' && !participant?.membershipId && bill.viewer?.role !== 'guest',
              bill: {
                ...bill,
                ...organizerPayoutFields({}),
                organizerPayoutUpdatedAt: undefined,
                receiptImageUrl: remoteReceiptUrl(bill.receiptImageUrl),
              },
            },
          });
          if (fnErr || !fnData?.ok) {
            const status = fnErr?.context?.status;
            if (current() && [400, 403, 404, 422].includes(status)) options.onRejected?.(status);
            console.warn('[BillSync] Guest update failed', status ?? 'transport');
            return false;
          }
          const syncedBill = fnData.bill as BillSession | undefined;
          if (
            syncedBill?.id !== bill.id ||
            (resolvedOrganizerId && syncedBill.organizerId !== resolvedOrganizerId)
          ) {
            return false;
          }
          if (participant?.status === 'pending_confirmation') {
            const ack = syncedBill.participants.find(p => p.id === actor);
            if (!ack || (ack.status !== 'pending_confirmation' && ack.status !== 'paid') ||
                ack.paidAmount !== participant.paidAmount ||
                (ack.paymentMethodUsed || ack.paymentMethod) !== (participant.paymentMethodUsed || participant.paymentMethod)) return false;
          }
          if (!current()) return false;
          if (bill.viewer && (syncedBill.viewer?.account !== (activeAuthUserId ?? null) ||
              (participant && syncedBill.viewer.participantId !== actor))) return false;
          if (anonymousKey && syncedBill.viewer?.participantId === actor) {
            guestSession.set('quota_guest_seat_' + bill.id, actor);
          }
          syncedBill.receiptImageUrl = remoteReceiptUrl(syncedBill.receiptImageUrl);
          options.onAccepted?.(syncedBill);
          if (this.localSaveGen.get(bill.id) !== saveGen) return true;
          this.notifyListeners(syncedBill);
          return true;
        } catch {
          console.warn('[BillSync] Guest update interrupted');
          return false;
        }
      }

      return false;
    }

    try {
      const { data: initialRows, error: initialSelectError } = await supabase
        .from('bills')
        .select('id, title, organizer_id, deleted_at')
        .eq('sync_id', bill.id)
        .order('created_at', { ascending: false })
        .limit(1);
      if (!current()) return false;
      if (initialRows?.[0]?.deleted_at) {
        options.onRejected?.(404);
        return false;
      }
      if (!initialRows?.length && !options.create) {
        if (!initialSelectError && resolvedOrganizerId) {
          const check = await this.checkRetiredBills(resolvedOrganizerId, [bill.id]);
          if (current() && check.capabilityAvailable && check.retiredIds.has(bill.id)) {
            options.onRetired?.(bill.id);
            options.onRejected?.(404);
          }
        }
        return false;
      }
      if (initialSelectError) {
        console.warn('[BillSync] Initial select error:', initialSelectError);
        return false;
      }

      if (initialRows?.[0] && !initialRows[0].title) return false;
      if (initialRows?.[0]?.organizer_id && initialRows[0].organizer_id !== resolvedOrganizerId) {
        return false;
      }
      let rowId: string | number | null =
        initialRows && initialRows.length > 0 ? initialRows[0].id : null;
      let existingTitle: string | null =
        initialRows && initialRows.length > 0 ? initialRows[0].title : null;

      let mergedBill = bill;
      let cloudSafeBill: BillSession = {
        ...mergedBill,
        receiptImageUrl: remoteReceiptUrl(mergedBill.receiptImageUrl),
      };

      let didWriteCloud = false;
      const maxAttempts = rowId !== null ? 4 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (attempt > 0 && rowId !== null) {
          // Refetch the latest committed revision before retrying.
          const { data: freshRows, error: refreshError } = await supabase
            .from('bills')
            .select('id, title, organizer_id, deleted_at')
            .eq('id', rowId)
            .limit(1);
          if (refreshError || !freshRows?.[0] || freshRows[0].deleted_at) return false;
          if (freshRows?.[0]?.organizer_id && freshRows[0].organizer_id !== resolvedOrganizerId) {
            return false;
          }
          existingTitle = freshRows && freshRows.length > 0 ? freshRows[0].title : existingTitle;
        }

        if (!current()) return false;
        let parent = bill;
        mergedBill = bill;
        if (existingTitle) {
          try {
            const parsedExisting = JSON.parse(existingTitle);
            const existingIsDeleted = Boolean(
              parsedExisting?.deletedAt || parsedExisting?.bill?.deletedAt
            );
            if (existingIsDeleted || parsedExisting?.bill?.id !== bill.id ||
                parsedExisting.bill.organizerId !== resolvedOrganizerId) return false;
            parent = parsedExisting.bill;
            if ((options.writeId && parent.hostWriteId === options.writeId) ||
                (!options.writeId && parent.syncRevision !== undefined && JSON.stringify(parent) === JSON.stringify(bill))) {
              // Parent already committed before a child failure. Repair from the current row.
              cloudSafeBill = { ...parent, receiptImageUrl: remoteReceiptUrl(parent.receiptImageUrl) };
              didWriteCloud = true;
              break;
            }
            // An image-only revision has no participant or financial edits to rebase.
            const rebased = options.receiptOnly && (parent.hostRevision ?? 0) === (bill.hostRevision ?? 0)
              ? { ...parent, updatedAt: (bill as SyncableBillSession).updatedAt,
                  receiptImageUrl: bill.receiptImageUrl, receiptImageWidth: bill.receiptImageWidth,
                  receiptImageHeight: bill.receiptImageHeight, receiptImageAspectRatio: bill.receiptImageAspectRatio }
              : rebaseHost(parent, bill);
            if (!rebased) {
              options.onRejected?.(422);
              return false;
            }
            mergedBill = rebased;
          } catch {
            return false;
          }
        }

        if (payoutOrganizerId(mergedBill) !== resolvedOrganizerId) return false;
        cloudSafeBill = {
          ...mergedBill,
          syncRevision: (parent.syncRevision ?? 0) + 1,
          hostRevision: (parent.hostRevision ?? 0) + 1,
          hostWriteId: options.writeId,
          updatedAt:
            (mergedBill as SyncableBillSession).updatedAt || new Date().toISOString(),
          ...(activeAuthEmail && !(mergedBill as SyncableBillSession).organizerEmail
            ? { organizerEmail: activeAuthEmail }
            : {}),
          receiptImageUrl: remoteReceiptUrl(mergedBill.receiptImageUrl),
        } as SyncableBillSession;

        const payloadStr = JSON.stringify({ q_id: cloudSafeBill.id, bill: cloudSafeBill });
        const canonicalAllocation = calculateBillAllocation(cloudSafeBill);
        const grandTotal = canonicalAllocation.payableTotal;
        const status = canonicalAllocation.isFullySettled ? 'completed' : 'pending';

        if (rowId !== null) {
          if (existingTitle === payloadStr) {
            didWriteCloud = true;
            break;
          }
          // Atomic optimistic compare-and-swap on `bills.title` so concurrent guests
          // never clobber another diner's claim or payment between read and write.
          this.recordWrittenPayload(bill.id, payloadStr);
          let casQuery = supabase
            .from('bills')
            .update({
              title: payloadStr,
              total_amount: grandTotal,
              status,
              currency: cloudSafeBill.currency || 'EUR',
              updated_at: new Date().toISOString(),
              ...(resolvedOrganizerId ? { organizer_id: resolvedOrganizerId } : {}),
              ...(activeAuthEmail ? { organizer_email: activeAuthEmail } : {}),
            })
            .eq('id', rowId);
          if (existingTitle !== null) {
            casQuery = casQuery.eq('title', existingTitle);
          }

          if ('deleted_at' in initialRows[0]) casQuery = casQuery.is('deleted_at', null);
          const { data: casUpdated, error: casError } = await casQuery.select('id');
          if (!casError && casUpdated && casUpdated.length > 0) {
            didWriteCloud = true;
            break;
          }

          if (!casError && (!casUpdated || casUpdated.length === 0)) {
            // Check whether the row still exists with the exact same title -> RLS blocked UPDATE
            const { data: checkRow } = await supabase
              .from('bills')
              .select('id, title')
              .eq('id', rowId)
              .limit(1);
            if (!checkRow?.length || checkRow[0].title === existingTitle) {
              console.warn('[BillSync] RLS blocked mutation on bills UPDATE for bill:', bill.id);
              return false;
            }
          }

          if (casError) {
            if (isAuthoritativeRetirementError(casError) && current()) {
              await this.resolveQp045Gate(bill.id, resolvedOrganizerId, current, options);
              return false;
            }
            console.warn('[BillSync] CAS update error after retries:', casError);
            return false;
          }
        } else {
          this.recordWrittenPayload(bill.id, payloadStr);
          const { data: inserted, error: insertError } = await supabase
            .from('bills')
            .insert({
              title: payloadStr,
              total_amount: grandTotal,
              status,
              currency: cloudSafeBill.currency || 'EUR',
              updated_at: new Date().toISOString(),
              ...(resolvedOrganizerId ? { organizer_id: resolvedOrganizerId } : {}),
              ...(activeAuthEmail ? { organizer_email: activeAuthEmail } : {}),
            })
            .select('id')
            .limit(1);
          if (insertError) {
            // Only retire locally once SQL script 07 has activated client cache cleanup.
            // Before 07, defer non-destructively so neither local bill nor draft is lost.
            if (isAuthoritativeRetirementError(insertError) && current()) {
              await this.resolveQp045Gate(bill.id, resolvedOrganizerId, current, options);
              return false;
            }
            console.warn('[BillSync] Insert bill error:', insertError);
            return false;
          }
          if (inserted && inserted.length > 0) {
            rowId = inserted[0].id;
            didWriteCloud = true;
          } else {
            console.warn('[BillSync] RLS blocked mutation on bills INSERT for bill:', bill.id);
            return false;
          }
          break;
        }
      }

      if (!didWriteCloud || !current()) return false;
      options.onCommitted?.(cloudSafeBill);
      const removedIds = Object.keys(cloudSafeBill.removedParticipantIds || {})
        .filter(id => !cloudSafeBill.participants.some(p => p.id === id));
      const finalAllocation = calculateBillAllocation(cloudSafeBill);
      const splitsRows = cloudSafeBill.participants.map(p => projectBillSplit(cloudSafeBill, p, finalAllocation));

      if (splitsRows.length > 0) {
        const { error: splitsError } = await supabase
          .from('bill_splits')
          .upsert(splitsRows, { onConflict: 'id' });
        if (splitsError || !current()) return false;
      }

      // Items, discounts and claims are committed together in the parent CAS.
      // Destructive cleanup is last. A retry replays idempotent upserts first.
      if (removedIds.length) {
        const { error } = await supabase.from('bill_splits').delete()
          .eq('bill_id', bill.id).in('participant_id', removedIds);
        if (error || !current()) return false;
      }
      if (this.localSaveGen.get(bill.id) === saveGen) {
        options.onAccepted?.(cloudSafeBill);
        this.notifyListeners(cloudSafeBill);
      }
      return true;
    } catch (err) {
      console.warn('[BillSync] saveBillToCloud failed:', err);
      return false;
    }
  }

  /**
   * Deletes or tombstones a bill in Supabase so deletions on web propagate to mobile.
   * Returns true if confirmed deleted/tombstoned (or already absent), false on error/RLS block.
   */
  public async deleteBillInCloud(
    billId: string,
    userId?: string | null,
    userEmail?: string | null
  ): Promise<boolean> {
    const supabase = this.client();
    if (!supabase || !billId) return false;
    const epoch = this.epoch;

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.user?.id) {
        console.warn('[BillSync] deleteBillInCloud skipped: no active Supabase session.');
        this.updateSyncStatus(null, 'No active Supabase session');
        return false;
      }

      const { id: callerId, email: callerEmail } = sessionData.session.user;
      if ((userId && userId !== callerId) ||
          (userEmail && userEmail.trim().toLowerCase() !== callerEmail?.trim().toLowerCase())) return false;

      await this.activeSaveLoops.get(billId);
      if (epoch !== this.epoch) return false;
      const { data: rows, error: selectErr } = await supabase
        .from('bills')
        .select('id, title, organizer_id')
        .eq('sync_id', billId)
        .limit(5);

      if (selectErr) {
        console.warn('[BillSync] deleteBillInCloud select error:', selectErr.message);
        this.updateSyncStatus(null, selectErr.message);
        return false;
      }

      if (epoch !== this.epoch) return false;
      if (!rows || rows.length === 0) return true;

      const deletedAt = new Date().toISOString();

      for (const row of rows) {
        let existingBill: SyncableBillSession | null = null;
        try {
          const parsed = typeof row.title === 'string' ? JSON.parse(row.title) : null;
          if (parsed?.bill) {
            existingBill = parsed.bill as SyncableBillSession;
          }
        } catch {}

        // Never let a non-host participant soft-delete/destroy the shared bill row remotely
        if (!existingBill || existingBill.id !== billId || epoch !== this.epoch) return false;
        if (existingBill.organizerId !== callerId || (row.organizer_id && row.organizer_id !== callerId)) {
          console.warn('[BillSync] Refused remote delete for non-host on bill:', billId);
          return true;
        }

        // Preserve full bill snapshot inside the soft-delete tombstone so explicit link/QR rejoin can restore it losslessly
        const preservedBill: SyncableBillSession = {
          ...(existingBill || ({} as SyncableBillSession)),
          id: billId,
          organizerId: existingBill?.organizerId || callerId,
          ...(existingBill?.organizerEmail || callerEmail
            ? { organizerEmail: (existingBill?.organizerEmail || callerEmail)!.trim().toLowerCase() }
            : {}),
          deletedAt,
        };
        const tombstoneStr = JSON.stringify({
          q_id: billId,
          deletedAt,
          bill: preservedBill,
        });

        const { data: updatedRows, error: updErr } = await supabase
          .from('bills')
          .update({ title: tombstoneStr, status: 'completed' })
          .eq('id', row.id)
          .eq('title', row.title)
          .select('id');

        if (!updErr && updatedRows && updatedRows.length > 0) {
          continue;
        }
        if (updErr && isAuthoritativeRetirementError(updErr)) {
          continue;
        }

        this.updateSyncStatus(null, updErr?.message || 'Delete conflict');
        return false;
      }
      if (epoch !== this.epoch) return false;
      this.updateSyncStatus(new Date().toISOString(), null);
      return true;
    } catch (err) {
      if (epoch !== this.epoch) return false;
      const msg = err instanceof Error ? err.message : 'Delete failed';
      console.warn('[BillSync] deleteBillInCloud failed:', msg);
      this.updateSyncStatus(null, msg);
      return false;
    }
  }

  /**
   * Persists the user's bill groups manifest (including deletion tombstones) to Supabase
   * so group creates, renames, and deletions sync across web & mobile without resurrection.
   */
  public async saveUserGroupsToCloud(
    userId: string,
    groups: BillGroup[],
    userEmail?: string | null,
    deletedGroupIds?: Record<string, number>
  ): Promise<boolean> {
    const supabase = this.client();
    if (!supabase || !userId) return false;

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.user?.id) {
        console.warn('[BillSync] saveUserGroupsToCloud skipped: no active Supabase session.');
        this.updateSyncStatus(null, 'No active Supabase session');
        return false;
      }

      const manifestId = `groups_${userId}`;
      const payloadStr = JSON.stringify({
        q_id: manifestId,
        type: 'quota_groups',
        userId,
        ...(userEmail ? { organizerEmail: userEmail.trim().toLowerCase() } : {}),
        groups,
        deletedGroupIds: deletedGroupIds || {},
        updatedAt: new Date().toISOString(),
      });

      const { data: existingRows, error: selectErr } = await supabase
        .from('bills')
        .select('id')
        .eq('sync_id', manifestId)
        .limit(1);

      if (selectErr) {
        console.warn('[BillSync] saveUserGroupsToCloud select error:', selectErr.message);
        this.updateSyncStatus(null, selectErr.message);
        return false;
      }

      if (existingRows && existingRows.length > 0) {
        const { data: updatedRows, error: updErr } = await supabase
          .from('bills')
          .update({
            title: payloadStr,
            updated_at: new Date().toISOString(),
            organizer_id: sessionData.session.user.id,
            ...(userEmail ? { organizer_email: userEmail.trim().toLowerCase() } : {}),
          })
          .eq('id', existingRows[0].id)
          .select('id');
        if (updErr) {
          console.warn('[BillSync] saveUserGroupsToCloud update error:', updErr.message);
          this.updateSyncStatus(null, updErr.message);
          return false;
        }
        if (!updatedRows || updatedRows.length === 0) {
          console.warn('[BillSync] RLS blocked mutation on bills UPDATE for groups manifest:', userId);
          this.updateSyncStatus(null, 'RLS blocked mutation');
          return false;
        }
      } else {
        const { data: insertedRows, error: insErr } = await supabase
          .from('bills')
          .insert({
            title: payloadStr,
            total_amount: 0,
            status: 'completed',
            currency: 'EUR',
            updated_at: new Date().toISOString(),
            organizer_id: sessionData.session.user.id,
            ...(userEmail ? { organizer_email: userEmail.trim().toLowerCase() } : {}),
          })
          .select('id');
        if (insErr) {
          console.warn('[BillSync] saveUserGroupsToCloud insert error:', insErr.message);
          this.updateSyncStatus(null, insErr.message);
          return false;
        }
        if (!insertedRows || insertedRows.length === 0) {
          console.warn('[BillSync] RLS blocked mutation on bills INSERT for groups manifest:', userId);
          this.updateSyncStatus(null, 'RLS blocked mutation');
          return false;
        }
      }

      this.updateSyncStatus(new Date().toISOString(), null);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Group sync failed';
      console.warn('[BillSync] saveUserGroupsToCloud failed:', msg);
      this.updateSyncStatus(null, msg);
      return false;
    }
  }

  /**
   * Fetches all bills, deletion tombstones, and groups belonging strictly to the authenticated user.
   * Queries only the session owner. Guest seats are refreshed through the scoped function.
   */
  public async fetchUserCloudSnapshot(
    userId: string,
    userEmail?: string | null,
    guestIds: string[] = []
  ): Promise<{
    bills: SyncableBillSession[];
    revokedIds?: Set<string>;
    deletedIds: Set<string>;
    groups: BillGroup[];
    hasGroupsManifest: boolean;
    deletedGroupIds: Record<string, number>;
    error?: string;
  }> {
    const epoch = this.epoch;
    const supabase = this.client();
    const empty = {
      bills: [],
      deletedIds: new Set<string>(),
      groups: [] as BillGroup[],
      hasGroupsManifest: false,
      deletedGroupIds: {} as Record<string, number>,
    };
    if (!supabase || !userId) {
      return empty;
    }

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        console.warn('[BillSync] fetchUserCloudSnapshot getSession error:', sessionErr.message);
        this.updateSyncStatus(null, sessionErr.message);
        return { ...empty, error: sessionErr.message };
      }
      if (!sessionData?.session?.user?.id) {
        console.warn('[BillSync] fetchUserCloudSnapshot: no active Supabase JWT session; skipping cloud read.');
        this.updateSyncStatus(null, 'Missing Supabase session');
        return { ...empty, error: 'Missing Supabase session' };
      }
      if (sessionData.session.user.id !== userId) {
        console.warn('[BillSync] fetchUserCloudSnapshot: active Supabase JWT user mismatch; skipping cloud read.');
        this.updateSyncStatus(null, 'Session user mismatch');
        return { ...empty, error: 'Session user mismatch' };
      }

      const data = [];
      let error;
      for (let offset = 0; ; offset += 100) {
        const page = await supabase.from('bills')
          .select('title, created_at, deleted_at')
          .eq('organizer_id', userId)
          .order('created_at', { ascending: false }).order('id')
          .range(offset, offset + 99);
        if (epoch !== this.epoch) return { ...empty, error: 'Session changed' };
        if (page.error) { error = page.error; break; }
        data.push(...(page.data || []));
        if (!page.data || page.data.length < 100) break;
      }

      if (error) {
        console.warn('[BillSync] fetchUserCloudSnapshot query error:', error.message);
        this.updateSyncStatus(null, error.message);
        return { ...empty, error: error.message };
      }

      const revokedIds = new Set<string>();
      const billMap = new Map<string, SyncableBillSession>();
      const deletedIds = new Set<string>();
      let latestGroups: BillGroup[] = [];
      let hasGroupsManifest = false;
      let latestGroupsTs = 0;
      const mergedDeletedGroupIds: Record<string, number> = {};

      for (const row of data || []) {
        try {
          if (typeof row.title !== 'string' || !row.title.startsWith('{')) continue;
          const parsed = JSON.parse(row.title);

          if (parsed?.type === 'quota_groups' && parsed.userId === userId && Array.isArray(parsed.groups)) {
            hasGroupsManifest = true;
            const ts = parsed.updatedAt ? Date.parse(parsed.updatedAt) : 0;
            if (parsed.deletedGroupIds && typeof parsed.deletedGroupIds === 'object') {
              for (const [gid, delTs] of Object.entries(parsed.deletedGroupIds)) {
                const numTs = Number(delTs) || 0;
                if (!mergedDeletedGroupIds[gid] || numTs > mergedDeletedGroupIds[gid]) {
                  mergedDeletedGroupIds[gid] = numTs;
                }
              }
            }
            if (ts >= latestGroupsTs) {
              latestGroupsTs = ts;
              latestGroups = parsed.groups as BillGroup[];
            }
            continue;
          }

          const bill = parsed?.bill as SyncableBillSession | undefined;
          const isDeleted = Boolean(row.deleted_at || parsed?.deletedAt || bill?.deletedAt);
          if (isDeleted) {
            const delId = parsed?.q_id || bill?.id;
            if (delId && (!bill || isBillOwnedByUser(bill, userId))) {
              deletedIds.add(delId);
            }
            continue;
          }

          if (bill?.id && !isBillOwnedByUser(bill, userId)) {
            revokedIds.add(bill.id);
          }
          if (bill?.id && bill.organizerId === userId && !bill.viewer) {
            bill.receiptImageUrl = remoteReceiptUrl(bill.receiptImageUrl);
            const existing = billMap.get(bill.id);
            if (!existing) {
              billMap.set(bill.id, bill);
            } else {
              const existingTs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
              const nextTs = bill.updatedAt ? Date.parse(bill.updatedAt) : 0;
              if (nextTs > existingTs) {
                billMap.set(bill.id, bill);
              }
            }
          }
        } catch {
          // ignore malformed rows
        }
      }

      // RLS may hide a removed guest entirely from the account query. A
      // successful targeted lookup can distinguish that from an incomplete page.
      for (const id of guestIds) {
        if (billMap.has(id) || deletedIds.has(id)) continue;
        const { data: lookup, error: lookupError } = await supabase.functions.invoke('guest-bill-sync', {
          body: { action: 'fetch_bill', billId: id },
        });
        if (lookupError || !lookup || !('bill' in lookup)) continue;
        if (!lookup.unavailable && !lookup.expired && !isLiveInvitation(lookup.bill, id)) continue;
        if (lookup.unavailable || lookup.expired || !isBillOwnedByUser(lookup.bill, userId)) {
          revokedIds.add(id);
        } else {
          lookup.bill.receiptImageUrl = remoteReceiptUrl(lookup.bill.receiptImageUrl);
          billMap.set(id, lookup.bill);
        }
      }
      if (epoch !== this.epoch) return { ...empty, error: 'Session changed' };
      const activeBills = Array.from(billMap.values()).filter((b) => !deletedIds.has(b.id));
      const activeGroups = latestGroups.filter((g) => !mergedDeletedGroupIds[g.id]);
      this.updateSyncStatus(new Date().toISOString(), null);
      return {
        bills: activeBills,
        revokedIds,
        deletedIds,
        groups: activeGroups,
        hasGroupsManifest,
        deletedGroupIds: mergedDeletedGroupIds,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud sync error';
      console.warn('[BillSync] fetchUserCloudSnapshot exception:', msg);
      this.updateSyncStatus(null, msg);
      return { ...empty, error: msg };
    }
  }

  /**
   * Reconciles a direct SQLSTATE `QP045` rejection with the server-controlled
   * activation gate (`public.check_retired_bills`).
   * - Post-`07` (`capabilityAvailable: true` / `phase45_v1`): retires locally immediately
   *   (handles both owner-attributed bills and unattributed historical `user_me` bills).
   * - Pre-`07` (`phase45_inactive`), missing RPC, offline, or auth mismatch:
   *   defers non-destructively so no irreversible local cleanup runs before `07`.
   */
  private async resolveQp045Gate(
    billId: string,
    resolvedOrganizerId: string | null | undefined,
    current: () => boolean,
    options: SaveOptions
  ): Promise<void> {
    const gate = resolvedOrganizerId
      ? await this.checkRetiredBills(resolvedOrganizerId, [billId])
      : { capabilityAvailable: false, retiredIds: new Set<string>(), generation: undefined };
    if (!current()) return;
    if (gate.capabilityAvailable) {
      options.onRetired?.(billId, gate.generation);
      options.onRejected?.(404);
      return;
    }
    options.onRetirementDeferred?.(billId);
  }

  /**
   * Checks candidate logical bill IDs against the authorization-aware server RPC
   * `public.check_retired_bills(text[])`. Fails closed (`capabilityAvailable: false`)
   * on old backends, offline/network failures, auth expiry, session mismatch, or
   * malformed responses so no local bill is ever removed without authoritative confirmation.
   */
  public async checkRetiredBills(
    userId: string,
    candidateIds: string[]
  ): Promise<{
    capabilityAvailable: boolean;
    generation?: string;
    retiredIds: Set<string>;
    reason?: string;
  }> {
    const empty = { capabilityAvailable: false, retiredIds: new Set<string>() };
    const supabase = this.client();
    const epoch = this.epoch;
    if (!supabase || !userId || typeof supabase.rpc !== 'function') {
      return { ...empty, reason: 'rpc_unavailable' };
    }

    const normalized = normalizeCandidateSyncIds(candidateIds);
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.user?.id) {
        return { ...empty, reason: 'missing_session' };
      }
      if (sessionData.session.user.id !== userId || epoch !== this.epoch) {
        return { ...empty, reason: 'session_mismatch' };
      }

      const batches: string[][] = [];
      if (normalized.length === 0) {
        batches.push([]);
      } else {
        for (let i = 0; i < normalized.length; i += RETIREMENT_CHECK_BATCH_SIZE) {
          batches.push(normalized.slice(i, i + RETIREMENT_CHECK_BATCH_SIZE));
        }
      }

      const confirmed = new Set<string>();
      let generation: string | undefined;

      for (const batch of batches) {
        const { data, error } = await supabase.rpc('check_retired_bills', {
          p_sync_ids: batch,
        });
        if (epoch !== this.epoch) {
          return { ...empty, reason: 'session_changed' };
        }
        if (error) {
          return {
            ...empty,
            reason: isMissingRetirementRpcError(error) ? 'rpc_missing' : error.code || 'rpc_error',
          };
        }
        const parsed = parseRetiredBillCheckResponse(data, batch);
        if (!parsed.capabilityAvailable) {
          return { ...empty, reason: parsed.reason };
        }
        if (generation && generation !== parsed.generation) {
          return { ...empty, reason: 'generation_mismatch' };
        }
        generation = parsed.generation;
        for (const id of parsed.retiredIds) {
          confirmed.add(id);
        }
      }

      return {
        capabilityAvailable: true,
        generation,
        retiredIds: confirmed,
      };
    } catch {
      return { ...empty, reason: 'transport_error' };
    }
  }

  /**
   * Fetches all bills belonging strictly to the authenticated userId.
   * Never returns unfiltered rows from the `bills` table.
   */
  public async fetchUserBillsFromCloud(
    userId: string,
    userEmail?: string | null
  ): Promise<BillSession[]> {
    const snapshot = await this.fetchUserCloudSnapshot(userId, userEmail);
    return snapshot.bills;
  }

  /**
   * Fetches the latest bill session snapshot from the cloud.
   * Deduplicates concurrent in-flight requests for the same billId.
   * By default skips soft-deleted tombstones unless `includeDeleted: true` is passed
   * (used strictly for explicit link/QR rejoin flows).
   */
  public async readInvitation(id: string, account: string | null): Promise<InvitationRead> {
    const client = this.client();
    const epoch = this.epoch;
    if (!client || !id) return { kind: 'retry' };
    try {
      const session = await client.auth.getSession();
      if (session.error || (session.data.session?.user?.id ?? null) !== account || epoch !== this.epoch) return { kind: 'retry' };
      const { data, error } = await client.functions.invoke('guest-bill-sync', {
        body: { action: 'fetch_bill', billId: id, seatKey: !account ? storedSeatKey(id) : undefined },
      });
      if (epoch !== this.epoch) return { kind: 'retry' };
      if (error) return { kind: [400,403,404].includes(error.context?.status) ? 'unavailable' : 'retry' };
      const bill = data?.bill as SyncableBillSession | undefined;
      if (data?.expired) return { kind: 'expired' };
      if (data?.unavailable || bill?.deletedAt) return { kind: 'unavailable' };
      if (bill?.expiresAt && !(Date.parse(bill.expiresAt) > Date.now())) return { kind: 'expired' };
      if (!isLiveInvitation(bill, id)) return { kind: 'retry' };
      if (bill.viewer ? bill.viewer.account !== account : !account || bill.organizerId !== account) return { kind: 'unavailable' };
      bill.receiptImageUrl = remoteReceiptUrl(bill.receiptImageUrl);
      return { kind: 'live', bill };
    } catch { return { kind: 'retry' }; }
  }

  public async fetchBillFromCloud(
    billId: string,
    options?: { includeDeleted?: boolean }
  ): Promise<BillSession | null> {
    const supabase = this.client();
    const epoch = this.epoch;
    if (!supabase || !billId || !/^[a-zA-Z0-9_-]{1,128}$/.test(billId)) return null;

    const includeDeleted = Boolean(options?.includeDeleted);
    const cacheKey = includeDeleted ? `${billId}::withDeleted` : billId;
    const existingPromise = this.inFlightFetches.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const fetchPromise = (async (): Promise<BillSession | null> => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const hasSession = Boolean(sessionData?.session?.user?.id);

        if (hasSession) {
          const { data, error } = await supabase
            .from('bills')
            .select('title, deleted_at')
            .eq('sync_id', billId)
            .order('created_at', { ascending: false })
            .limit(1);

          if (!error && data && data.length > 0) {
            const parsed = JSON.parse(data[0].title);
            if (parsed?.bill && parsed.bill.organizerId === sessionData.session?.user?.id) {
              const bill = parsed.bill as SyncableBillSession;
              if (epoch !== this.epoch || bill.id !== billId || data[0].deleted_at) return null;
              const deletedAt = parsed.deletedAt || bill.deletedAt;
              if (deletedAt) {
                if (!includeDeleted) return null;
                bill.deletedAt = deletedAt;
              }
              bill.receiptImageUrl = remoteReceiptUrl(bill.receiptImageUrl);
              return includeDeleted || isLiveInvitation(bill, billId) ? bill : null;
            }
          }
        }

        // Guest / non-owner fallback via narrow server-validated Edge Function
        const { data: fnData, error: fnErr } = await supabase.functions.invoke('guest-bill-sync', {
          body: { action: 'fetch_bill', billId, seatKey: !hasSession ? storedSeatKey(billId) : undefined },
        });
        if (!fnErr && fnData?.bill) {
          const bill = fnData.bill as SyncableBillSession;
          if (epoch !== this.epoch || !isLiveInvitation(bill, billId) ||
              (bill.viewer && bill.viewer.account !== (sessionData.session?.user?.id ?? null))) return null;
          bill.receiptImageUrl = remoteReceiptUrl(bill.receiptImageUrl);
          return bill;
        }
        return null;
      } catch {
        return null;
      } finally {
        if (epoch === this.epoch) this.inFlightFetches.delete(cacheKey);
      }
    })();

    this.inFlightFetches.set(cacheKey, fetchPromise);
    return fetchPromise;
  }

  /**
   * Restores a soft-deleted bill in Supabase (or retrieves it live) when a user explicitly
   * reopens a share link or scans the bill's QR code. Clears `deletedAt` and removes any
   * removal tombstone entry matching the rejoining user.
   */
  public async restoreDeletedBillInCloud(
    billId: string,
    userId?: string | null,
    userEmail?: string | null,
  ): Promise<BillSession | null> {
    const supabase = this.client();
    if (!billId || !supabase) return null;
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const user = data?.session?.user;
      if (sessionError || !user || (userId && userId !== user.id) ||
          (userEmail && userEmail.trim().toLowerCase() !== user.email?.trim().toLowerCase())) return null;
      const { data: rows, error } = await supabase.from('bills')
        .select('id, title, organizer_id, deleted_at')
        .eq('sync_id', billId)
        .order('created_at', { ascending: false }).limit(1);
      const row = rows?.[0];
      if (error || !row || row.deleted_at || (row.organizer_id && row.organizer_id !== user.id)) return null;
      const parsed = JSON.parse(row.title);
      const baseBill = parsed?.bill as SyncableBillSession;
      if (baseBill?.id !== billId || baseBill.organizerId !== user.id ||
          !Array.isArray(baseBill.participants) || !Array.isArray(baseBill.items)) return null;
      const isDeleted = Boolean(parsed.deletedAt || baseBill.deletedAt);
      const rejoiningIds = [user.id];
      const restoredBill: SyncableBillSession = {
        ...clearRejoinRemovalFlags(baseBill, rejoiningIds),
        id: billId,
        receiptImageUrl: remoteReceiptUrl(baseBill.receiptImageUrl),
        updatedAt: new Date().toISOString(),
      };

      if (isDeleted) {
        const payloadStr = JSON.stringify({ q_id: billId, bill: restoredBill });
        const allocation = calculateBillAllocation(restoredBill);
        const grandTotal = allocation.payableTotal;
        const status = allocation.isFullySettled ? 'completed' : 'pending';
        this.recordWrittenPayload(billId, payloadStr);
        const { data: restored, error: updErr } = await supabase
          .from('bills')
          .update({
            title: payloadStr,
            total_amount: grandTotal,
            status,
            currency: restoredBill.currency || 'EUR',
          })
          .eq('id', row.id).eq('title', row.title).select('id');
        if (updErr || !restored?.length) return null;
      }

      return restoredBill;
    } catch (err) {
      console.warn('[BillSync] restoreDeletedBillInCloud failed:', err);
      return null;
    }
  }

  /**
   * Fetches a bill associated with a specific participant split ID
   */
  public async fetchBillBySplitId(
    splitId: string
  ): Promise<{ bill: BillSession | null; participantId: string | null }> {
    const supabase = this.client();
    const epoch = this.epoch;
    const missing = { bill: null, participantId: null };
    if (!supabase || !splitId) return missing;
    try {
      // The split is a lookup hint only. The handler validates its current
      // membership. Re-read using the bill-scoped proof for anonymous tabs.
      const { data, error } = await supabase.functions.invoke('guest-bill-sync', {
        body: { action: 'fetch_bill_by_split', splitId },
      });
      if (error || epoch !== this.epoch || !data?.bill?.id || !isLiveInvitation(data.bill, data.bill.id)) return missing;
      const session = await supabase.auth.getSession();
      const result = await this.readInvitation(data.bill.id, session.data.session?.user?.id ?? null);
      if (epoch !== this.epoch || result.kind !== 'live') return missing;
      return { bill: result.bill, participantId: result.bill.viewer?.participantId ?? null };
    } catch { return missing; }
  }

  /**
   * Compatibility entry point for older payment sheets. A report never
   * updates a split directly, even with an authenticated REST session.
   */
  public async markSplitPaidInCloud(
    billId: string, participantId: string, splitId: string, paidAmount: number, paymentMethod: string
  ): Promise<boolean> {
    const supabase = this.client();
    if (!supabase) return false;
    const { data, error } = await supabase.functions.invoke('guest-bill-sync', {
      body: { action: 'mark_split_paid', billId, participantId, splitId, paidAmount, paymentMethod,
        seatKey: storedSeatKey(billId) },
    });
    return !error && data?.ok === true;
  }

  /**
   * Subscribes to real-time changes on the `bill_splits` table for this bill.
   * Deduplicates channel creation per `billId` and strictly executes
   * `supabase.removeChannel(channel)` when the last subscriber unmounts.
   */
  public subscribeToBillSplits(
    billId: string,
    onSplitUpdate: (splitRow: any) => void
  ): () => void {
    const supabase = this.client();
    if (!supabase || !billId) return () => {};

    if (!this.splitListeners.has(billId)) {
      this.splitListeners.set(billId, new Set());
    }
    this.splitListeners.get(billId)!.add(onSplitUpdate);

    let channel = this.splitChannels.get(billId);
    if (!channel) {
      const channelName = `realtime_splits_${billId}`;
      channel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'bill_splits',
            filter: `bill_id=eq.${billId}`,
          },
          (payload: any) => {
            const updatedRow = payload.new || payload;
            const listeners = this.splitListeners.get(billId);
            if (listeners) {
              listeners.forEach((listener) => {
                try {
                  listener(updatedRow);
                } catch (e) {
                  console.warn('[BillSync] Split listener error:', e);
                }
              });
            }
          }
        )
        .subscribe();

      this.splitChannels.set(billId, channel);
    }

    return () => {
      const listeners = this.splitListeners.get(billId);
      if (listeners) {
        listeners.delete(onSplitUpdate);
        if (listeners.size === 0) {
          this.splitListeners.delete(billId);
          const activeChannel = this.splitChannels.get(billId) || channel;
          this.splitChannels.delete(billId);
          if (activeChannel) {
            supabase.removeChannel(activeChannel);
          }
        }
      }
    };
  }

  /**
   * Subscribes to real-time bill updates.
   * Deduplicates the underlying `quota_bill_sync` channel and strictly calls
   * `supabase.removeChannel(channel)` when the last subscriber unmounts.
   */
  public subscribeToBillUpdates(listener: (bill: BillSession) => void): () => void {
    const supabase = this.client();
    this.listeners.add(listener);
    if (!this.channel) {
      this.initRealtimeChannel();
    }
    const channel = this.channel;

    return () => {
      if (!this.listeners.delete(listener)) return;
      if (this.listeners.size === 0 && (this.channel || channel)) {
        const activeChannel = this.channel || channel;
        this.channel = null;
        if (supabase && activeChannel) {
          supabase.removeChannel(activeChannel);
        }
      }
    };
  }
}

const GLOBAL_BILL_SYNC_KEY = '__quotaBillSyncService__' as const;

type GlobalWithBillSync = typeof globalThis & {
  [GLOBAL_BILL_SYNC_KEY]?: BillSyncServiceImpl;
};

const globalSyncScope = globalThis as GlobalWithBillSync;

export const BillSyncService: BillSyncServiceImpl =
  globalSyncScope[GLOBAL_BILL_SYNC_KEY] ??
  (globalSyncScope[GLOBAL_BILL_SYNC_KEY] = new BillSyncServiceImpl());
