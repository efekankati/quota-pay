import { create } from 'zustand';
import { Platform } from 'react-native';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  BillGroup,
  BillSession,
  LineItem,
  P2PPaymentMethod,
  Participant,
  UserShareBreakdown,
} from '../types/bill';
import { PaymentHandles } from '../types/user';
import {
  BillSyncService,
  SyncableBillSession,
  isBillOrganizedByUser,
  isBillOwnedByUser,
} from '../services/sync/BillSyncService';
import { useAuthStore } from './useAuthStore';
import {
  base64ToBlobUrl,
  revokeBlobUrl,
  sanitizeReceiptUrlForPersistence,
} from '../utils/imageMemoryManager';
import {
  createUserScopedStateStorage,
  getPersistentItemSync,
  getUserScopedStorageKey,
  removePersistentItemSync,
  setActiveStorageUserId,
} from '../services/storage/persistentStorage';
import { clearManualBillDraft } from '../services/storage/manualBillDraft';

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
    nextItems.forEach((it) => {
      grandTotal += it.totalPrice || 0;
      if (it.isCoperto) copertoTotal += it.totalPrice || 0;
    });
    grandTotal = Math.max(0, Math.round(grandTotal * 100) / 100);
    copertoTotal = Math.max(0, Math.round(copertoTotal * 100) / 100);
    const copertoItem = nextItems.find((it) => it.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? Math.max(copertoItem.quantity, participants.length)
        : Math.max(participants.length, 1);
    copertoPerPerson =
      copertoTotal > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;
  }

  // Compute cent-exact share per participant
  const sharesById = new Map<string, number>();
  if (splitMode === 'even') {
    const totalCents = Math.round(grandTotal * 100);
    const count = includedIds.length;
    const baseCents = count > 0 ? Math.floor(totalCents / count) : 0;
    const remainderCents = count > 0 ? totalCents % count : 0;
    participants.forEach((p) => {
      const idx = includedIds.indexOf(p.id);
      if (idx === -1 || count === 0 || totalCents <= 0) {
        sharesById.set(p.id, 0);
      } else {
        sharesById.set(p.id, (baseCents + (idx < remainderCents ? 1 : 0)) / 100);
      }
    });
  } else {
    const totalByIdCents = new Map<string, number>();
    const claimedAny = new Set<string>();
    participants.forEach((p) => totalByIdCents.set(p.id, 0));

    nextItems.forEach((item) => {
      if (item.isCoperto) return;
      const assignedIds = item.assignedParticipantIds || [];
      const claimedMap = item.claimedQuantities || {};
      const totalClaimedUnits = Object.values(claimedMap).reduce((sum, q) => sum + (q || 0), 0);
      if (totalClaimedUnits > 0 && totalClaimedUnits <= item.quantity) {
        participants.forEach((p) => {
          const isOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
          const q = isOrg
            ? (claimedMap[p.id] ?? claimedMap[bill.organizerId] ?? claimedMap['user_me'] ?? 0)
            : (claimedMap[p.id] || 0);
          if (q > 0) {
            claimedAny.add(p.id);
            totalByIdCents.set(
              p.id,
              (totalByIdCents.get(p.id) || 0) + Math.round(q * item.unitPrice * 100)
            );
          }
        });
      } else if (assignedIds.length > 0) {
        const sortedAssignedIds = [...assignedIds].sort();
        const totalCents = Math.round(item.totalPrice * 100);
        const count = sortedAssignedIds.length;
        const baseCents = Math.floor(totalCents / count);
        const remCents = totalCents % count;
        participants.forEach((p) => {
          const isOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
          let idx = sortedAssignedIds.indexOf(p.id);
          if (idx === -1 && isOrg) {
            idx = sortedAssignedIds.indexOf(bill.organizerId);
            if (idx === -1) idx = sortedAssignedIds.indexOf('user_me');
          }
          if (idx !== -1) {
            claimedAny.add(p.id);
            totalByIdCents.set(
              p.id,
              (totalByIdCents.get(p.id) || 0) + baseCents + (idx < remCents ? 1 : 0)
            );
          }
        });
      }
    });

    const copertoItem = nextItems.find((it) => it.isCoperto);
    if (copertoItem && copertoItem.totalPrice > 0 && claimedAny.size > 0) {
      const divisor = Math.max(copertoItem.quantity || 1, claimedAny.size, participants.length);
      const copertoTotalCents = Math.round(copertoItem.totalPrice * 100);
      const sortedIds = [...allParticipantIds].sort();
      const baseCopertoCents = Math.floor(copertoTotalCents / divisor);
      const remCopertoCents = copertoTotalCents % divisor;
      participants.forEach((p) => {
        if (!claimedAny.has(p.id)) return;
        const idx = sortedIds.indexOf(p.id);
        totalByIdCents.set(
          p.id,
          (totalByIdCents.get(p.id) || 0) +
            baseCopertoCents +
            (idx !== -1 && idx < remCopertoCents ? 1 : 0)
        );
      });
    }

    participants.forEach((p) => {
      sharesById.set(p.id, Math.round(totalByIdCents.get(p.id) || 0) / 100);
    });
  }

  const nextParticipants: Participant[] = participants.map((p) => {
    const isOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
    const baseShare = sharesById.get(p.id) ?? 0;
    let tipShare = 0;
    if (isOrg) {
      if (bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0) {
        tipShare = Math.round(bill.tipCustomAmount * 100) / 100;
      } else if (bill.tipPercentage > 0) {
        tipShare = Math.round(baseShare * (bill.tipPercentage / 100) * 100) / 100;
      }
    }
    const freshOwed = Math.round((baseShare + tipShare) * 100) / 100;

    return {
      ...p,
      owedAmount: freshOwed,
      // Refresh organizer paidAmount on manual bills so creation-time shares never stay stale
      ...(isOrg && bill.isManual && p.status === 'paid' ? { paidAmount: freshOwed } : {}),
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
    ...bill,
    items: nextItems,
    participants: nextParticipants,
    includedParticipantIds: includedIds,
    manualTotalAmount: splitMode === 'even' ? grandTotal : bill.manualTotalAmount,
    copertoPerPerson,
    status: nextStatus,
    taxSummary: {
      ...bill.taxSummary,
      copertoTotal,
      grandTotal,
      subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
      totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
    },
  };
}

export const BILL_STORAGE_BASE_KEY = 'quota_bills_v2';

interface BillStoreState {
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
      initialParticipants?: string[];
      initialAmount?: number;
      initialItems?: LineItem[];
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
  removeParticipant: (billId: string, participantId: string) => void;
  setItems: (billId: string, items: LineItem[], copertoTotal: number, grandTotal: number) => void;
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
  enqueueBillSave: (bill: BillSession, actorParticipantId?: string) => void;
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
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
      deletedGroupIds: {},
      pendingGroupSync: false,

  enqueueBillSave: (bill, actorParticipantId) => {
    if (!bill?.id) return;
    const state = get();
    if (state.deletedBillIds[bill.id] || state.pendingDeleteIds.includes(bill.id)) {
      return;
    }
    const nowIso = new Date().toISOString();
    const stampedBill: SyncableBillSession = {
      ...(bill as SyncableBillSession),
      updatedAt: nowIso,
    };
    set((s) => ({
      bills: s.bills.map((b) => (b.id === bill.id ? stampedBill : b)),
      pendingUpsertIds: s.pendingUpsertIds.includes(bill.id)
        ? s.pendingUpsertIds
        : [...s.pendingUpsertIds, bill.id],
    }));
    void BillSyncService.saveBillToCloud(stampedBill, actorParticipantId).then((ok) => {
      if (ok) {
        set((s) => ({
          pendingUpsertIds: s.pendingUpsertIds.filter((id) => id !== bill.id),
        }));
      }
    });
  },

  setActiveBill: (billId) => set({ activeBillId: billId }),

  createBill: (title, restaurantName, organizer, options) => {
    const newId = `bill_${Date.now()}`;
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
      paymentMethod: organizer.paymentMethod || 'card',
      paidAt:
        initialOrgStatus === 'paid'
          ? organizer.paidAt || new Date().toISOString()
          : undefined,
      paidAmount: initialOrgStatus === 'paid' ? organizerShareCents / 100 : 0,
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
    const currentUser = useAuthStore.getState().user;

    const copertoTotal = options?.copertoTotal || 0;
    const grandTotal =
      options?.grandTotal && options.grandTotal > 0
        ? options.grandTotal
        : (initialAmount > 0 ? initialAmount : initialItems.reduce((s, it) => s + it.totalPrice, 0));

    const copertoItem = initialItems.find((item) => item.isCoperto);
    const coversCount =
      copertoItem && copertoItem.quantity > 0
        ? copertoItem.quantity
        : Math.max(allParticipants.length, 1);
    const copertoPerPerson = copertoTotal > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

    const normalizedItems = initialItems.map((item) => {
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
    const canonicalOrgId = currentUser?.id || organizer.id;
    const newBill: SyncableBillSession = {
      id: newId,
      title,
      restaurantName,
      createdAt: nowIso,
      updatedAt: nowIso,
      currency: options?.currency || 'EUR',
      status: isScannedReceipt ? 'itemizing' : 'draft',
      organizerId: canonicalOrgId,
      ...(currentUser?.email ? { organizerEmail: currentUser.email.trim().toLowerCase() } : {}),
      participants: allParticipants,
      items: normalizedItems,
      copertoPerPerson,
      tipPercentage: 0,
      taxSummary: {
        subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
        totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
        copertoTotal,
        serviceCharge: 0,
        discount: 0,
        grandTotal,
      },
      splitMode: isScannedReceipt ? 'by_item' : 'even',
      manualTotalAmount: isScannedReceipt ? undefined : grandTotal,
      includedParticipantIds: allParticipants.map((p) => p.id),
      isManual: !isScannedReceipt,
      organizerIban: currentUser?.bankAccount?.iban || 'IT60X0542811101000000123456',
      organizerBankName: currentUser?.bankAccount?.bankName || 'Intesa Sanpaolo S.p.A.',
      organizerAccountHolder:
        currentUser?.bankAccount?.accountHolder || currentUser?.fullName || organizer.name,
      organizerRevolutTag: currentUser?.paymentHandles?.revolutTag,
      organizerPaypalUsername: currentUser?.paymentHandles?.paypalUsername,
      organizerWiseTag: currentUser?.paymentHandles?.wiseTag,
    };

    set((state) => ({
      bills: [newBill, ...state.bills],
      activeBillId: newId,
    }));
    get().enqueueBillSave(newBill);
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
          window.location?.pathname?.includes('/pay/') ||
          window.location?.pathname?.includes('/bill/')
      )
    ) {
      return;
    }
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
        pendingUpsertIds: state.pendingUpsertIds.filter((id) => id !== billId),
        pendingDeleteIds: state.pendingDeleteIds.includes(billId)
          ? state.pendingDeleteIds
          : [...state.pendingDeleteIds, billId],
        deletedBillIds: {
          ...state.deletedBillIds,
          [billId]: Date.now(),
        },
      };
    });
    void BillSyncService.deleteBillInCloud(
      billId,
      get().ownerUserId,
      useAuthStore.getState().user?.email
    ).then((ok) => {
      if (ok) {
        set((s) => ({
          pendingDeleteIds: s.pendingDeleteIds.filter((id) => id !== billId),
        }));
      }
    });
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
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        let updatedItems = [...bill.items];

        // When switching to By Item, if bill has no items yet but has a manual amount, create an initial item for that amount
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
        const newManualTotal = splitMode === 'even' && totalItemsSum > 0 ? totalItemsSum : bill.manualTotalAmount;
        const newGrandTotal = splitMode === 'by_item' ? totalItemsSum : (newManualTotal || bill.taxSummary?.grandTotal || 0);

        return {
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
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setManualTotalAmount: (billId, amount) => {
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const validAmount = Math.max(0, Math.round(amount * 100) / 100);
        const nowIso = new Date().toISOString();
        return recomputeManualBillDerivedState({
          ...bill,
          manualTotalAmount: validAmount,
          updatedAt: nowIso,
        } as SyncableBillSession);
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
        regenerated = recomputeManualBillDerivedState(merged) as SyncableBillSession;
        return regenerated;
      }),
    }));
    if (regenerated) {
      get().enqueueBillSave(regenerated);
    }
    return regenerated;
  },

  setIncludedParticipants: (billId, participantIds) => {
    set((state) => ({
      bills: state.bills.map((bill) =>
        bill.id === billId ? { ...bill, includedParticipantIds: participantIds } : bill
      ),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  toggleIncludedParticipant: (billId, participantId) => {
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const current = bill.includedParticipantIds || bill.participants.map((p) => p.id);
        const exists = current.includes(participantId);
        const next = exists ? current.filter((id) => id !== participantId) : [...current, participantId];
        return { ...bill, includedParticipantIds: next };
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  selectAllParticipantsForSplit: (billId) => {
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const allIds = bill.participants.map((p) => p.id);
        const isAllSelected = (bill.includedParticipantIds || []).length === allIds.length;
        return {
          ...bill,
          includedParticipantIds: isAllSelected ? [] : allIds,
        };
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
    set((state) => ({
      bills: state.bills.map((bill) =>
        bill.id === billId ? { ...bill, currency } : bill
      ),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  assignAllParticipantsToItem: (billId, itemId) => {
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
        return { ...bill, items: updatedItems };
      }),
    }));
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  clearItemAssignments: (billId, itemId) => {
    set((state) => ({
      bills: state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedItems = bill.items.map((it) =>
          it.id === itemId
            ? { ...it, assignedParticipantIds: [], claimedQuantities: {} }
            : it
        );
        return { ...bill, items: updatedItems };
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
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const newParticipant: Participant = {
          ...participantData,
          id: newId,
          status: 'pending',
          splitId,
        };
        const updatedParticipants = [...bill.participants, newParticipant];
        const updatedIncluded = bill.includedParticipantIds
          ? [...bill.includedParticipantIds, newId]
          : updatedParticipants.map((p) => p.id);

        // Recalculate automatic Coperto distribution divided into covers count or seated diners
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
          // In manual bills, if an item was assigned to all previous diners, expand to include the new diner
          if (bill.isManual && item.assignedParticipantIds.length === bill.participants.length) {
            return {
              ...item,
              assignedParticipantIds: updatedParticipants.map((p) => p.id),
            };
          }
          return item;
        });

        let grandTotal = 0;
        let copertoTotal = 0;
        updatedItems.forEach((it) => {
          grandTotal += it.totalPrice;
          if (it.isCoperto) copertoTotal += it.totalPrice;
        });
        grandTotal = Math.round(grandTotal * 100) / 100;
        copertoTotal = Math.round(copertoTotal * 100) / 100;

        const nextCopertoItem = updatedItems.find((item) => item.isCoperto);
        const coversCount =
          nextCopertoItem && nextCopertoItem.quantity > 0
            ? Math.max(nextCopertoItem.quantity, updatedParticipants.length)
            : updatedParticipants.length;
        const copertoPerPerson =
          nextCopertoItem && coversCount > 0
            ? Math.round((nextCopertoItem.totalPrice / coversCount) * 100) / 100
            : 0;

        return {
          ...bill,
          participants: updatedParticipants,
          includedParticipantIds: updatedIncluded,
          items: updatedItems,
          copertoPerPerson,
          taxSummary: updatedItems.length > 0
            ? {
                ...bill.taxSummary,
                copertoTotal,
                grandTotal,
                subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
                totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
              }
            : bill.taxSummary,
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, newId);
    }
    return newId;
  },

  removeParticipant: (billId, participantId) => {
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedParticipants = bill.participants.filter((p) => p.id !== participantId);
        const updatedIncluded = (bill.includedParticipantIds || []).filter((id) => id !== participantId);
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
          const newAssigned = item.assignedParticipantIds.filter((id) => id !== participantId);
          const newClaimed = { ...(item.claimedQuantities || {}) };
          delete newClaimed[participantId];
          return {
            ...item,
            assignedParticipantIds: newAssigned,
            claimedQuantities: newClaimed,
          };
        });
        let grandTotal = 0;
        let copertoTotal = 0;
        updatedItems.forEach((it) => {
          grandTotal += it.totalPrice;
          if (it.isCoperto) copertoTotal += it.totalPrice;
        });
        grandTotal = Math.round(grandTotal * 100) / 100;
        copertoTotal = Math.round(copertoTotal * 100) / 100;
        const copertoItem = updatedItems.find((it) => it.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? Math.max(copertoItem.quantity, updatedParticipants.length)
            : updatedParticipants.length;
        const copertoPerPerson =
          copertoItem && coversCount > 0
            ? Math.round((copertoItem.totalPrice / coversCount) * 100) / 100
            : 0;
        return {
          ...bill,
          participants: updatedParticipants,
          includedParticipantIds: updatedIncluded,
          items: updatedItems,
          copertoPerPerson,
          taxSummary: updatedItems.length > 0
            ? {
                ...bill.taxSummary,
                copertoTotal,
                grandTotal,
                subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
                totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
              }
            : bill.taxSummary,
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  setItems: (billId, items, copertoTotal, grandTotal) => {
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const copertoItem = items.find((item) => item.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? copertoItem.quantity
            : Math.max(bill.participants.length, 1);
        const copertoPerPerson = Math.round((copertoTotal / coversCount) * 100) / 100;

        // Auto-assign Coperto to ALL seated participants
        const normalizedItems = items.map((item) => {
          if (item.isCoperto) {
            return {
              ...item,
              assignedParticipantIds: bill.participants.map((p) => p.id),
            };
          }
          return item;
        });

        return {
          ...bill,
          status: 'itemizing' as const,
          splitMode: 'by_item' as const,
          isManual: false,
          manualTotalAmount: undefined,
          items: normalizedItems,
          copertoPerPerson,
          taxSummary: {
            ...bill.taxSummary,
            copertoTotal,
            grandTotal,
            subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
          },
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  addItemToBill: (billId, itemData) => {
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
        let grandTotal = 0;
        let copertoTotal = 0;
        updatedItems.forEach((it) => {
          grandTotal += it.totalPrice;
          if (it.isCoperto) copertoTotal += it.totalPrice;
        });
        grandTotal = Math.round(grandTotal * 100) / 100;
        copertoTotal = Math.round(copertoTotal * 100) / 100;

        const copertoItem = updatedItems.find((it) => it.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? copertoItem.quantity
            : Math.max(bill.participants.length, 1);
        const copertoPerPerson =
          coversCount > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

        return {
          ...bill,
          items: updatedItems,
          copertoPerPerson,
          taxSummary: {
            ...bill.taxSummary,
            copertoTotal,
            grandTotal,
            subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
          },
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  updateLineItem: (billId, itemId, updates) => {
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;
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

        let grandTotal = 0;
        let copertoTotal = 0;
        updatedItems.forEach((it) => {
          grandTotal += it.totalPrice;
          if (it.isCoperto) copertoTotal += it.totalPrice;
        });
        grandTotal = Math.round(grandTotal * 100) / 100;
        copertoTotal = Math.round(copertoTotal * 100) / 100;

        const copertoItem = updatedItems.find((it) => it.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? copertoItem.quantity
            : Math.max(bill.participants.length, 1);
        const copertoPerPerson =
          coversCount > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

        return {
          ...bill,
          items: updatedItems,
          copertoPerPerson,
          taxSummary: {
            ...bill.taxSummary,
            copertoTotal,
            grandTotal,
            subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
          },
        };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated);
    }
  },

  deleteLineItem: (billId, itemId) => {
    set((state) => {
      const bills = state.bills.map((bill) => {
        if (bill.id !== billId) return bill;
        const updatedItems = bill.items.filter((it) => it.id !== itemId);

        let grandTotal = 0;
        let copertoTotal = 0;
        updatedItems.forEach((it) => {
          grandTotal += it.totalPrice;
          if (it.isCoperto) copertoTotal += it.totalPrice;
        });
        grandTotal = Math.round(grandTotal * 100) / 100;
        copertoTotal = Math.round(copertoTotal * 100) / 100;

        const copertoItem = updatedItems.find((it) => it.isCoperto);
        const coversCount =
          copertoItem && copertoItem.quantity > 0
            ? copertoItem.quantity
            : Math.max(bill.participants.length, 1);
        const copertoPerPerson =
          coversCount > 0 ? Math.round((copertoTotal / coversCount) * 100) / 100 : 0;

        return {
          ...bill,
          items: updatedItems,
          copertoPerPerson,
          taxSummary: {
            ...bill.taxSummary,
            copertoTotal,
            grandTotal,
            subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
            totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
          },
        };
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

        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;

          // Participant assignment toggle
          const exists = item.assignedParticipantIds.includes(participantId);
          const currentClaimedMap = { ...(item.claimedQuantities || {}) };
          const hasExplicitClaim = (currentClaimedMap[participantId] || 0) > 0;
          const isCurrentlyAssigned = exists || hasExplicitClaim;

          const newAssigned = isCurrentlyAssigned
            ? item.assignedParticipantIds.filter((id) => id !== participantId)
            : [...item.assignedParticipantIds, participantId];

          if (isCurrentlyAssigned) {
            delete currentClaimedMap[participantId];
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

        // Keep organizer paidAmount in sync with their claimed items so cloud & guest links always reflect it
        const orgP = bill.participants.find(
          (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
        );
        let updatedParticipants = bill.participants;
        if (orgP && !bill.isManual) {
          let orgItemsShare = 0;
          let orgClaimedCount = 0;
          updatedItems.forEach((it) => {
            if (it.isCoperto) return;
            const cMap = it.claimedQuantities || {};
            const totalC = Object.values(cMap).reduce((s, q) => s + (q || 0), 0);
            const orgC = cMap[orgP.id] ?? cMap[bill.organizerId] ?? cMap['user_me'] ?? 0;
            const aIds = it.assignedParticipantIds || [];
            const isOrgAssigned =
              aIds.includes(orgP.id) || aIds.includes(bill.organizerId) || aIds.includes('user_me');
            if (totalC > 0 && totalC <= it.quantity && orgC > 0) {
              orgClaimedCount += orgC;
              orgItemsShare += orgC * it.unitPrice;
            } else if (isOrgAssigned && aIds.length > 0) {
              orgClaimedCount += 1;
              orgItemsShare += Math.round((it.totalPrice / aIds.length) * 100) / 100;
            }
          });
          const hasCoperto = updatedItems.some((it) => it.isCoperto);
          const orgCoperto = hasCoperto && orgClaimedCount > 0 ? bill.copertoPerPerson || 0 : 0;
          const orgBase = orgItemsShare + orgCoperto;
          const orgTip =
            bill.tipCustomAmount && bill.tipCustomAmount > 0
              ? bill.tipCustomAmount
              : bill.tipPercentage > 0
              ? Math.round(orgBase * (bill.tipPercentage / 100) * 100) / 100
              : 0;
          const orgDue = Math.round((orgBase + orgTip) * 100) / 100;
          updatedParticipants = bill.participants.map((p) =>
            p.id === orgP.id
              ? {
                  ...p,
                  status: orgDue > 0 ? ('paid' as const) : p.status,
                  paidAmount: orgDue,
                  paidAt: orgDue > 0 ? p.paidAt || new Date().toISOString() : p.paidAt,
                }
              : p
          );
        }

        return { ...bill, items: updatedItems, participants: updatedParticipants };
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

        const updatedItems = bill.items.map((item) => {
          if (item.id !== itemId) return item;

          const currentClaimedMap = { ...(item.claimedQuantities || {}) };
          let otherTotal = 0;
          Object.entries(currentClaimedMap).forEach(([pId, q]) => {
            if (pId !== participantId) otherTotal += q;
          });

          const maxPossible = Math.max(item.quantity - otherTotal, 0);
          const validQty = Math.max(0, Math.min(targetQty, maxPossible));

          if (validQty > 0) {
            currentClaimedMap[participantId] = validQty;
          } else {
            delete currentClaimedMap[participantId];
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

        // Keep organizer paidAmount in sync with their claimed items so cloud & guest links always reflect it
        const orgP = bill.participants.find(
          (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
        );
        let updatedParticipants = bill.participants;
        if (orgP && !bill.isManual) {
          let orgItemsShare = 0;
          let orgClaimedCount = 0;
          updatedItems.forEach((it) => {
            if (it.isCoperto) return;
            const cMap = it.claimedQuantities || {};
            const totalC = Object.values(cMap).reduce((s, q) => s + (q || 0), 0);
            const orgC = cMap[orgP.id] ?? cMap[bill.organizerId] ?? cMap['user_me'] ?? 0;
            const aIds = it.assignedParticipantIds || [];
            const isOrgAssigned =
              aIds.includes(orgP.id) || aIds.includes(bill.organizerId) || aIds.includes('user_me');
            if (totalC > 0 && totalC <= it.quantity && orgC > 0) {
              orgClaimedCount += orgC;
              orgItemsShare += orgC * it.unitPrice;
            } else if (isOrgAssigned && aIds.length > 0) {
              orgClaimedCount += 1;
              orgItemsShare += Math.round((it.totalPrice / aIds.length) * 100) / 100;
            }
          });
          const hasCoperto = updatedItems.some((it) => it.isCoperto);
          const orgCoperto = hasCoperto && orgClaimedCount > 0 ? bill.copertoPerPerson || 0 : 0;
          const orgBase = orgItemsShare + orgCoperto;
          const orgTip =
            bill.tipCustomAmount && bill.tipCustomAmount > 0
              ? bill.tipCustomAmount
              : bill.tipPercentage > 0
              ? Math.round(orgBase * (bill.tipPercentage / 100) * 100) / 100
              : 0;
          const orgDue = Math.round((orgBase + orgTip) * 100) / 100;
          updatedParticipants = bill.participants.map((p) =>
            p.id === orgP.id
              ? {
                  ...p,
                  status: orgDue > 0 ? ('paid' as const) : p.status,
                  paidAmount: orgDue,
                  paidAt: orgDue > 0 ? p.paidAt || new Date().toISOString() : p.paidAt,
                }
              : p
          );
        }

        return { ...bill, items: updatedItems, participants: updatedParticipants };
      });
      return { bills };
    });
    const updated = get().bills.find((b) => b.id === billId);
    if (updated) {
      get().enqueueBillSave(updated, participantId);
    }
  },

  setTipPercentage: (billId, tipPercentage) => {
    set((state) => ({
      bills: state.bills.map((bill) =>
        bill.id === billId ? { ...bill, tipPercentage, tipCustomAmount: undefined } : bill
      ),
    }));
  },

  setTipCustomAmount: (billId, amount) => {
    set((state) => ({
      bills: state.bills.map((bill) =>
        bill.id === billId
          ? { ...bill, tipPercentage: 0, tipCustomAmount: Math.max(0, amount) }
          : bill
      ),
    }));
  },

  setTip: (billId, tipPercentage, tipCustomAmount) => {
    set((state) => ({
      bills: state.bills.map((bill) =>
        bill.id === billId
          ? {
              ...bill,
              tipPercentage,
              tipCustomAmount:
                tipCustomAmount !== undefined && tipCustomAmount > 0
                  ? tipCustomAmount
                  : undefined,
            }
          : bill
      ),
    }));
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
            paidAmount: amount,
            paidAt: new Date().toISOString(),
            paymentMethod: method,
          };
        });

        // Calculate total money covered/paid across all participants
        const totalPaidAmount = updatedParticipants.reduce((sum, p) => {
          if (p.status === 'paid') {
            return sum + (p.paidAmount || 0);
          }
          return sum;
        }, 0);

        const grandTotal = bill.taxSummary.grandTotal;
        const allPaid =
          updatedParticipants.length > 0 &&
          updatedParticipants.every((p) => p.status === 'paid');

        // Do not change status to settled unless ALL the money has been covered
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
          if (p.status === 'paid') return p;
          return {
            ...p,
            status: 'pending_confirmation' as const,
            paid: false,
            paidAmount: amount,
            paidAt: new Date().toISOString(),
            paymentMethod: methodUsed,
            paymentMethodUsed: methodUsed,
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
            paidAmount: resolvedAmount,
            paidAt: p.paidAt || new Date().toISOString(),
            paymentMethod: p.paymentMethodUsed || p.paymentMethod || 'sepa',
          };
        });

        const totalPaidAmount = updatedParticipants.reduce((sum, p) => {
          if (p.status === 'paid') {
            return sum + (p.paidAmount || 0);
          }
          return sum;
        }, 0);

        const grandTotal = bill.taxSummary.grandTotal;
        const allPaid =
          updatedParticipants.length > 0 &&
          updatedParticipants.every((p) => p.status === 'paid');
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
    if (!bill) {
      return {
        participantId,
        itemsShare: 0,
        copertoShare: 0,
        vatShare: 0,
        tipShare: 0,
        totalDue: 0,
        claimedItemCount: 0,
      };
    }

    // --- Mode 1: Equal Split Mode (Split Evenly — for Manual Bills or itemless bills) ---
    if (bill.splitMode === 'even' && (bill.isManual || bill.items.length === 0)) {
      const allParticipantIds = bill.participants.map((p) => p.id);
      const includedIds =
        bill.includedParticipantIds && bill.includedParticipantIds.length > 0
          ? bill.includedParticipantIds
          : allParticipantIds;

      const isIncluded = includedIds.includes(participantId);
      if (!isIncluded) {
        return {
          participantId,
          itemsShare: 0,
          copertoShare: 0,
          vatShare: 0,
          tipShare: 0,
          totalDue: 0,
          claimedItemCount: 0,
        };
      }

      const totalBillAmount =
        bill.manualTotalAmount !== undefined && bill.manualTotalAmount > 0
          ? bill.manualTotalAmount
          : bill.taxSummary?.grandTotal || 0;

      const totalCents = Math.round(totalBillAmount * 100);
      const count = includedIds.length;
      let shareCents = 0;

      if (count > 0 && totalCents > 0) {
        const baseCents = Math.floor(totalCents / count);
        const remainderCents = totalCents % count;
        const participantIndex = includedIds.indexOf(participantId);
        shareCents = baseCents + (participantIndex < remainderCents ? 1 : 0);
      }

      const itemsShare = shareCents / 100;

      const participant = bill.participants.find((p) => p.id === participantId);
      const isOrganizer =
        Boolean(participant?.isOrganizer) ||
        participantId === bill.organizerId ||
        participantId === 'user_me';

      let tipShare = 0;
      if (isOrganizer) {
        if (bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0) {
          tipShare = Math.round(bill.tipCustomAmount * 100) / 100;
        } else if (bill.tipPercentage > 0) {
          tipShare = Math.round((itemsShare * (bill.tipPercentage / 100)) * 100) / 100;
        }
      }

      const vatShare = Math.round((itemsShare * 0.1) * 100) / 100;
      const totalDue = Math.round((itemsShare + tipShare) * 100) / 100;

      return {
        participantId,
        itemsShare: Math.round(itemsShare * 100) / 100,
        copertoShare: 0,
        vatShare,
        tipShare,
        totalDue,
        claimedItemCount: 1,
      };
    }

    // --- Mode 2: Itemized Mode (By Item) ---
    let itemsShare = 0;
    let claimedItemCount = 0;

    const participant = bill.participants.find((p) => p.id === participantId);
    const isOrganizer =
      Boolean(participant?.isOrganizer) ||
      participantId === bill.organizerId ||
      participantId === 'user_me';

    bill.items.forEach((item) => {
      if (item.isCoperto) {
        // Coperto tracked separately per seated diner if receipt has coperto item
        return;
      }

      const assignedIds = item.assignedParticipantIds || [];
      const isAssigned = isOrganizer
        ? assignedIds.includes(participantId) ||
          assignedIds.includes(bill.organizerId) ||
          assignedIds.includes('user_me')
        : assignedIds.includes(participantId);

      const claimedMap = item.claimedQuantities || {};
      const totalClaimedUnits = Object.values(claimedMap).reduce((sum, q) => sum + (q || 0), 0);
      const myClaimedUnits = isOrganizer
        ? (claimedMap[participantId] ??
           claimedMap[bill.organizerId] ??
           claimedMap['user_me'] ??
           0)
        : (claimedMap[participantId] || 0);

      // 1. Explicit individual claiming (stepper in ItemizerScreen/GuestClaimScreen):
      // Only valid when diner claimed positive units and total claimed units across table does not exceed item quantity
      if (
        totalClaimedUnits > 0 &&
        totalClaimedUnits <= item.quantity &&
        myClaimedUnits > 0
      ) {
        claimedItemCount += myClaimedUnits;
        itemsShare += myClaimedUnits * item.unitPrice;
      } else if (isAssigned && assignedIds.length > 0) {
        // 2. Shared / Multi-assigned item (Splitwise/Tricount style & Manual Bill Builder):
        // Sort participant IDs deterministically so all devices agree on remainder-cent assignment
        claimedItemCount += 1;
        const sortedAssignedIds = [...assignedIds].sort();
        const totalCents = Math.round(item.totalPrice * 100);
        const count = sortedAssignedIds.length;
        const baseCents = Math.floor(totalCents / count);
        const remainderCents = totalCents % count;
        let idx = sortedAssignedIds.indexOf(participantId);
        if (idx === -1 && isOrganizer) {
          idx = sortedAssignedIds.indexOf(bill.organizerId);
          if (idx === -1) idx = sortedAssignedIds.indexOf('user_me');
        }
        if (idx !== -1) {
          const shareCents = baseCents + (idx < remainderCents ? 1 : 0);
          itemsShare += shareCents / 100;
        }
      }
    });

    // Coperto is only applied if the bill has a genuine Coperto line item (e.g. Italian receipt OCR)
    const copertoItem = bill.items.find((it) => it.isCoperto);
    const hasClaimedItems = claimedItemCount > 0 || itemsShare > 0;
    
    // Calculate coperto share using deterministic cent-exact integer remainder distribution across participants
    let copertoShare = 0;
    if (copertoItem && hasClaimedItems && copertoItem.totalPrice > 0) {
      const activeClaimersCount = bill.participants.filter((p) => {
        const isThisOrg = Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
        return bill.items.some((it) => {
          if (it.isCoperto) return false;
          const cMap = it.claimedQuantities || {};
          const myQ = isThisOrg
            ? (cMap[p.id] ?? cMap[bill.organizerId] ?? cMap['user_me'] ?? 0)
            : (cMap[p.id] || 0);
          if (myQ > 0) return true;
          const aIds = it.assignedParticipantIds || [];
          return isThisOrg
            ? aIds.includes(p.id) || aIds.includes(bill.organizerId) || aIds.includes('user_me')
            : aIds.includes(p.id);
        });
      }).length;

      const divisor = Math.max(
        copertoItem.quantity || 1,
        activeClaimersCount,
        bill.participants.length
      );
      const copertoTotalCents = Math.round(copertoItem.totalPrice * 100);
      const sortedParticipantIds = [...bill.participants.map((p) => p.id)].sort();
      const myCopertoIdx = sortedParticipantIds.indexOf(participantId);
      const baseCopertoCents = Math.floor(copertoTotalCents / divisor);
      const remCopertoCents = copertoTotalCents % divisor;
      const myCopertoCents =
        baseCopertoCents + (myCopertoIdx !== -1 && myCopertoIdx < remCopertoCents ? 1 : 0);
      copertoShare = myCopertoCents / 100;
    }

    const baseAmount = itemsShare + copertoShare;

    // Tip is only for the organizer - guest diners do not pay tips
    let tipShare = 0;
    if (isOrganizer) {
      if (bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0) {
        tipShare = Math.round(bill.tipCustomAmount * 100) / 100;
      } else if (bill.tipPercentage > 0) {
        tipShare = Math.round((baseAmount * (bill.tipPercentage / 100)) * 100) / 100;
      }
    }

    const vatShare = Math.round((baseAmount * 0.1) * 100) / 100; // Informational VAT component
    const totalDue = Math.round((baseAmount + tipShare) * 100) / 100;

    return {
      participantId,
      itemsShare: Math.round(itemsShare * 100) / 100,
      copertoShare: Math.round(copertoShare * 100) / 100,
      vatShare,
      tipShare,
      totalDue,
      claimedItemCount,
    };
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
          if (p.status === 'paid') {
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
        bills: state.bills.filter((b) => b.id !== incomingBill.id),
        activeBillId:
          state.activeBillId === incomingBill.id
            ? state.bills.find((b) => b.id !== incomingBill.id)?.id || null
            : state.activeBillId,
      }));
      return;
    }
    set((state) => {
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

    const currentUser = useAuthStore.getState().user;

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
      organizerIban: currentUser?.bankAccount?.iban || 'IT60X0542811101000000123456',
      organizerBankName: currentUser?.bankAccount?.bankName || 'Intesa Sanpaolo S.p.A.',
      organizerAccountHolder:
        currentUser?.bankAccount?.accountHolder || currentUser?.fullName || 'Quota Organizer',
      organizerRevolutTag: currentUser?.paymentHandles?.revolutTag,
      organizerPaypalUsername: currentUser?.paymentHandles?.paypalUsername,
      organizerWiseTag: currentUser?.paymentHandles?.wiseTag,
      participants: [
        {
          id: currentUser?.id || 'user_me',
          name: `${currentUser?.fullName || 'Quota Organizer'} (Organizer)`,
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
    const nowIso = new Date().toISOString();
    set((state) => ({
      bills: state.bills.map((bill) => ({
        ...bill,
        updatedAt: nowIso,
        organizerIban: iban,
        organizerBankName: bankName,
        organizerAccountHolder: accountHolder,
        ...(paymentHandles !== undefined
          ? {
              organizerRevolutTag: paymentHandles.revolutTag,
              organizerPaypalUsername: paymentHandles.paypalUsername,
              organizerWiseTag: paymentHandles.wiseTag,
            }
          : {}),
      })),
    }));
    get().bills.forEach((bill) => {
      get().enqueueBillSave(bill);
    });
  },

  resetStore: () => {
    const currentBills = get().bills;
    const prevOwner = get().ownerUserId;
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
      pendingUpsertIds: [],
      pendingDeleteIds: [],
      deletedBillIds: {},
      deletedGroupIds: {},
      pendingGroupSync: false,
    });
    if (prevOwner) {
      removePersistentItemSync(getUserScopedStorageKey(BILL_STORAGE_BASE_KEY, prevOwner));
    }
    clearManualBillDraft(prevOwner);
    removePersistentItemSync('quota_bills_storage');
  },

  hydrateForUser: async (userId: string | null) => {
    const normalizedId = userId && userId.trim().length > 0 ? userId.trim() : null;
    const currentOwner = get().ownerUserId;

    if (currentOwner !== normalizedId) {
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
        const candidateBills = Array.isArray(parsed?.state?.bills) ? parsed.state.bills : [];
        localBills = candidateBills.filter((b: BillSession) =>
          isBillOwnedByUser(b, normalizedId, userEmail)
        );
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

    set({
      bills: localBills,
      groups: localGroups,
      activeBillId: localActiveId,
      ownerUserId: normalizedId,
      pendingUpsertIds: localPendingUpserts,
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
    if (!ownerId) return;
    const userEmail = useAuthStore.getState().user?.email;

    try {
      // 1. Flush-Before-Pull: drain in-flight saves, pending deletions, pending group changes, and pending upserts first
      await BillSyncService.waitForPendingSaves();
      if (get().ownerUserId !== ownerId) return;

      if (get().pendingGroupSync) {
        const groupOk = await BillSyncService.saveUserGroupsToCloud(
          ownerId,
          get().groups,
          userEmail,
          get().deletedGroupIds
        );
        if (groupOk) {
          set({ pendingGroupSync: false });
        }
      }

      const pendingDeletes = [...get().pendingDeleteIds];
      for (const delId of pendingDeletes) {
        const ok = await BillSyncService.deleteBillInCloud(delId, ownerId, userEmail);
        if (ok) {
          set((s) => ({
            pendingDeleteIds: s.pendingDeleteIds.filter((id) => id !== delId),
          }));
        }
      }

      const pendingUpserts = [...get().pendingUpsertIds];
      for (const upId of pendingUpserts) {
        if (get().deletedBillIds[upId] || get().pendingDeleteIds.includes(upId)) {
          set((s) => ({
            pendingUpsertIds: s.pendingUpsertIds.filter((id) => id !== upId),
          }));
          continue;
        }
        const localTarget = get().bills.find((b) => b.id === upId);
        if (!localTarget) {
          set((s) => ({
            pendingUpsertIds: s.pendingUpsertIds.filter((id) => id !== upId),
          }));
          continue;
        }
        const ok = await BillSyncService.saveBillToCloud(localTarget);
        if (ok) {
          set((s) => ({
            pendingUpsertIds: s.pendingUpsertIds.filter((id) => id !== upId),
          }));
        }
      }

      if (get().ownerUserId !== ownerId) return;

      // 2. Pull authoritative cloud snapshot
      const snapshot = await BillSyncService.fetchUserCloudSnapshot(ownerId, userEmail);
      if (get().ownerUserId !== ownerId) return; // User switched mid-fetch
      if (snapshot.error) return;

      const cloudById = new Map<string, SyncableBillSession>();
      snapshot.bills.forEach((b) => cloudById.set(b.id, b));

      const stillPendingUpserts = new Set(get().pendingUpsertIds);
      const stillPendingDeletes = new Set(get().pendingDeleteIds);
      const localTombstones = { ...get().deletedBillIds };
      snapshot.deletedIds.forEach((id) => {
        if (!localTombstones[id]) localTombstones[id] = Date.now();
      });

      const currentLocal = get().bills as SyncableBillSession[];
      const mergedMap = new Map<string, SyncableBillSession>();

      // 3. Authoritative Reconcile:
      //    - Drop any local bill missing from cloud unless it is genuinely in `pendingUpsertIds`
      //    - Never resurrect any bill in `deletedBillIds` or `pendingDeleteIds`
      for (const localBill of currentLocal) {
        if (localTombstones[localBill.id] || stillPendingDeletes.has(localBill.id)) {
          if (localBill.receiptImageUrl) revokeBlobUrl(localBill.receiptImageUrl);
          continue;
        }
        const cloudBill = cloudById.get(localBill.id);
        if (cloudBill) {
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
        } else if (stillPendingUpserts.has(localBill.id) && isBillOwnedByUser(localBill, ownerId, userEmail)) {
          // Offline-created bill not yet uploaded to cloud
          mergedMap.set(localBill.id, localBill);
        } else {
          // Authoritatively deleted on another device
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

      set({
        bills: sanitizedBills,
        groups: Array.from(groupMap.values()),
        activeBillId: nextActiveId,
        deletedBillIds: localTombstones,
        deletedGroupIds: mergedDeletedGroupIds,
      });
    } catch (err) {
      console.warn('[BillStore] syncFromCloud failed:', err);
    }
  },
    }),
    {
      name: BILL_STORAGE_BASE_KEY,
      version: 2,
      storage: createJSONStorage(() => createUserScopedStateStorage(BILL_STORAGE_BASE_KEY)),
      partialize: (state) => ({
        bills: state.bills.slice(0, 25).map((b) => ({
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
      migrate: (persistedState: any) =>
        persistedState
          ? {
              groups: [],
              pendingUpsertIds: [],
              pendingDeleteIds: [],
              deletedBillIds: {},
              deletedGroupIds: {},
              pendingGroupSync: false,
              ...persistedState,
            }
          : {
              bills: [],
              groups: [],
              activeBillId: null,
              pendingUpsertIds: [],
              pendingDeleteIds: [],
              deletedBillIds: {},
              deletedGroupIds: {},
              pendingGroupSync: false,
            },
      onRehydrateStorage: () => (state) => {
        if (!state?.bills) return;
        const activeUserName = useAuthStore.getState().user?.fullName || 'Organizer';
        state.bills = state.bills.slice(0, 25).map((bill) => {
          let updatedHolder = bill.organizerAccountHolder;
          if (!updatedHolder || updatedHolder === 'Lorenzo De Angelis') {
            updatedHolder = activeUserName;
          }
          const isScannedReceipt =
            !bill.isManual && Array.isArray(bill.items) && bill.items.length > 0;

          const updatedParticipants = bill.participants.map((p) => {
            if (p.id === 'user_me' || p.isOrganizer) {
              let updatedName = p.name;
              if (
                p.name.includes('Lorenzo') ||
                p.name === 'Marco (Organizer)' ||
                p.name === 'You (Organizer)'
              ) {
                updatedName = `${activeUserName} (Organizer)`;
              }
              return { ...p, name: updatedName };
            }
            return p;
          });
          return {
            ...bill,
            receiptImageUrl: sanitizeReceiptUrlForPersistence(bill.receiptImageUrl),
            splitMode: isScannedReceipt ? 'by_item' : bill.splitMode,
            manualTotalAmount: isScannedReceipt ? undefined : bill.manualTotalAmount,
            organizerAccountHolder: updatedHolder,
            participants: updatedParticipants,
          };
        });
      },
    }
  )
);

if (typeof __DEV__ !== 'undefined' && __DEV__) {
  (globalThis as any).__QUOTA_BILL_STORE__ = useBillStore;
  (globalThis as any).__QUOTA_BILL_SYNC__ = BillSyncService;
}
