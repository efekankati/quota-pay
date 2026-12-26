import { create } from 'zustand';
import { Platform } from 'react-native';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  BillDiscount,
  BillGroup,
  BillSession,
  LineItem,
  P2PPaymentMethod,
  Participant,
  ReceiptCategory,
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
  isBillOrganizedByUser,
  isBillOwnedByUser,
} from '../services/sync/BillSyncService';
import {
  applySettlementInvalidation,
  calculateParticipantShare,
  clearRejoinRemovalFlags,
  getEffectiveBillDiscountTotal,
  isBillHost,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
  recalculateBillTotalsFromItems,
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
  getUserScopedStorageKey,
  removePersistentItemSync,
  setActiveStorageUserId,
} from '../services/storage/persistentStorage';
import { convertBillAmounts } from '../services/currency/ExchangeRateService';
import { organizerPayoutFields, payoutOrganizerId } from '../services/payment/organizerPayout';
import { normalizeCurrencyCode } from '../utils/currencyDetection';

/**
 * Pure helper that deterministically recomputes all derived manual bill values:
 * - grandTotal, subtotal, totalVat, copertoTotal, copertoPerPerson
 * - synthetic placeholder line item synced in even mode
 * - cent-exact owedAmount for every participant
 * - organizer paidAmount refreshed on manual bills (never leaving stale creation-time shares)
 * - bill status downgraded from 'settled' if new total exceeds total paid
 */
export function recomputeManualBillDerivedState(bill: BillSession): BillSession {
  const splitMode = bill.splitMode || 'even';
  const participants = Array.isArray(bill.participants) ? bill.participants : [];
  const allParticipantIds = participants.map((p) => p.id);
  const includedIds =
    Array.isArray(bill.includedParticipantIds) && bill.includedParticipantIds.length > 0
      ? bill.includedParticipantIds.filter((id) => allParticipantIds.includes(id))
      : allParticipantIds;

  let nextItems = Array.isArray(bill.items) ? bill.items.map((it) => ({ ...it })) : [];
  const billDiscountTotal = getEffectiveBillDiscountTotal(bill);
  const serviceCharge = Math.round((bill.taxSummary?.serviceCharge || 0) * 100) / 100;
  let grandTotal = 0;
  let copertoTotal = 0;
  let copertoPerPerson = bill.copertoPerPerson || 0;

  if (splitMode === 'even') {
    const rawTotal =
      bill.manualTotalAmount !== undefined && Number.isFinite(bill.manualTotalAmount)
        ? bill.manualTotalAmount
        : bill.taxSummary?.grandTotal || 0;
    grandTotal = Math.max(0, Math.round(rawTotal * 100) / 100);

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
          rawText: `1 ${nextItems[0].name} ${grandTotal.toFixed(2)}`,
          assignedParticipantIds: includedIds,
          claimedQuantities: {},
        },
      ];
    }
    copertoTotal = 0;
    copertoPerPerson = 0;
  } else {
    let itemsSum = 0;
    nextItems.forEach((it) => {
      itemsSum += it.totalPrice || 0;
      if (it.isCoperto) copertoTotal += it.totalPrice || 0;
    });
    grandTotal = Math.max(
      0,
      Math.round((itemsSum + serviceCharge - billDiscountTotal) * 100) / 100
    );
    copertoTotal = Math.max(0, Math.round(copertoTotal * 100) / 100);
    const copertoItem = nextItems.find((it) => it.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? Math.max(copertoItem.quantity, participants.length)
        : Math.max(participants.length, 1);
    copertoPerPerson =
      copertoTotal > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;
  }

  const draftForShares: BillSession = {
    ...bill,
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
      subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
      totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
    },
  };

  const nextParticipants: Participant[] = participants.map((p) => {
    const isOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
    const freshOwed = calculateParticipantShare(draftForShares, p.id).totalDue;

    return {
      ...p,
      owedAmount: freshOwed,
      // Refresh organizer paidAmount on manual bills so creation-time shares never stay stale
      ...(isOrg && bill.isManual && p.autoCovered && p.status === 'paid' ? { paidAmount: freshOwed } : {}),
    };
  });

  const totalPaidCents = nextParticipants.reduce(
    (sum, p) => (p.status === 'paid' ? sum + Math.round((p.paidAmount || 0) * 100) : sum),
    0
  );
  const allPaid =
    nextParticipants.length > 0 && nextParticipants.every((p) => p.status === 'paid');
  const allMoneyCovered = grandTotal > 0 && totalPaidCents >= Math.round(grandTotal * 100);
  const nextStatus =
    allPaid && allMoneyCovered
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
  actor?: string;
  create?: boolean;
  revision: number;
}

let scope = 0;
let readSequence = 0;
let invitationSequence = 0;

function withoutWrite(state: BillStoreState, id: string) {
  const pendingWrites = { ...state.pendingWrites };
  delete pendingWrites[id];
  return { pendingWrites, pendingUpsertIds: state.pendingUpsertIds.filter(key => key !== id) };
}

