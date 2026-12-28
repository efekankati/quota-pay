import { remoteReceiptUrl } from '../utils/receiptUrl';
import { pendingReceiptId } from '../services/storage/receiptFiles';
import { discardReceipt, uploadPendingReceipt } from '../services/sync/ReceiptImageUploadService';
import { guestSession } from '../services/storage/guestSession';
import { create } from 'zustand';
import { Platform } from 'react-native';
import { persist } from 'zustand/middleware';
import {
  BillDiscount,
  BillGroup,
  BillSession,
  CurrencyBalanceSummary,
  LineItem,
  Participant,
  ReceiptCategory,
  TotalBalancesResult,
  UserShareBreakdown,
} from '../types/bill';
import {
  detectReceiptCategory,
  isDiscountLineCandidate,
  isExplicitCoverOrServiceFee,
  normalizeReceiptCategory,
  normalizeReceiptItemsAndDiscounts,
} from '../utils/receiptEngine';
import { PaymentHandles } from '../types/user';
import {
  BillSyncService,
  SyncableBillSession,
  isLiveInvitation,
  isBillOrganizedByUser,
  isBillOwnedByUser,
} from '../services/sync/BillSyncService';
import {
  applySettlementInvalidation,
  calculateBillAllocation,
  calculateParticipantShare,
  getEffectiveBillDiscountTotal,
  isBillHost,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
  recalculateBillTotalsFromItems, sameReceiptRows, allocationFees,
} from '../utils/settlementIntegrity';
import { useAuthStore } from './useAuthStore';
import { generateBillId } from '../utils/billId';
import {
  base64ToBlobUrl,
  revokeBlobUrl,
  sanitizeReceiptUrlForPersistence,
} from '../utils/imageMemoryManager';
import {
  setPersistentItemSync,
  getPersistentItemSync,
  readPersistentPrimarySync,
  getUserScopedStorageKey,
  removePersistentItemSync,
  setActiveStorageUserId,
} from '../services/storage/persistentStorage';
import { clearGuestBillStorage } from '../services/storage/guestSession';
import {
  CACHE_MIGRATION_BASE_KEY,
  cleanupRetiredManualDraft,
  clearDeferredRetirementIds,
  getCacheMigrationStorageKey,
  getCachedRetiredBillIds,
  loadCacheMigrationState,
  markCacheMigrationCompleted,
  markCacheMigrationInProgress,
  recordAuthoritativeRetiredIds,
  recordDeferredRetirementId,
} from '../services/storage/cacheMigration';
import { loadManualBillDraft } from '../services/storage/manualBillDraft';
import { convertBillAmounts } from '../services/currency/ExchangeRateService';
import { organizerPayoutFields, payoutOrganizerId } from '../services/payment/organizerPayout';
import { normalizeCurrencyCode, SUPPORTED_CURRENCIES } from '../utils/currencyDetection';
import {
  formatRawDecimal,
  fromScaledMinorUnits,
  getCurrencyDecimals,
  isSupportedCurrencyCode,
  isExactPaymentAmount,
  roundToCurrency,
  toScaledMinorUnits,
} from '../utils/formatCurrency';

/**
 * Pure helper that deterministically recomputes all derived manual bill values:
 * - grandTotal, subtotal, totalVat, copertoTotal, copertoPerPerson
 * - synthetic placeholder line item synced in even mode
 * - cent-exact owedAmount for every participant
 * - organizer paidAmount refreshed on manual bills (never leaving stale creation-time shares)
 * - bill status downgraded from 'settled' if new total exceeds total paid
 */
export function recomputeManualBillDerivedState(bill: BillSession): BillSession {
  const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
  const decimals = getCurrencyDecimals(currency);
  const splitMode = bill.splitMode || 'even';
  const participants = Array.isArray(bill.participants) ? bill.participants : [];
  const allParticipantIds = participants.map((p) => p.id);
  const includedIds =
    Array.isArray(bill.includedParticipantIds)
      ? bill.includedParticipantIds.filter((id) => allParticipantIds.includes(id))
      : allParticipantIds;

  let nextItems = Array.isArray(bill.items) ? bill.items.map((it) => ({ ...it })) : [];
  const billDiscountMinor = Math.max(
    0,
    toScaledMinorUnits(getEffectiveBillDiscountTotal(bill), currency)
  );
  const billDiscountTotal = fromScaledMinorUnits(billDiscountMinor, currency);
  const serviceMinor = allocationFees(bill, currency);
  const serviceCharge = fromScaledMinorUnits(
    Math.max(0, toScaledMinorUnits(bill.taxSummary?.serviceCharge || 0, currency)),
    currency
  );
  let grandTotalMinor = 0;
  let copertoTotalMinor = 0;
  let copertoPerPerson = bill.copertoPerPerson || 0;

  if (splitMode === 'even') {
    const rawTotal =
      bill.manualTotalAmount !== undefined && Number.isFinite(bill.manualTotalAmount)
        ? bill.manualTotalAmount
        : bill.taxSummary?.grandTotal || 0;
    grandTotalMinor = Math.max(0, toScaledMinorUnits(rawTotal, currency));
    const grandTotal = fromScaledMinorUnits(grandTotalMinor, currency);

    // Keep any single synthetic manual placeholder item synced so stale amounts never survive
    if (
      nextItems.length === 1 &&
      !nextItems[0].isCoperto &&
      (nextItems[0].name.startsWith('Conto') || bill.isManual)
    ) {
      nextItems = [
        {
          ...nextItems[0],
          quantity: 1,
          unitPrice: grandTotal,
          totalPrice: grandTotal,
          rawText: `1 ${nextItems[0].name} ${formatRawDecimal(grandTotal, decimals)}`,
          assignedParticipantIds: includedIds,
          claimedQuantities: {},
        },
      ];
    }
    copertoTotalMinor = 0;
    copertoPerPerson = 0;
  } else {
    let itemsSumMinor = 0;
    let copertoQty = 0;
    nextItems.forEach((it) => {
      const m = Math.max(0, toScaledMinorUnits(it.totalPrice || 0, currency));
      itemsSumMinor += m;
      if (it.isCoperto) {
        copertoTotalMinor += m;
        copertoQty += Math.max(1, Math.round(Number(it.quantity) || 1));
      }
    });
    grandTotalMinor = Math.max(0, itemsSumMinor + serviceMinor - billDiscountMinor);
    const coversCount =
      copertoQty > 0 ? Math.max(copertoQty, participants.length) : Math.max(participants.length, 1);
    copertoPerPerson =
      copertoTotalMinor > 0
        ? roundToCurrency(fromScaledMinorUnits(copertoTotalMinor, currency) / coversCount, currency)
        : 0;
  }

  const grandTotal = fromScaledMinorUnits(grandTotalMinor, currency);
  const copertoTotal = fromScaledMinorUnits(copertoTotalMinor, currency);
  const preserveVerifiedVat =
    bill.taxSummary?.taxPrinted === true &&
    grandTotal === bill.taxSummary.grandTotal &&
    Number.isFinite(bill.taxSummary.totalVat) &&
    bill.taxSummary.totalVat >= 0 &&
    bill.taxSummary.totalVat <= grandTotal;
  const totalVat = preserveVerifiedVat ? roundToCurrency(bill.taxSummary.totalVat, currency) : 0;
  const subtotal = fromScaledMinorUnits(
    Math.max(0, grandTotalMinor - toScaledMinorUnits(totalVat, currency)),
    currency
  );

  const draftForShares: BillSession = {
    ...bill,
    currency,
    items: nextItems,
    participants,
    includedParticipantIds: includedIds,
    manualTotalAmount: splitMode === 'even' ? grandTotal : bill.manualTotalAmount,
    copertoPerPerson,
    taxSummary: {
      ...bill.taxSummary,
      copertoTotal,
      serviceCharge,
      discount: billDiscountTotal,
      grandTotal,
      subtotal,
      totalVat,
      taxPrinted: preserveVerifiedVat,
      ...(preserveVerifiedVat ? {} : { includedTax: undefined, additionalTax: undefined, vatBreakdown: undefined }),
    },
  };

  const allocation = calculateBillAllocation(draftForShares);

  const nextParticipants: Participant[] = participants.map((p) => {
    const isOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
    const freshOwed = allocation.byParticipantId[p.id]?.totalDue ?? 0;

    return {
      ...p,
      owedAmount: freshOwed,
      // Refresh organizer auto-covered allocation on manual bills so creation-time shares never stay stale
      ...(isOrg && bill.isManual && p.autoCovered && p.status === 'paid'
        ? { paidAmount: freshOwed, paidCurrency: currency }
        : {}),
    };
  });

  const finalAllocation = calculateBillAllocation({
    ...draftForShares,
    participants: nextParticipants,
  });
  const nextStatus = finalAllocation.isFullySettled
    ? ('settled' as const)
    : bill.status === 'settled'
    ? ('collecting' as const)
    : bill.status;

  return {
    ...draftForShares,
    participants: nextParticipants,
    status: nextStatus,
  };
}

export const BILL_STORAGE_BASE_KEY = 'quota_bills_v2';

interface PendingWrite {
  uploadedReceipt?: string;
  receiptOnly?: boolean;
  retirementDeferred?: boolean;
  writeId?: string;
  actor?: string;
  create?: boolean;
  revision: number;
}

let scope = 0;
let readSequence = 0;
let invitationSequence = 0;

// The cloud intentionally omits an unuploaded preview. A newer host replacement wins.
function withPreview(local: BillSession | undefined, incoming: BillSession, ack = false): BillSession {
  if (!local?.receiptImageUrl || local.viewer || incoming.viewer ||
      local.organizerId !== incoming.organizerId) return incoming;
  if ((local.syncRevision ?? 0) > (incoming.syncRevision ?? 0)) {
    return { ...incoming, receiptImageUrl: local.receiptImageUrl, receiptImageWidth: local.receiptImageWidth,
      receiptImageHeight: local.receiptImageHeight, receiptImageAspectRatio: local.receiptImageAspectRatio };
  }
  if (incoming.receiptImageUrl ||
      (!ack && (incoming.hostRevision ?? 0) > (local.hostRevision ?? 0))) return incoming;
  if (!/^(file|blob|content|assets-library|ph):/i.test(local.receiptImageUrl)) return incoming;
  return { ...incoming, receiptImageUrl: local.receiptImageUrl };
}

// A picker may reuse a source URI before the asynchronous copy completes.
const staging = new Map<string, symbol>();

async function syncReceipt(id: string, uri: string | undefined, base64?: string) {
  const epoch = scope;
  const get = useBillStore.getState;
  const owner = get().ownerUserId;
  if (!owner) return;
  const token = base64 ? Symbol() : undefined;
  if (token) staging.set(id, token);
  const current = () => {
    const state = get();
    const bill = state.bills.find(b => b.id === id);
    if (token && staging.get(id) !== token) return false;
    return epoch === scope && state.ownerUserId === owner && useAuthStore.getState().user?.id === owner &&
      !!bill && isBillOrganizedByUser(bill, owner) && bill.receiptImageUrl === uri &&
      !state.deletedBillIds[id] && !state.retiredBillIds[id] && !state.pendingDeleteIds.includes(id) &&
      !state.pendingWrites[id]?.uploadedReceipt && !state.pendingWrites[id]?.retirementDeferred &&
      !loadCacheMigrationState(owner).deferredRetirementIds?.includes(id);
  };
  const url = await uploadPendingReceipt(owner, id, uri, base64, current, durableUri => {
    uri = durableUri;
    useBillStore.setState(state => ({
      bills: state.bills.map(b => b.id === id ? { ...b, receiptImageUrl: uri } : b),
    }));
  });
  const valid = current();
  if (token && staging.get(id) === token) staging.delete(id);
  if (!valid || !url || !remoteReceiptUrl(url)) return;
  // Keep the preview until the parent and its children are acknowledged. The outbox
  // carries the URL across restarts without another Storage upload.
  const bill = get().bills.find(b => b.id === id)!;
  await get().enqueueBillSave(bill, undefined, false, { uploadedReceipt: url, receiptOnly: true });
}

function withoutWrite(state: BillStoreState, id: string) {
  const pendingWrites = { ...state.pendingWrites };
  delete pendingWrites[id];
  return { pendingWrites, pendingUpsertIds: state.pendingUpsertIds.filter(key => key !== id) };
}

const guestReportKey = (id: string) => `quota_guest_report_${id}`;

const attempts = new WeakMap<PendingWrite, Promise<boolean>>();
function sendWrite(get: () => BillStoreState, id: string, recoveryCurrent?: () => boolean): Promise<boolean> {
  const write = get().pendingWrites[id];
  if (!write) return Promise.resolve(false);
  if (write.retirementDeferred && !recoveryCurrent) return Promise.resolve(false);
  const existing = attempts.get(write);
  if (existing) return existing;
  const task = submitWrite(get, id, recoveryCurrent).finally(() => attempts.delete(write));
  attempts.set(write, task);
  return task;
}

async function submitWrite(get: () => BillStoreState, id: string, recoveryCurrent?: () => boolean): Promise<boolean> {
  const { ownerUserId, pendingWrites, bills, pendingDeleteIds, deletedBillIds } = get();
  const write = pendingWrites[id];
  const bill = bills.find(b => b.id === id);
  const epoch = scope;
  if (!write || !bill || pendingDeleteIds.includes(id) || deletedBillIds[id]) return false;
  const currentAccount = () => epoch === scope && get().ownerUserId === ownerUserId &&
    (!ownerUserId || useAuthStore.getState().user?.id === ownerUserId) && (!recoveryCurrent || recoveryCurrent());
  const current = () => currentAccount() && get().pendingWrites[id] === write;
  if (!current()) return false;
  const seat = bill.participants.find(p => p.id === write.actor);
  const report = seat?.status === 'pending_confirmation';
  if (!ownerUserId && report) {
    // Anonymous clients retain only the intent. Reload requires a verified live link.
    guestSession.set(guestReportKey(id), JSON.stringify({
      actor: seat.id, membershipId: seat.membershipId, amount: seat.paidAmount, method: seat.paymentMethodUsed || seat.paymentMethod,
      currency: bill.currency, structuralUpdatedAt: bill.structuralUpdatedAt,
    }));
  }
  let rejected = 0;
  let retired = false;
  let deferred = false;
  let accepted: BillSession | undefined;
  const committed = (ack: BillSession) => {
    if (!currentAccount() || !get().pendingWrites[id]) return;
    // Carry only the ordering metadata into a newer local edit. Its contents
    // must still rebase against any intervening changes from other clients.
    useBillStore.setState(state => ({
      bills: state.bills.map(b => b.id !== id ? b : {
        ...b, hostRevision: ack.hostRevision,
        participants: b.participants.map(p => p.id === ack.viewer?.participantId
          ? { ...p, claimRevision: ack.participants.find(a => a.id === p.id)?.claimRevision }
          : p),
      }),
    }));
  };
  const ok = await BillSyncService.saveBillToCloud(bill, write.actor, {
    writeId: write.writeId,
    receiptOnly: write.receiptOnly,
    prepare: () => {
      const latest = current() ? get().bills.find(b => b.id === id) : undefined;
      return latest && write.uploadedReceipt ? { ...latest, receiptImageUrl: write.uploadedReceipt } : latest;
    },
    onCommitted: committed,
    onAccepted: ack => {
      if (ack.viewer) committed(ack);
      accepted = ack;
    },
    account: ownerUserId, create: write.create && bill.organizerId === ownerUserId,
    onRetired: (retiredId, generation) => {
      if (!current()) return;
      retired = true;
      get().applyAuthoritativeRetirement([retiredId], { generation });
    },
    onRetirementDeferred: deferredId => {
      if (!current()) return;
      deferred = true;
      const saved = ownerUserId && recordDeferredRetirementId(ownerUserId, deferredId);
      // A failed handoff must retain the original revision and idempotency key.
      useBillStore.setState(state => ({
        ...(saved ? withoutWrite(state, deferredId) : {
          pendingWrites: { ...state.pendingWrites, [id]: { ...write, retirementDeferred: true } },
        }),
        syncConflicts: { ...state.syncConflicts, [deferredId]: true },
      }));
    },
    onRejected: status => { rejected = status; },
  }).catch(() => false);
  if (retired || deferred) return false;
  if (!current()) return false;
  if (ownerUserId && (recoveryCurrent || loadCacheMigrationState(ownerUserId).deferredRetirementIds?.includes(id))) {
    // A generic rejection cannot establish retirement. Keep the local revision intact.
    if (!ok || rejected) return false;
    if (!clearDeferredRetirementIds(ownerUserId, [id])) return false;
  }
  if (ok || rejected) {
    if (!ownerUserId && report) guestSession.remove(guestReportKey(id));
    if (rejected) {
      const fresh = rejected === 403 || rejected === 404 ? null :
        await BillSyncService.fetchBillFromCloud(id).catch(() => null);
      if (!current()) return false;
      useBillStore.setState({
        ...withoutWrite(get(), id),
        activeBillId: !fresh && get().activeBillId === id ? null : get().activeBillId,
        syncConflicts: { ...get().syncConflicts, [id]: true },
        bills: fresh ? get().bills.map(b => b.id === id ? fresh : b) : get().bills.filter(b => b.id !== id),
      });
    } else {
      const snapshot = accepted;
      useBillStore.setState(state => ({
        ...withoutWrite(state, id),
        syncConflicts: { ...state.syncConflicts, [id]: false },
        bills: snapshot ? state.bills.map(b => b.id === id &&
          (snapshot.syncRevision ?? 0) >= (b.syncRevision ?? 0) ? withPreview(b, snapshot, true) : b) : state.bills,
      }));
    }
  }
  return ok;
}

