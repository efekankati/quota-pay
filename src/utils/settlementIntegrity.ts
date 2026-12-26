import {
  BillSession,
  LineItem,
  Participant,
  ParticipantPaymentStatus,
  UserShareBreakdown,
} from '../types/bill';
import { allocateProportionalCents } from './receiptEngine';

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
 * Returns the positive total magnitude of bill-wide discounts on a bill,
 * safely supporting `billDiscounts`, `discountTotal`, and legacy `taxSummary.discount`.
 */
export function getEffectiveBillDiscountTotal(
  bill: Pick<BillSession, 'billDiscounts' | 'discountTotal' | 'taxSummary'> | null | undefined
): number {
  if (!bill) return 0;
  if (Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0) {
    const sumCents = bill.billDiscounts.reduce((sum, d) => {
      const amt = Number(d?.amount);
      return Number.isFinite(amt) && amt > 0 ? sum + Math.round(amt * 100) : sum;
    }, 0);
    return sumCents / 100;
  }
  if (
    typeof bill.discountTotal === 'number' &&
    Number.isFinite(bill.discountTotal) &&
    bill.discountTotal > 0
  ) {
    return Math.round(bill.discountTotal * 100) / 100;
  }
  const legacyDiscount = bill.taxSummary?.discount;
  if (typeof legacyDiscount === 'number' && Number.isFinite(legacyDiscount) && legacyDiscount > 0) {
    return Math.round(legacyDiscount * 100) / 100;
  }
  return 0;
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
      discountShare: 0,
      vatShare: 0,
      tipShare: 0,
      totalDue: 0,
      claimedItemCount: 0,
    };
  }

  const billDiscountTotal = getEffectiveBillDiscountTotal(bill);
  const billDiscountCents = Math.round(billDiscountTotal * 100);

  // --- Mode 1: Equal Split Mode (Split Evenly — Manual & Scanned Bills) ---
  if (bill.splitMode === 'even') {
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
        discountShare: 0,
        vatShare: 0,
        tipShare: 0,
        totalDue: 0,
        claimedItemCount: 0,
      };
    }

    const itemsGrossCents = (bill.items || []).reduce(
      (sum, it) => sum + Math.max(0, Math.round((it.totalPrice || 0) * 100)),
      0
    );
    const serviceCents = Math.max(0, Math.round((bill.taxSummary?.serviceCharge || 0) * 100));
    const manualCents =
      bill.manualTotalAmount !== undefined && bill.manualTotalAmount > 0
        ? Math.round(bill.manualTotalAmount * 100)
        : 0;
    const taxGrandCents = Math.max(0, Math.round((bill.taxSummary?.grandTotal || 0) * 100));

    let totalCents = manualCents > 0 ? manualCents : taxGrandCents;
    // Guard against any caller that left manualTotalAmount at gross itemsSum without deducting billDiscounts
    if (
      !bill.isManual &&
      billDiscountCents > 0 &&
      itemsGrossCents > 0 &&
      Math.abs(totalCents - (itemsGrossCents + serviceCents)) <= 1
    ) {
      totalCents = Math.max(0, itemsGrossCents + serviceCents - billDiscountCents);
    }

    const count = includedIds.length;
    let shareCents = 0;
    let discountShareCents = 0;

    if (count > 0) {
      const participantIndex = includedIds.indexOf(participantId);
      if (totalCents > 0) {
        const baseCents = Math.floor(totalCents / count);
        const remainderCents = totalCents % count;
        shareCents = baseCents + (participantIndex < remainderCents ? 1 : 0);
      }
      if (billDiscountCents > 0) {
        const baseDisc = Math.floor(billDiscountCents / count);
        const remDisc = billDiscountCents % count;
        discountShareCents = baseDisc + (participantIndex < remDisc ? 1 : 0);
      }
    }

    const itemsShare = Math.max(0, shareCents / 100);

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
    const totalDue = Math.max(0, Math.round((itemsShare + tipShare) * 100) / 100);

    return {
      participantId,
      itemsShare: Math.round(itemsShare * 100) / 100,
      copertoShare: 0,
      discountShare: discountShareCents / 100,
      vatShare,
      tipShare,
      totalDue,
      claimedItemCount: 1,
    };
  }

  // --- Mode 2: Itemized Mode (By Item) ---
  const participant = bill.participants.find((p) => p.id === participantId);
  const isOrganizer =
    Boolean(participant?.isOrganizer) ||
    participantId === bill.organizerId ||
    participantId === 'user_me';

  // Compute exact claimed non-coperto item subtotals in integer cents across all participants
  const itemsCentsByParticipant = new Map<string, number>();
  const claimedCountByParticipant = new Map<string, number>();
  for (const p of bill.participants) {
    itemsCentsByParticipant.set(p.id, 0);
    claimedCountByParticipant.set(p.id, 0);
  }
  if (!itemsCentsByParticipant.has(participantId)) {
    itemsCentsByParticipant.set(participantId, 0);
    claimedCountByParticipant.set(participantId, 0);
  }

  let totalNonCopertoItemsCents = 0;

  bill.items.forEach((item) => {
    if (item.isCoperto) {
      return;
    }

    const itemTotalCents = Math.max(0, Math.round((item.totalPrice || 0) * 100));
    const itemUnitCents = Math.max(0, Math.round((item.unitPrice || 0) * 100));
    totalNonCopertoItemsCents += itemTotalCents;

    if (itemTotalCents <= 0 && itemUnitCents <= 0) {
      return;
    }

    const assignedIds = item.assignedParticipantIds || [];
    const claimedMap = item.claimedQuantities || {};
    const totalClaimedUnits = Object.values(claimedMap).reduce((sum, q) => sum + (q || 0), 0);

    if (totalClaimedUnits > 0 && totalClaimedUnits <= item.quantity) {
      const unitsExactMatchTotal =
        totalClaimedUnits === item.quantity &&
        totalClaimedUnits * itemUnitCents !== itemTotalCents;

      const claimers: Array<{ pid: string; units: number }> = [];
      for (const p of bill.participants) {
        const pIsOrg =
          Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
        const q = pIsOrg
          ? claimedMap[p.id] ?? claimedMap[bill.organizerId] ?? claimedMap['user_me'] ?? 0
          : claimedMap[p.id] || 0;
        if (q > 0) {
          claimers.push({ pid: p.id, units: q });
        }
      }

      if (unitsExactMatchTotal && claimers.length > 0) {
        const alloc = allocateProportionalCents(
          itemTotalCents,
          claimers.map((c) => ({ id: c.pid, weight: c.units }))
        );
        for (const c of claimers) {
          claimedCountByParticipant.set(
            c.pid,
            (claimedCountByParticipant.get(c.pid) || 0) + c.units
          );
          itemsCentsByParticipant.set(
            c.pid,
            (itemsCentsByParticipant.get(c.pid) || 0) + (alloc.get(c.pid) || 0)
          );
        }
      } else {
        for (const c of claimers) {
          claimedCountByParticipant.set(
            c.pid,
            (claimedCountByParticipant.get(c.pid) || 0) + c.units
          );
          itemsCentsByParticipant.set(
            c.pid,
            (itemsCentsByParticipant.get(c.pid) || 0) + Math.round(c.units * item.unitPrice * 100)
          );
        }
      }
    } else if (assignedIds.length > 0) {
      const sortedAssignedIds = [...assignedIds].sort();
      const count = sortedAssignedIds.length;
      const baseCents = Math.floor(itemTotalCents / count);
      const remainderCents = itemTotalCents % count;

      for (const p of bill.participants) {
        const pIsOrg =
          Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me';
        let idx = sortedAssignedIds.indexOf(p.id);
        if (idx === -1 && pIsOrg) {
          idx = sortedAssignedIds.indexOf(bill.organizerId);
          if (idx === -1) idx = sortedAssignedIds.indexOf('user_me');
        }
        if (idx !== -1) {
          claimedCountByParticipant.set(
            p.id,
            (claimedCountByParticipant.get(p.id) || 0) + 1
          );
          itemsCentsByParticipant.set(
            p.id,
            (itemsCentsByParticipant.get(p.id) || 0) +
              baseCents +
              (idx < remainderCents ? 1 : 0)
          );
        }
      }
    }
  });

  const myItemsCents = itemsCentsByParticipant.get(participantId) || 0;
  const claimedItemCount = claimedCountByParticipant.get(participantId) || 0;
  const itemsShare = myItemsCents / 100;

  const allowCoperto = !bill.receiptCategory || bill.receiptCategory === 'restaurant';
  const copertoItem = allowCoperto ? bill.items.find((it) => it.isCoperto) : undefined;
  const hasClaimedItems = claimedItemCount > 0 || myItemsCents > 0;

  const copertoCentsByParticipant = new Map<string, number>();
  if (copertoItem && copertoItem.totalPrice > 0) {
    const activeClaimers = bill.participants.filter(
      (p) =>
        (claimedCountByParticipant.get(p.id) || 0) > 0 ||
        (itemsCentsByParticipant.get(p.id) || 0) > 0
    );
    if (activeClaimers.length > 0) {
      const divisor = Math.max(
        copertoItem.quantity || 1,
        activeClaimers.length,
        bill.participants.length
      );
      const copertoTotalCents = Math.max(0, Math.round(copertoItem.totalPrice * 100));
      const sortedParticipantIds = [...bill.participants.map((p) => p.id)].sort();
      const baseCopertoCents = Math.floor(copertoTotalCents / divisor);
      const remCopertoCents = copertoTotalCents % divisor;
      for (const p of activeClaimers) {
        const idx = sortedParticipantIds.indexOf(p.id);
        copertoCentsByParticipant.set(
          p.id,
          baseCopertoCents + (idx !== -1 && idx < remCopertoCents ? 1 : 0)
        );
      }
    }
  }

  const myCopertoCents = hasClaimedItems ? copertoCentsByParticipant.get(participantId) || 0 : 0;
  const copertoShare = myCopertoCents / 100;

  // Proportional Bill-Wide Discount Distribution (penny-exact largest-remainder rounding)
  // Participants with €0 claimed items ALWAYS receive €0 discount.
  let myDiscountCents = 0;
  if (billDiscountCents > 0 && myItemsCents > 0) {
    let sumClaimedItemsCents = 0;
    const itemBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
    for (const p of bill.participants) {
      const pCents = itemsCentsByParticipant.get(p.id) || 0;
      if (pCents > 0) {
        sumClaimedItemsCents += pCents;
        itemBuckets.push({ id: p.id, weight: pCents, sortPriority: 0 });
      }
    }

    const unclaimedItemsCents = Math.max(0, totalNonCopertoItemsCents - sumClaimedItemsCents);
    if (unclaimedItemsCents > 0) {
      itemBuckets.push({ id: '__unclaimed__', weight: unclaimedItemsCents, sortPriority: 1 });
    }

    const totalItemsWeight = sumClaimedItemsCents + unclaimedItemsCents;
    const itemDiscountPool = Math.min(billDiscountCents, totalItemsWeight);
    const itemDiscountAlloc = allocateProportionalCents(itemDiscountPool, itemBuckets);
    myDiscountCents = itemDiscountAlloc.get(participantId) || 0;

    // If a massive voucher exceeds all items combined, apply remaining discount against coperto shares
    const excessDiscountCents = billDiscountCents - itemDiscountPool;
    if (excessDiscountCents > 0 && myCopertoCents > 0) {
      const copertoBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
      let sumClaimedCoperto = 0;
      for (const p of bill.participants) {
        const cCents = copertoCentsByParticipant.get(p.id) || 0;
        if (cCents > 0) {
          sumClaimedCoperto += cCents;
          copertoBuckets.push({ id: p.id, weight: cCents, sortPriority: 0 });
        }
      }
      const totalCopertoPool = Math.max(
        sumClaimedCoperto,
        copertoItem ? Math.round(copertoItem.totalPrice * 100) : 0
      );
      if (totalCopertoPool > sumClaimedCoperto) {
        copertoBuckets.push({
          id: '__unclaimed_coperto__',
          weight: totalCopertoPool - sumClaimedCoperto,
          sortPriority: 1,
        });
      }
      const copertoAlloc = allocateProportionalCents(
        Math.min(excessDiscountCents, totalCopertoPool),
        copertoBuckets
      );
      myDiscountCents += copertoAlloc.get(participantId) || 0;
    }
  }

  // Clamp personal share at >= 0 so negative personal shares (e.g. -€7.00) are mathematically impossible
  const netBaseCents = Math.max(0, myItemsCents + myCopertoCents - myDiscountCents);
  const baseAmount = netBaseCents / 100;

  let tipShare = 0;
  if (isOrganizer) {
    if (bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0) {
      tipShare = Math.round(bill.tipCustomAmount * 100) / 100;
    } else if (bill.tipPercentage > 0) {
      tipShare = Math.round(baseAmount * (bill.tipPercentage / 100) * 100) / 100;
    }
  }

  const vatShare = Math.round(baseAmount * 0.1 * 100) / 100;
  const totalDue = Math.max(0, Math.round((baseAmount + tipShare) * 100) / 100);

  return {
    participantId,
    itemsShare: Math.round(itemsShare * 100) / 100,
    copertoShare: Math.round(copertoShare * 100) / 100,
    discountShare: myDiscountCents / 100,
    vatShare,
    tipShare,
    totalDue,
    claimedItemCount,
  };
}

