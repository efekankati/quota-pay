import {
  BillSession,
  LineItem,
  Participant,
  ParticipantPaymentStatus,
  UserShareBreakdown,
} from '../types/bill';

export interface UserIdentityLike {
  id?: string | null;
  email?: string | null;
}

export interface AffectedSettlement {
  id: string;
  name: string;
  previousPaidAmount: number;
  newTotalDue: number;
  previousStatus: ParticipantPaymentStatus;
}

/**
 * Returns true if the participant represents the bill organizer/host.
 */
export function isOrganizerParticipant(
  bill: BillSession | null | undefined,
  participant: Participant | null | undefined
): boolean {
  if (!bill || !participant) return false;
  return (
    Boolean(participant.isOrganizer) ||
    participant.id === 'user_me' ||
    participant.id === bill.organizerId
  );
}

/**
 * Determines whether the active user holds host/organizer permissions for a bill.
 * Works identically across Android and Web without relying on URL path heuristics.
 */
export function isBillHost(
  bill: BillSession | null | undefined,
  user: UserIdentityLike | null | undefined,
  isGuestFlag = false
): boolean {
  if (isGuestFlag || !bill) return false;
  const userId = user?.id?.trim();
  const normEmail = user?.email?.trim().toLowerCase();
  const billEmail = (bill as BillSession & { organizerEmail?: string }).organizerEmail
    ?.trim()
    .toLowerCase();

  if (userId) {
    if (bill.organizerId === userId) return true;
    if (normEmail && billEmail && billEmail === normEmail) return true;
    return false;
  }

  return bill.organizerId === 'user_me';
}

/**
 * Returns true only when a participant is currently settled and NOT invalidated.
 */
export function isParticipantEffectivelySettled(
  participant: Participant | null | undefined
): boolean {
  if (!participant) return false;
  if (participant.needsAdjustment) return false;
  return participant.status === 'paid' || participant.paid === true;
}

/**
 * For non-manual scanned receipts, the organizer's share is auto-counted as settled
 * until a structural edit invalidates it (`needsAdjustment === true`).
 */
export function isOrganizerAutoSettled(
  bill: BillSession | null | undefined,
  participant: Participant | null | undefined
): boolean {
  if (!bill || !participant || bill.isManual) return false;
  if (!isOrganizerParticipant(bill, participant)) return false;
  if (participant.needsAdjustment) return false;
  if (participant.status === 'pending_confirmation') return false;
  return true;
}

/**
 * Finds the participant row already bound to the given signed-in user identity.
 */
export function findMatchingUserParticipant(
  bill: BillSession | null | undefined,
  user: UserIdentityLike | null | undefined
): Participant | undefined {
  if (!bill || !user?.id) return undefined;
  const userId = user.id.trim();
  const normalizedEmail = user.email?.trim().toLowerCase();
  return (bill.participants || []).find((p) => {
    if (p.userId && p.userId === userId) return true;
    if (p.id === userId) return true;
    if (normalizedEmail && p.email && p.email.trim().toLowerCase() === normalizedEmail) {
      return true;
    }
    if (bill.organizerId === userId && p.isOrganizer) return true;
    return false;
  });
}

/**
 * Returns host-entered placeholder participant slots on a manual bill that have
 * not yet been linked to any signed-in user account.
 */
export function getUnclaimedManualPlaceholders(
  bill: BillSession | null | undefined
): Participant[] {
  if (!bill || !bill.isManual) return [];
  return (bill.participants || []).filter((p) => {
    if (isOrganizerParticipant(bill, p)) return false;
    const hasLinkedUser = Boolean(p.userId && p.userId.trim().length > 0);
    const hasLinkedEmail = Boolean(p.email && p.email.trim().length > 0);
    return !hasLinkedUser && !hasLinkedEmail;
  });
}

/**
 * Single source of truth for cent-exact participant share calculation.
 */