async function sendWrite(get: () => BillStoreState, id: string) {
  const { ownerUserId, pendingWrites, bills, pendingDeleteIds, deletedBillIds } = get();
  const write = pendingWrites[id];
  const bill = bills.find(b => b.id === id);
  const epoch = scope;
  if (!write || !bill || pendingDeleteIds.includes(id) || deletedBillIds[id]) return;
  const ok = await BillSyncService.saveBillToCloud(bill, write.actor, {
    account: ownerUserId, create: write.create && bill.organizerId === ownerUserId,
  }).catch(() => false);
  if (ok && epoch === scope && get().ownerUserId === ownerUserId && get().pendingWrites[id] === write) {
    useBillStore.setState(withoutWrite(get(), id));
  }
}

interface BillStoreState {
  pendingWrites: Record<string, PendingWrite>;
  bills: BillSession[];
  groups: BillGroup[];
  activeBillId: string | null;
  ownerUserId: string | null;
  pendingUpsertIds: string[];
  pendingDeleteIds: string[];
  deletedBillIds: Record<string, number>;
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
    options?: { fallbackBill?: BillSession | null }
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
    }
  ) => void;
  setReceiptCategory: (billId: string, category: ReceiptCategory) => void;
  addItemToBill: (
    billId: string,
    item: {
      name: string;
      quantity: number;
      unitPrice: number;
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
    methodUsed: P2PPaymentMethod,
    amount: number
  ) => void;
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
      receiptImageUrl?: string;
      receiptImageWidth?: number;
      receiptImageHeight?: number;
      receiptImageAspectRatio?: number;
      notes?: string;
      currency?: string;
      manualTotalAmount?: number;
      splitMode?: 'even' | 'by_item';
      isManual?: boolean;
    }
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
  getTotalBalances: () => { toCollect: number; settled: number; totalVolume: number };
  upsertBill: (bill: BillSession) => void;
  ensureBillExists: (billId: string) => BillSession;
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
  enqueueBillSave: (bill: BillSession, actorParticipantId?: string, create?: boolean) => void;
}

// Clean initial dining sessions: start fresh for genuine user receipts
const INITIAL_BILLS: BillSession[] = [];