/**
 * Recomputes grandTotal (net of billDiscounts), copertoTotal, copertoPerPerson, subtotal, and totalVat from line items.
 */
export function recalculateBillTotalsFromItems(
  bill: BillSession,
  items: LineItem[],
  participantCountOverride?: number
): Pick<BillSession, 'items' | 'copertoPerPerson' | 'taxSummary'> {
  let itemsTotal = 0;
  let copertoTotal = 0;
  const allowCoperto = !bill.receiptCategory || bill.receiptCategory === 'restaurant';
  items.forEach((it) => {
    itemsTotal += it.totalPrice;
    if (allowCoperto && it.isCoperto) copertoTotal += it.totalPrice;
  });
  itemsTotal = Math.round(itemsTotal * 100) / 100;
  copertoTotal = Math.round(copertoTotal * 100) / 100;

  const serviceCharge = Math.round((bill.taxSummary?.serviceCharge || 0) * 100) / 100;
  const discount = getEffectiveBillDiscountTotal(bill);
  const grandTotal = Math.max(
    0,
    Math.round((itemsTotal + serviceCharge - discount) * 100) / 100
  );

  const pCount = participantCountOverride ?? bill.participants.length;
  const copertoItem = allowCoperto ? items.find((it) => it.isCoperto) : undefined;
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
      serviceCharge,
      discount,
      grandTotal,
      subtotal: Math.round((grandTotal / 1.1) * 100) / 100,
      totalVat: Math.round((grandTotal - grandTotal / 1.1) * 100) / 100,
    },
  };
}