interface BillStoreState {
  syncConflicts: Record<string, boolean>;
  pendingWrites: Record<string, PendingWrite>;
  bills: BillSession[];
  groups: BillGroup[];
  activeBillId: string | null;
  ownerUserId: string | null;
  pendingUpsertIds: string[];
  pendingDeleteIds: string[];
  deletedBillIds: Record<string, number>;
  retiredBillIds: Record<string, number>;
  deletedGroupIds: Record<string, number>;
  pendingGroupSync: boolean;

  // Actions
  setActiveBill: (billId: string) => void;
  createBill: (
    title: string,
    restaurantName: string,
    organizer: Participant,
    options?: {
      currency?: string;
      receiptCategory?: ReceiptCategory;
      initialParticipants?: string[];
      initialAmount?: number;
      initialItems?: LineItem[];
      billDiscounts?: BillDiscount[];
      discountTotal?: number;
      receiptDate?: string;
      taxPrinted?: boolean;
      vatBreakdown?: import('../types/bill').VatBreakdownEntry[];
      scan?: import('../utils/receiptReconciliation').Reconciliation;
      copertoTotal?: number;
      grandTotal?: number;
    }
  ) => string;
  addParticipant: (
    billId: string,
    participantData: Omit<Participant, 'id' | 'status'> & {
      userId?: string;
      email?: string;
    }
  ) => string;
  claimParticipantSlot: (
    billId: string,
    participantId: string,
    identity: {
      userId: string;
      email?: string;
      name?: string;
      avatarUrl?: string;
    }
  ) => { ok: boolean; reason?: 'not_found' | 'already_claimed'; participantId?: string };
  removeParticipant: (billId: string, participantId: string) => void;
  leaveTable: (billId: string, participantId: string) => Promise<void>;
  clearBillDeletionTombstone: (billId: string) => void;
  rejoinBill: (
    billId: string,
    options?: { verifiedBill?: BillSession; host?: boolean; current?: () => boolean; participantId?: string | null; splitId?: string }
  ) => Promise<BillSession | null>;
  setItems: (
    billId: string,
    items: LineItem[],
    copertoTotal: number,
    grandTotal: number,
    extra?: {
      receiptCategory?: ReceiptCategory;
      billDiscounts?: BillDiscount[];
      discountTotal?: number;
      receiptDate?: string;
      taxPrinted?: boolean;
      vatBreakdown?: import('../types/bill').VatBreakdownEntry[];
      scan?: import('../utils/receiptReconciliation').Reconciliation;
    }
  ) => void;
  setReceiptCategory: (billId: string, category: ReceiptCategory) => void;
  addItemToBill: (
    billId: string,
    item: {
      name: string;
      quantity: number;
      unitPrice: number;
      totalPrice?: number;
      isCoperto?: boolean;
      assignedParticipantIds?: string[];
    }
  ) => void;
  updateLineItem: (
    billId: string,
    itemId: string,
    updates: { name?: string; quantity?: number; unitPrice?: number; totalPrice?: number }
  ) => void;
  deleteLineItem: (billId: string, itemId: string) => void;
  restoreLineItem: (billId: string, item: LineItem, index?: number) => void;
  toggleItemAssignment: (billId: string, itemId: string, participantId: string) => void;
  setItemClaimedQuantity: (
    billId: string,
    itemId: string,
    participantId: string,
    quantity: number
  ) => void;
  setTipPercentage: (billId: string, tipPercentage: number) => void;
  setTipCustomAmount: (billId: string, amount: number) => void;
  setTip: (billId: string, tipPercentage: number, tipCustomAmount?: number) => void;
  markParticipantPaid: (
    billId: string,
    participantId: string,
    method: NonNullable<Participant['paymentMethod']>,
    amount: number
  ) => void;
  markParticipantPendingConfirmation: (
    billId: string,
    participantId: string,
    methodUsed: NonNullable<Participant['paymentMethod']>,
    amount: number
  ) => Promise<boolean>;
  retryBill: (id: string) => Promise<boolean>;
  confirmParticipantPaid: (
    billId: string,
    participantId: string,
    amount?: number
  ) => void;
  getBillShareBreakdown: (billId: string, participantId: string) => UserShareBreakdown;
  deleteBill: (billId: string) => void;
  updateBillMetadata: (
    billId: string,
    data: {
      restaurantName?: string;
      title?: string;
      receiptCategory?: ReceiptCategory;
      receiptDate?: string;
      receiptImageUrl?: string;
      receiptImageWidth?: number;
      receiptImageHeight?: number;
      receiptImageAspectRatio?: number;
      notes?: string;
      currency?: string;
      manualTotalAmount?: number;
      splitMode?: 'even' | 'by_item';
      isManual?: boolean;
    },
    receiptBase64?: string
  ) => void;
  setSplitMode: (billId: string, splitMode: 'even' | 'by_item') => void;
  setManualTotalAmount: (billId: string, amount: number) => void;
  regenerateManualBill: (
    billId: string,
    updates: {
      title?: string;
      restaurantName?: string;
      currency?: string;
      splitMode?: 'even' | 'by_item';
      manualTotalAmount?: number;
      includedParticipantIds?: string[];
      participants?: Participant[];
      items?: LineItem[];
      tipPercentage?: number;
      tipCustomAmount?: number;
    }
  ) => BillSession | null;
  setIncludedParticipants: (billId: string, participantIds: string[]) => void;
  toggleIncludedParticipant: (billId: string, participantId: string) => void;
  selectAllParticipantsForSplit: (billId: string) => void;
  renameParticipant: (billId: string, participantId: string, newName: string) => void;
  setBillCurrency: (billId: string, currency: string) => void;
  convertBillCurrency: (billId: string, targetCurrency: string, rate: number, from: string) => boolean;
  assignAllParticipantsToItem: (billId: string, itemId: string) => void;
  clearItemAssignments: (billId: string, itemId: string) => void;
  getActiveBill: () => BillSession | null;
  getTotalBalances: () => TotalBalancesResult;
  retireInvitation: (id: string) => void;
  applyAuthoritativeRetirement: (
    billIds: string[],
    options?: { generation?: string | null }
  ) => boolean;
  receiveInvitation: (bill: BillSession) => void;
  upsertBill: (bill: BillSession) => void;
  createGroup: (name: string, emoji?: string) => string;
  renameGroup: (groupId: string, newName: string) => void;
  deleteGroup: (groupId: string) => Promise<{ success: boolean; queued?: boolean; error?: string }>;
  assignBillToGroup: (billId: string, groupId?: string) => void;
  syncOrganizerBankDetails: (
    iban: string,
    bankName: string,
    accountHolder: string,
    paymentHandles?: PaymentHandles
  ) => void;
  resetStore: () => void;
  hydrateForUser: (userId: string | null) => Promise<void>;
  syncFromCloud: () => Promise<void>;
  enqueueBillSave: (bill: BillSession, actorParticipantId?: string, create?: boolean, receipt?: Pick<PendingWrite, 'uploadedReceipt' | 'receiptOnly'>) => Promise<boolean>;
}

// Clean initial dining sessions: start fresh for genuine user receipts
const INITIAL_BILLS: BillSession[] = [];

