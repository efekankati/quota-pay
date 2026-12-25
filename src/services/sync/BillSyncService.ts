import { BillGroup, BillSession, LineItem, Participant } from '../../types/bill';
import { getSupabaseClient } from '../supabase/supabaseClient';
import { billPayout, organizerPayoutFields, payoutOrganizerId } from '../payment/organizerPayout';
import { sanitizeReceiptUrlForPersistence } from '../../utils/imageMemoryManager';
import {
  calculateParticipantShare,
  clearRejoinRemovalFlags,
  isParticipantEffectivelySettled,
} from '../../utils/settlementIntegrity';

export type SyncableBillSession = BillSession & {
  updatedAt?: string;
  organizerEmail?: string;
  deletedAt?: string;
};

export function isBillOrganizedByUser(
  bill: BillSession | null | undefined,
  userId: string | null | undefined,
  userEmail?: string | null
): boolean {
  if (!bill) return false;
  if (userId && bill.organizerId === userId) return true;
  const normEmail = userEmail?.trim().toLowerCase();
  if (normEmail && (bill as SyncableBillSession).organizerEmail?.trim().toLowerCase() === normEmail) {
    return true;
  }
  return false;
}

export function isBillOwnedByUser(
  bill: BillSession | null | undefined,
  userId: string | null | undefined,
  userEmail?: string | null
): boolean {
  if (!bill) return false;
  if (isBillOrganizedByUser(bill, userId, userEmail)) return true;
  const normEmail = userEmail?.trim().toLowerCase();
  return Boolean(
    Array.isArray(bill.participants) &&
      bill.participants.some((p) => {
        const pExt = p as Participant & { userId?: string; email?: string };
        if (userId && (p.id === userId || pExt.userId === userId)) return true;
        if (normEmail && pExt.email?.trim().toLowerCase() === normEmail) return true;
        return false;
      })
  );
}