/**
 * Identifies settled or pending-confirmation participants whose owed share
 * changes by at least 0.01 (or who are being removed) between `prevBill` and `nextBill`.
 *
 * By default (`includeOrganizer: false`), the bill organizer/host is NEVER included
 * so organizer self-edits or host status never trigger paid-participant reset warnings.
 */
export function getAffectedSettledParticipants(
  prevBill: BillSession,
  nextBill: BillSession,
  options?: {
    removedParticipantIds?: string[];
    forceAll?: boolean;
    includeOrganizer?: boolean;
  }
): AffectedSettlement[] {
  const removedSet = new Set(options?.removedParticipantIds || []);
  const includeOrganizer = Boolean(options?.includeOrganizer);
  const affected: AffectedSettlement[] = [];

  for (const prevP of prevBill.participants || []) {
    if (!includeOrganizer && isOrganizerParticipant(prevBill, prevP)) {
      continue;
    }
    if (prevBill.isManual && prevP.autoCovered && isOrganizerParticipant(prevBill, prevP)) continue;
    if (prevP.needsAdjustment) {
      continue;
    }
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
    const deltaVsPrevDue = Math.abs(Math.round(nextDue * 100) - Math.round(prevDue * 100));
    const deltaVsSettled = Math.abs(Math.round(nextDue * 100) - Math.round(settledBasis * 100));

    const didChange = includeOrganizer
      ? deltaVsPrevDue >= 1 || deltaVsSettled >= 1
      : deltaVsPrevDue >= 1;

    if (options?.forceAll || didChange) {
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
 * Determines whether the "Aktif hesap güncellensin mi?" / "Update live bill?"
 * paid-participant reset confirmation modal should be shown.
 *
 * Guarantees:
 * - NEVER triggers for the organizer's own `paid`/host status.
 * - NEVER triggers when no non-organizer participant has settled/marked paid.
 * - ONLY triggers when a settled/pending-confirmation non-organizer participant
 *   experiences a real change (>= 0.01) in their owed share (or is removed).
 */
export function shouldTriggerPaidParticipantWarning(
  prevBill: BillSession,
  nextBill: BillSession,
  options?: { removedParticipantIds?: string[] }
): { shouldWarn: boolean; affectedParticipants: AffectedSettlement[] } {
  const affectedParticipants = getAffectedSettledParticipants(prevBill, nextBill, {
    removedParticipantIds: options?.removedParticipantIds,
    includeOrganizer: false,
  });
  return {
    shouldWarn: affectedParticipants.length > 0,
    affectedParticipants,
  };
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
    excludeOrganizer?: boolean;
  }
): { bill: T; invalidated: AffectedSettlement[] } {
  const nowIso = options?.nowIso || new Date().toISOString();
  const invalidated = getAffectedSettledParticipants(prevBill, nextBill, {
    forceAll: options?.forceAll,
    includeOrganizer: !options?.excludeOrganizer,
  });
  const invalidatedById = new Map<string, AffectedSettlement>();
  invalidated.forEach((entry) => invalidatedById.set(entry.id, entry));

  const updatedParticipants: Participant[] = nextBill.participants.map((p) => {
    const newDue = calculateParticipantShare(nextBill, p.id).totalDue;
    if (nextBill.isManual && p.autoCovered && p.status === 'paid' && isOrganizerParticipant(nextBill, p)) {
      return { ...p, owedAmount: newDue, paidAmount: newDue };
    }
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

/**
 * Returns true when switching from Equal Split (`even`) back to Itemized (`by_item`)
 * must be locked to keep group shares consistent (other participants have joined or
 * the bill is actively collecting/settled).
 */
export function isEqualSplitModeLocked(bill: BillSession | null | undefined): boolean {
  if (!bill || bill.splitMode !== 'even') return false;
  const hasOtherParticipants = (bill.participants || []).some(
    (p) => !isOrganizerParticipant(bill, p)
  );
  if (hasOtherParticipants) return true;
  if (bill.status === 'collecting' || bill.status === 'settled') return true;
  return false;
}