export const useBillStore = create<BillStoreState>()(
  persist<BillStoreState, [], [], Partial<BillStoreState>>(
    (set, get) => ({
      bills: INITIAL_BILLS,
      groups: [],
      activeBillId: null,
      ownerUserId: null,
      syncConflicts: {},
      pendingWrites: {},
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
      retiredBillIds: {},
      deletedGroupIds: {},
      pendingGroupSync: false,

  retryBill: id => sendWrite(get, id),

  enqueueBillSave: (bill, actorParticipantId, create = false, receipt) => {
    const state = get();
    if (!bill?.id || !state.bills.includes(bill) || (bill as SyncableBillSession).deletedAt ||
        state.deletedBillIds[bill.id] || state.retiredBillIds[bill.id] || state.pendingDeleteIds.includes(bill.id)) return Promise.resolve(false);
    const owner = state.ownerUserId;
    const user = useAuthStore.getState().user;
    if (owner && user?.id !== owner) return Promise.resolve(false);
    const previous = state.pendingWrites[bill.id];
    const actor = actorParticipantId ?? previous?.actor;
    if (bill.viewer && (bill.viewer.account !== owner || !actor || bill.viewer.participantId !== actor)) {
      return Promise.resolve(false);
    }
    if (owner && bill.organizerId !== owner && (!actor || !bill.participants.some(p =>
        p.id === actor && (p.userId || p.id) === owner))) return Promise.resolve(false);
    if (!owner && !actor) return Promise.resolve(false);
    const revision = Math.max(Date.now(), (previous?.revision || 0) + 1);
    const stampedBill = { ...bill, updatedAt: new Date(revision).toISOString() };
    set({
      bills: state.bills.map(b => b === bill ? stampedBill : b),
      pendingUpsertIds: [...new Set([...state.pendingUpsertIds, bill.id])],
      pendingWrites: {
        ...state.pendingWrites,
        [bill.id]: {
          actor, revision, writeId: generateBillId(), create: create || previous?.create,
          uploadedReceipt: receipt ? receipt.uploadedReceipt : previous?.uploadedReceipt,
          receiptOnly: receipt?.receiptOnly && (!previous || previous.receiptOnly),
        },
      },
    });
    return sendWrite(get, bill.id);
  },

  setActiveBill: (billId) => set({ activeBillId: billId }),

  createBill: (title, restaurantName, organizer, options) => {
    const newId = generateBillId();
    const organizerSplitId = organizer.splitId || `split_${newId}_${organizer.id}`;
    const billCurrency = normalizeCurrencyCode(options?.currency) || 'EUR';
    const initialItems = options?.initialItems || [];
    const isScannedReceipt = initialItems.length > 0;

    const initialAmount =
      options?.initialAmount && options.initialAmount > 0
        ? roundToCurrency(options.initialAmount, billCurrency)
        : 0;
    const totalSeats = 1 + (options?.initialParticipants?.length || 0);
    const totalMinor = toScaledMinorUnits(initialAmount, billCurrency);
    const organizerShareMinor =
      !isScannedReceipt && totalSeats > 0 && totalMinor > 0
        ? Math.floor(totalMinor / totalSeats) + (totalMinor % totalSeats > 0 ? 1 : 0)
        : 0;

    const initialOrgStatus = organizer.status ?? (isScannedReceipt ? 'pending' : 'paid');
    const organizerParticipant: Participant = {
      ...organizer,
      isOrganizer: true,
      status: initialOrgStatus,
      autoCovered: !isScannedReceipt && initialOrgStatus === 'paid' &&
        !organizer.paidAt && !organizer.paid && !organizer.paymentMethodUsed && !organizer.paidAmount,
      paidAmount:
        initialOrgStatus === 'paid'
          ? organizer.paidAmount ?? fromScaledMinorUnits(organizerShareMinor, billCurrency)
          : 0,
      ...(initialOrgStatus === 'paid' ? { paidCurrency: billCurrency } : {}),
      splitId: organizerSplitId,
    };

    const extraParticipants: Participant[] = (options?.initialParticipants || []).map((name, index) => {
      const pId = `part_${Date.now()}_${String(index).padStart(6, '0')}_${Math.random().toString(36).substring(5)}`;
      return {
        id: pId,
        name: name.trim(),
        isOrganizer: false,
        status: 'pending',
        splitId: `split_${newId.replace(/^bill_/, '')}_${pId.replace(/^part_/, '')}`,
      };
    });

    const allParticipants = [organizerParticipant, ...extraParticipants];
    const { user: currentUser, isAuthenticated } = useAuthStore.getState();

    const detectedCategory: ReceiptCategory | undefined =
      normalizeReceiptCategory(options?.receiptCategory) ||
      (isScannedReceipt
        ? detectReceiptCategory({
            merchantName: restaurantName || title,
            itemNames: initialItems
              .filter((it) => it.totalPrice > 0 && !isDiscountLineCandidate(it.name, it.totalPrice))
              .map((it) => it.name),
          })
        : undefined);
    const allowCoperto = !detectedCategory || detectedCategory === 'restaurant';

    // Ensure no negative/discount items ever sneak into claimable BillItems
    const needsDiscountPass = initialItems.some(
      (it) => it.totalPrice < 0 || isDiscountLineCandidate(it.name, it.totalPrice)
    );
    const preAssignedByIdx = new Map<
      number,
      { id: string; assignedParticipantIds: string[]; claimedQuantities?: Record<string, number> }
    >();
    let posCounter = 0;
    initialItems.forEach((it) => {
      if (it.totalPrice > 0 && !isDiscountLineCandidate(it.name, it.totalPrice)) {
        preAssignedByIdx.set(posCounter, {
          id: it.id,
          assignedParticipantIds: it.assignedParticipantIds || [],
          claimedQuantities: it.claimedQuantities,
        });
        posCounter += 1;
      }
    });

    const discountPass = needsDiscountPass
      ? normalizeReceiptItemsAndDiscounts({
          items: initialItems.map((it) => ({
            name: it.name,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            totalPrice: it.totalPrice,
            originalUnitPrice: it.originalUnitPrice,
            originalPrice: it.originalPrice,
            discountAmount: it.discountAmount,
            discountLabel: it.discountLabel,
            promotionGroup: it.promotionGroup,
            vatRate: it.vatRate,
            isCoperto: it.isCoperto,
            rawLine: it.rawText,
          })),
          existingBillDiscounts: options?.billDiscounts,
          receiptCategory: detectedCategory,
          currency: billCurrency,
        })
      : null;

    const sanitizedInitialItems: LineItem[] = discountPass
      ? discountPass.items.map((it, idx) => {
          const prev = preAssignedByIdx.get(idx);
          return {
            id: prev?.id || `item_${Date.now()}_${idx}`,
            name: it.name,
            rawText: it.rawLine,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            totalPrice: it.totalPrice,
            ...(it.originalUnitPrice !== undefined
              ? { originalUnitPrice: it.originalUnitPrice }
              : {}),
            ...(it.originalPrice !== undefined ? { originalPrice: it.originalPrice } : {}),
            ...(it.discountAmount !== undefined ? { discountAmount: it.discountAmount } : {}),
            ...(it.discountLabel ? { discountLabel: it.discountLabel } : {}),
            promotionGroup: it.promotionGroup,
            ...(it.measurement ? { measurement: { ...it.measurement } } : {}),
            vatRate: it.vatRate,
            isCoperto: it.isCoperto,
            assignedParticipantIds: prev?.assignedParticipantIds || [],
            claimedQuantities: prev?.claimedQuantities || {},
          };
        })
      : initialItems.map((item) => {
          const genuineCoperto =
            allowCoperto &&
            Boolean(item.isCoperto) &&
            isExplicitCoverOrServiceFee(item.name, detectedCategory);
          return {
            ...item,
            isCoperto: genuineCoperto,
          };
        });

    const resolvedBillDiscounts: BillDiscount[] = discountPass
      ? [...discountPass.billDiscounts]
      : (options?.billDiscounts || []).filter(
          (d) => d && Number.isFinite(d.amount) && d.amount > 0
        );
    const resolvedDiscountMinor =
      resolvedBillDiscounts.length > 0
        ? resolvedBillDiscounts.reduce((s, d) => s + toScaledMinorUnits(d.amount, billCurrency), 0)
        : options?.discountTotal && options.discountTotal > 0
        ? toScaledMinorUnits(options.discountTotal, billCurrency)
        : 0;

    const copertoTotalMinor = allowCoperto
      ? sanitizedInitialItems.some((it) => it.isCoperto)
        ? sanitizedInitialItems
            .filter((it) => it.isCoperto)
            .reduce((sum, it) => sum + toScaledMinorUnits(it.totalPrice, billCurrency), 0)
        : toScaledMinorUnits(options?.copertoTotal || 0, billCurrency)
      : 0;
    const copertoTotal = fromScaledMinorUnits(copertoTotalMinor, billCurrency);
    const itemsGrossMinor = sanitizedInitialItems.reduce(
      (s, it) => s + toScaledMinorUnits(it.totalPrice, billCurrency),
      0
    );
    const netItemsMinor = Math.max(0, itemsGrossMinor - resolvedDiscountMinor);
    const grandTotalMinor =
      options?.grandTotal && options.grandTotal > 0
        ? toScaledMinorUnits(options.grandTotal, billCurrency)
        : totalMinor > 0
        ? totalMinor
        : netItemsMinor;

    const scan = options?.scan;
    const fees = (scan?.additionalTaxMinor ?? 0) + (scan?.roundingMinor ?? 0);
    if (scan && (scan.issues.length || (scan.printedTotal === null && scan.totalSource !== 'accepted_calculation') || (scan.roundingMinor ?? 0) < 0 || fees < 0 || netItemsMinor + fees !== grandTotalMinor || scan.calculatedMinor !== grandTotalMinor)) {
      throw new Error('Receipt requires review');
    }

    const resolvedDiscountTotal = fromScaledMinorUnits(resolvedDiscountMinor, billCurrency);
    const grandTotal = fromScaledMinorUnits(grandTotalMinor, billCurrency);

    const copertoQty = sanitizedInitialItems
      .filter((item) => item.isCoperto)
      .reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.quantity) || 1)), 0);
    const coversCount =
      copertoQty > 0 ? copertoQty : Math.max(allParticipants.length, 1);
    const copertoPerPerson =
      copertoTotalMinor > 0
        ? roundToCurrency(copertoTotal / coversCount, billCurrency)
        : 0;

    const normalizedItems = sanitizedInitialItems.map((item) => {
      if (item.isCoperto) {
        return {
          ...item,
          assignedParticipantIds: allParticipants.map((p) => p.id),
        };
      }
      return {
        ...item,
        assignedParticipantIds: item.assignedParticipantIds || [],
        claimedQuantities: item.claimedQuantities || {},
      };
    });

    const nowIso = new Date().toISOString();
    const canonicalOrgId = organizer.userId ||
      (organizer.id === 'user_me' && get().ownerUserId ? get().ownerUserId! : organizer.id);
    const owner = isAuthenticated && currentUser?.id === canonicalOrgId && canonicalOrgId !== 'user_me'
      ? currentUser
      : undefined;
    const newBill: SyncableBillSession = {
      id: newId,
      title,
      restaurantName,
      ...(detectedCategory ? { receiptCategory: detectedCategory } : {}),
      ...(options?.receiptDate ? { receiptDate: options.receiptDate } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
      currency: billCurrency,
      status: isScannedReceipt ? 'itemizing' : 'draft',
      organizerId: canonicalOrgId,
      ...(owner?.email ? { organizerEmail: owner.email.trim().toLowerCase() } : {}),
      participants: allParticipants,
      items: normalizedItems,
      ...(resolvedBillDiscounts.length > 0 ? { billDiscounts: resolvedBillDiscounts } : {}),
      ...(resolvedDiscountTotal > 0 ? { discountTotal: resolvedDiscountTotal } : {}),
      copertoPerPerson,
      tipPercentage: 0,
      taxSummary: {
        subtotal: scan
          ? fromScaledMinorUnits(
              Math.max(0, grandTotalMinor - (scan.includedTaxMinor ?? 0) - scan.additionalTaxMinor),
              billCurrency
            )
          : grandTotal,
        totalVat: scan ? fromScaledMinorUnits((scan.includedTaxMinor ?? 0) + scan.additionalTaxMinor, billCurrency) : 0,
        ...(scan
          ? {
              taxPrinted: scan.includedTaxMinor !== null || scan.additionalTaxMinor > 0,
              ...(scan.includedTaxMinor !== null
                ? { includedTax: fromScaledMinorUnits(scan.includedTaxMinor, billCurrency) }
                : {}),
              ...(scan.additionalTaxMinor > 0
                ? { additionalTax: fromScaledMinorUnits(scan.additionalTaxMinor, billCurrency) }
                : {}),
            }
          : { taxPrinted: Boolean(options?.taxPrinted) }),
        ...(options?.vatBreakdown && options.vatBreakdown.length > 0
          ? { vatBreakdown: options.vatBreakdown }
          : {}),
        copertoTotal,
        serviceCharge: 0,
        ...(scan ? {
          receiptRounding: fromScaledMinorUnits(scan.roundingMinor, billCurrency),
          totalSource: scan.totalSource ?? 'printed',
        } : {}),
        discount: resolvedDiscountTotal,
        grandTotal,
      },
      splitMode: isScannedReceipt ? 'by_item' : 'even',
      manualTotalAmount: isScannedReceipt ? undefined : grandTotal,
      includedParticipantIds: allParticipants.map((p) => p.id),
      isManual: !isScannedReceipt,
      organizerPayoutUpdatedAt: owner ? nowIso : undefined,
      ...organizerPayoutFields({
        iban: owner?.bankAccount?.iban,
        ibanHolderName: owner?.bankAccount?.ibanHolderName || owner?.bankAccount?.accountHolder,
        bankName: owner?.bankAccount?.bankName,
        revtag: owner?.paymentHandles?.revolutTag,
        paypalUsername: owner?.paymentHandles?.paypalUsername,
        wiseTag: owner?.paymentHandles?.wiseTag,
      }),
    };

    set((state) => ({
      bills: [newBill, ...state.bills],
      // Persist creation provenance with the first snapshot, even if the
      // process exits between publishing the bill and dispatching the save.
      ...(state.ownerUserId && state.ownerUserId === newBill.organizerId ? {
        pendingWrites: { ...state.pendingWrites, [newId]: { create: true, writeId: generateBillId(), revision: Date.now() } },
        pendingUpsertIds: [...state.pendingUpsertIds, newId],
      } : {}),
      activeBillId: newId,
    }));
    get().enqueueBillSave(newBill, undefined, true);
    return newId;
  },

  deleteBill: (billId) => {
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      Boolean(
        window.location?.search?.includes('bill=') ||
          window.location?.search?.includes('claim=') ||
          window.location?.search?.includes('split=') ||
          window.location?.pathname?.includes('/pay/')
      )
    ) {
      return;
    }
    const currentUser = useAuthStore.getState().user;
    const targetBill = get().bills.find((b) => b.id === billId);
    if (!targetBill) return;
    const shouldDeleteRemotely = !!currentUser?.id && currentUser.id === get().ownerUserId &&
      targetBill.organizerId === currentUser.id;

    set((state) => {
      const target = state.bills.find((b) => b.id === billId);
      if (target?.receiptImageUrl) {
        revokeBlobUrl(target.receiptImageUrl);
      }
      const remaining = state.bills.filter((b) => b.id !== billId);
      const nextActiveId =
        state.activeBillId === billId
          ? (remaining[0]?.id || null)
          : state.activeBillId;
      return {
        bills: remaining,
        activeBillId: nextActiveId,
        ...withoutWrite(state, billId),
        pendingDeleteIds: shouldDeleteRemotely
          ? state.pendingDeleteIds.includes(billId)
            ? state.pendingDeleteIds
            : [...state.pendingDeleteIds, billId]
          : state.pendingDeleteIds.filter((id) => id !== billId),
        deletedBillIds: {
          ...state.deletedBillIds,
          [billId]: Date.now(),
        },
      };
    });

    const epoch = scope;
    if (shouldDeleteRemotely) {
      void BillSyncService.deleteBillInCloud(
        billId,
        get().ownerUserId,
        currentUser?.email
      ).then((ok) => {
        if (ok && epoch === scope && get().pendingDeleteIds.includes(billId)) {
          set((s) => ({
            pendingDeleteIds: s.pendingDeleteIds.filter((id) => id !== billId),
          }));
        }
      });
    }
  },

  clearBillDeletionTombstone: (billId) => {
    if (!billId) return;
    set((state) => {
      const hasTombstone = Boolean(state.deletedBillIds[billId]);
      const hasPendingDelete = state.pendingDeleteIds.includes(billId);
      if (!hasTombstone && !hasPendingDelete) return state;
      const nextDeleted = { ...state.deletedBillIds };
      delete nextDeleted[billId];
      return {
        deletedBillIds: nextDeleted,
        pendingDeleteIds: state.pendingDeleteIds.filter((id) => id !== billId),
      };
    });
  },

  rejoinBill: async (billId, options) => {
    const sequence = ++invitationSequence;
    const epoch = scope;
    const user = useAuthStore.getState().user?.id;
    const current = () => sequence === invitationSequence && epoch === scope &&
      user === useAuthStore.getState().user?.id && (options?.current?.() ?? true);
    if (!billId || get().pendingDeleteIds.includes(billId) || get().retiredBillIds[billId]) return null;
    const bill = options?.verifiedBill ?? await BillSyncService.fetchBillFromCloud(billId).catch(() => null);
    if (!current() || !isLiveInvitation(bill, billId) || get().pendingDeleteIds.includes(billId)) return null;
    if (options?.host && (!user || bill.organizerId !== user)) return null;
    if (user && bill.removedParticipantIds?.[user]) return null;
    if (options?.participantId && !bill.participants.some(p =>
        p.id === options.participantId && !bill.removedParticipantIds?.[p.id] &&
        (!options.splitId || (p.splitId || `split_${billId.replace(/^bill_/, '')}_${p.id.replace(/^part_/, '')}`) === options.splitId) &&
        (!p.userId || p.userId === user))) return null;
    // A verified live link can undo a guest's local removal. A URL snapshot
    // cannot authorize access, erase a server deletion or restore a host bill.
    get().clearBillDeletionTombstone(billId);
    let pending: PendingWrite | undefined = get().pendingWrites[billId];
    if (bill.viewer && (bill.viewer.account !== (user ?? null) || get().ownerUserId !== (user ?? null))) return null;
    if (pending && bill.viewer) {
      const previous = get().bills.find(b => b.id === billId);
      const old = previous?.participants.find(p => p.id === pending?.actor);
      const live = bill.participants.find(p => p.id === pending?.actor);
      if (!old || !live || pending.actor !== bill.viewer.participantId ||
          old.membershipId !== live.membershipId || !previous?.viewer ||
          previous.viewer.account !== bill.viewer.account || live.status === 'paid') {
        set({ ...withoutWrite(get(), billId), syncConflicts: { ...get().syncConflicts, [billId]: live?.status !== 'paid' } });
        pending = undefined;
      }
    }
    if (pending && bill.organizerId !== user && pending.actor &&
        bill.participants.some(p => p.id === pending.actor && p.userId && p.userId !== user)) return null;
    if (!pending) {
      const previous = get().bills.find(b => b.id === billId);
      set({ bills: [withPreview(previous, bill), ...get().bills.filter(b => b.id !== billId)] });
    }
    set({ activeBillId: billId });
    if (!user && !get().pendingWrites[billId]) {
      const raw = guestSession.get(guestReportKey(billId));
      if (raw) {
        try {
          const saved = JSON.parse(raw);
          const seat = bill.participants.find(p => p.id === saved.actor);
          if (seat && (!bill.viewer || (bill.viewer.participantId === saved.actor &&
              seat.membershipId === saved.membershipId)) && saved.currency === bill.currency && saved.structuralUpdatedAt === bill.structuralUpdatedAt &&
              saved.amount === calculateParticipantShare(bill, seat.id).totalDue && seat.status !== 'paid') {
            if (seat.status === 'pending_confirmation') void get().enqueueBillSave(bill, seat.id);
            else void get().markParticipantPendingConfirmation(billId, seat.id, saved.method, saved.amount);
          } else {
            guestSession.remove(guestReportKey(billId));
            if (seat?.status !== 'paid') set({ syncConflicts: { ...get().syncConflicts, [billId]: true } });
          }
        } catch { guestSession.remove(guestReportKey(billId)); }
      }
    }
    return bill;
  },

  updateBillMetadata: (billId, data, receiptBase64) => {
    const nowIso = new Date().toISOString();
    if (data.receiptImageUrl !== undefined) staging.delete(billId);
    set((state) => ({
      bills: state.bills.map((b) => {
        if (b.id !== billId) return b;
        let nextReceiptUrl = b.receiptImageUrl;
        if (data.receiptImageUrl !== undefined) {
          const incomingUrl = data.receiptImageUrl
            ? data.receiptImageUrl.startsWith('data:')
              ? base64ToBlobUrl(data.receiptImageUrl)
              : data.receiptImageUrl
            : '';
          if (b.receiptImageUrl && b.receiptImageUrl !== incomingUrl) {
            revokeBlobUrl(b.receiptImageUrl);
          }
          nextReceiptUrl = incomingUrl || undefined;
        }
        const nextCurrency =
          data.currency !== undefined
            ? normalizeCurrencyCode(data.currency) || b.currency
            : b.currency;
        const draft: BillSession = {
          ...b,
          restaurantName: data.restaurantName !== undefined ? data.restaurantName : b.restaurantName,
          title: data.title !== undefined ? data.title : b.title,
          ...(data.receiptCategory !== undefined
            ? { receiptCategory: normalizeReceiptCategory(data.receiptCategory) }
            : {}),
          receiptImageUrl: nextReceiptUrl,
          receiptImageWidth:
            data.receiptImageWidth !== undefined ? data.receiptImageWidth : b.receiptImageWidth,
          receiptImageHeight:
            data.receiptImageHeight !== undefined ? data.receiptImageHeight : b.receiptImageHeight,
          receiptImageAspectRatio:
            data.receiptImageAspectRatio !== undefined
              ? data.receiptImageAspectRatio
              : b.receiptImageAspectRatio,
          notes: data.notes !== undefined ? data.notes : b.notes,
          currency: nextCurrency,
          manualTotalAmount: data.manualTotalAmount !== undefined ? data.manualTotalAmount : b.manualTotalAmount,
          splitMode: data.splitMode !== undefined ? data.splitMode : b.splitMode,
          isManual: data.isManual !== undefined ? data.isManual : b.isManual,
        };
        const financialChanged =
          (data.currency !== undefined && nextCurrency !== (normalizeCurrencyCode(b.currency) || 'EUR')) ||
          (data.manualTotalAmount !== undefined && data.manualTotalAmount !== b.manualTotalAmount) ||
          (data.splitMode !== undefined && data.splitMode !== b.splitMode);
        if (financialChanged) {
          const recomputed = draft.isManual ? recomputeManualBillDerivedState(draft) : draft;
          return applySettlementInvalidation(b, recomputed, {
            reason:
              data.currency !== undefined && nextCurrency !== b.currency
                ? 'currency_changed'
                : 'bill_modified',
            nowIso,
            markStructuralChange: true,
          }).bill;
        }
        return draft;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      const receipt = data.receiptImageUrl !== undefined
        ? { receiptOnly: Object.keys(data).every(key => key.startsWith('receiptImage')) }
        : undefined;
      get().enqueueBillSave(updated, undefined, false, receipt);
      if (receiptBase64 && (receipt || !updated.receiptImageUrl)) {
        void syncReceipt(billId, updated.receiptImageUrl, receiptBase64);
      }
    }
  },

  setSplitMode: (billId, splitMode) => {
    const nowIso = new Date().toISOString();
    let changed = false;
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId || bill.splitMode === splitMode) return bill;
        changed = true;
        const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const decimals = getCurrencyDecimals(currency);
        let updatedItems = [...bill.items];

        if (splitMode === 'by_item') {
          const allParticipantIds = bill.participants.map((p) => p.id);
          const includedIds =
            bill.includedParticipantIds && bill.includedParticipantIds.length > 0
              ? bill.includedParticipantIds
              : allParticipantIds;

          if (updatedItems.length === 0 && (bill.manualTotalAmount || 0) > 0) {
            const amount = roundToCurrency(bill.manualTotalAmount || 0, currency);
            updatedItems = [
              {
                id: `item_${Date.now()}`,
                name: bill.restaurantName ? `Conto ${bill.restaurantName}` : 'Conto Tavolo',
                rawText: `1 Conto Tavolo ${formatRawDecimal(amount, decimals)}`,
                quantity: 1,
                unitPrice: amount,
                totalPrice: amount,
                vatRate: null,
                isCoperto: false,
                assignedParticipantIds: includedIds,
                claimedQuantities: {},
              },
            ];
          } else if (
            updatedItems.length === 1 &&
            (bill.manualTotalAmount || 0) > 0 &&
            (updatedItems[0].name.startsWith('Conto') || bill.isManual)
          ) {
            const amount = roundToCurrency(bill.manualTotalAmount || 0, currency);
            updatedItems = [
              {
                ...updatedItems[0],
                unitPrice: amount,
                totalPrice: amount,
                rawText: `1 ${updatedItems[0].name} ${formatRawDecimal(amount, decimals)}`,
                assignedParticipantIds:
                  updatedItems[0].assignedParticipantIds && updatedItems[0].assignedParticipantIds.length > 0
                    ? updatedItems[0].assignedParticipantIds
                    : includedIds,
                claimedQuantities: {},
              },
            ];
          }
        }

        const totalItemsMinor = updatedItems.reduce(
          (s, it) => s + toScaledMinorUnits(it.totalPrice, currency),
          0
        );
        const discountMinor = toScaledMinorUnits(getEffectiveBillDiscountTotal(bill), currency);
        const serviceMinor = allocationFees(bill, currency);
        const netItemsMinor = Math.max(0, totalItemsMinor + serviceMinor - discountMinor);
        const netItemsSum = fromScaledMinorUnits(netItemsMinor, currency);
        const newManualTotal =
          splitMode === 'even' && totalItemsMinor > 0 ? netItemsSum : bill.manualTotalAmount;
        const newGrandTotal =
          splitMode === 'by_item'
            ? netItemsSum
            : newManualTotal || bill.taxSummary?.grandTotal || 0;
        const newGrandMinor = toScaledMinorUnits(newGrandTotal, currency);
        const preserveVerifiedVat =
          sameReceiptRows(bill.items, updatedItems) && newGrandTotal === bill.taxSummary.grandTotal &&
          (bill.taxSummary.taxPrinted === true || (bill.taxSummary.taxPrinted == null && bill.taxSummary.totalVat > 0)) &&
          Number.isFinite(bill.taxSummary.totalVat) &&
          bill.taxSummary.totalVat >= 0 &&
          bill.taxSummary.totalVat <= newGrandTotal;
        const totalVat = preserveVerifiedVat ? roundToCurrency(bill.taxSummary.totalVat, currency) : 0;
        const subtotal = fromScaledMinorUnits(
          Math.max(0, newGrandMinor - toScaledMinorUnits(totalVat, currency)),
          currency
        );

        const nextDraft: BillSession = {
          ...bill,
          splitMode,
          items: updatedItems,
          manualTotalAmount: newManualTotal,
          taxSummary: {
            ...bill.taxSummary,
            grandTotal: newGrandTotal,
            subtotal,
            totalVat,
            taxPrinted: preserveVerifiedVat,
            ...(preserveVerifiedVat ? {} : { includedTax: undefined, additionalTax: undefined, vatBreakdown: undefined }),
          },
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'split_mode_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    if (changed) {
      const updated = get().bills.find((b) => b.id === billId);
      if (updated) {
        get().enqueueBillSave(updated);
      }
    }
  },

  setManualTotalAmount: (billId, amount) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const validAmount = Math.max(0, roundToCurrency(amount, currency));
        const recomputed = recomputeManualBillDerivedState({
          ...bill,
          manualTotalAmount: validAmount,
          updatedAt: nowIso,
        } as SyncableBillSession);
        return applySettlementInvalidation(bill, recomputed, {
          reason: 'amount_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  regenerateManualBill: (billId, updates) => {
    let regenerated: SyncableBillSession | null = null;
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const prevCurrency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const nextCurrency =
          updates.currency !== undefined
            ? normalizeCurrencyCode(updates.currency) || prevCurrency
            : prevCurrency;
        const nextSplitMode = updates.splitMode ?? bill.splitMode ?? 'even';
        const nextTitle = updates.title ?? bill.title;
        const nextRestaurant = updates.restaurantName ?? updates.title ?? bill.restaurantName;

        // Preserve historical payment state for matching participants so incoming
        // draft snapshots can never silently wipe recorded payments before invalidation runs.
        const existingById = new Map<string, Participant>();
        for (const ep of bill.participants || []) {
          existingById.set(ep.id, ep);
        }
        const mergedParticipants =
          updates.participants !== undefined
            ? updates.participants.map((incomingP) => {
                const prevP = existingById.get(incomingP.id);
                if (!prevP) return incomingP;
                const hasActualHistory =
                  !prevP.autoCovered &&
                  (prevP.status === 'paid' ||
                    prevP.status === 'pending_confirmation' ||
                    prevP.paid === true ||
                    prevP.needsAdjustment === true);
                if (!hasActualHistory) return incomingP;
                return {
                  ...incomingP,
                  status: prevP.status,
                  paid: prevP.paid,
                  autoCovered: prevP.autoCovered,
                  paidAmount: prevP.paidAmount,
                  paidCurrency: prevP.paidCurrency,
                  paidAt: prevP.paidAt,
                  paymentMethod: prevP.paymentMethod,
                  paymentMethodUsed: prevP.paymentMethodUsed,
                  needsAdjustment: prevP.needsAdjustment,
                  previouslyPaidAmount: prevP.previouslyPaidAmount,
                  previouslyPaidCurrency: prevP.previouslyPaidCurrency,
                  previousPaymentMethod: prevP.previousPaymentMethod,
                  previousPaidAt: prevP.previousPaidAt,
                  previousPaymentStatus: prevP.previousPaymentStatus,
                  adjustmentReason: prevP.adjustmentReason,
                };
              })
            : bill.participants;

        const removedParticipantIds = { ...bill.removedParticipantIds };
        if (updates.participants) {
          const retained = new Set(mergedParticipants.map(p => p.id));
          for (const p of bill.participants) {
            if (!retained.has(p.id)) removedParticipantIds[p.id] = nowIso;
          }
        }
        const merged: SyncableBillSession = {
          ...(bill as SyncableBillSession),
          ...(Object.keys(removedParticipantIds).length ? { removedParticipantIds } : {}),
          isManual: true,
          title: nextTitle,
          restaurantName: nextRestaurant,
          currency: nextCurrency,
          splitMode: nextSplitMode,
          ...(updates.manualTotalAmount !== undefined
            ? { manualTotalAmount: Math.max(0, roundToCurrency(updates.manualTotalAmount, nextCurrency)) }
            : {}),
          ...(updates.includedParticipantIds !== undefined
            ? { includedParticipantIds: updates.includedParticipantIds }
            : {}),
          participants: mergedParticipants,
          ...(updates.items !== undefined ? { items: updates.items } : {}),
          ...(updates.tipPercentage !== undefined ? { tipPercentage: updates.tipPercentage } : {}),
          ...(updates.tipCustomAmount !== undefined
            ? { tipCustomAmount: updates.tipCustomAmount }
            : {}),
          updatedAt: nowIso,
        };
        const reason = prevCurrency !== nextCurrency ? 'currency_changed' : 'bill_modified';
        regenerated = applySettlementInvalidation(bill, recomputeManualBillDerivedState(merged), {
          reason,
          nowIso,
          markStructuralChange: true,
        }).bill;
        return regenerated;
      }),
    }));
    if (regenerated) {
      get().enqueueBillSave(regenerated);
    }
    return regenerated;
  },

  setIncludedParticipants: (billId, participantIds) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const validSet = new Set(bill.participants.map((p) => p.id));
        const nextDraft: BillSession = {
          ...bill,
          includedParticipantIds: participantIds.filter((id) => validSet.has(id)),
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'participants_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  toggleIncludedParticipant: (billId, participantId) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const current =
          bill.includedParticipantIds !== undefined
            ? bill.includedParticipantIds
            : bill.participants.map((p) => p.id);
        const exists = current.includes(participantId);
        const next = exists ? current.filter((id) => id !== participantId) : [...current, participantId];
        const nextDraft: BillSession = { ...bill, includedParticipantIds: next };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'participants_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  selectAllParticipantsForSplit: (billId) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const allIds = bill.participants.map((p) => p.id);
        const isAllSelected = (bill.includedParticipantIds || []).length === allIds.length;
        const nextDraft: BillSession = {
          ...bill,
          includedParticipantIds: isAllSelected ? [] : allIds,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'participants_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  renameParticipant: (billId, participantId, newName) => {
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        return {
          ...bill,
          participants: bill.participants.map((p) =>
            p.id === participantId ? { ...p, name: newName.trim() } : p
          ),
        };
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setBillCurrency: (billId, currency) => {
    const normalized = normalizeCurrencyCode(currency) || currency.trim().toUpperCase();
    if (!isSupportedCurrencyCode(normalized)) return;
    const nowIso = new Date().toISOString();
    let changed = false;
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const prevCurrency = normalizeCurrencyCode(bill.currency) || 'EUR';
        if (prevCurrency === normalized) return bill;
        changed = true;
        const resetConversion = !bill.originalCurrency || bill.originalCurrency === normalized;
        const roundedItems = (bill.items || []).map((it) => {
          const nextTotal = roundToCurrency(it.totalPrice, normalized);
          const nextUnit = roundToCurrency(it.unitPrice, normalized);
          return { ...it, totalPrice: nextTotal, unitPrice: nextUnit };
        });
        const roundedDiscounts = Array.isArray(bill.billDiscounts)
          ? bill.billDiscounts.map((d) => ({ ...d, amount: roundToCurrency(d.amount, normalized) }))
          : undefined;
        const nextDraftBase: BillSession = {
          ...bill,
          currency: normalized,
          items: roundedItems,
          ...(roundedDiscounts ? { billDiscounts: roundedDiscounts } : {}),
          ...(bill.discountTotal !== undefined
            ? { discountTotal: roundToCurrency(bill.discountTotal, normalized) }
            : {}),
          ...(bill.manualTotalAmount !== undefined
            ? { manualTotalAmount: roundToCurrency(bill.manualTotalAmount, normalized) }
            : {}),
          ...(bill.tipCustomAmount !== undefined
            ? { tipCustomAmount: roundToCurrency(bill.tipCustomAmount, normalized) }
            : {}),
          taxSummary: {
            ...bill.taxSummary,
            subtotal: roundToCurrency(bill.taxSummary?.subtotal || 0, normalized),
            totalVat: roundToCurrency(bill.taxSummary?.totalVat || 0, normalized),
            copertoTotal: roundToCurrency(bill.taxSummary?.copertoTotal || 0, normalized),
            serviceCharge: roundToCurrency(bill.taxSummary?.serviceCharge || 0, normalized),
            discount: roundToCurrency(bill.taxSummary?.discount || 0, normalized),
            grandTotal: roundToCurrency(bill.taxSummary?.grandTotal || 0, normalized),
            ...(bill.taxSummary?.receiptRounding !== undefined
              ? { receiptRounding: roundToCurrency(bill.taxSummary.receiptRounding, normalized) }
              : {}),
            ...(bill.taxSummary?.unverifiedAdjustment !== undefined
              ? { unverifiedAdjustment: roundToCurrency(bill.taxSummary.unverifiedAdjustment, normalized) }
              : {}),
            ...(bill.taxSummary?.additionalTax !== undefined
              ? { additionalTax: roundToCurrency(bill.taxSummary.additionalTax, normalized) }
              : {}),
            ...(bill.taxSummary?.includedTax !== undefined
              ? { includedTax: roundToCurrency(bill.taxSummary.includedTax, normalized) }
              : {}),
            ...(Array.isArray(bill.taxSummary?.vatBreakdown)
              ? {
                  vatBreakdown: bill.taxSummary.vatBreakdown.map((entry) => ({
                    ...entry,
                    taxAmount: roundToCurrency(entry.taxAmount, normalized),
                    ...(entry.netAmount !== undefined
                      ? { netAmount: roundToCurrency(entry.netAmount, normalized) }
                      : {}),
                    ...(entry.grossAmount !== undefined
                      ? { grossAmount: roundToCurrency(entry.grossAmount, normalized) }
                      : {}),
                  })),
                }
              : {}),
          },
          ...(resetConversion
            ? { originalCurrency: undefined, exchangeRate: undefined, convertedAt: undefined }
            : {}),
        };
        const recomputed = bill.isManual
          ? recomputeManualBillDerivedState(nextDraftBase)
          : nextDraftBase;
        return applySettlementInvalidation(bill, recomputed, {
          reason: 'currency_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    if (changed) {
      const updated = get().bills.find((b) => b.id === billId);
      if (updated) {
        get().enqueueBillSave(updated);
      }
    }
  },

  convertBillCurrency: (billId, targetCurrency, rate, from) => {
    const current = get().bills.find((bill) => bill.id === billId);
    if (
      !current || normalizeCurrencyCode(current.currency) !== from ||
      normalizeCurrencyCode(targetCurrency) !== targetCurrency || targetCurrency === from ||
      !isSupportedCurrencyCode(targetCurrency) ||
      !Number.isFinite(rate) || rate <= 0
    ) return false;
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const converted = convertBillAmounts(bill, targetCurrency, rate, nowIso);
        return applySettlementInvalidation(bill, converted, {
          reason: 'currency_converted',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
    return Boolean(updated);
  },

  assignAllParticipantsToItem: (billId, itemId) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const allIds = bill.participants.map((p) => p.id);
        const updatedItems = bill.items.map((it) => {
          if (it.id !== itemId) return it;
          const isAllAssigned = it.assignedParticipantIds.length === allIds.length;
          const newAssigned = isAllAssigned ? [] : allIds;
          return {
            ...it,
            assignedParticipantIds: newAssigned,
            claimedQuantities: {},
          };
        });
        const nextDraft: BillSession = { ...bill, items: updatedItems };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'items_reassigned',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  clearItemAssignments: (billId, itemId) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedItems = bill.items.map((it) =>
          it.id === itemId
            ? { ...it, assignedParticipantIds: [], claimedQuantities: {} }
            : it
        );
        const nextDraft: BillSession = { ...bill, items: updatedItems };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'items_reassigned',
          nowIso,
          markStructuralChange: true,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  addParticipant: (billId, participantData) => {
    const newId = `part_${Date.now()}_${Math.random().toString(36).substring(5)}`;
    const splitId = `split_${billId.replace(/^bill_/, '')}_${newId.replace(/^part_/, '')}`;
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const newParticipant: Participant = {
          ...participantData,
          id: newId,
          status: 'pending',
          joinedAt: nowIso,
          splitId,
        };
        const updatedParticipants = [...bill.participants, newParticipant];
        const updatedIncluded = bill.includedParticipantIds
          ? [...bill.includedParticipantIds, newId]
          : updatedParticipants.map((p) => p.id);

        const updatedItems = bill.items.map((item) => {
          if (item.isCoperto) {
            const nextQty = bill.isManual
              ? Math.max(updatedParticipants.length, 1)
              : item.quantity;
            const nextTotal = bill.isManual
              ? roundToCurrency(nextQty * item.unitPrice, bill.currency)
              : item.totalPrice;
            return {
              ...item,
              quantity: nextQty,
              totalPrice: nextTotal,
              assignedParticipantIds: updatedParticipants.map((p) => p.id),
            };
          }
          if (bill.isManual && item.assignedParticipantIds.length === bill.participants.length) {
            return {
              ...item,
              assignedParticipantIds: updatedParticipants.map((p) => p.id),
            };
          }
          return item;
        });

        const nextRemoved = bill.removedParticipantIds
          ? { ...bill.removedParticipantIds }
          : undefined;
        if (nextRemoved && nextRemoved[newId]) {
          delete nextRemoved[newId];
        }

        const totals =
          updatedItems.length > 0
            ? recalculateBillTotalsFromItems(bill, updatedItems, updatedParticipants.length)
            : {
                items: updatedItems,
                copertoPerPerson: 0,
                taxSummary: bill.taxSummary,
              };

        const nextDraft: BillSession = {
          ...bill,
          participants: updatedParticipants,
          includedParticipantIds: updatedIncluded,
          removedParticipantIds:
            nextRemoved && Object.keys(nextRemoved).length > 0 ? nextRemoved : undefined,
          ...totals,
        };

        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'participant_added',
          nowIso,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, newId);
    }
    return newId;
  },

  claimParticipantSlot: (billId, participantId, identity) => {
    const cleanUserId = identity.userId?.trim();
    if (!cleanUserId) {
      return { ok: false, reason: 'not_found' };
    }
    const targetBill = get().bills.find((b) => b.id === billId);
    if (!targetBill) return { ok: false, reason: 'not_found' };
    const targetParticipant = targetBill.participants.find((p) => p.id === participantId);
    if (!targetParticipant) return { ok: false, reason: 'not_found' };
    if (targetParticipant.userId && targetParticipant.userId !== cleanUserId) {
      return { ok: false, reason: 'already_claimed' };
    }

    const nowIso = new Date().toISOString();
    const normEmail = identity.email?.trim().toLowerCase();
    const resolvedName = identity.name?.trim() || targetParticipant.name;

    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const nextRemoved = bill.removedParticipantIds
          ? { ...bill.removedParticipantIds }
          : undefined;
        if (nextRemoved && nextRemoved[participantId]) {
          delete nextRemoved[participantId];
        }
        return {
          ...bill,
          removedParticipantIds:
            nextRemoved && Object.keys(nextRemoved).length > 0 ? nextRemoved : undefined,
          participants: bill.participants.map((p) => {
            if (p.id !== participantId) return p;
            return {
              ...p,
              userId: cleanUserId,
              email: normEmail || p.email,
              name: resolvedName,
              avatarUrl: identity.avatarUrl || p.avatarUrl,
              joinedAt: nowIso,
            };
          }),
        };
      }),
    }));

    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
    return { ok: true, participantId };
  },

  removeParticipant: (billId, participantId) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const removedP = bill.participants.find((p) => p.id === participantId);
        if (!removedP || isOrganizerParticipant(bill, removedP)) {
          return bill;
        }
        const updatedParticipants = bill.participants.filter((p) => p.id !== participantId);
        const updatedIncluded = (
          bill.includedParticipantIds !== undefined
            ? bill.includedParticipantIds
            : bill.participants.map((p) => p.id)
        ).filter((id) => id !== participantId);
        const updatedItems = bill.items.map((item) => {
          if (item.isCoperto) {
            const nextQty = bill.isManual
              ? Math.max(updatedParticipants.length, 1)
              : item.quantity;
            const nextTotal = bill.isManual
              ? roundToCurrency(nextQty * item.unitPrice, bill.currency)
              : item.totalPrice;
            return {
              ...item,
              quantity: nextQty,
              totalPrice: nextTotal,
              assignedParticipantIds: updatedParticipants.map((p) => p.id),
            };
          }
          const newAssigned = (item.assignedParticipantIds || []).filter(
            (id) => id !== participantId
          );
          const newClaimed = { ...(item.claimedQuantities || {}) };
          delete newClaimed[participantId];
          return {
            ...item,
            assignedParticipantIds: newAssigned,
            claimedQuantities: newClaimed,
          };
        });

        const totals =
          updatedItems.length > 0
            ? recalculateBillTotalsFromItems(bill, updatedItems, updatedParticipants.length)
            : {
                items: updatedItems,
                copertoPerPerson: 0,
                taxSummary: bill.taxSummary,
              };

        const nextDraft: BillSession = {
          ...bill,
          participants: updatedParticipants,
          includedParticipantIds: updatedIncluded,
          removedParticipantIds: {
            ...(bill.removedParticipantIds || {}),
            [participantId]: nowIso,
          },
          ...totals,
        };

        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'participant_removed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  leaveTable: async (billId, participantId) => {
    const targetBill = get().bills.find((b) => b.id === billId);
    if (!targetBill) return;
    const leavingP = targetBill.participants.find((p) => p.id === participantId);
    if (targetBill.viewer && targetBill.viewer.participantId !== participantId) return;
    if (!leavingP || isOrganizerParticipant(targetBill, leavingP)) return;

    const nowIso = new Date().toISOString();
    const updatedParticipants = targetBill.participants.filter((p) => p.id !== participantId);
    const updatedIncluded = (
      targetBill.includedParticipantIds !== undefined
        ? targetBill.includedParticipantIds
        : targetBill.participants.map((p) => p.id)
    ).filter((id) => id !== participantId);
    const updatedItems = targetBill.items.map((item) => {
      if (item.isCoperto) {
        const nextQty = targetBill.isManual
          ? Math.max(updatedParticipants.length, 1)
          : item.quantity;
        const nextTotal = targetBill.isManual
          ? roundToCurrency(nextQty * item.unitPrice, targetBill.currency)
          : item.totalPrice;
        return {
          ...item,
          quantity: nextQty,
          totalPrice: nextTotal,
          assignedParticipantIds: updatedParticipants.map((p) => p.id),
        };
      }
      const newAssigned = (item.assignedParticipantIds || []).filter((id) => id !== participantId);
      const newClaimed = { ...(item.claimedQuantities || {}) };
      delete newClaimed[participantId];
      return {
        ...item,
        assignedParticipantIds: newAssigned,
        claimedQuantities: newClaimed,
      };
    });

    const totals =
      updatedItems.length > 0
        ? recalculateBillTotalsFromItems(targetBill, updatedItems, updatedParticipants.length)
        : {
            items: updatedItems,
            copertoPerPerson: 0,
            taxSummary: targetBill.taxSummary,
          };

    const nextDraft: SyncableBillSession = {
      ...(targetBill as SyncableBillSession),
      participants: updatedParticipants,
      includedParticipantIds: updatedIncluded,
      removedParticipantIds: {
        ...(targetBill.removedParticipantIds || {}),
        [participantId]: nowIso,
      },
      updatedAt: nowIso,
      ...totals,
    };

    const { bill: updatedBill } = applySettlementInvalidation(targetBill, nextDraft, {
      reason: 'participant_left',
      nowIso,
      markStructuralChange: true,
    });

    const epoch = scope;
    const ok = await BillSyncService.saveBillToCloud(updatedBill, participantId, {
      account: get().ownerUserId, membershipId: leavingP.membershipId, claimRevision: leavingP.claimRevision,
    });
    if (epoch !== scope || (targetBill.viewer && !ok)) return;
    if (targetBill.viewer) {
      guestSession.remove(guestReportKey(billId));
      guestSession.remove('quota_guest_seat_' + billId);
      set({ ...withoutWrite(get(), billId), bills: get().bills.filter(b => b.id !== billId), activeBillId: null });
      return;
    }

    const currentUser = useAuthStore.getState().user;
    if (currentUser?.id && !isBillHost(targetBill, currentUser, false)) {
      set((state) => {
        const remaining = state.bills.filter((b) => b.id !== billId);
        return {
          bills: remaining,
          activeBillId: state.activeBillId === billId ? remaining[0]?.id || null : state.activeBillId,
          ...withoutWrite(state, billId),
          deletedBillIds: {
            ...state.deletedBillIds,
            [billId]: Date.now(),
          },
        };
      });
    } else {
      set((state) => ({
        bills: state.bills.map((b) => (b.id === billId ? updatedBill : b)),
      }));
    }
  },

  setItems: (billId, items, copertoTotal, grandTotal, extra) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const resolvedCategory: ReceiptCategory =
          normalizeReceiptCategory(extra?.receiptCategory) ||
          normalizeReceiptCategory(bill.receiptCategory) ||
          detectReceiptCategory({
            merchantName: bill.restaurantName || bill.title,
            itemNames: items
              .filter((it) => it.totalPrice > 0 && !isDiscountLineCandidate(it.name, it.totalPrice))
              .map((it) => it.name),
          });
        const allowCoperto = resolvedCategory === 'restaurant';

        const hasRawDiscounts = items.some(
          (it) => it.totalPrice < 0 || isDiscountLineCandidate(it.name, it.totalPrice)
        );
        const normalizedPass = hasRawDiscounts
          ? normalizeReceiptItemsAndDiscounts({
              items: items.map((it) => ({
                name: it.name,
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                totalPrice: it.totalPrice,
                originalUnitPrice: it.originalUnitPrice,
                originalPrice: it.originalPrice,
                discountAmount: it.discountAmount,
                discountLabel: it.discountLabel,
                promotionGroup: it.promotionGroup,
                vatRate: it.vatRate,
                isCoperto: it.isCoperto,
                rawLine: it.rawText,
              })),
              existingBillDiscounts: extra?.billDiscounts ?? bill.billDiscounts,
              receiptCategory: resolvedCategory,
            })
          : null;

        const cleanSourceItems: LineItem[] = normalizedPass
          ? normalizedPass.items.map((it, idx) => ({
              id: `item_${Date.now()}_${idx}`,
              name: it.name,
              rawText: it.rawLine,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              totalPrice: it.totalPrice,
              ...(it.originalUnitPrice !== undefined
                ? { originalUnitPrice: it.originalUnitPrice }
                : {}),
              ...(it.originalPrice !== undefined ? { originalPrice: it.originalPrice } : {}),
              ...(it.discountAmount !== undefined ? { discountAmount: it.discountAmount } : {}),
              ...(it.discountLabel ? { discountLabel: it.discountLabel } : {}),
              promotionGroup: it.promotionGroup,
              ...(it.measurement ? { measurement: { ...it.measurement } } : {}),
              vatRate: it.vatRate,
              isCoperto: it.isCoperto,
              assignedParticipantIds: [],
              claimedQuantities: {},
            }))
          : items;

        const billCurrency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const resolvedBillDiscounts: BillDiscount[] = normalizedPass
          ? [...normalizedPass.billDiscounts]
          : extra?.billDiscounts !== undefined
          ? extra.billDiscounts.filter((d) => d && Number.isFinite(d.amount) && d.amount > 0)
          : extra?.scan
          ? []
          : bill.billDiscounts
          ? [...bill.billDiscounts]
          : [];
        const resolvedDiscountMinor =
          resolvedBillDiscounts.length > 0
            ? resolvedBillDiscounts.reduce(
                (s, d) => s + toScaledMinorUnits(d.amount, billCurrency),
                0
              )
            : extra?.billDiscounts?.length === 0 ? 0
            : extra?.discountTotal !== undefined
            ? Math.max(0, toScaledMinorUnits(extra.discountTotal, billCurrency))
            : extra?.scan
            ? Math.max(0, extra.scan.discountMinor)
            : toScaledMinorUnits(getEffectiveBillDiscountTotal(bill), billCurrency);

        const sanitizedItems = cleanSourceItems.map((item) => {
          const genuineCoperto =
            allowCoperto &&
            Boolean(item.isCoperto) &&
            isExplicitCoverOrServiceFee(item.name, resolvedCategory);
          if (genuineCoperto) {
            return {
              ...item,
              isCoperto: true,
              assignedParticipantIds: bill.participants.map((p) => p.id),
            };
          }
          return {
            ...item,
            isCoperto: false,
            assignedParticipantIds: item.isCoperto ? [] : item.assignedParticipantIds || [],
            claimedQuantities: item.isCoperto ? {} : item.claimedQuantities || {},
          };
        });

        const effectiveCopertoTotalMinor = allowCoperto
          ? sanitizedItems.some((it) => it.isCoperto)
            ? sanitizedItems
                .filter((it) => it.isCoperto)
                .reduce((sum, it) => sum + toScaledMinorUnits(it.totalPrice, billCurrency), 0)
            : toScaledMinorUnits(copertoTotal, billCurrency)
          : 0;
        const effectiveCopertoTotal = fromScaledMinorUnits(effectiveCopertoTotalMinor, billCurrency);

        const copertoQty = sanitizedItems
          .filter((item) => item.isCoperto)
          .reduce((sum, item) => sum + Math.max(1, Math.round(Number(item.quantity) || 1)), 0);
        const coversCount =
          copertoQty > 0 ? copertoQty : Math.max(bill.participants.length, 1);
        const copertoPerPerson =
          effectiveCopertoTotalMinor > 0
            ? roundToCurrency(effectiveCopertoTotal / coversCount, billCurrency)
            : 0;

        const itemsGrossMinor = sanitizedItems.reduce(
          (sum, it) => sum + toScaledMinorUnits(it.totalPrice, billCurrency),
          0
        );
        const netItemsGrandMinor = Math.max(0, itemsGrossMinor - resolvedDiscountMinor);
        const effectiveGrandMinor =
          grandTotal > 0 ? toScaledMinorUnits(grandTotal, billCurrency) : netItemsGrandMinor;

        const scan = extra?.scan;
        const retain = !scan && sameReceiptRows(bill.items, sanitizedItems) &&
          bill.taxSummary.grandTotal === grandTotal &&
          toScaledMinorUnits(bill.taxSummary.discount || 0, billCurrency) === resolvedDiscountMinor &&
          extra?.taxPrinted === undefined && extra?.vatBreakdown === undefined;
        const fees = (scan?.additionalTaxMinor ?? 0) + (scan?.roundingMinor ?? 0);
        if (scan && (scan.issues.length || (scan.printedTotal === null && scan.totalSource !== 'accepted_calculation') || (scan.roundingMinor ?? 0) < 0 || fees < 0 || netItemsGrandMinor + fees !== effectiveGrandMinor || scan.calculatedMinor !== effectiveGrandMinor)) {
          throw new Error('Receipt requires review');
        }

        const resolvedDiscountTotal = fromScaledMinorUnits(resolvedDiscountMinor, billCurrency);
        const effectiveGrandTotal = fromScaledMinorUnits(effectiveGrandMinor, billCurrency);
        const taxMinor = (scan?.includedTaxMinor ?? 0) + (scan?.additionalTaxMinor ?? 0);
        const subtotal = fromScaledMinorUnits(Math.max(0, effectiveGrandMinor - taxMinor), billCurrency);
        const taxPrinted = scan
          ? scan.includedTaxMinor !== null || scan.additionalTaxMinor > 0
          : Boolean(extra?.taxPrinted);

        const nextDraft: BillSession = {
          ...bill,
          receiptCategory: resolvedCategory,
          ...(extra?.receiptDate ? { receiptDate: extra.receiptDate } : scan ? { receiptDate: undefined } : {}),
          status: 'itemizing' as const,
          splitMode: 'by_item' as const,
          isManual: false,
          manualTotalAmount: undefined,
          items: sanitizedItems,
          billDiscounts: resolvedBillDiscounts.length > 0 ? resolvedBillDiscounts : undefined,
          discountTotal: resolvedDiscountTotal > 0 ? resolvedDiscountTotal : undefined,
          copertoPerPerson,
          taxSummary: retain ? bill.taxSummary : {
            ...bill.taxSummary,
            serviceCharge: scan ? 0 : bill.taxSummary.serviceCharge,
            unverifiedAdjustment: undefined,
            receiptRounding: scan ? fromScaledMinorUnits(scan.roundingMinor, billCurrency) : undefined,
            totalSource: scan ? scan.totalSource ?? 'printed' : undefined,
            copertoTotal: effectiveCopertoTotal,
            discount: resolvedDiscountTotal,
            grandTotal: effectiveGrandTotal,
            subtotal,
            totalVat: fromScaledMinorUnits(taxMinor, billCurrency),
            taxPrinted,
            ...(scan && scan.includedTaxMinor !== null
              ? { includedTax: fromScaledMinorUnits(scan.includedTaxMinor, billCurrency) }
              : { includedTax: undefined }),
            ...(scan && scan.additionalTaxMinor > 0
              ? { additionalTax: fromScaledMinorUnits(scan.additionalTaxMinor, billCurrency) }
              : { additionalTax: undefined }),
            ...(extra?.vatBreakdown && extra.vatBreakdown.length > 0
              ? { vatBreakdown: extra.vatBreakdown }
              : { vatBreakdown: undefined }),
          },
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'items_replaced',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setReceiptCategory: (billId, category) => {
    const normalized = normalizeReceiptCategory(category) || 'other';
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const allowCoperto = normalized === 'restaurant';
        const updatedItems = bill.items.map((item) => {
          if (!allowCoperto && item.isCoperto) {
            return {
              ...item,
              isCoperto: false,
              assignedParticipantIds: [],
              claimedQuantities: {},
            };
          }
          if (
            allowCoperto &&
            !item.isCoperto &&
            isExplicitCoverOrServiceFee(item.name, normalized)
          ) {
            return {
              ...item,
              isCoperto: true,
              assignedParticipantIds: bill.participants.map((p) => p.id),
              claimedQuantities: {},
            };
          }
          return item;
        });

        const totals =
          updatedItems.length > 0 && bill.splitMode !== 'even'
            ? recalculateBillTotalsFromItems(bill, updatedItems)
            : {
                items: updatedItems,
                copertoPerPerson: allowCoperto ? bill.copertoPerPerson : 0,
                taxSummary: {
                  ...bill.taxSummary,
                  copertoTotal: allowCoperto ? bill.taxSummary.copertoTotal : 0,
                },
              };

        const nextDraft: BillSession = {
          ...bill,
          receiptCategory: normalized,
          ...totals,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'category_changed',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  addItemToBill: (billId, itemData) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const defaultAssigned =
          itemData.assignedParticipantIds !== undefined
            ? itemData.assignedParticipantIds
            : bill.isManual || itemData.isCoperto
            ? bill.participants.map((p) => p.id)
            : [];

        const newItem: LineItem = {
          id: `item_${Date.now()}_${Math.random().toString(36).substring(5)}`,
          name: itemData.name,
          rawText: `${itemData.quantity} ${itemData.name} ${formatRawDecimal(itemData.quantity * itemData.unitPrice, getCurrencyDecimals(bill.currency))}`,
          quantity: itemData.quantity,
          unitPrice: itemData.unitPrice,
          totalPrice: roundToCurrency(itemData.totalPrice ?? itemData.quantity * itemData.unitPrice, bill.currency),
          vatRate: null,
          isCoperto: Boolean(itemData.isCoperto),
          assignedParticipantIds: defaultAssigned,
          claimedQuantities: {},
        };

        const updatedItems = [...bill.items, newItem];
        const totals = recalculateBillTotalsFromItems(bill, updatedItems);
        const nextDraft: BillSession = {
          ...bill,
          ...totals,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: itemData.isCoperto ? 'coperto_changed' : 'item_added',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  updateLineItem: (billId, itemId, updates) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        let isCopertoEdit = false;
        const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;
          if (item.isCoperto) isCopertoEdit = true;
          const newName = updates.name !== undefined ? updates.name : item.name;
          const newQuantity = updates.quantity !== undefined ? updates.quantity : item.quantity;
          const newUnitPrice =
            updates.unitPrice !== undefined
              ? roundToCurrency(updates.unitPrice, currency)
              : item.unitPrice;
          const newTotalPrice =
            updates.totalPrice !== undefined
              ? roundToCurrency(updates.totalPrice, currency)
              : updates.quantity === undefined && updates.unitPrice === undefined
              ? item.totalPrice
              : roundToCurrency(newQuantity * newUnitPrice, currency);
          const priceEdited = updates.unitPrice !== undefined || updates.totalPrice !== undefined;

          return {
            ...item,
            name: newName,
            quantity: newQuantity,
            unitPrice: newUnitPrice,
            totalPrice: newTotalPrice,
            ...(priceEdited
              ? {
                  originalPrice: undefined,
                  originalUnitPrice: undefined,
                  discountAmount: undefined,
                  discountLabel: undefined,
                  promotionGroup: undefined,
                }
              : {}),
          };
        });

        const totals = recalculateBillTotalsFromItems(bill, updatedItems);
        const nextDraft: BillSession = {
          ...bill,
          ...totals,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: isCopertoEdit ? 'coperto_changed' : 'item_updated',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  deleteLineItem: (billId, itemId) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const target = bill.items.find((it) => it.id === itemId);
        const updatedItems = bill.items.filter((it) => it.id !== itemId);
        const totals = recalculateBillTotalsFromItems(bill, updatedItems);
        const nextDraft: BillSession = {
          ...bill,
          ...totals,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: target?.isCoperto ? 'coperto_removed' : 'item_deleted',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  restoreLineItem: (billId, item, index) => {
    const nowIso = new Date().toISOString();
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        if (bill.items.some((it) => it.id === item.id)) return bill;
        const updatedItems = [...bill.items];
        const insertAt =
          typeof index === 'number' && Number.isFinite(index)
            ? Math.max(0, Math.min(updatedItems.length, Math.floor(index)))
            : updatedItems.length;
        updatedItems.splice(insertAt, 0, item);
        const totals = recalculateBillTotalsFromItems(bill, updatedItems);
        const nextDraft: BillSession = {
          ...bill,
          ...totals,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: item.isCoperto ? 'coperto_changed' : 'item_added',
          nowIso,
          markStructuralChange: true,
        }).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  toggleItemAssignment: (billId, itemId, participantId) => {
    const viewer = get().bills.find(b => b.id === billId)?.viewer;
    if (viewer && viewer.participantId !== participantId) return;
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;

        // Paid guests have completed their session and cannot edit item shares
        const targetParticipant = bill.participants.find((p) => p.id === participantId);
        const isGuestParticipant =
          targetParticipant &&
          !targetParticipant.isOrganizer &&
          targetParticipant.id !== bill.organizerId &&
          targetParticipant.id !== 'user_me';
        if (isGuestParticipant && targetParticipant.status === 'paid') {
          return bill;
        }

        const orgP = bill.participants.find(
          (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
        );
        const actorIsOrganizer = Boolean(
          orgP &&
            (participantId === orgP.id ||
              participantId === bill.organizerId ||
              participantId === 'user_me')
        );
        const actorAliasIds = new Set<string>([participantId]);
        if (actorIsOrganizer && orgP) {
          actorAliasIds.add(orgP.id);
          if (bill.organizerId) actorAliasIds.add(bill.organizerId);
          actorAliasIds.add('user_me');
        }

        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;

          // Regular items (!item.isCoperto) are never locked from deselection; check all aliases for actor
          const exists = item.assignedParticipantIds.some((id) => actorAliasIds.has(id));
          const currentClaimedMap = { ...(item.claimedQuantities || {}) };
          const hasExplicitClaim = Array.from(actorAliasIds).some(
            (id) => (currentClaimedMap[id] || 0) > 0
          );
          const isCurrentlyAssigned = exists || hasExplicitClaim;

          const newAssigned = isCurrentlyAssigned
            ? item.assignedParticipantIds.filter((id) => !actorAliasIds.has(id))
            : [...item.assignedParticipantIds, participantId];

          if (isCurrentlyAssigned) {
            actorAliasIds.forEach((id) => {
              delete currentClaimedMap[id];
            });
          } else if (!bill.isManual && item.quantity > 1 && !item.isCoperto) {
            // For multi-quantity receipt items, tapping the row claims 1 unit by default
            currentClaimedMap[participantId] = 1;
          }

          return {
            ...item,
            claimedQuantities: currentClaimedMap,
            assignedParticipantIds: newAssigned,
          };
        });
        let updatedParticipants = bill.participants;
        if (orgP && actorIsOrganizer && !bill.isManual) {
          const freshOrgDue = calculateParticipantShare(
            { ...bill, items: updatedItems },
            orgP.id
          ).totalDue;
          updatedParticipants = bill.participants.map((p) =>
            p.id === orgP.id
              ? p.status === 'paid'
                ? {
                    ...p,
                    paidAmount: freshOrgDue,
                    owedAmount: freshOrgDue,
                    needsAdjustment: false,
                    adjustmentReason: undefined,
                  }
                : {
                    ...p,
                    owedAmount: freshOrgDue,
                  }
              : p
          );
        }

        return applySettlementInvalidation(
          bill,
          { ...bill, items: updatedItems, participants: updatedParticipants },
          {
            reason: 'item_reassigned',
            nowIso: new Date().toISOString(),
            excludeOrganizer: actorIsOrganizer,
          }
        ).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
  },

  setItemClaimedQuantity: (billId, itemId, participantId, targetQty) => {
    const viewer = get().bills.find(b => b.id === billId)?.viewer;
    if (viewer && viewer.participantId !== participantId) return;
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;

        // Paid guests have completed their session and cannot edit item shares
        const targetParticipant = bill.participants.find((p) => p.id === participantId);
        const isGuestParticipant =
          targetParticipant &&
          !targetParticipant.isOrganizer &&
          targetParticipant.id !== bill.organizerId &&
          targetParticipant.id !== 'user_me';
        if (isGuestParticipant && targetParticipant.status === 'paid') {
          return bill;
        }

        const orgP = bill.participants.find(
          (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
        );
        const actorIsOrganizer = Boolean(
          orgP &&
            (participantId === orgP.id ||
              participantId === bill.organizerId ||
              participantId === 'user_me')
        );
        const actorAliasIds = new Set<string>([participantId]);
        if (actorIsOrganizer && orgP) {
          actorAliasIds.add(orgP.id);
          if (bill.organizerId) actorAliasIds.add(bill.organizerId);
          actorAliasIds.add('user_me');
        }

        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;

          const currentClaimedMap = { ...(item.claimedQuantities || {}) };
          let otherTotal = 0;
          Object.entries(currentClaimedMap).forEach(([pId, q]) => {
            if (!actorAliasIds.has(pId)) otherTotal += q;
          });

          const maxPossible = Math.max(Math.floor(item.quantity) - otherTotal, 0);
          const intTarget = Number.isFinite(targetQty) ? Math.floor(targetQty) : 0;
          const validQty = Math.max(0, Math.min(intTarget, maxPossible));

          actorAliasIds.forEach((id) => {
            delete currentClaimedMap[id];
          });
          if (validQty > 0) {
            currentClaimedMap[participantId] = validQty;
          }

          const newAssigned = Object.keys(currentClaimedMap).filter(
            (id) => (currentClaimedMap[id] || 0) > 0
          );

          return {
            ...item,
            claimedQuantities: currentClaimedMap,
            assignedParticipantIds: newAssigned,
          };
        });

        let updatedParticipants = bill.participants;
        if (orgP && actorIsOrganizer && !bill.isManual) {
          const freshOrgDue = calculateParticipantShare(
            { ...bill, items: updatedItems },
            orgP.id
          ).totalDue;
          updatedParticipants = bill.participants.map((p) =>
            p.id === orgP.id
              ? p.status === 'paid'
                ? {
                    ...p,
                    paidAmount: freshOrgDue,
                    owedAmount: freshOrgDue,
                    needsAdjustment: false,
                    adjustmentReason: undefined,
                  }
                : {
                    ...p,
                    owedAmount: freshOrgDue,
                  }
              : p
          );
        }

        return applySettlementInvalidation(
          bill,
          { ...bill, items: updatedItems, participants: updatedParticipants },
          {
            reason: 'item_reassigned',
            nowIso: new Date().toISOString(),
            excludeOrganizer: actorIsOrganizer,
          }
        ).bill;
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
  },

  setTipPercentage: (billId, tipPercentage) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const nextDraft: BillSession = {
          ...bill,
          tipPercentage,
          tipCustomAmount: undefined,
          structuralUpdatedAt: nowIso,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'tip_changed',
          nowIso,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setTipCustomAmount: (billId, amount) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const nextDraft: BillSession = {
          ...bill,
          tipPercentage: 0,
          tipCustomAmount: Math.max(0, amount),
          structuralUpdatedAt: nowIso,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'tip_changed',
          nowIso,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setTip: (billId, tipPercentage, tipCustomAmount) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const nextDraft: BillSession = {
          ...bill,
          tipPercentage,
          tipCustomAmount:
            tipCustomAmount !== undefined && tipCustomAmount > 0
              ? tipCustomAmount
              : undefined,
          structuralUpdatedAt: nowIso,
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'tip_changed',
          nowIso,
        }).bill;
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  markParticipantPaid: (billId, participantId, method, amount) => {
    const viewer = get().bills.find(b => b.id === billId)?.viewer;
    if (viewer) return;
    const owner = get().ownerUserId;
    if (owner && !get().bills.some(b => b.id === billId && b.organizerId === owner)) return;
    let changed = false;
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
        if (!isExactPaymentAmount(amount, currency)) return bill;
        const roundedAmount = roundToCurrency(amount, currency);
        const amountMinor = toScaledMinorUnits(roundedAmount, currency);
        const existingP = bill.participants.find((p) => p.id === participantId);
        if (!existingP) return bill;
        const existingPaidMinor = toScaledMinorUnits(existingP.paidAmount || 0, currency);
        const existingPaidCurrency = normalizeCurrencyCode(existingP.paidCurrency || currency) || currency;
        // Idempotency guard: repeated markParticipantPaid with identical amount/currency/method is a no-op
        if (
          !existingP.autoCovered &&
          !existingP.needsAdjustment &&
          existingP.status === 'paid' &&
          existingPaidCurrency === currency &&
          existingPaidMinor === amountMinor &&
          (existingP.paymentMethod === method || existingP.paymentMethodUsed === method)
        ) {
          return bill;
        }
        changed = true;

        const updatedParticipants = bill.participants.map((p) => {
          if (p.id !== participantId) return p;
          return {
            ...p,
            status: 'paid' as const,
            paid: true,
            autoCovered: false,
            paidAmount: roundedAmount,
            paidCurrency: currency,
            owedAmount: calculateBillAllocation(bill).byParticipantId[p.id].totalDue,
            paidAt: new Date().toISOString(),
            paymentMethod: method,
            needsAdjustment: false,
            adjustmentReason: undefined,
            previouslyPaidAmount: undefined,
            previouslyPaidCurrency: undefined,
            previousPaidAt: undefined,
            previousPaymentStatus: undefined,
          };
        });

        const allocation = calculateBillAllocation({ ...bill, participants: updatedParticipants });
        return {
          ...bill,
          participants: updatedParticipants,
          status: allocation.isFullySettled ? ('settled' as const) : ('collecting' as const),
        };
      });
      return changed ? { bills } : state;
    });
    if (changed) {
      const updated = get().bills.find((b) => b.id === billId);
      if (updated) {
        get().enqueueBillSave(updated, participantId);
      }
    }
  },

  markParticipantPendingConfirmation: async (billId, participantId, methodUsed, amount) => {
    const target = get().bills.find(b => b.id === billId);
    const seat = target?.participants.find(p => p.id === participantId);
    const owner = get().ownerUserId;
    if (target?.viewer && (target.viewer.account !== owner || target.viewer.role !== 'guest')) return false;
    if (owner && target?.organizerId !== owner && seat && !seat.userId && seat.id !== owner) return false;
    if (!target || !seat || (target.viewer && target.viewer.participantId !== participantId)) return false;
    const currency = normalizeCurrencyCode(target.currency) || 'EUR';
    const expectedDue = calculateBillAllocation(target).byParticipantId[participantId]?.totalDue ?? 0;
    const expectedMinor = toScaledMinorUnits(expectedDue, currency);
    if (
      isParticipantEffectivelySettled(seat) ||
      seat.status === 'pending_confirmation' ||
      target.status === 'settled' ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount !== expectedDue ||
      (seat.userId && owner !== seat.userId && owner !== target.organizerId)
    ) return false;
    const exactAmount = fromScaledMinorUnits(expectedMinor, currency);
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedParticipants = bill.participants.map((p) => {
          if (p.id !== participantId) return p;
          if (isParticipantEffectivelySettled(p)) return p;
          return {
            ...p,
            status: 'pending_confirmation' as const,
            paid: false,
            autoCovered: false,
            paidAmount: exactAmount,
            paidCurrency: currency,
            owedAmount: exactAmount,
            paidAt: new Date().toISOString(),
            paymentMethod: methodUsed,
            paymentMethodUsed: methodUsed === 'cash' || methodUsed === 'sepa' || methodUsed === 'paypal' ||
              methodUsed === 'wise' || methodUsed === 'revolut' ? methodUsed : undefined,
            needsAdjustment: false,
            adjustmentReason: undefined,
          };
        });
        return {
          ...bill,
          participants: updatedParticipants,
          status: bill.status === 'settled' ? ('settled' as const) : ('collecting' as const),
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    return updated ? get().enqueueBillSave(updated, participantId) : false;
  },

  confirmParticipantPaid: (billId, participantId, amount) => {
    const viewer = get().bills.find(b => b.id === billId)?.viewer;
    if (viewer) return;
    const owner = get().ownerUserId;
    if (owner && !get().bills.some(b => b.id === billId && b.organizerId === owner)) return;
    let changed = false;
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
        const existingP = bill.participants.find((p) => p.id === participantId);
        if (!existingP) return bill;
        const allocation = calculateBillAllocation(bill);
        const breakdownAmount = allocation.byParticipantId[participantId]?.totalDue ?? 0;
        if (amount !== undefined && !isExactPaymentAmount(amount, currency)) return bill;
        if (existingP.status === 'pending_confirmation' && existingP.paidCurrency &&
            existingP.paidCurrency !== currency) return bill;
        const resolvedAmount = roundToCurrency(
          amount !== undefined
            ? amount
            : existingP.paidAmount && existingP.paidAmount > 0 && (!existingP.paidCurrency || existingP.paidCurrency === currency)
            ? existingP.paidAmount
            : breakdownAmount,
          currency
        );
        if (resolvedAmount <= 0) return bill;
        const resolvedMinor = toScaledMinorUnits(resolvedAmount, currency);
        const existingPaidMinor = toScaledMinorUnits(existingP.paidAmount || 0, currency);
        const existingPaidCurrency = normalizeCurrencyCode(existingP.paidCurrency || currency) || currency;
        // Idempotency guard: repeated confirmParticipantPaid never duplicates or rewrites paidAt
        if (
          !existingP.autoCovered &&
          !existingP.needsAdjustment &&
          existingP.status === 'paid' &&
          existingPaidCurrency === currency &&
          existingPaidMinor === resolvedMinor
        ) {
          return bill;
        }
        changed = true;

        const updatedParticipants = bill.participants.map((p) => {
          if (p.id !== participantId) return p;
          return {
            ...p,
            status: 'paid' as const,
            paid: true,
            autoCovered: false,
            paidAmount: resolvedAmount,
            paidCurrency: currency,
            owedAmount: breakdownAmount,
            // A pending report's timestamp predates organizer confirmation.
            paidAt: p.status === 'pending_confirmation' ? new Date().toISOString() : p.paidAt || new Date().toISOString(),
            paymentMethod: p.paymentMethodUsed || p.paymentMethod || 'sepa',
            needsAdjustment: false,
            adjustmentReason: undefined,
            previouslyPaidAmount: undefined,
            previouslyPaidCurrency: undefined,
            previousPaidAt: undefined,
            previousPaymentStatus: undefined,
          };
        });

        const nextAllocation = calculateBillAllocation({ ...bill, participants: updatedParticipants });
        return {
          ...bill,
          participants: updatedParticipants,
          status: nextAllocation.isFullySettled ? ('settled' as const) : ('collecting' as const),
        };
      });
      return changed ? { bills } : state;
    });
    if (changed) {
      const updated = get().bills.find((b) => b.id === billId);
      if (updated) {
        get().enqueueBillSave(updated);
      }
    }
  },

  getBillShareBreakdown: (billId, participantId) => {
    const bill = get().bills.find((b) => b.id === billId);
    return calculateParticipantShare(bill, participantId);
  },

  getActiveBill: () => {
    const { bills, activeBillId } = get();
    return (activeBillId ? bills.find(b => b.id === activeBillId) : bills.find(b => !b.viewer)) ?? null;
  },

  getTotalBalances: () => {
    const { bills, ownerUserId } = get();
    const activeUserId = ownerUserId || useAuthStore.getState().user?.id || null;
    const accum = new Map<
      string,
      { toCollectMinor: number; settledMinor: number; totalVolumeMinor: number; billCount: number }
    >();

    bills.forEach((bill) => {
      if (bill.viewer || (activeUserId && !isBillOrganizedByUser(bill, activeUserId))) {
        return;
      }
      const currency = normalizeCurrencyCode(bill.currency) || 'EUR';
      const allocation = calculateBillAllocation(bill);
      if (allocation.receiptTotalMinor <= 0) {
        return;
      }

      const bucket = accum.get(currency) || {
        toCollectMinor: 0,
        settledMinor: 0,
        totalVolumeMinor: 0,
        billCount: 0,
      };
      bucket.billCount += 1;
      bucket.totalVolumeMinor += allocation.receiptTotalMinor;

      let friendsPaidMinor = 0;
      let friendsPendingMinor = 0;

      bill.participants.forEach((p) => {
        if (isOrganizerParticipant(bill, p)) return;
        const entry = allocation.byParticipantId[p.id];
        if (!entry) return;
        friendsPaidMinor += entry.settledMinor;
        friendsPendingMinor += entry.remainingDueMinor;
      });

      bucket.settledMinor += friendsPaidMinor;
      bucket.toCollectMinor += friendsPendingMinor + allocation.unallocatedPreTipMinor;

      accum.set(currency, bucket);
    });

    const supportedOrder = new Map<string, number>(
      SUPPORTED_CURRENCIES.map((c, idx) => [c.code, idx])
    );
    const orderedCodes = Array.from(accum.keys()).sort((a, b) => {
      const aRank = supportedOrder.get(a) ?? 999;
      const bRank = supportedOrder.get(b) ?? 999;
      if (aRank !== bRank) return aRank - bRank;
      return a < b ? -1 : a > b ? 1 : 0;
    });

    const byCurrency: Record<string, CurrencyBalanceSummary> = {};
    const currencies: CurrencyBalanceSummary[] = [];

    for (const code of orderedCodes) {
      const bucket = accum.get(code)!;
      const summary: CurrencyBalanceSummary = {
        currency: code,
        toCollectMinor: bucket.toCollectMinor,
        settledMinor: bucket.settledMinor,
        totalVolumeMinor: bucket.totalVolumeMinor,
        toCollect: fromScaledMinorUnits(bucket.toCollectMinor, code),
        settled: fromScaledMinorUnits(bucket.settledMinor, code),
        totalVolume: fromScaledMinorUnits(bucket.totalVolumeMinor, code),
        billCount: bucket.billCount,
      };
      byCurrency[code] = summary;
      currencies.push(summary);
    }

    return { byCurrency, currencies };
  },

  retireInvitation: id => {
    // An expired or missing guest link says nothing about the organizer's
    // own draft or offline create. Only a tombstone or retirement can remove it.
    const { ownerUserId, bills } = get();
    if (ownerUserId && bills.some(b => b.id === id && !b.viewer && b.organizerId === ownerUserId)) return;
    clearGuestBillStorage(id);
    get().upsertBill({ id, deletedAt: new Date().toISOString() } as SyncableBillSession);
  },

  applyAuthoritativeRetirement: (billIds, options) => {
    const cleanIds = Array.from(
      new Set(billIds.map((raw) => (typeof raw === 'string' ? raw.trim() : '')).filter(Boolean))
    );
    if (cleanIds.length === 0) return true;
    const retiredSet = new Set(cleanIds);
    const now = Date.now();
    const state = get();
    const ownerId = state.ownerUserId;
    if (ownerId && useAuthStore.getState().user?.id !== ownerId) {
      return false;
    }

    for (const bill of state.bills) {
      if (retiredSet.has(bill.id) && bill.receiptImageUrl) {
        revokeBlobUrl(bill.receiptImageUrl);
      }
    }
    for (const id of cleanIds) {
      clearGuestBillStorage(id);
    }

    const nextPendingWrites = { ...state.pendingWrites };
    const nextSyncConflicts = { ...state.syncConflicts };
    const nextDeletedIds = { ...state.deletedBillIds };
    const nextRetiredIds = { ...state.retiredBillIds };

    for (const id of cleanIds) {
      delete nextPendingWrites[id];
      delete nextSyncConflicts[id];
      if (!nextDeletedIds[id]) nextDeletedIds[id] = now;
      if (!nextRetiredIds[id]) nextRetiredIds[id] = now;
    }

    const nextBills = state.bills.filter((b) => !retiredSet.has(b.id));
    const nextPendingUpserts = state.pendingUpsertIds.filter((id) => !retiredSet.has(id));
    const nextPendingDeletes = state.pendingDeleteIds.filter((id) => !retiredSet.has(id));
    const nextActiveId =
      state.activeBillId && retiredSet.has(state.activeBillId) ? null : state.activeBillId;

    set({
      bills: nextBills,
      activeBillId: nextActiveId,
      pendingWrites: nextPendingWrites,
      pendingUpsertIds: nextPendingUpserts,
      pendingDeleteIds: nextPendingDeletes,
      syncConflicts: nextSyncConflicts,
      deletedBillIds: nextDeletedIds,
      retiredBillIds: nextRetiredIds,
    });

    if (!ownerId) {
      return true;
    }

    cleanupRetiredManualDraft(ownerId, retiredSet);
    const recorded = recordAuthoritativeRetiredIds(ownerId, cleanIds, options?.generation, now);
    if (!recorded) return false;

    // Verify durable bill-store read-back before callers mark migration complete
    try {
      const key = getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, ownerId);
      const raw = readPersistentPrimarySync(key);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed?.state?.ownerUserId !== ownerId) return false;
      const persistedBills: Array<{ id?: string }> = Array.isArray(parsed?.state?.bills)
        ? parsed.state.bills
        : [];
      if (persistedBills.some((b) => b?.id && retiredSet.has(b.id))) return false;
      const persistedRetired: Record<string, number> = parsed?.state?.retiredBillIds || {};
      return cleanIds.every((id) => Boolean(persistedRetired[id])) &&
        clearDeferredRetirementIds(ownerId, cleanIds);
    } catch {
      return false;
    }
  },

  receiveInvitation: bill => {
    const state = get();
    const previous = state.bills.find(b => b.id === bill.id);
    if (!previous || !bill.viewer || bill.viewer.account !== state.ownerUserId ||
        (previous.syncRevision ?? 0) > (bill.syncRevision ?? 0)) return;
    const write = state.pendingWrites[bill.id];
    if (write) {
      const seat = bill.participants.find(p => p.id === write.actor);
      const local = previous.participants.find(p => p.id === write.actor);
      if (seat && seat.status !== 'paid' && local && seat.membershipId === local.membershipId &&
          bill.viewer.participantId === write.actor && previous.hostRevision === bill.hostRevision) return;
      guestSession.remove(guestReportKey(bill.id));
      set({ ...withoutWrite(state, bill.id), syncConflicts: { ...state.syncConflicts, [bill.id]: seat?.status !== 'paid' } });
    }
    get().upsertBill(bill);
  },

  upsertBill: (incomingBill) => {
    const asSyncable = incomingBill as SyncableBillSession;
    const { ownerUserId, bills } = get();
    const previous = bills.find(b => b.id === incomingBill.id);
    if (!asSyncable.deletedAt && (incomingBill.viewer
      ? incomingBill.viewer.account !== ownerUserId
      : previous?.viewer || (ownerUserId && incomingBill.organizerId !== ownerUserId && !previous))) return;
    const lostAccess = !incomingBill.viewer && ownerUserId && previous && previous.organizerId !== ownerUserId &&
      isBillOwnedByUser(previous, ownerUserId) && !isBillOwnedByUser(incomingBill, ownerUserId) &&
      !get().pendingWrites[incomingBill.id];
    if (asSyncable?.deletedAt || lostAccess) {
      clearGuestBillStorage(incomingBill.id);
      set((state) => ({
        ...withoutWrite(state, incomingBill.id),
        deletedBillIds: { ...state.deletedBillIds, [incomingBill.id]: Date.now() },
        bills: state.bills.filter((b) => b.id !== incomingBill.id),
        activeBillId:
          state.activeBillId === incomingBill.id
            ? null
            : state.activeBillId,
      }));
      return;
    }
    set((state) => {
      if (state.deletedBillIds[incomingBill.id] || state.retiredBillIds[incomingBill.id] || state.pendingDeleteIds.includes(incomingBill.id)) return state;
      if (incomingBill.viewer || incomingBill.syncRevision !== undefined || previous?.syncRevision !== undefined) {
        if (state.pendingWrites[incomingBill.id] ||
            (previous?.syncRevision ?? 0) > (incomingBill.syncRevision ?? 0)) return state;
        if (JSON.stringify(previous) === JSON.stringify(incomingBill)) return state;
        return { bills: previous ? state.bills.map(b => b === previous ? withPreview(previous, incomingBill) : b) : [incomingBill, ...state.bills] };
      }
      const effectiveIncoming = BillSyncService.applyPendingLocalActor(incomingBill);
      const existingIndex = state.bills.findIndex((b) => b.id === effectiveIncoming.id);
      if (existingIndex !== -1) {
        const existing = state.bills[existingIndex];
        let mergedBill = BillSyncService.mergeBillSessions(existing, effectiveIncoming);

        const hasLocalItems = Array.isArray(existing.items) && existing.items.length > 0;
        const hasIncomingItems =
          Array.isArray(effectiveIncoming.items) && effectiveIncoming.items.length > 0;

        // Never wipe local items if incoming cloud bill has empty items
        if (hasLocalItems && !hasIncomingItems) {
          mergedBill = {
            ...mergedBill,
            items: existing.items,
            taxSummary: existing.taxSummary?.grandTotal ? existing.taxSummary : effectiveIncoming.taxSummary,
            copertoPerPerson: existing.copertoPerPerson || effectiveIncoming.copertoPerPerson,
          };
        }

        // Skip state mutation if mergedBill is identical to existing (prevents multi-tab twitching & localStorage churn)
        if (JSON.stringify(existing) === JSON.stringify(mergedBill)) {
          return state;
        }

        const updated = [...state.bills];
        updated[existingIndex] = withPreview(existing, mergedBill);
        return { bills: updated, activeBillId: state.activeBillId || effectiveIncoming.id };
      }
      return {
        bills: [effectiveIncoming, ...state.bills],
        activeBillId: state.activeBillId || effectiveIncoming.id,
      };
    });
  },

  createGroup: (name, emoji) => {
    const cleanName = name.trim();
    const newId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newGroup: BillGroup = {
      id: newId,
      name: cleanName || 'Trip Group',
      emoji: emoji?.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    set((state) => ({
      groups: [newGroup, ...(state.groups || [])],
      pendingGroupSync: true,
    }));
    const ownerId = get().ownerUserId;
    if (ownerId) {
      const groups = get().groups;
      void BillSyncService.saveUserGroupsToCloud(
        ownerId,
        get().groups,
        useAuthStore.getState().user?.email,
        get().deletedGroupIds
      ).then((ok) => {
        if (ok && groups === get().groups && ownerId === get().ownerUserId) set({ pendingGroupSync: false });
      });
    }
    return newId;
  },

  renameGroup: (groupId, newName) => {
    const cleanName = newName.trim();
    if (!cleanName) return;
    const nowIso = new Date().toISOString();
    const affectedIds: string[] = [];
    set((state) => ({
      groups: (state.groups || []).map((g) =>
        g.id === groupId ? { ...g, name: cleanName } : g
      ),
      pendingGroupSync: true,
      bills: state.bills.map((b) => {
        if (b.groupId === groupId) {
          affectedIds.push(b.id);
          return { ...b, groupName: cleanName, updatedAt: nowIso } as SyncableBillSession;
        }
        return b;
      }),
    }));
    const ownerId = get().ownerUserId;
    if (ownerId) {
      const groups = get().groups;
      void BillSyncService.saveUserGroupsToCloud(
        ownerId,
        get().groups,
        useAuthStore.getState().user?.email,
        get().deletedGroupIds
      ).then((ok) => {
        if (ok && groups === get().groups && ownerId === get().ownerUserId) set({ pendingGroupSync: false });
      });
    }
    affectedIds.forEach((bId) => {
      const updated = get().bills.find((b) => b.id === bId);
      if (updated) get().enqueueBillSave(updated);
    });
  },

  deleteGroup: async (groupId) => {
    const nowIso = new Date().toISOString();
    const affectedIds: string[] = [];
    set((state) => ({
      groups: (state.groups || []).filter((g) => g.id !== groupId),
      deletedGroupIds: {
        ...state.deletedGroupIds,
        [groupId]: Date.now(),
      },
      pendingGroupSync: true,
      bills: state.bills.map((b) => {
        if (b.groupId === groupId) {
          affectedIds.push(b.id);
          return {
            ...b,
            groupId: undefined,
            groupName: undefined,
            updatedAt: nowIso,
          } as SyncableBillSession;
        }
        return b;
      }),
    }));

    // Detach and re-sync linked child bills so they remain safely ungrouped across devices
    affectedIds.forEach((bId) => {
      const updated = get().bills.find((b) => b.id === bId);
      if (updated) get().enqueueBillSave(updated);
    });

    const ownerId = get().ownerUserId;
    if (!ownerId) {
      return { success: true, queued: true };
    }

    const groups = get().groups;
    const ok = await BillSyncService.saveUserGroupsToCloud(
      ownerId,
      get().groups,
      useAuthStore.getState().user?.email,
      get().deletedGroupIds
    );
    if (ok) {
      if (groups === get().groups && ownerId === get().ownerUserId) set({ pendingGroupSync: false });
      return { success: true };
    }

    const lastError = BillSyncService.getLastSyncError() || undefined;
    const isPermissionError = Boolean(
      lastError &&
        /rls|permission|policy|unauthorized|forbidden|42501/i.test(lastError)
    );
    return {
      success: false,
      queued: !isPermissionError,
      error: lastError,
    };
  },

  assignBillToGroup: (billId, groupId) => {
    const targetGroup = groupId
      ? (get().groups || []).find((g) => g.id === groupId)
      : undefined;
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((b) =>
        b.id === billId
          ? ({
              ...b,
              groupId: targetGroup ? targetGroup.id : undefined,
              groupName: targetGroup ? targetGroup.name : undefined,
              updatedAt: nowIso,
            } as SyncableBillSession)
          : b
      ),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  syncOrganizerBankDetails: (
    iban: string,
    bankName: string,
    accountHolder: string,
    paymentHandles?: PaymentHandles
  ) => {
    const { user, isAuthenticated } = useAuthStore.getState();
    const { ownerUserId, bills } = get();
    if (!isAuthenticated || !user?.id || (ownerUserId && ownerUserId !== user.id)) return;

    const changed: BillSession[] = [];
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const nextBills = bills.map((bill) => {
      if (payoutOrganizerId(bill) !== user.id) return bill;
      const fields = organizerPayoutFields({
        iban,
        bankName,
        ibanHolderName: accountHolder,
        revtag: paymentHandles ? paymentHandles.revolutTag : bill.organizerRevolutTag,
        paypalUsername: paymentHandles ? paymentHandles.paypalUsername : bill.organizerPaypalUsername,
        wiseTag: paymentHandles ? paymentHandles.wiseTag : bill.organizerWiseTag,
      });
      const keys = Object.keys(fields) as (keyof typeof fields)[];
      if (keys.every((key) => fields[key] === bill[key])) return bill;
      // Advance the last observed payout revision even if the previous edit
      // happened in this millisecond or on a device with a faster clock.
      const previous = Date.parse(bill.organizerPayoutUpdatedAt || '');
      const organizerPayoutUpdatedAt = previous >= now ? new Date(previous + 1).toISOString() : nowIso;
      const updated = { ...bill, ...fields, organizerPayoutUpdatedAt, updatedAt: nowIso };
      changed.push(updated);
      return updated;
    });

    if (changed.length === 0) return;
    set({ bills: nextBills });
    changed.forEach((bill) => get().enqueueBillSave(bill));
  },

  resetStore: () => {
    const currentBills = get().bills;
    scope++;
    currentBills.forEach((b) => {
      if (b.receiptImageUrl) {
        revokeBlobUrl(b.receiptImageUrl);
      }
    });
    BillSyncService.resetSyncState();
    set({
      bills: [],
      groups: [],
      activeBillId: null,
      ownerUserId: null,
      syncConflicts: {},
      pendingWrites: {},
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
      retiredBillIds: {},
      deletedGroupIds: {},
      pendingGroupSync: false,
    });
    removePersistentItemSync('quota_bills_storage');
  },

  hydrateForUser: async (userId: string | null) => {
    const normalizedId = userId && userId.trim().length > 0 ? userId.trim() : null;
    const currentOwner = get().ownerUserId;
    if (normalizedId && useAuthStore.getState().user?.id !== normalizedId) return;

    if (currentOwner !== normalizedId) {
      scope++;
      // Immediately clear in-memory bills & sync queues BEFORE switching storage scope or fetching
      get().bills.forEach((b) => {
        if (b.receiptImageUrl) revokeBlobUrl(b.receiptImageUrl);
      });
      BillSyncService.resetSyncState();
      set({
        bills: [],
        groups: [],
        activeBillId: null,
        ownerUserId: null,
        syncConflicts: {},
        pendingWrites: {},
        pendingUpsertIds: [],
        pendingDeleteIds: [],
        deletedBillIds: {},
        retiredBillIds: {},
        deletedGroupIds: {},
        pendingGroupSync: false,
      });
      removePersistentItemSync('quota_bills_storage');
    }

    setActiveStorageUserId(normalizedId);

    if (!normalizedId) {
      return;
    }

    const userEmail = useAuthStore.getState().user?.email;
    let writes: Record<string, PendingWrite> = {};

    // Hydrate strictly from this user's namespaced local storage key
    let localBills: BillSession[] = [];
    let localGroups: BillGroup[] = [];
    let localPendingUpserts: string[] = [];
    let localPendingDeletes: string[] = [];
    let localDeletedIds: Record<string, number> = {};
    let localRetiredIds: Record<string, number> = {};
    let localDeletedGroupIds: Record<string, number> = {};
    let localPendingGroupSync = false;
    let localActiveId: string | null = null;
    try {
      const raw = getPersistentItemSync(
        getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, normalizedId)
      );
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.state.ownerUserId && parsed.state.ownerUserId !== normalizedId) return;
        writes = parsed.state.pendingWrites || {};
        const candidateBills: SyncableBillSession[] = Array.isArray(parsed.state.bills) ? parsed.state.bills : [];
        localBills = candidateBills.map(bill => {
          bill.receiptImageUrl = !bill.viewer && bill.organizerId === normalizedId
            ? sanitizeReceiptUrlForPersistence(bill.receiptImageUrl) : remoteReceiptUrl(bill.receiptImageUrl);
          // A legacy alias alone proves nothing. Require a bound organizer or a
          // locally created record from this exact account namespace.
          const org = bill.participants?.find(p => p.isOrganizer);
          if (bill.organizerId === 'user_me' && (org?.userId === normalizedId ||
              (!org?.userId && parsed.state.ownerUserId === normalizedId && writes[bill.id]?.create))) {
            return { ...bill, organizerId: normalizedId };
          }
          return bill;
        }).filter(bill => !bill.deletedAt && isBillOwnedByUser(bill, normalizedId, userEmail));
        if (parsed?.state?.deletedGroupIds && typeof parsed.state.deletedGroupIds === 'object') {
          localDeletedGroupIds = parsed.state.deletedGroupIds;
        }
        if (Array.isArray(parsed?.state?.groups)) {
          localGroups = parsed.state.groups.filter((g: BillGroup) => !localDeletedGroupIds[g.id]);
        }
        if (Array.isArray(parsed?.state?.pendingUpsertIds)) {
          localPendingUpserts = parsed.state.pendingUpsertIds;
        }
        if (Array.isArray(parsed?.state?.pendingDeleteIds)) {
          localPendingDeletes = parsed.state.pendingDeleteIds;
        }
        if (parsed?.state?.deletedBillIds && typeof parsed.state.deletedBillIds === 'object') {
          localDeletedIds = parsed.state.deletedBillIds;
        }
        if (parsed?.state?.retiredBillIds && typeof parsed.state.retiredBillIds === 'object') {
          localRetiredIds = { ...parsed.state.retiredBillIds };
        }
        if (typeof parsed?.state?.pendingGroupSync === 'boolean') {
          localPendingGroupSync = parsed.state.pendingGroupSync;
        }
        localActiveId = parsed?.state?.activeBillId || localBills[0]?.id || null;
      }
    } catch {}

    const cachedRetired = getCachedRetiredBillIds(normalizedId);
    cachedRetired.forEach((id) => {
      if (!localRetiredIds[id]) localRetiredIds[id] = Date.now();
      if (!localDeletedIds[id]) localDeletedIds[id] = Date.now();
    });
    localBills = localBills.filter(
      (b) => !localDeletedIds[b.id] && !localRetiredIds[b.id] && !localPendingDeletes.includes(b.id)
    );
    localPendingDeletes = localPendingDeletes.filter((id) => !localRetiredIds[id]);
    if (localActiveId && localRetiredIds[localActiveId]) {
      localActiveId = null;
    }
    const pendingWrites: Record<string, PendingWrite> = {};
    for (const bill of localBills) {
      if (!localPendingUpserts.includes(bill.id) && !writes[bill.id]?.create) continue;
      const actor = writes[bill.id]?.actor || bill.participants.find(p => p.userId === normalizedId)?.id;
      if (bill.organizerId !== normalizedId && (!actor || !bill.participants.some(p =>
          p.id === actor && (p.userId || p.id) === normalizedId))) continue;
      pendingWrites[bill.id] = writes[bill.id] || { actor, revision: 1 };
    }
    set({
      pendingWrites,
      bills: localBills,
      groups: localGroups,
      activeBillId: localActiveId,
      ownerUserId: normalizedId,
      pendingUpsertIds: Object.keys(pendingWrites),
      pendingDeleteIds: localPendingDeletes,
      deletedBillIds: localDeletedIds,
      retiredBillIds: localRetiredIds,
      deletedGroupIds: localDeletedGroupIds,
      pendingGroupSync: localPendingGroupSync,
    });

    // Reconcile with Supabase cloud strictly after local namespace hydration
    await get().syncFromCloud();
  },

  syncFromCloud: async () => {
    const ownerId = get().ownerUserId;
    if (!ownerId || useAuthStore.getState().user?.id !== ownerId) return;
    const userEmail = useAuthStore.getState().user?.email;

    try {
      const epoch = scope;
      const sequence = ++readSequence;
      const current = () => scope === epoch && get().ownerUserId === ownerId &&
        useAuthStore.getState().user?.id === ownerId && sequence === readSequence;
      await BillSyncService.waitForPendingSaves();
      if (!current()) return;

      // Authoritative Phase 4.6 cache migration check before draining queues.
      // Stays strictly inactive when the server capability is absent, offline, or invalid.
      const preMigrationState = loadCacheMigrationState(ownerId);
      const deferredBefore = preMigrationState.deferredRetirementIds || [];
      const draftBillId = loadManualBillDraft(undefined, ownerId)?.billId ?? null;
      const candidateIds = [
        ...get().bills.map((b) => b.id),
        ...Object.keys(get().pendingWrites),
        ...(get().pendingUpsertIds || []),
        ...(get().pendingDeleteIds || []),
        ...deferredBefore,
        ...(get().activeBillId ? [get().activeBillId!] : []),
        ...(draftBillId ? [draftBillId] : []),
      ];
      const retirementCheck = await BillSyncService.checkRetiredBills(ownerId, candidateIds);
      if (!current()) return;
      if (retirementCheck.capabilityAvailable && retirementCheck.generation) {
        const migrationState = loadCacheMigrationState(ownerId);
        // A crash can separate a durable retirement from removal of the
        // corresponding hold, including a QP045 with no principal binding.
        const confirmed = new Set(migrationState.retiredBillIds);
        const interrupted = deferredBefore.filter(id => confirmed.has(id) && !retirementCheck.retiredIds.has(id));
        if (interrupted.length) get().applyAuthoritativeRetirement(interrupted);
        if (!current()) return;
        const needsRun =
          migrationState.generation !== retirementCheck.generation ||
          migrationState.status !== 'completed' ||
          retirementCheck.retiredIds.size > 0;
        if (needsRun) {
          const retiredList = Array.from(retirementCheck.retiredIds);
          const startedOk = markCacheMigrationInProgress(
            ownerId,
            retirementCheck.generation,
            retiredList
          );
          if (startedOk) {
            const retiredApplied = get().applyAuthoritativeRetirement(retiredList, {
              generation: retirementCheck.generation,
            });
            if (!current()) return;
            if (retiredApplied) {
              markCacheMigrationCompleted(ownerId, retirementCheck.generation, retiredList);
            }
          }
        }
      }

      if (get().pendingGroupSync) {
        const groups = get().groups;
        const ok = await BillSyncService.saveUserGroupsToCloud(ownerId, groups, userEmail, get().deletedGroupIds);
        if (!current()) return;
        if (ok && get().groups === groups) set({ pendingGroupSync: false });
      }
      for (const id of [...get().pendingDeleteIds]) {
        const ok = await BillSyncService.deleteBillInCloud(id, ownerId, userEmail);
        if (!current()) return;
        if (ok) set({ pendingDeleteIds: get().pendingDeleteIds.filter(key => key !== id) });
      }
      // Pull before retry so authoritative tombstones always outrank the outbox.
      const guests = get().bills.filter(b => b.organizerId !== ownerId &&
        isBillOwnedByUser(b, ownerId, userEmail) && !get().pendingWrites[b.id]);
      const beforeRead = new Map(get().bills.map(b => [b.id, b]));
      const snapshot = await BillSyncService.fetchUserCloudSnapshot(ownerId, userEmail, guests.map(b => b.id));
      if (!current() || snapshot.error) return;

      const cloudById = new Map<string, SyncableBillSession>();
      snapshot.bills.forEach((b) => cloudById.set(b.id, b));

      const stillPendingUpserts = new Set([...get().pendingUpsertIds, ...deferredBefore]);
      const stillPendingDeletes = new Set(get().pendingDeleteIds);
      const localTombstones = { ...get().deletedBillIds };
      const localRetired = { ...get().retiredBillIds };
      [...snapshot.deletedIds, ...(snapshot.revokedIds || [])].forEach((id) => {
        if (!localTombstones[id]) localTombstones[id] = Date.now();
      });

      const currentLocal = get().bills as SyncableBillSession[];
      const mergedMap = new Map<string, SyncableBillSession>();

      // Absence from a page is not a deletion or evidence of an unsent create.
      for (const localBill of currentLocal) {
        if (localTombstones[localBill.id] || localRetired[localBill.id] || stillPendingDeletes.has(localBill.id)) {
          if (localBill.receiptImageUrl) revokeBlobUrl(localBill.receiptImageUrl);
          continue;
        }
        const cloudBill = cloudById.get(localBill.id);
        if (cloudBill && !stillPendingUpserts.has(localBill.id) && beforeRead.get(localBill.id) === localBill) {
          const localTs = localBill.updatedAt
            ? Date.parse(localBill.updatedAt)
            : Date.parse(localBill.createdAt || '0');
          const cloudTs = cloudBill.updatedAt
            ? Date.parse(cloudBill.updatedAt)
            : Date.parse(cloudBill.createdAt || '0');
          const resolved =
            cloudBill.viewer || cloudTs >= localTs
              ? BillSyncService.mergeBillSessions(localBill, cloudBill)
              : BillSyncService.mergeBillSessions(cloudBill, localBill);
          mergedMap.set(localBill.id, withPreview(localBill, resolved));
          cloudById.delete(localBill.id);
        } else if (isBillOwnedByUser(localBill, ownerId, userEmail)) {
          cloudById.delete(localBill.id);
          mergedMap.set(localBill.id, localBill);
        } else {
          if (localBill.receiptImageUrl) revokeBlobUrl(localBill.receiptImageUrl);
        }
      }

      // 4. Add any new bills from cloud that didn't exist locally (and aren't tombstoned)
      for (const cloudBill of cloudById.values()) {
        if (
          !localTombstones[cloudBill.id] &&
          !localRetired[cloudBill.id] &&
          !stillPendingDeletes.has(cloudBill.id) &&
          isBillOwnedByUser(cloudBill, ownerId, userEmail)
        ) {
          mergedMap.set(cloudBill.id, cloudBill);
        }
      }

      const nextBills = Array.from(mergedMap.values()).sort((a, b) => {
        const aTs = Date.parse(a.createdAt || '0');
        const bTs = Date.parse(b.createdAt || '0');
        return bTs - aTs;
      });

      // 5. Reconcile groups authoritatively from cloud manifest + tombstones
      //    Never resurrect a deleted group from an empty manifest or from a stale child bill!
      const mergedDeletedGroupIds: Record<string, number> = {
        ...get().deletedGroupIds,
      };
      for (const [gid, delTs] of Object.entries(snapshot.deletedGroupIds || {})) {
        if (!mergedDeletedGroupIds[gid] || delTs > mergedDeletedGroupIds[gid]) {
          mergedDeletedGroupIds[gid] = delTs;
        }
      }

      const groupMap = new Map<string, BillGroup>();
      if (snapshot.hasGroupsManifest && !get().pendingGroupSync) {
        for (const g of snapshot.groups || []) {
          if (!mergedDeletedGroupIds[g.id]) {
            groupMap.set(g.id, g);
          }
        }
      } else {
        for (const g of get().groups || []) {
          if (!mergedDeletedGroupIds[g.id]) {
            groupMap.set(g.id, g);
          }
        }
      }

      // Clean any dangling groupId/groupName on bills that reference a tombstoned group
      const sanitizedBills = nextBills.map((b) => {
        if (b.groupId && mergedDeletedGroupIds[b.groupId]) {
          return {
            ...b,
            groupId: undefined,
            groupName: undefined,
          };
        }
        return b;
      });

      for (const b of sanitizedBills) {
        if (
          b.groupId &&
          b.groupName &&
          !mergedDeletedGroupIds[b.groupId] &&
          !groupMap.has(b.groupId)
        ) {
          groupMap.set(b.groupId, {
            id: b.groupId,
            name: b.groupName,
            createdAt: b.createdAt || new Date().toISOString(),
          });
        }
      }

      const prevActiveId = get().activeBillId;
      const nextActiveId =
        prevActiveId && mergedMap.has(prevActiveId) ? prevActiveId : null;

      const pendingWrites = Object.fromEntries(Object.entries(get().pendingWrites)
        .filter(([id]) => mergedMap.has(id) && !localTombstones[id] && !localRetired[id] && !stillPendingDeletes.has(id)));
      set({
        pendingWrites,
        pendingUpsertIds: Object.keys(pendingWrites),
        bills: sanitizedBills,
        groups: Array.from(groupMap.values()),
        activeBillId: nextActiveId,
        deletedBillIds: localTombstones,
        retiredBillIds: localRetired,
        deletedGroupIds: mergedDeletedGroupIds,
      });
      // A completed scan does not drain the backlog. Pull tombstones first, then
      // process each durable revision at most once in this sync. Leave additions
      // made during the RPC for the next scan.
      const before = new Set(deferredBefore);
      const held = new Set(loadCacheMigrationState(ownerId).deferredRetirementIds);
      const active = retirementCheck.capabilityAvailable && retirementCheck.generation;
      for (const id of new Set([...Object.keys(pendingWrites), ...deferredBefore])) {
        if (!current()) return;
        const write = pendingWrites[id];
        if (write !== get().pendingWrites[id] || retirementCheck.retiredIds.has(id)) continue;
        if (!held.has(id) && !write?.retirementDeferred) {
          if (write) await sendWrite(get, id);
          continue;
        }
        if (!active || (held.has(id) && !before.has(id))) continue;
        if (!write) {
          // A legacy deferred ID carries no guest seat or authority. Only the
          // canonical host can retry a guarded create for an unattributed ID.
          const bill = get().bills.find(b => b.id === id);
          if (!bill || bill.viewer || payoutOrganizerId(bill) !== ownerId ||
              get().retiredBillIds[id] || get().deletedBillIds[id] || get().pendingDeleteIds.includes(id)) continue;
          const retry = { create: true, revision: Date.now(), writeId: generateBillId(), retirementDeferred: true };
          set(state => ({
            pendingWrites: { ...state.pendingWrites, [id]: retry },
            pendingUpsertIds: [...state.pendingUpsertIds, id],
          }));
        }
        // A restarted attempt must reuse the same idempotency key. Do not send
        // if this revision failed to persist or another tab replaced it.
        const raw = readPersistentPrimarySync(getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, ownerId));
        const persisted = raw && JSON.parse(raw)?.state;
        const stored = persisted?.pendingWrites?.[id];
        const pending = get().pendingWrites[id];
        if (persisted?.ownerUserId !== ownerId || !stored || !pending ||
            stored.revision !== pending.revision || stored.writeId !== pending.writeId ||
            stored.actor !== pending.actor || stored.create !== pending.create) continue;
        await sendWrite(get, id, current);
      }
      // Only resume after tombstones and the existing outbox have been reconciled.
      if (!current()) return;
      for (const bill of get().bills) {
        if (!get().pendingWrites[bill.id] && bill.receiptImageUrl &&
            pendingReceiptId(ownerId, bill.id, bill.receiptImageUrl)) {
          void syncReceipt(bill.id, bill.receiptImageUrl);
        }
      }
    } catch (err) {
      console.warn('[BillStore] syncFromCloud failed:', err);
    }
  },
    }),
    {
      name: BILL_STORAGE_BASE_KEY,
      version: 2,
      // Namespace from the serialized state itself. A logout/reset must never
      // overwrite the previous user's durable outbox with the empty next state.
      skipHydration: true,
      storage: {
        getItem: () => null, // hydrateForUser reads after identity resolution
        removeItem: () => {},
        setItem: (_, value) => {
          const owner = value.state.ownerUserId;
          if (owner) setPersistentItemSync(getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, owner), JSON.stringify(value));
        },
      },
      partialize: (state) => ({
        pendingWrites: state.pendingWrites,
        bills: state.bills.map((b) => ({
          ...b,
          receiptImageUrl: sanitizeReceiptUrlForPersistence(b.receiptImageUrl) ??
            state.pendingWrites[b.id]?.uploadedReceipt,
        })),
        groups: state.groups || [],
        activeBillId: state.activeBillId,
        ownerUserId: state.ownerUserId,
        pendingUpsertIds: state.pendingUpsertIds || [],
        pendingDeleteIds: state.pendingDeleteIds || [],
        deletedBillIds: state.deletedBillIds || {},
        retiredBillIds: state.retiredBillIds || {},
        deletedGroupIds: state.deletedGroupIds || {},
        pendingGroupSync: state.pendingGroupSync || false,
      }),
    }
  )
);