export const useBillStore = create<BillStoreState>()(
  persist(
    (set, get) => ({
      bills: INITIAL_BILLS,
      groups: [],
      activeBillId: null,
      ownerUserId: null,
      pendingWrites: {},
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
      deletedGroupIds: {},
      pendingGroupSync: false,

  enqueueBillSave: (bill, actorParticipantId, create = false) => {
    const state = get();
    if (!bill?.id || !state.bills.includes(bill) || (bill as SyncableBillSession).deletedAt ||
        state.deletedBillIds[bill.id] || state.pendingDeleteIds.includes(bill.id)) return;
    const owner = state.ownerUserId;
    const user = useAuthStore.getState().user;
    if (owner && user?.id && user.id !== owner) return;
    const previous = state.pendingWrites[bill.id];
    const actor = actorParticipantId ?? previous?.actor;
    if (owner && !isBillOwnedByUser(bill, owner, user?.email)) return;
    if (!owner && !actor) return;
    const revision = Math.max(Date.now(), (previous?.revision || 0) + 1);
    const stampedBill = { ...bill, updatedAt: new Date(revision).toISOString() };
    set({
      bills: state.bills.map(b => b === bill ? stampedBill : b),
      pendingUpsertIds: [...new Set([...state.pendingUpsertIds, bill.id])],
      pendingWrites: { ...state.pendingWrites, [bill.id]: { actor, revision, create: create || previous?.create } },
    });
    void sendWrite(get, bill.id);
  },

  setActiveBill: (billId) => set({ activeBillId: billId }),

  createBill: (title, restaurantName, organizer, options) => {
    const newId = generateBillId();
    const organizerSplitId = organizer.splitId || `split_${newId}_${organizer.id}`;
    const initialItems = options?.initialItems || [];
    const isScannedReceipt = initialItems.length > 0;

    const initialAmount =
      options?.initialAmount && options.initialAmount > 0
        ? Math.round(options.initialAmount * 100) / 100
        : 0;
    const totalSeats = 1 + (options?.initialParticipants?.length || 0);
    const totalCents = Math.round(initialAmount * 100);
    const organizerShareCents =
      !isScannedReceipt && totalSeats > 0 && totalCents > 0
        ? Math.floor(totalCents / totalSeats) + (totalCents % totalSeats > 0 ? 1 : 0)
        : 0;

    const initialOrgStatus = organizer.status ?? (isScannedReceipt ? 'pending' : 'paid');
    const organizerParticipant: Participant = {
      ...organizer,
      isOrganizer: true,
      status: initialOrgStatus,
      autoCovered: !isScannedReceipt && initialOrgStatus === 'paid' &&
        !organizer.paidAt && !organizer.paid && !organizer.paymentMethodUsed && !organizer.paidAmount,
      paidAmount: initialOrgStatus === 'paid' ? organizer.paidAmount ?? organizerShareCents / 100 : 0,
      splitId: organizerSplitId,
    };

    const extraParticipants: Participant[] = (options?.initialParticipants || []).map((name) => {
      const pId = `part_${Date.now()}_${Math.random().toString(36).substring(5)}`;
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
            vatRate: it.vatRate,
            isCoperto: it.isCoperto,
            rawLine: it.rawText,
          })),
          existingBillDiscounts: options?.billDiscounts,
          receiptCategory: detectedCategory,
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
      ? discountPass.billDiscounts
      : (options?.billDiscounts || []).filter(
          (d) => d && Number.isFinite(d.amount) && d.amount > 0
        );
    const resolvedDiscountTotal =
      resolvedBillDiscounts.length > 0
        ? Math.round(resolvedBillDiscounts.reduce((s, d) => s + d.amount, 0) * 100) / 100
        : options?.discountTotal && options.discountTotal > 0
        ? Math.round(options.discountTotal * 100) / 100
        : 0;

    const copertoTotal = allowCoperto
      ? sanitizedInitialItems.some((it) => it.isCoperto)
        ? Math.round(
            sanitizedInitialItems
              .filter((it) => it.isCoperto)
              .reduce((sum, it) => sum + it.totalPrice, 0) * 100
          ) / 100
        : options?.copertoTotal || 0
      : 0;
    const netItemsTotal = Math.max(
      0,
      Math.round(
        (sanitizedInitialItems.reduce((s, it) => s + it.totalPrice, 0) - resolvedDiscountTotal) *
          100
      ) / 100
    );
    const grandTotal =
      options?.grandTotal && options.grandTotal > 0
        ? options.grandTotal
        : initialAmount > 0
        ? initialAmount
        : netItemsTotal;

    const copertoItem = sanitizedInitialItems.find((item) => item.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? copertoItem.quantity
        : Math.max(allParticipants.length, 1);
    const copertoPerPerson =
      copertoTotal > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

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
      createdAt: nowIso,
      updatedAt: nowIso,
      currency: options?.currency || 'EUR',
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
        subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
        totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
        copertoTotal,
        serviceCharge: 0,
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
    const shouldDeleteRemotely =
      !currentUser?.id ||
      !targetBill ||
      isBillHost(targetBill, currentUser, false);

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
        if (ok && epoch === scope) {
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
    if (!billId) return null;
    get().clearBillDeletionTombstone(billId);

    const currentUser = useAuthStore.getState().user;
    let restored: BillSession | null = null;

    try {
      const cloudBill = await BillSyncService.fetchBillFromCloud(billId, {
        includeDeleted: true,
      });
      if (cloudBill) {
        const asSyncable = cloudBill as SyncableBillSession;
        if (asSyncable.deletedAt) {
          restored = await BillSyncService.restoreDeletedBillInCloud(
            billId,
            currentUser?.id,
            currentUser?.email
          );
        } else {
          const normEmail = currentUser?.email?.trim().toLowerCase();
          const rejoiningIds = (cloudBill.participants || [])
            .filter(
              (p) =>
                (currentUser?.id && (p.id === currentUser.id || p.userId === currentUser.id)) ||
                (normEmail && p.email?.trim().toLowerCase() === normEmail)
            )
            .map((p) => p.id);
          if (currentUser?.id) rejoiningIds.push(currentUser.id);
          restored = clearRejoinRemovalFlags(cloudBill, rejoiningIds);
        }
      } else if (options?.fallbackBill) {
        restored = clearRejoinRemovalFlags(options.fallbackBill);
      }
    } catch (err) {
      console.warn('[BillStore] rejoinBill failed:', err);
      if (options?.fallbackBill) {
        restored = clearRejoinRemovalFlags(options.fallbackBill);
      }
    }

    if (restored) {
      get().upsertBill(restored);
      set({ activeBillId: restored.id });
    }
    return restored || get().bills.find((b) => b.id === billId) || null;
  },

  updateBillMetadata: (billId, data) => {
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
        return {
          ...b,
          restaurantName: data.restaurantName !== undefined ? data.restaurantName : b.restaurantName,
          title: data.title !== undefined ? data.title : b.title,
          ...(data.receiptCategory !== undefined
            ? { receiptCategory: normalizeReceiptCategory(data.receiptCategory) }
            : {}),
          receiptImageUrl: nextReceiptUrl,
          notes: data.notes !== undefined ? data.notes : b.notes,
          currency: data.currency !== undefined ? data.currency : b.currency,
          manualTotalAmount: data.manualTotalAmount !== undefined ? data.manualTotalAmount : b.manualTotalAmount,
          splitMode: data.splitMode !== undefined ? data.splitMode : b.splitMode,
          isManual: data.isManual !== undefined ? data.isManual : b.isManual,
        };
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setSplitMode: (billId, splitMode) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        let updatedItems = [...bill.items];

        if (splitMode === 'by_item') {
          const allParticipantIds = bill.participants.map((p) => p.id);
          const includedIds =
            bill.includedParticipantIds && bill.includedParticipantIds.length > 0
              ? bill.includedParticipantIds
              : allParticipantIds;

          if (updatedItems.length === 0 && (bill.manualTotalAmount || 0) > 0) {
            const amount = bill.manualTotalAmount || 0;
            updatedItems = [
              {
                id: `item_${Date.now()}`,
                name: bill.restaurantName ? `Conto ${bill.restaurantName}` : 'Conto Tavolo',
                rawText: `1 Conto Tavolo ${amount.toFixed(2)}`,
                quantity: 1,
                unitPrice: amount,
                totalPrice: amount,
                vatRate: 10,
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
            const amount = bill.manualTotalAmount || 0;
            updatedItems = [
              {
                ...updatedItems[0],
                unitPrice: amount,
                totalPrice: amount,
                rawText: `1 ${updatedItems[0].name} ${amount.toFixed(2)}`,
                assignedParticipantIds:
                  updatedItems[0].assignedParticipantIds && updatedItems[0].assignedParticipantIds.length > 0
                    ? updatedItems[0].assignedParticipantIds
                    : includedIds,
                claimedQuantities: {},
              },
            ];
          }
        }

        const totalItemsSum = Math.round(updatedItems.reduce((s, it) => s + it.totalPrice, 0) * 100) / 100;
        const discountTotal = getEffectiveBillDiscountTotal(bill);
        const serviceCharge = Math.round((bill.taxSummary?.serviceCharge || 0) * 100) / 100;
        const netItemsSum = Math.max(
          0,
          Math.round((totalItemsSum + serviceCharge - discountTotal) * 100) / 100
        );
        const newManualTotal =
          splitMode === 'even' && totalItemsSum > 0 ? netItemsSum : bill.manualTotalAmount;
        const newGrandTotal =
          splitMode === 'by_item'
            ? netItemsSum
            : newManualTotal || bill.taxSummary?.grandTotal || 0;

        const nextDraft: BillSession = {
          ...bill,
          splitMode,
          items: updatedItems,
          manualTotalAmount: newManualTotal,
          taxSummary: {
            ...bill.taxSummary,
            grandTotal: newGrandTotal,
            subtotal: Math.round((newGrandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((newGrandTotal - newGrandTotal / 1.1) * 100) / 100,
          },
        };
        return applySettlementInvalidation(bill, nextDraft, {
          reason: 'split_mode_changed',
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

  setManualTotalAmount: (billId, amount) => {
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const validAmount = Math.max(0, Math.round(amount * 100) / 100);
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
        const nextSplitMode = updates.splitMode ?? bill.splitMode ?? 'even';
        const nextTitle = updates.title ?? bill.title;
        const nextRestaurant = updates.restaurantName ?? updates.title ?? bill.restaurantName;
        const merged: SyncableBillSession = {
          ...(bill as SyncableBillSession),
          isManual: true,
          title: nextTitle,
          restaurantName: nextRestaurant,
          currency: updates.currency ?? bill.currency ?? 'EUR',
          splitMode: nextSplitMode,
          ...(updates.manualTotalAmount !== undefined
            ? { manualTotalAmount: Math.max(0, Math.round(updates.manualTotalAmount * 100) / 100) }
            : {}),
          ...(updates.includedParticipantIds !== undefined
            ? { includedParticipantIds: updates.includedParticipantIds }
            : {}),
          ...(updates.participants !== undefined ? { participants: updates.participants } : {}),
          ...(updates.items !== undefined ? { items: updates.items } : {}),
          ...(updates.tipPercentage !== undefined ? { tipPercentage: updates.tipPercentage } : {}),
          ...(updates.tipCustomAmount !== undefined
            ? { tipCustomAmount: updates.tipCustomAmount }
            : {}),
          updatedAt: nowIso,
        };
        regenerated = applySettlementInvalidation(bill, recomputeManualBillDerivedState(merged), {
          reason: 'bill_modified', nowIso, markStructuralChange: true,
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
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const resetConversion = !bill.originalCurrency || bill.originalCurrency === normalized;
        return {
          ...bill,
          currency: normalized,
          ...(resetConversion
            ? { originalCurrency: undefined, exchangeRate: undefined, convertedAt: undefined }
            : {}),
          structuralUpdatedAt: nowIso,
        };
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  convertBillCurrency: (billId, targetCurrency, rate, from) => {
    const current = get().bills.find((bill) => bill.id === billId);
    if (
      !current || normalizeCurrencyCode(current.currency) !== from ||
      normalizeCurrencyCode(targetCurrency) !== targetCurrency || targetCurrency === from ||
      !Number.isFinite(rate) || rate <= 0
    ) return false;
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const converted = convertBillAmounts(bill, targetCurrency, rate, nowIso);
        const withMeta: BillSession = {
          ...converted,
          structuralUpdatedAt: nowIso,
        };
        return applySettlementInvalidation(bill, withMeta, {
          reason: 'manual_total_changed',
          nowIso,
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
              ? Math.round(nextQty * item.unitPrice * 100) / 100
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
              ? Math.round(nextQty * item.unitPrice * 100) / 100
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
          ? Math.round(nextQty * item.unitPrice * 100) / 100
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
    await BillSyncService.saveBillToCloud(updatedBill, participantId, { account: get().ownerUserId });
    if (epoch !== scope) return;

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
              vatRate: it.vatRate,
              isCoperto: it.isCoperto,
              assignedParticipantIds: [],
              claimedQuantities: {},
            }))
          : items;

        const resolvedBillDiscounts: BillDiscount[] = normalizedPass
          ? normalizedPass.billDiscounts
          : extra?.billDiscounts !== undefined
          ? extra.billDiscounts.filter((d) => d && Number.isFinite(d.amount) && d.amount > 0)
          : bill.billDiscounts || [];
        const resolvedDiscountTotal =
          resolvedBillDiscounts.length > 0
            ? Math.round(resolvedBillDiscounts.reduce((s, d) => s + d.amount, 0) * 100) / 100
            : extra?.discountTotal !== undefined
            ? Math.max(0, Math.round(extra.discountTotal * 100) / 100)
            : getEffectiveBillDiscountTotal(bill);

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

        const effectiveCopertoTotal = allowCoperto
          ? sanitizedItems.some((it) => it.isCoperto)
            ? Math.round(
                sanitizedItems
                  .filter((it) => it.isCoperto)
                  .reduce((sum, it) => sum + it.totalPrice, 0) * 100
              ) / 100
            : copertoTotal
          : 0;

        const copertoItem = sanitizedItems.find((item) => item.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? copertoItem.quantity
            : Math.max(bill.participants.length, 1);
        const copertoPerPerson =
          effectiveCopertoTotal > 0
            ? Math.round((effectiveCopertoTotal / coversCount) * 100) / 100
            : 0;

        const netItemsGrandTotal = Math.max(
          0,
          Math.round(
            (sanitizedItems.reduce((s, it) => s + it.totalPrice, 0) - resolvedDiscountTotal) * 100
          ) / 100
        );
        const effectiveGrandTotal =
          grandTotal > 0 ? Math.round(grandTotal * 100) / 100 : netItemsGrandTotal;

        const nextDraft: BillSession = {
          ...bill,
          receiptCategory: resolvedCategory,
          status: 'itemizing' as const,
          splitMode: 'by_item' as const,
          isManual: false,
          manualTotalAmount: undefined,
          items: sanitizedItems,
          billDiscounts: resolvedBillDiscounts.length > 0 ? resolvedBillDiscounts : undefined,
          discountTotal: resolvedDiscountTotal > 0 ? resolvedDiscountTotal : undefined,
          copertoPerPerson,
          taxSummary: {
            ...bill.taxSummary,
            copertoTotal: effectiveCopertoTotal,
            discount: resolvedDiscountTotal,
            grandTotal: effectiveGrandTotal,
            subtotal: Math.round((effectiveGrandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((effectiveGrandTotal - effectiveGrandTotal / 1.1) * 100) / 100,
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
          rawText: `${itemData.quantity} ${itemData.name} ${(itemData.quantity * itemData.unitPrice).toFixed(2)}`,
          quantity: itemData.quantity,
          unitPrice: itemData.unitPrice,
          totalPrice: Math.round(itemData.quantity * itemData.unitPrice * 100) / 100,
          vatRate: 10,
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
        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;
          if (item.isCoperto) isCopertoEdit = true;
          const newName = updates.name !== undefined ? updates.name : item.name;
          const newQuantity = updates.quantity !== undefined ? updates.quantity : item.quantity;
          const newUnitPrice = updates.unitPrice !== undefined ? updates.unitPrice : item.unitPrice;
          const newTotalPrice =
            updates.totalPrice !== undefined
              ? updates.totalPrice
              : Math.round(newQuantity * newUnitPrice * 100) / 100;

          return {
            ...item,
            name: newName,
            quantity: newQuantity,
            unitPrice: newUnitPrice,
            totalPrice: newTotalPrice,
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

          const maxPossible = Math.max(item.quantity - otherTotal, 0);
          const validQty = Math.max(0, Math.min(targetQty, maxPossible));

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
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedParticipants = bill.participants.map((p) => {
          if (p.id !== participantId) return p;
          return {
            ...p,
            status: 'paid' as const,
            paid: true,
            autoCovered: false,
            paidAmount: amount,
            owedAmount: amount,
            paidAt: new Date().toISOString(),
            paymentMethod: method,
            needsAdjustment: false,
            adjustmentReason: undefined,
          };
        });

        const totalPaidAmount = updatedParticipants.reduce((sum, p) => {
          if (isParticipantEffectivelySettled(p)) {
            return sum + (p.paidAmount || 0);
          }
          return sum;
        }, 0);

        const grandTotal = bill.taxSummary.grandTotal;
        const allPaid =
          updatedParticipants.length > 0 &&
          updatedParticipants.every((p) => isParticipantEffectivelySettled(p));

        const allMoneyCovered =
          grandTotal > 0 &&
          Math.round(totalPaidAmount * 100) >= Math.round(grandTotal * 100);

        const isSettled = allPaid && allMoneyCovered;

        return {
          ...bill,
          participants: updatedParticipants,
          status: isSettled ? ('settled' as const) : ('collecting' as const),
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
  },

  markParticipantPendingConfirmation: (billId, participantId, methodUsed, amount) => {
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
            paidAmount: amount,
            owedAmount: amount,
            paidAt: new Date().toISOString(),
            paymentMethod: methodUsed,
            paymentMethodUsed: methodUsed,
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
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
  },

  confirmParticipantPaid: (billId, participantId, amount) => {
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const breakdownAmount = get().getBillShareBreakdown(billId, participantId).totalDue;
        const updatedParticipants = bill.participants.map((p) => {
          if (p.id !== participantId) return p;
          const resolvedAmount =
            amount !== undefined
              ? amount
              : p.paidAmount && p.paidAmount > 0
              ? p.paidAmount
              : breakdownAmount;
          return {
            ...p,
            status: 'paid' as const,
            paid: true,
            autoCovered: false,
            paidAmount: resolvedAmount,
            owedAmount: resolvedAmount,
            paidAt: p.paidAt || new Date().toISOString(),
            paymentMethod: p.paymentMethodUsed || p.paymentMethod || 'sepa',
            needsAdjustment: false,
            adjustmentReason: undefined,
          };
        });

        const totalPaidAmount = updatedParticipants.reduce((sum, p) => {
          if (isParticipantEffectivelySettled(p)) {
            return sum + (p.paidAmount || 0);
          }
          return sum;
        }, 0);

        const grandTotal = bill.taxSummary.grandTotal;
        const allPaid =
          updatedParticipants.length > 0 &&
          updatedParticipants.every((p) => isParticipantEffectivelySettled(p));
        const allMoneyCovered =
          grandTotal > 0 &&
          Math.round(totalPaidAmount * 100) >= Math.round(grandTotal * 100);
        const isSettled = allPaid && allMoneyCovered;

        return {
          ...bill,
          participants: updatedParticipants,
          status: isSettled ? ('settled' as const) : ('collecting' as const),
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  getBillShareBreakdown: (billId, participantId) => {
    const bill = get().bills.find((b) => b.id === billId);
    return calculateParticipantShare(bill, participantId);
  },

  getActiveBill: () => {
    const { bills, activeBillId } = get();
    return bills.find((b) => b.id === activeBillId) || bills[0] || null;
  },

  getTotalBalances: () => {
    const { bills, ownerUserId } = get();
    const activeUserId = ownerUserId || useAuthStore.getState().user?.id || null;
    let toCollect = 0;
    let settled = 0;
    let totalVolume = 0;

    bills.forEach((bill) => {
      if (activeUserId && !isBillOrganizedByUser(bill, activeUserId)) {
        return;
      }
      // Ignore empty bills
      if (!bill.taxSummary || bill.taxSummary.grandTotal <= 0) {
        return;
      }

      totalVolume += bill.taxSummary.grandTotal;

      // Find organizer
      const organizer =
        bill.participants.find((p) => p.isOrganizer || p.id === 'user_me') ||
        bill.participants[0];
      const organizerBreakdown = organizer
        ? get().getBillShareBreakdown(bill.id, organizer.id)
        : null;
      const organizerShare = organizerBreakdown ? organizerBreakdown.totalDue : 0;

      // Calculate how much other participants have paid / pending
      let friendsPaid = 0;
      let friendsPending = 0;

      bill.participants.forEach((p) => {
        const isOrg =
          Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
        if (!isOrg) {
          const breakdown = get().getBillShareBreakdown(bill.id, p.id);
          if (isParticipantEffectivelySettled(p)) {
            friendsPaid += p.paidAmount || breakdown.totalDue;
          } else {
            friendsPending += breakdown.totalDue;
          }
        }
      });

      if (bill.status === 'settled') {
        settled += friendsPaid;
      } else {
        // For uncollected receipts: remaining amount from friends (excluding organizer's own consumed food)
        if (bill.participants.length > 1 || !bill.isManual) {
          const uncollectedForBill = Math.max(
            0,
            bill.taxSummary.grandTotal - organizerShare - friendsPaid
          );
          toCollect += Math.max(uncollectedForBill, friendsPending);
        }
        settled += friendsPaid;
      }
    });

    return {
      toCollect: Math.round(toCollect * 100) / 100,
      settled: Math.round(settled * 100) / 100,
      totalVolume: Math.round(totalVolume * 100) / 100,
    };
  },

  upsertBill: (incomingBill) => {
    const asSyncable = incomingBill as SyncableBillSession;
    if (asSyncable?.deletedAt) {
      set((state) => ({
        ...withoutWrite(state, incomingBill.id),
        deletedBillIds: { ...state.deletedBillIds, [incomingBill.id]: Date.now() },
        bills: state.bills.filter((b) => b.id !== incomingBill.id),
        activeBillId:
          state.activeBillId === incomingBill.id
            ? state.bills.find((b) => b.id !== incomingBill.id)?.id || null
            : state.activeBillId,
      }));
      return;
    }
    set((state) => {
      if (state.deletedBillIds[incomingBill.id] || state.pendingDeleteIds.includes(incomingBill.id)) return state;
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
        updated[existingIndex] = mergedBill;
        return { bills: updated, activeBillId: state.activeBillId || effectiveIncoming.id };
      }
      return {
        bills: [effectiveIncoming, ...state.bills],
        activeBillId: state.activeBillId || effectiveIncoming.id,
      };
    });
  },

  ensureBillExists: (billId: string) => {
    const existing = get().bills.find((b) => b.id === billId);
    if (existing) return existing;

    // Auto-create a realistic active dining session for this billId so guest diner links work instantly
    const fallbackBill: BillSession = {
      id: billId,
      title: 'Dinner at Enzo',
      restaurantName: 'Trattoria Da Enzo al 29',
      createdAt: new Date().toISOString(),
      currency: 'EUR',
      status: 'collecting',
      organizerId: 'user_me',
      copertoPerPerson: 2.5,
      tipPercentage: 0,
      participants: [
        {
          id: 'user_me',
          name: 'Quota Organizer',
          isOrganizer: true,
          status: 'paid',
          paidAmount: 22.5,
          paymentMethod: 'apple_pay',
        },
      ],
      items: [
        {
          id: 'item_1',
          name: 'Carbonara Classica',
          rawText: 'Carbonara Classica',
          quantity: 3,
          unitPrice: 14.0,
          totalPrice: 42.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: ['user_me'],
          claimedQuantities: { user_me: 1 },
        },
        {
          id: 'item_2',
          name: 'Cacio e Pepe con Fiori di Zucca',
          rawText: 'Cacio e Pepe con Fiori di Zucca',
          quantity: 2,
          unitPrice: 13.5,
          totalPrice: 27.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_3',
          name: 'Amatriciana Tradizionale',
          rawText: 'Amatriciana Tradizionale',
          quantity: 3,
          unitPrice: 13.5,
          totalPrice: 40.5,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_4',
          name: 'Saltimbocca alla Romana',
          rawText: 'Saltimbocca alla Romana',
          quantity: 2,
          unitPrice: 18.0,
          totalPrice: 36.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_5',
          name: 'Carciofi alla Giudia',
          rawText: 'Carciofi alla Giudia',
          quantity: 4,
          unitPrice: 7.0,
          totalPrice: 28.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_6',
          name: 'Tiramisù Tradizionale',
          rawText: 'Tiramisù Tradizionale',
          quantity: 5,
          unitPrice: 6.0,
          totalPrice: 30.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: ['user_me'],
          claimedQuantities: { user_me: 1 },
        },
        {
          id: 'item_7',
          name: 'Vino Rosso della Casa (Caraffa 1L)',
          rawText: 'Vino Rosso della Casa (Caraffa 1L)',
          quantity: 2,
          unitPrice: 16.0,
          totalPrice: 32.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_8',
          name: 'Acqua Minerale Naturale e Frizzante 1L',
          rawText: 'Acqua Minerale Naturale e Frizzante 1L',
          quantity: 4,
          unitPrice: 3.0,
          totalPrice: 12.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_9',
          name: 'Caffè Espresso',
          rawText: 'Caffè Espresso',
          quantity: 7,
          unitPrice: 1.5,
          totalPrice: 10.5,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_10',
          name: 'Limoncello di Sorrento',
          rawText: 'Limoncello di Sorrento',
          quantity: 6,
          unitPrice: 3.5,
          totalPrice: 21.0,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
        {
          id: 'item_coperto',
          name: 'Coperto & Pane Casereccio (10 persone)',
          rawText: 'Coperto & Pane Casereccio (10 persone)',
          quantity: 10,
          unitPrice: 2.5,
          totalPrice: 25.0,
          vatRate: 10,
          isCoperto: true,
          assignedParticipantIds: [],
          claimedQuantities: {},
        },
      ],
      taxSummary: {
        subtotal: 280.45,
        copertoTotal: 25.0,
        totalVat: 28.05,
        serviceCharge: 0,
        discount: 0,
        grandTotal: 308.5,
      },
    };

    get().upsertBill(fallbackBill);
    return fallbackBill;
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
      void BillSyncService.saveUserGroupsToCloud(
        ownerId,
        get().groups,
        useAuthStore.getState().user?.email,
        get().deletedGroupIds
      ).then((ok) => {
        if (ok) set({ pendingGroupSync: false });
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
      void BillSyncService.saveUserGroupsToCloud(
        ownerId,
        get().groups,
        useAuthStore.getState().user?.email,
        get().deletedGroupIds
      ).then((ok) => {
        if (ok) set({ pendingGroupSync: false });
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

    const ok = await BillSyncService.saveUserGroupsToCloud(
      ownerId,
      get().groups,
      useAuthStore.getState().user?.email,
      get().deletedGroupIds
    );
    if (ok) {
      set({ pendingGroupSync: false });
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
      pendingWrites: {},
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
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
        pendingWrites: {},
        pendingUpsertIds: [],
        pendingDeleteIds: [],
        deletedBillIds: {},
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
        if (typeof parsed?.state?.pendingGroupSync === 'boolean') {
          localPendingGroupSync = parsed.state.pendingGroupSync;
        }
        localActiveId = parsed?.state?.activeBillId || localBills[0]?.id || null;
      }
    } catch {}

    localBills = localBills.filter(b => !localDeletedIds[b.id] && !localPendingDeletes.includes(b.id));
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
      const current = () => scope === epoch && get().ownerUserId === ownerId && sequence === readSequence;
      await BillSyncService.waitForPendingSaves();
      if (!current()) return;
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
      const snapshot = await BillSyncService.fetchUserCloudSnapshot(ownerId, userEmail, guests.map(b => b.id));
      if (!current() || snapshot.error) return;

      const cloudById = new Map<string, SyncableBillSession>();
      snapshot.bills.forEach((b) => cloudById.set(b.id, b));

      const stillPendingUpserts = new Set(get().pendingUpsertIds);
      const stillPendingDeletes = new Set(get().pendingDeleteIds);
      const localTombstones = { ...get().deletedBillIds };
      [...snapshot.deletedIds, ...(snapshot.revokedIds || [])].forEach((id) => {
        if (!localTombstones[id]) localTombstones[id] = Date.now();
      });

      const currentLocal = get().bills as SyncableBillSession[];
      const mergedMap = new Map<string, SyncableBillSession>();

      // Absence from a page is not a deletion or evidence of an unsent create.
      for (const localBill of currentLocal) {
        if (localTombstones[localBill.id] || stillPendingDeletes.has(localBill.id)) {
          if (localBill.receiptImageUrl) revokeBlobUrl(localBill.receiptImageUrl);
          continue;
        }
        const cloudBill = cloudById.get(localBill.id);
        if (cloudBill && !stillPendingUpserts.has(localBill.id)) {
          const localTs = localBill.updatedAt
            ? Date.parse(localBill.updatedAt)
            : Date.parse(localBill.createdAt || '0');
          const cloudTs = cloudBill.updatedAt
            ? Date.parse(cloudBill.updatedAt)
            : Date.parse(cloudBill.createdAt || '0');
          const resolved =
            cloudTs >= localTs
              ? BillSyncService.mergeBillSessions(localBill, cloudBill)
              : BillSyncService.mergeBillSessions(cloudBill, localBill);
          mergedMap.set(localBill.id, resolved);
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
        prevActiveId && mergedMap.has(prevActiveId)
          ? prevActiveId
          : sanitizedBills[0]?.id || null;

      const pendingWrites = Object.fromEntries(Object.entries(get().pendingWrites)
        .filter(([id]) => mergedMap.has(id) && !localTombstones[id] && !stillPendingDeletes.has(id)));
      set({
        pendingWrites,
        pendingUpsertIds: Object.keys(pendingWrites),
        bills: sanitizedBills,
        groups: Array.from(groupMap.values()),
        activeBillId: nextActiveId,
        deletedBillIds: localTombstones,
        deletedGroupIds: mergedDeletedGroupIds,
      });
      for (const id of Object.keys(pendingWrites)) {
        if (!current()) return;
        if (pendingWrites[id] === get().pendingWrites[id]) await sendWrite(get, id);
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
      storage: createJSONStorage(() => ({
        getItem: () => null, // hydrateForUser reads after identity resolution
        removeItem: () => {},
        setItem: (_, value) => {
          const owner = JSON.parse(value).state.ownerUserId;
          if (owner) setPersistentItemSync(getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, owner), value);
        },
      })),
      partialize: (state) => ({
        pendingWrites: state.pendingWrites,
        bills: state.bills.map((b) => ({
          ...b,
          receiptImageUrl: sanitizeReceiptUrlForPersistence(b.receiptImageUrl),
        })),
        groups: state.groups || [],
        activeBillId: state.activeBillId,
        ownerUserId: state.ownerUserId,
        pendingUpsertIds: state.pendingUpsertIds || [],
        pendingDeleteIds: state.pendingDeleteIds || [],
        deletedBillIds: state.deletedBillIds || {},
        deletedGroupIds: state.deletedGroupIds || {},
        pendingGroupSync: state.pendingGroupSync || false,
      }),
    }
  )
);

if (typeof __DEV__ !== 'undefined' && __DEV__) {
  (globalThis as any).__QUOTA_BILL_STORE__ = useBillStore;
  (globalThis as any).__QUOTA_BILL_SYNC__ = BillSyncService;
}