export function calculateParticipantShare(
  bill: BillSession | null | undefined,
  participantId: string
): UserShareBreakdown {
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

  // --- Mode 1: Equal Split Mode (Split Evenly — only for Manual Bills) ---
  if (bill.splitMode === 'even' && bill.isManual) {
    const allParticipantIds = bill.participants.map((p) => p.id);
    const includedIds =
      bill.includedParticipantIds !== undefined
        ? bill.includedParticipantIds.filter((id) => allParticipantIds.includes(id))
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
        tipShare = Math.round(itemsShare * (bill.tipPercentage / 100) * 100) / 100;
      }
    }

    const vatShare = Math.round(itemsShare * 0.1 * 100) / 100;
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
      return;
    }

    const assignedIds = item.assignedParticipantIds || [];
    const isAssigned = isOrganizer
      ? assignedIds.includes(participantId) ||
        assignedIds.includes(bill.organizerId) ||
        assignedIds.includes('user_me')
      : assignedIds.includes(participantId);

    const claimedMap = item.claimedQuantities || {};
    const totalClaimedUnits = Object.values(claimedMap).reduce(
      (sum, q) => sum + (q || 0),
      0
    );
    const myClaimedUnits = isOrganizer
      ? claimedMap[participantId] ??
        claimedMap[bill.organizerId] ??
        claimedMap['user_me'] ??
        0
      : claimedMap[participantId] || 0;

    if (
      totalClaimedUnits > 0 &&
      totalClaimedUnits <= item.quantity &&
      myClaimedUnits > 0
    ) {
      claimedItemCount += myClaimedUnits;
      itemsShare += myClaimedUnits * item.unitPrice;
    } else if (isAssigned && assignedIds.length > 0) {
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

  const copertoItem = bill.items.find((it) => it.isCoperto);
  const hasClaimedItems = claimedItemCount > 0 || itemsShare > 0;

  let copertoShare = 0;
  if (copertoItem && hasClaimedItems && copertoItem.totalPrice > 0) {
    const activeClaimersCount = bill.participants.filter((p) => {
      const isThisOrg =
        Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
      return bill.items.some((it) => {
        if (it.isCoperto) return false;
        const cMap = it.claimedQuantities || {};
        const myQ = isThisOrg
          ? cMap[p.id] ?? cMap[bill.organizerId] ?? cMap['user_me'] ?? 0
          : cMap[p.id] || 0;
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

  let tipShare = 0;
  if (isOrganizer) {
    if (bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0) {
      tipShare = Math.round(bill.tipCustomAmount * 100) / 100;
    } else if (bill.tipPercentage > 0) {
      tipShare = Math.round(baseAmount * (bill.tipPercentage / 100) * 100) / 100;
    }
  }

  const vatShare = Math.round(baseAmount * 0.1 * 100) / 100;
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
}

/**
 * Recomputes grandTotal, copertoTotal, copertoPerPerson, subtotal, and totalVat from line items.
 */
export function recalculateBillTotalsFromItems(
  bill: BillSession,
  items: LineItem[],
  participantCountOverride?: number
): Pick<BillSession, 'items' | 'copertoPerPerson' | 'taxSummary'> {
  let grandTotal = 0;
  let copertoTotal = 0;
  items.forEach((it) => {
    grandTotal += it.totalPrice;
    if (it.isCoperto) copertoTotal += it.totalPrice;
  });
  grandTotal = Math.round(grandTotal * 100) / 100;
  copertoTotal = Math.round(copertoTotal * 100) / 100;

  const pCount = participantCountOverride ?? bill.participants.length;
  const copertoItem = items.find((it) => it.isCoperto);
  const coversCount =
    copertoItem && copertoItem.quantity > 0
      ? Math.max(copertoItem.quantity, pCount)
      : Math.max(pCount, 1);
  const copertoPerPerson =
    copertoItem && coversCount > 0
      ? Math.round((copertoTotal / coversCount) * 100) / 100
      : 0;

  return {
    items,
    copertoPerPerson,
    taxSummary: {
      ...bill.taxSummary,
      copertoTotal,
      grandTotal,
      subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
      totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
    },
  };
}

/**
 * Identifies settled or pending-confirmation participants whose owed share
 * changes (or who are being removed) between `prevBill` and `nextBill`.
 */
export function getAffectedSettledParticipants(
  prevBill: BillSession,
  nextBill: BillSession,
  options?: { removedParticipantIds?: string[]; forceAll?: boolean }
): AffectedSettlement[] {
  const removedSet = new Set(options?.removedParticipantIds || []);
  const affected: AffectedSettlement[] = [];

  for (const prevP of prevBill.participants || []) {
    const isSettledOrPending =
      prevP.status === 'paid' ||
      prevP.status === 'pending_confirmation' ||
      prevP.paid === true;
    if (!isSettledOrPending) continue;

    const prevDue = calculateParticipantShare(prevBill, prevP.id).totalDue;
    const settledBasis =
      typeof prevP.paidAmount === 'number' && prevP.paidAmount > 0
        ? Math.round(prevP.paidAmount * 100) / 100
        : prevDue;

    if (removedSet.has(prevP.id)) {
      affected.push({
        id: prevP.id,
        name: prevP.name,
        previousPaidAmount: settledBasis,
        newTotalDue: 0,
        previousStatus: prevP.status,
      });
      continue;
    }

    const nextP = nextBill.participants.find((p) => p.id === prevP.id);
    if (!nextP) continue;

    const nextDue = calculateParticipantShare(nextBill, prevP.id).totalDue;
    const deltaVsSettled = Math.abs(Math.round(nextDue * 100) - Math.round(settledBasis * 100));
    const deltaVsPrevDue = Math.abs(Math.round(nextDue * 100) - Math.round(prevDue * 100));

    if (options?.forceAll || deltaVsSettled >= 1 || deltaVsPrevDue >= 1) {
      affected.push({
        id: prevP.id,
        name: prevP.name,
        previousPaidAmount: settledBasis,
        newTotalDue: nextDue,
        previousStatus: prevP.status,
      });
    }
  }

  return affected;
}

/**
 * Recalculates every participant's owed share and invalidates/downgrades any
 * settled or pending-confirmation participant whose share changed, recording
 * `previouslyPaidAmount` so stale settled totals can never persist.
 */
export function applySettlementInvalidation<T extends BillSession>(
  prevBill: BillSession,
  nextBill: T,
  options?: {
    reason?: string;
    nowIso?: string;
    markStructuralChange?: boolean;
    forceAll?: boolean;
  }
): { bill: T; invalidated: AffectedSettlement[] } {
  const nowIso = options?.nowIso || new Date().toISOString();
  const invalidated = getAffectedSettledParticipants(prevBill, nextBill, {
    forceAll: options?.forceAll,
  });
  const invalidatedById = new Map<string, AffectedSettlement>();
  invalidated.forEach((entry) => invalidatedById.set(entry.id, entry));

  const updatedParticipants: Participant[] = nextBill.participants.map((p) => {
    const newDue = calculateParticipantShare(nextBill, p.id).totalDue;
    const hit = invalidatedById.get(p.id);
    if (hit) {
      return {
        ...p,
        status: 'pending' as const,
        paid: false,
        previouslyPaidAmount: hit.previousPaidAmount,
        previousPaymentMethod: p.paymentMethodUsed || p.paymentMethod,
        paidAmount: 0,
        owedAmount: newDue,
        needsAdjustment: true,
        adjustmentReason: options?.reason || 'bill_modified',
      };
    }
    if (p.status !== 'paid') {
      return {
        ...p,
        owedAmount: newDue,
      };
    }
    return p;
  });

  const grandTotal = nextBill.taxSummary?.grandTotal || nextBill.manualTotalAmount || 0;
  const totalPaid = updatedParticipants.reduce(
    (sum, p) => (isParticipantEffectivelySettled(p) ? sum + (p.paidAmount || 0) : sum),
    0
  );
  const allSettled =
    updatedParticipants.length > 0 &&
    updatedParticipants.every((p) => isParticipantEffectivelySettled(p));
  const allCovered =
    grandTotal > 0 && Math.round(totalPaid * 100) >= Math.round(grandTotal * 100);

  let nextStatus = nextBill.status;
  if (allSettled && allCovered) {
    nextStatus = 'settled';
  } else if (nextBill.status === 'settled' || invalidated.length > 0) {
    nextStatus = 'collecting';
  }

  const shouldStampStructural =
    Boolean(options?.markStructuralChange) || invalidated.length > 0;

  const updatedBill: T = {
    ...nextBill,
    participants: updatedParticipants,
    status: nextStatus,
    ...(shouldStampStructural ? { structuralUpdatedAt: nowIso } : {}),
  };

  return { bill: updatedBill, invalidated };
}

/**
 * Strips deletion tombstones and optionally clears a participant's removal entry
 * when explicitly rejoining via a share link or QR code.
 */
export function clearRejoinRemovalFlags<T extends BillSession>(
  bill: T,
  rejoiningParticipantIds: string[] = []
): T {
  const clone = { ...bill } as T & { deletedAt?: string };
  delete clone.deletedAt;

  if (clone.removedParticipantIds && rejoiningParticipantIds.length > 0) {
    const nextRemoved = { ...clone.removedParticipantIds };
    let changed = false;
    for (const id of rejoiningParticipantIds) {
      if (id && nextRemoved[id]) {
        delete nextRemoved[id];
        changed = true;
      }
    }
    if (changed) {
      clone.removedParticipantIds =
        Object.keys(nextRemoved).length > 0 ? nextRemoved : undefined;
    }
  }
  return clone;
}