// Retain pending files on logout/account switch. Remove only our scoped copy
// after acknowledgement, replacement, deletion or retirement.
useBillStore.subscribe((next, prev) => {
  const owner = prev.ownerUserId;
  if (!owner || owner !== next.ownerUserId || prev.bills === next.bills) return;
  for (const bill of prev.bills) {
    const uri = bill.receiptImageUrl;
    if (uri && (uri.startsWith('blob:') || pendingReceiptId(owner, bill.id, uri)) &&
        next.bills.find(b => b.id === bill.id)?.receiptImageUrl !== uri) {
      if (uri.startsWith('blob:')) revokeBlobUrl(uri);
      else discardReceipt(owner, bill.id, uri);
    }
  }
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    try {
      const ownerId = useBillStore.getState().ownerUserId;
      if (!ownerId || !event.key) return;
      if (useAuthStore.getState().user?.id !== ownerId) return;
      const migrationKey = getCacheMigrationStorageKey(ownerId);
      const billsKey = getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, ownerId);
      if (event.key !== migrationKey && event.key !== billsKey) return;
      const confirmed = getCachedRetiredBillIds(ownerId);
      if (confirmed.size === 0) return;
      const currentRetired = useBillStore.getState().retiredBillIds;
      const newlyRetired = Array.from(confirmed).filter((id) => !currentRetired[id]);
      if (newlyRetired.length > 0) {
        useBillStore.getState().applyAuthoritativeRetirement(newlyRetired);
      }
    } catch {}
  });
}
void CACHE_MIGRATION_BASE_KEY;

if (typeof __DEV__ !== 'undefined' && __DEV__) {
  (globalThis as any).__QUOTA_BILL_STORE__ = useBillStore;
  (globalThis as any).__QUOTA_BILL_SYNC__ = BillSyncService;
}