class BillSyncServiceImpl {
  private channel: any = null;
  private listeners: Set<(bill: BillSession) => void> = new Set();
  private splitListeners: Map<string, Set<(split: any) => void>> = new Map();
  private splitChannels: Map<string, any> = new Map();
  private inFlightFetches: Map<string, Promise<BillSession | null>> = new Map();
  private localSaveGen: Map<string, number> = new Map();
  private pendingSavePayloads: Map<
    string,
    { bill: BillSession; actorParticipantId?: string; gen: number }
  > = new Map();
  private activeSaveLoops: Map<string, Promise<void>> = new Map();
  private recentlyWrittenPayloads: Map<string, string[]> = new Map();
  private inFlightActors: Map<string, { actorId: string; billSnapshot: BillSession }> = new Map();
  private lastLocalMutationAt: Map<string, number> = new Map();
  private isChannelReady = false;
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
    return this.activeSaveLoops.has(billId) || this.pendingSavePayloads.has(billId);
  }

  public teardownChannels(): void {
    const supabase = getSupabaseClient();
    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      this.isChannelReady = false;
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
    this.pendingSavePayloads.clear();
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

  constructor() {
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

    const supabase = getSupabaseClient();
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
          paidAt: resolvedPaidAt,
          owedAmount: resolvedOwedAmount,
          needsAdjustment: resolvedNeedsAdjustment,
          previouslyPaidAmount: resolvedPreviouslyPaidAmount,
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

    const winningTaxSummary = structuralWinner.taxSummary || localBill.taxSummary || cloudBill.taxSummary;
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
    const winningBillDiscounts =
      structuralWinner.billDiscounts ??
      localBill.billDiscounts ??
      cloudBill.billDiscounts;
    const winningDiscountTotal =
      structuralWinner.discountTotal ??
      localBill.discountTotal ??
      cloudBill.discountTotal;

    // Recalculate copertoPerPerson based on covers or seated participants
    const copertoItem = mergedItems.find((it) => it.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? copertoItem.quantity
        : Math.max(mergedParticipants.length, 1);
    const copertoTotal =
      winningTaxSummary?.copertoTotal ?? (copertoItem ? copertoItem.totalPrice : 0);
    const copertoPerPerson =
      copertoTotal > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

    // Recalculate whether the bill is fully settled across all merged participants
    const grandTotal = winningTaxSummary?.grandTotal || winningManualTotal || 0;
    const totalPaidAmount = mergedParticipants.reduce(
      (sum, p) => (isParticipantEffectivelySettled(p) ? sum + (p.paidAmount || 0) : sum),
      0
    );
    const allPaid =
      mergedParticipants.length > 0 &&
      mergedParticipants.every((p) => isParticipantEffectivelySettled(p));
    const allMoneyCovered =
      grandTotal > 0 && Math.round(totalPaidAmount * 100) >= Math.round(grandTotal * 100);
    const mergedStatus =
      allPaid && allMoneyCovered
        ? ('settled' as const)
        : localBill.status === 'settled' || cloudBill.status === 'settled'
        ? ('collecting' as const)
        : structuralWinner.status;

    const cleanReceiptUrl =
      localBill.receiptImageUrl?.startsWith('blob:')
        ? localBill.receiptImageUrl
        : sanitizeReceiptUrlForPersistence(
            localBill.receiptImageUrl || cloudBill.receiptImageUrl
          );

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
      ...(winningBillDiscounts !== undefined ? { billDiscounts: winningBillDiscounts } : {}),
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
    const supabase = getSupabaseClient();
    if (!supabase) return;

    try {
      const channel = supabase.channel('quota_bill_sync', {
        config: {
          broadcast: { self: false },
        },
      });
      this.channel = channel;

      channel
        // 1. Peer-to-peer low-latency WebSocket broadcast across all open tabs & Expo Go
        .on('broadcast', { event: 'bill_updated' }, (payload: any) => {
          if (payload?.payload?.bill) {
            const bill: BillSession = payload.payload.bill;
            if (bill?.id && this.hasPendingLocalSave(bill.id)) {
              return;
            }
            this.notifyListeners(bill);
          }
        })
        // 2. Database-level Postgres Changes on `public.bills` so every committed guest action
        // immediately propagates to all ~10 connected browsers and newcomers
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'bills',
          },
          (payload: any) => {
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
                  if (parsed.deletedAt && !incoming.deletedAt) {
                    incoming.deletedAt = parsed.deletedAt;
                  }
                  if (
                    incoming?.id &&
                    (this.isOwnWrittenPayload(incoming.id, row.title) ||
                      this.hasPendingLocalSave(incoming.id))
                  ) {
                    return;
                  }
                  this.notifyListeners(incoming);
                }
              }
            } catch {
              // ignore non-JSON title rows
            }
          }
        )
        .subscribe((status: string) => {
          this.isChannelReady = status === 'SUBSCRIBED';
        });
    } catch (err) {
      console.warn('[BillSync] Channel init error:', err);
    }
  }

  /**
   * Broadcasts a bill update in real-time to all connected devices (mobile app & web)
   * and persists a conflict-free merged snapshot to Supabase cloud storage.
   */
  public async broadcastBillUpdate(
    bill: BillSession,
    actorParticipantId?: string
  ): Promise<void> {
    if (!bill || !bill.id) return;
    this.lastLocalMutationAt.set(bill.id, Date.now());

    // Persist & merge atomically in Supabase first (coalescing rapid local taps),
    // then broadcast the canonical merged snapshot once the local queue drains.
    this.saveBillToCloud(bill, actorParticipantId).catch((err) => {
      console.warn('[BillSync] Cloud save error:', err);
    });
  }

  /**
   * Coalesces pending writes per billId through a single drain loop so intermediate taps
   * never build a stale serial backlog or overwrite newer local mutations.
   */
  public async saveBillToCloud(
    bill: BillSession,
    actorParticipantId?: string
  ): Promise<boolean> {
    if (!bill || !bill.id) return false;
    const billId = bill.id;
    const nextGen = (this.localSaveGen.get(billId) || 0) + 1;
    this.localSaveGen.set(billId, nextGen);

    const prevPending = this.pendingSavePayloads.get(billId);
    const effectiveActorId =
      prevPending && prevPending.actorParticipantId === undefined
        ? undefined
        : actorParticipantId;

    this.pendingSavePayloads.set(billId, {
      bill,
      actorParticipantId: effectiveActorId,
      gen: nextGen,
    });

    if (effectiveActorId) {
      this.inFlightActors.set(billId, {
        actorId: effectiveActorId,
        billSnapshot: bill,
      });
    } else {
      this.inFlightActors.delete(billId);
    }

    let lastSuccess = false;
    let loop = this.activeSaveLoops.get(billId);
    if (!loop) {
      let createdLoop: Promise<void> | null = null;
      createdLoop = (async () => {
        try {
          while (this.pendingSavePayloads.has(billId)) {
            const entry = this.pendingSavePayloads.get(billId)!;
            this.pendingSavePayloads.delete(billId);
            lastSuccess = await this.performSaveBillToCloud(
              entry.bill,
              entry.actorParticipantId,
              entry.gen
            );
          }
        } finally {
          if (createdLoop && this.activeSaveLoops.get(billId) === createdLoop) {
            this.activeSaveLoops.delete(billId);
          }
        }
      })();
      this.activeSaveLoops.set(billId, createdLoop);
      loop = createdLoop;
    }
    await loop;
    return lastSuccess;
  }

  /**
   * Waits for all in-flight bill save loops to drain before pulling from cloud.
   */
  public async waitForPendingSaves(): Promise<void> {
    const active = Array.from(this.activeSaveLoops.values());
    if (active.length > 0) {
      await Promise.allSettled(active);
    }
  }

  /**
   * Persists a serialized bill session snapshot, merging with any prior guest joins/claims
   * already stored in Supabase and verifying read-back so concurrent writes converge.
   */
  private async performSaveBillToCloud(
    bill: BillSession,
    actorParticipantId?: string,
    saveGen?: number
  ): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (!supabase || !bill || !bill.id || !(await this.canAccessBillsRest(true))) {
      if (bill?.id) this.inFlightActors.delete(bill.id);
      if (supabase && bill?.id) {
        console.warn('[BillSync] Skipped saveBillToCloud for bill (no active session):', bill.id);
        this.updateSyncStatus(null, 'No active Supabase session');
      }
      return false;
    }

    // Guard upward syncs: resolve active auth user; route unauthenticated or non-owner
    // guest claims through the validated `guest-bill-sync` Edge Function.
    let activeAuthUserId: string | undefined;
    let activeAuthEmail: string | undefined;
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        console.warn('[BillSync] getSession error during saveBillToCloud:', sessionErr.message);
      }
      activeAuthUserId = sessionData?.session?.user?.id;
      activeAuthEmail = sessionData?.session?.user?.email?.trim().toLowerCase();
    } catch (err) {
      console.warn('[BillSync] Session check failed during saveBillToCloud:', err);
    }

    // An email match or a joined seat allows participation, never an owner write.
    const resolvedOrganizerId = payoutOrganizerId(bill);
    const isOwner = resolvedOrganizerId && resolvedOrganizerId === activeAuthUserId;

    if (!isOwner) {
      const joined = activeAuthUserId && isBillOwnedByUser(bill, activeAuthUserId, activeAuthEmail);
      if (this.isGuestRouteActive() || actorParticipantId || joined) {
        try {
          const { data: fnData, error: fnErr } = await supabase.functions.invoke('guest-bill-sync', {
            body: {
              action: 'claim_or_update',
              billId: bill.id,
              actorParticipantId,
              bill: {
                ...bill,
                ...organizerPayoutFields({}),
                organizerPayoutUpdatedAt: undefined,
                receiptImageUrl: sanitizeReceiptUrlForPersistence(bill.receiptImageUrl),
              },
            },
          });
          if (fnErr || !fnData?.ok) {
            console.warn(
              '[BillSync] guest-bill-sync claim_or_update failed:',
              fnErr?.message || fnData?.error
            );
            this.updateSyncStatus(null, fnErr?.message || 'Guest sync failed');
            return false;
          }
          const syncedBill = fnData.bill as BillSession | undefined;
          if (
            syncedBill?.id !== bill.id ||
            (resolvedOrganizerId && syncedBill.organizerId !== resolvedOrganizerId)
          ) {
            this.inFlightActors.delete(bill.id);
            return false;
          }
          if (actorParticipantId) {
            this.inFlightActors.delete(bill.id);
          }
          this.notifyListeners(syncedBill);
          if (this.channel && this.isChannelReady) {
            try {
              await this.channel.send({
                type: 'broadcast',
                event: 'bill_updated',
                payload: { bill: syncedBill },
              });
            } catch {}
          }
          this.updateSyncStatus(new Date().toISOString(), null);
          return true;
        } catch (err) {
          console.warn('[BillSync] guest-bill-sync exception:', err);
          this.updateSyncStatus(null, err instanceof Error ? err.message : 'Guest sync failed');
          return false;
        }
      }

      this.inFlightActors.delete(bill.id);
      return false;
    }

    try {
      const { data: initialRows, error: initialSelectError } = await supabase
        .from('bills')
        .select('id, title, organizer_id')
        .ilike('title', `%${bill.id}%`)
        .order('created_at', { ascending: false })
        .limit(1);
      if (initialSelectError) {
        console.warn('[BillSync] Initial select error:', initialSelectError);
        this.updateSyncStatus(null, initialSelectError.message);
        return false;
      }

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
        receiptImageUrl: sanitizeReceiptUrlForPersistence(mergedBill.receiptImageUrl),
      };

      let didWriteCloud = false;
      const maxAttempts = rowId !== null ? 24 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (attempt > 0 && rowId !== null) {
          const jitterMs = 35 + Math.floor(Math.random() * 140);
          await new Promise((resolve) => setTimeout(resolve, jitterMs));
          const { data: freshRows } = await supabase
            .from('bills')
            .select('id, title, organizer_id')
            .eq('id', rowId)
            .limit(1);
          if (freshRows?.[0]?.organizer_id && freshRows[0].organizer_id !== resolvedOrganizerId) {
            return false;
          }
          existingTitle = freshRows && freshRows.length > 0 ? freshRows[0].title : existingTitle;
        }

        mergedBill = bill;
        if (existingTitle) {
          try {
            const parsedExisting = JSON.parse(existingTitle);
            const existingIsDeleted = Boolean(
              parsedExisting?.deletedAt || parsedExisting?.bill?.deletedAt
            );
            if (parsedExisting?.bill && !existingIsDeleted) {
              if (parsedExisting.bill.id !== bill.id || parsedExisting.bill.organizerId !== resolvedOrganizerId) {
                return false;
              }
              mergedBill = this.mergeBillSessions(
                parsedExisting.bill as BillSession,
                bill,
                actorParticipantId
              );
            }
          } catch {
            mergedBill = bill;
          }
        }

        if (payoutOrganizerId(mergedBill) !== resolvedOrganizerId) return false;
        cloudSafeBill = {
          ...mergedBill,
          updatedAt:
            (mergedBill as SyncableBillSession).updatedAt || new Date().toISOString(),
          ...(activeAuthEmail && !(mergedBill as SyncableBillSession).organizerEmail
            ? { organizerEmail: activeAuthEmail }
            : {}),
          receiptImageUrl: sanitizeReceiptUrlForPersistence(mergedBill.receiptImageUrl),
        } as SyncableBillSession;

        const payloadStr = JSON.stringify({ q_id: cloudSafeBill.id, bill: cloudSafeBill });
        const grandTotal =
          cloudSafeBill.taxSummary?.grandTotal || cloudSafeBill.manualTotalAmount || 0;
        const status = cloudSafeBill.status === 'settled' ? 'completed' : 'pending';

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
            if (checkRow && checkRow.length > 0 && checkRow[0].title === existingTitle) {
              console.warn('[BillSync] RLS blocked mutation on bills UPDATE for bill:', bill.id);
              this.updateSyncStatus(null, 'RLS blocked mutation');
              return false;
            }
          }

          if (casError && attempt === maxAttempts - 1) {
            console.warn('[BillSync] CAS update error after retries:', casError);
            this.updateSyncStatus(null, casError.message);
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
            console.warn('[BillSync] Insert bill error:', insertError);
            this.updateSyncStatus(null, insertError.message);
            return false;
          }
          if (inserted && inserted.length > 0) {
            rowId = inserted[0].id;
            didWriteCloud = true;
          } else {
            console.warn('[BillSync] RLS blocked mutation on bills INSERT for bill:', bill.id);
            this.updateSyncStatus(null, 'RLS blocked mutation');
            return false;
          }
          break;
        }
      }

      const grandTotal =
        cloudSafeBill.splitMode === 'even'
          ? (cloudSafeBill.manualTotalAmount ?? cloudSafeBill.taxSummary?.grandTotal ?? 0)
          : (cloudSafeBill.taxSummary?.grandTotal || cloudSafeBill.manualTotalAmount || 0);

      // Recompute participant owed amounts from canonical bill totals so stale splits never persist
      const computedOwedByParticipant = new Map<string, number>();
      if (cloudSafeBill.splitMode === 'even') {
        const allIds = cloudSafeBill.participants.map((pt) => pt.id);
        const included =
          Array.isArray(cloudSafeBill.includedParticipantIds) &&
          cloudSafeBill.includedParticipantIds.length > 0
            ? cloudSafeBill.includedParticipantIds.filter((id) => allIds.includes(id))
            : allIds;
        const count = included.length || 1;
        const totalCents = Math.round(grandTotal * 100);
        const base = Math.floor(totalCents / count);
        const rem = totalCents % count;
        cloudSafeBill.participants.forEach((p) => {
          const idx = included.indexOf(p.id);
          computedOwedByParticipant.set(
            p.id,
            idx === -1 ? 0 : (base + (idx < rem ? 1 : 0)) / 100
          );
        });
      } else {
        const centsMap = new Map<string, number>();
        const claimedSet = new Set<string>();
        cloudSafeBill.participants.forEach((p) => centsMap.set(p.id, 0));
        (cloudSafeBill.items || []).forEach((it) => {
          if (it.isCoperto) return;
          const assignedIds = it.assignedParticipantIds || [];
          const claimedMap = it.claimedQuantities || {};
          const totalClaimed = Object.values(claimedMap).reduce((s, q) => s + (q || 0), 0);
          if (totalClaimed > 0 && totalClaimed <= it.quantity) {
            cloudSafeBill.participants.forEach((p) => {
              const q = claimedMap[p.id] || 0;
              if (q > 0) {
                claimedSet.add(p.id);
                centsMap.set(p.id, (centsMap.get(p.id) || 0) + Math.round(q * it.unitPrice * 100));
              }
            });
          } else if (assignedIds.length > 0) {
            const sorted = [...assignedIds].sort();
            const totalCents = Math.round(it.totalPrice * 100);
            const base = Math.floor(totalCents / sorted.length);
            const rem = totalCents % sorted.length;
            sorted.forEach((pid, idx) => {
              claimedSet.add(pid);
              centsMap.set(pid, (centsMap.get(pid) || 0) + base + (idx < rem ? 1 : 0));
            });
          }
        });
        const copertoItem = (cloudSafeBill.items || []).find((it) => it.isCoperto);
        if (copertoItem && copertoItem.totalPrice > 0 && claimedSet.size > 0) {
          const divisor = Math.max(
            copertoItem.quantity || 1,
            claimedSet.size,
            cloudSafeBill.participants.length
          );
          const totalCents = Math.round(copertoItem.totalPrice * 100);
          const sortedIds = [...cloudSafeBill.participants.map((p) => p.id)].sort();
          const base = Math.floor(totalCents / divisor);
          const rem = totalCents % divisor;
          cloudSafeBill.participants.forEach((p) => {
            if (!claimedSet.has(p.id)) return;
            const idx = sortedIds.indexOf(p.id);
            centsMap.set(p.id, (centsMap.get(p.id) || 0) + base + (idx !== -1 && idx < rem ? 1 : 0));
          });
        }
        cloudSafeBill.participants.forEach((p) => {
          computedOwedByParticipant.set(p.id, Math.round(centsMap.get(p.id) || 0) / 100);
        });
      }

      cloudSafeBill = {
        ...cloudSafeBill,
        participants: cloudSafeBill.participants.map((p) => {
          const freshOwed = computedOwedByParticipant.get(p.id);
          const resolvedFresh = freshOwed !== undefined ? freshOwed : (p.owedAmount ?? 0);
          return {
            ...p,
            owedAmount: resolvedFresh,
          };
        }),
      };

      // Only notify local store & broadcast once this save reflects the latest local mutation
      const isLatestLocalGen =
        saveGen === undefined ||
        (this.localSaveGen.get(bill.id) === saveGen && !this.pendingSavePayloads.has(bill.id));
      if (actorParticipantId) {
        const currentPending = this.inFlightActors.get(bill.id);
        if (
          currentPending?.actorId === actorParticipantId &&
          (currentPending.billSnapshot === bill || isLatestLocalGen)
        ) {
          this.inFlightActors.delete(bill.id);
        }
      }
      if (isLatestLocalGen) {
        this.notifyListeners(mergedBill);
        if (this.channel && this.isChannelReady) {
          try {
            await this.channel.send({
              type: 'broadcast',
              event: 'bill_updated',
              payload: { bill: cloudSafeBill },
            });
          } catch {}
        }
      }

      // 2. Persist Participant Rows in `bill_splits`
      try {
        const removedIds = Object.keys(cloudSafeBill.removedParticipantIds || {});
        if (removedIds.length > 0) {
          const { error: deleteSplitsErr } = await supabase
            .from('bill_splits')
            .delete()
            .eq('bill_id', cloudSafeBill.id)
            .in('participant_id', removedIds);
          if (deleteSplitsErr) {
            console.warn('[BillSync] bill_splits cleanup notice:', deleteSplitsErr.message);
          }
        }

        const splitsRows = cloudSafeBill.participants.map((p) => {
          const splitId =
            p.splitId ||
            `split_${cloudSafeBill.id.replace(/^bill_/, '')}_${p.id.replace(/^part_/, '')}`;
          const isSettled = isParticipantEffectivelySettled(p);
          const freshOwed = computedOwedByParticipant.get(p.id) ?? calculateParticipantShare(cloudSafeBill, p.id).totalDue;
          const resolvedOwedAmount =
            isSettled && p.paidAmount !== undefined && !cloudSafeBill.isManual
              ? p.paidAmount
              : p.owedAmount !== undefined
              ? p.owedAmount
              : freshOwed;

          return {
            id: splitId,
            bill_id: cloudSafeBill.id,
            ...(resolvedOrganizerId ? { organizer_id: resolvedOrganizerId } : {}),
            participant_id: p.id,
            participant_name: p.name,
            owed_amount: resolvedOwedAmount,
            status: isSettled ? 'paid' : 'unpaid',
            payment_method: isSettled ? p.paymentMethod || null : null,
            paid_at: isSettled ? p.paidAt || null : null,
          };
        });

        if (splitsRows.length > 0) {
          const { error: splitsError } = await supabase
            .from('bill_splits')
            .upsert(splitsRows, { onConflict: 'id' });
          if (splitsError) {
            console.warn('[BillSync] bill_splits upsert error:', splitsError);
          }
        }
      } catch (errSplits) {
        console.warn('[BillSync] bill_splits upsert notice:', errSplits);
      }

      // 3. Persist Line Items in `bill_items` if itemized
      if (cloudSafeBill.items && cloudSafeBill.items.length > 0) {
        try {
          const itemsRows = cloudSafeBill.items.map((it) => ({
            id: it.id,
            bill_id: cloudSafeBill.id,
            name: it.name,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            total_price: it.totalPrice,
            is_coperto: Boolean(it.isCoperto),
            assigned_participant_ids: it.assignedParticipantIds || [],
          }));
          const { error: itemsError } = await supabase
            .from('bill_items')
            .upsert(itemsRows, { onConflict: 'id' });
          if (itemsError) {
            console.warn('[BillSync] bill_items upsert error:', itemsError);
          }
        } catch (errItems) {
          console.warn('[BillSync] bill_items upsert notice:', errItems);
        }
      }
      this.updateSyncStatus(new Date().toISOString(), null);
      return didWriteCloud;
    } catch (err) {
      console.warn('[BillSync] saveBillToCloud failed:', err);
      this.updateSyncStatus(null, err instanceof Error ? err.message : 'Save failed');
      return false;
    } finally {
      if (actorParticipantId && bill?.id) {
        const currentPending = this.inFlightActors.get(bill.id);
        if (currentPending?.actorId === actorParticipantId && currentPending.billSnapshot === bill) {
          this.inFlightActors.delete(bill.id);
        }
      }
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
    const supabase = getSupabaseClient();
    if (!supabase || !billId) return false;

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.user?.id) {
        console.warn('[BillSync] deleteBillInCloud skipped: no active Supabase session.');
        this.updateSyncStatus(null, 'No active Supabase session');
        return false;
      }

      const { data: rows, error: selectErr } = await supabase
        .from('bills')
        .select('id, title')
        .ilike('title', `%${billId}%`)
        .limit(5);

      if (selectErr) {
        console.warn('[BillSync] deleteBillInCloud select error:', selectErr.message);
        this.updateSyncStatus(null, selectErr.message);
        return false;
      }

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
        const callerId = userId || sessionData.session.user.id;
        const callerEmail = userEmail || sessionData.session.user.email;
        if (existingBill && !isBillOrganizedByUser(existingBill, callerId, callerEmail)) {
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
          .select('id');

        if (!updErr && updatedRows && updatedRows.length > 0) {
          continue;
        }

        // Fallback to hard DELETE if update returned 0 rows or errored
        const { data: deletedRows, error: delErr } = await supabase
          .from('bills')
          .delete()
          .eq('id', row.id)
          .select('id');

        if (delErr) {
          console.warn('[BillSync] deleteBillInCloud error:', delErr.message);
          this.updateSyncStatus(null, delErr.message);
          return false;
        }
        if (!deletedRows || deletedRows.length === 0) {
          const { data: stillExists } = await supabase
            .from('bills')
            .select('id')
            .eq('id', row.id)
            .limit(1);
          if (stillExists && stillExists.length > 0) {
            console.warn('[BillSync] RLS blocked mutation on bills DELETE/UPDATE for bill:', billId);
            this.updateSyncStatus(null, 'RLS blocked mutation');
            return false;
          }
        }
      }
      this.updateSyncStatus(new Date().toISOString(), null);
      return true;
    } catch (err) {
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
    const supabase = getSupabaseClient();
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
        .ilike('title', `%"q_id":"${manifestId}"%`)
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
   * Matches canonical `userId` and normalized `userEmail` (for legacy rows), never leaking other accounts.
   */
  public async fetchUserCloudSnapshot(
    userId: string,
    userEmail?: string | null
  ): Promise<{
    bills: SyncableBillSession[];
    deletedIds: Set<string>;
    groups: BillGroup[];
    hasGroupsManifest: boolean;
    deletedGroupIds: Record<string, number>;
    error?: string;
  }> {
    const supabase = getSupabaseClient();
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

      const normEmail = userEmail?.trim().toLowerCase();
      const orFilters = [`title.ilike.%${userId}%`];
      if (normEmail) {
        orFilters.push(`title.ilike.%${normEmail}%`);
      }

      const { data, error } = await supabase
        .from('bills')
        .select('title, created_at')
        .or(orFilters.join(','))
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) {
        console.warn('[BillSync] fetchUserCloudSnapshot query error:', error.message);
        this.updateSyncStatus(null, error.message);
        return { ...empty, error: error.message };
      }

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
          const isDeleted = Boolean(parsed?.deletedAt || bill?.deletedAt);
          if (isDeleted) {
            const delId = parsed?.q_id || bill?.id;
            if (delId && (!bill || isBillOwnedByUser(bill, userId, normEmail))) {
              deletedIds.add(delId);
            }
            continue;
          }

          if (bill && bill.id && isBillOwnedByUser(bill, userId, normEmail)) {
            bill.receiptImageUrl = sanitizeReceiptUrlForPersistence(bill.receiptImageUrl);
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

      const activeBills = Array.from(billMap.values()).filter((b) => !deletedIds.has(b.id));
      const activeGroups = latestGroups.filter((g) => !mergedDeletedGroupIds[g.id]);
      this.updateSyncStatus(new Date().toISOString(), null);
      return {
        bills: activeBills,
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
  public async fetchBillFromCloud(
    billId: string,
    options?: { includeDeleted?: boolean }
  ): Promise<BillSession | null> {
    const supabase = getSupabaseClient();
    if (!supabase || !billId || !(await this.canAccessBillsRest(true))) return null;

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
            .select('title')
            .ilike('title', `%${billId}%`)
            .order('created_at', { ascending: false })
            .limit(1);

          if (!error && data && data.length > 0) {
            const parsed = JSON.parse(data[0].title);
            if (parsed?.bill) {
              const bill = parsed.bill as SyncableBillSession;
              const deletedAt = parsed.deletedAt || bill.deletedAt;
              if (deletedAt) {
                if (!includeDeleted) return null;
                bill.deletedAt = deletedAt;
              }
              bill.receiptImageUrl = sanitizeReceiptUrlForPersistence(bill.receiptImageUrl);
              return bill;
            }
          }
        }

        // Guest / non-owner fallback via narrow server-validated Edge Function
        const { data: fnData, error: fnErr } = await supabase.functions.invoke('guest-bill-sync', {
          body: { action: 'fetch_bill', billId },
        });
        if (!fnErr && fnData?.bill) {
          const bill = fnData.bill as SyncableBillSession;
          if (bill.deletedAt && !includeDeleted) return null;
          bill.receiptImageUrl = sanitizeReceiptUrlForPersistence(bill.receiptImageUrl);
          return bill;
        }
        return null;
      } catch {
        return null;
      } finally {
        this.inFlightFetches.delete(cacheKey);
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
    fallbackBill?: BillSession | null
  ): Promise<BillSession | null> {
    const supabase = getSupabaseClient();
    if (!billId) return null;
    if (!supabase || !(await this.canAccessBillsRest(true))) {
      return fallbackBill ? clearRejoinRemovalFlags(fallbackBill) : null;
    }

    try {
      const { data: rows, error } = await supabase
        .from('bills')
        .select('id, title')
        .ilike('title', `%${billId}%`)
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) {
        console.warn('[BillSync] restoreDeletedBillInCloud select error:', error.message);
        return fallbackBill ? clearRejoinRemovalFlags(fallbackBill) : null;
      }

      if (!rows || rows.length === 0) {
        if (!fallbackBill) return null;
        const cleanFallback: SyncableBillSession = {
          ...clearRejoinRemovalFlags(fallbackBill),
          updatedAt: new Date().toISOString(),
        };
        await this.saveBillToCloud(cleanFallback);
        return cleanFallback;
      }

      const row = rows[0];
      const parsed = JSON.parse(row.title);
      const rawBill = (parsed?.bill || null) as SyncableBillSession | null;
      const isDeleted = Boolean(parsed?.deletedAt || rawBill?.deletedAt);
      const hasFullSnapshot = Boolean(
        rawBill &&
          (rawBill.restaurantName ||
            rawBill.title ||
            (Array.isArray(rawBill.items) && rawBill.items.length > 0) ||
            (Array.isArray(rawBill.participants) && rawBill.participants.length > 0))
      );

      const baseBill: SyncableBillSession | null = hasFullSnapshot
        ? rawBill
        : fallbackBill
        ? (fallbackBill as SyncableBillSession)
        : rawBill;
      if (!baseBill) return null;

      const normEmail = userEmail?.trim().toLowerCase();
      const rejoiningIds = (baseBill.participants || [])
        .filter(
          (p) =>
            (userId && (p.id === userId || p.userId === userId)) ||
            (normEmail && p.email?.trim().toLowerCase() === normEmail)
        )
        .map((p) => p.id);
      if (userId) rejoiningIds.push(userId);

      const restoredBill: SyncableBillSession = {
        ...clearRejoinRemovalFlags(baseBill, rejoiningIds),
        id: billId,
        receiptImageUrl: sanitizeReceiptUrlForPersistence(baseBill.receiptImageUrl),
        updatedAt: new Date().toISOString(),
      };

      if (isDeleted) {
        const payloadStr = JSON.stringify({ q_id: billId, bill: restoredBill });
        const grandTotal =
          restoredBill.taxSummary?.grandTotal || restoredBill.manualTotalAmount || 0;
        const status = restoredBill.status === 'settled' ? 'completed' : 'pending';
        this.recordWrittenPayload(billId, payloadStr);
        const { error: updErr } = await supabase
          .from('bills')
          .update({
            title: payloadStr,
            total_amount: grandTotal,
            status,
            currency: restoredBill.currency || 'EUR',
          })
          .eq('id', row.id);
        if (updErr) {
          console.warn('[BillSync] restoreDeletedBillInCloud update error:', updErr.message);
        }
      }

      return restoredBill;
    } catch (err) {
      console.warn('[BillSync] restoreDeletedBillInCloud failed:', err);
      return fallbackBill ? clearRejoinRemovalFlags(fallbackBill) : null;
    }
  }

  /**
   * Fetches a bill associated with a specific participant split ID
   */
  public async fetchBillBySplitId(
    splitId: string
  ): Promise<{ bill: BillSession | null; participantId: string | null }> {
    const supabase = getSupabaseClient();
    if (!supabase || !splitId || !(await this.canAccessBillsRest(true))) {
      return { bill: null, participantId: null };
    }

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user?.id) {
        const { data, error } = await supabase
          .from('bill_splits')
          .select('bill_id, participant_id')
          .eq('id', splitId)
          .limit(1);

        if (!error && data && data.length > 0) {
          const bill = await this.fetchBillFromCloud(data[0].bill_id);
          return { bill, participantId: data[0].participant_id };
        }
      }

      const { data: fnData, error: fnErr } = await supabase.functions.invoke('guest-bill-sync', {
        body: { action: 'fetch_bill_by_split', splitId },
      });
      if (!fnErr && fnData?.bill) {
        return {
          bill: fnData.bill as BillSession,
          participantId: (fnData.participantId as string) || null,
        };
      }
    } catch (err) {
      console.warn('[BillSync] fetchBillBySplitId notice:', err);
    }

    return { bill: null, participantId: null };
  }

  /**
   * Updates a split status to 'paid' in Supabase `bill_splits` table
   * (The canonical `bills` row is already merged and broadcast by `markParticipantPaid`).
   */
  public async markSplitPaidInCloud(
    billId: string,
    participantId: string,
    splitId: string,
    paidAmount: number,
    paymentMethod: string
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const paidAt = new Date().toISOString();

    if (supabase && (await this.canAccessBillsRest(true))) {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const hasSession = Boolean(sessionData?.session?.user?.id);
        if (hasSession) {
          const { data: updated, error } = await supabase
            .from('bill_splits')
            .update({
              status: 'paid',
              owed_amount: paidAmount,
              payment_method: paymentMethod,
              paid_at: paidAt,
            })
            .or(`id.eq.${splitId},and(bill_id.eq.${billId},participant_id.eq.${participantId})`)
            .select('id');
          if (!error && updated && updated.length > 0) {
            return;
          }
        }

        await supabase.functions.invoke('guest-bill-sync', {
          body: {
            action: 'mark_split_paid',
            billId,
            participantId,
            splitId,
            paidAmount,
            paymentMethod,
          },
        });
      } catch (err) {
        console.warn('[BillSync] markSplitPaidInCloud table update notice:', err);
      }
    }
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
    const supabase = getSupabaseClient();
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
    const supabase = getSupabaseClient();
    this.listeners.add(listener);
    if (!this.channel) {
      this.initRealtimeChannel();
    }
    const channel = this.channel;

    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && (this.channel || channel)) {
        const activeChannel = this.channel || channel;
        this.channel = null;
        this.isChannelReady = false;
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
