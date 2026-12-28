import {
  BillSession,
  LineItem,
  Participant,
  ParticipantPaymentStatus,
  UserShareBreakdown,
} from '../types/bill';
import {
  fromScaledMinorUnits,
  roundToCurrency,
  roundDecimalRatio,
  toScaledMinorUnits,
} from './formatCurrency';
import { allocateProportionalMinorUnits } from './receiptEngine';

export interface UserIdentityLike {
  id?: string | null;
  email?: string | null;
}

export interface AffectedSettlement {
  id: string;
  name: string;
  previousPaidAmount: number;
  previousPaidCurrency: string;
  newTotalDue: number;
  previousStatus: ParticipantPaymentStatus;
}

export interface ParticipantAllocation extends UserShareBreakdown {
  itemsMinor: number;
  copertoMinor: number;
  receiptAdjustmentMinor?: number;
  discountMinor: number;
  vatMinor: number;
  tipMinor: number;
  netPreTipMinor: number;
  netPreTip: number;
  totalDueMinor: number;
  settledMinor: number;
  remainingDueMinor: number;
  remainingDue: number;
  isSettledInBillCurrency: boolean;
}

export interface BillAllocationResult {
  currency: string;
  byParticipantId: Record<string, ParticipantAllocation>;
  receiptTotalMinor: number;
  receiptTotal: number;
  allocatedPreTipMinor: number;
  allocatedPreTip: number;
  unallocatedPreTipMinor: number;
  unallocatedPreTip: number;
  totalTipMinor: number;
  totalTip: number;
  payableTotalMinor: number;
  payableTotal: number;
  totalSettledMinor: number;
  totalSettled: number;
  totalOutstandingMinor: number;
  totalOutstanding: number;
  organizerEligibleTipBaseMinor: number;
  organizerEligibleTipBase: number;
  effectiveDiscountMinor: number;
  effectiveDiscount: number;
  copertoTotalMinor: number;
  serviceChargeMinor: number;
  isFullySettled: boolean;
}

function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function normalizeBillCurrency(currency?: string | null): string {
  const clean = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  return clean || 'EUR';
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
 * Returns participants in a deterministic canonical order independent of array
 * permutations: organizer(s) first, then remaining participants sorted by
 * stable ASCII code-point `id`.
 */
export function getCanonicalParticipantOrder(
  bill: Pick<BillSession, 'participants' | 'organizerId'>
): Participant[] {
  const participants = Array.isArray(bill.participants) ? bill.participants : [];
  return [...participants].sort((a, b) => {
    const aOrg = Boolean(a.isOrganizer) || a.id === 'user_me' || a.id === bill.organizerId;
    const bOrg = Boolean(b.isOrganizer) || b.id === 'user_me' || b.id === bill.organizerId;
    if (aOrg !== bOrg) return aOrg ? -1 : 1;
    return compareCodePoints(a.id, b.id);
  });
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
  if (isGuestFlag || !bill || bill.viewer) return false;
  const userId = user?.id?.trim();
  return userId ? bill.organizerId === userId : bill.organizerId === 'user_me';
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
 * Returns true when a participant is settled specifically in `billCurrency`.
 * Payments recorded in a different currency never count toward the bill's new currency.
 */
export function isParticipantSettledInCurrency(
  participant: Participant | null | undefined,
  billCurrency: string
): boolean {
  if (!isParticipantEffectivelySettled(participant)) return false;
  if (!participant?.paidCurrency) return true;
  return normalizeBillCurrency(participant.paidCurrency) === normalizeBillCurrency(billCurrency);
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
    if (bill.viewer) return p.openSeat === true;
    const hasLinkedUser = Boolean(p.userId && p.userId.trim().length > 0);
    const hasLinkedEmail = Boolean(p.email && p.email.trim().length > 0);
    return !hasLinkedUser && !hasLinkedEmail;
  });
}

/**
 * Resolves the authoritative net minor-unit line total for a LineItem without
 * double-applying line-level (Tier A) discounts or relying on stale gross unitPrice.
 */
export function getNetLineTotalMinor(
  item: Pick<LineItem, 'quantity' | 'unitPrice' | 'totalPrice' | 'originalPrice' | 'originalUnitPrice' | 'discountAmount'>,
  currency = 'EUR'
): number {
  const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
  const rawTotalMinor = Math.max(0, toScaledMinorUnits(item.totalPrice || 0, currency));
  const rawUnitMinor = Math.max(0, toScaledMinorUnits(item.unitPrice || 0, currency));
  const discMinor = Math.max(0, toScaledMinorUnits(item.discountAmount || 0, currency));

  if (discMinor > 0) {
    if (typeof item.originalPrice === 'number' && Number.isFinite(item.originalPrice) && item.originalPrice > 0) {
      const grossMinor = Math.max(0, toScaledMinorUnits(item.originalPrice, currency));
      const expectedNetMinor = Math.max(0, grossMinor - discMinor);
      if (rawTotalMinor === expectedNetMinor) {
        return rawTotalMinor;
      }
      if (rawTotalMinor === grossMinor) {
        return expectedNetMinor;
      }
    } else if (
      typeof item.originalUnitPrice === 'number' &&
      Number.isFinite(item.originalUnitPrice) &&
      item.originalUnitPrice > 0
    ) {
      const grossMinor = Math.max(0, toScaledMinorUnits(item.originalUnitPrice, currency) * qty);
      const expectedNetMinor = Math.max(0, grossMinor - discMinor);
      if (rawTotalMinor === expectedNetMinor) {
        return rawTotalMinor;
      }
      if (rawTotalMinor === grossMinor) {
        return expectedNetMinor;
      }
    }
  }

  if (Number.isFinite(item.totalPrice)) return rawTotalMinor;
  return Math.max(0, rawUnitMinor * qty);
}

/**
 * Returns the explicit positive total magnitude of bill-wide discounts on a bill,
 * safely supporting `billDiscounts`, `discountTotal`, and legacy `taxSummary.discount`,
 * scaled in the bill's native currency minor units.
 */
export function getEffectiveBillDiscountTotal(
  bill: Pick<BillSession, 'billDiscounts' | 'discountTotal' | 'taxSummary' | 'currency'> | null | undefined
): number {
  if (!bill) return 0;
  const currency = normalizeBillCurrency(bill.currency);
  if (Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0) {
    const sumMinor = bill.billDiscounts.reduce((sum, d) => {
      const amt = Number(d?.amount);
      return Number.isFinite(amt) && amt > 0 ? sum + toScaledMinorUnits(amt, currency) : sum;
    }, 0);
    return fromScaledMinorUnits(sumMinor, currency);
  }
  if (
    typeof bill.discountTotal === 'number' &&
    Number.isFinite(bill.discountTotal) &&
    bill.discountTotal > 0
  ) {
    return roundToCurrency(bill.discountTotal, currency);
  }
  const legacyDiscount = bill.taxSummary?.discount;
  if (typeof legacyDiscount === 'number' && Number.isFinite(legacyDiscount) && legacyDiscount > 0) {
    return roundToCurrency(legacyDiscount, currency);
  }
  return 0;
}

/**
 * Computes the effective receipt-level discount minor units, reconciling legacy
 * scanned receipts where positive items exceed the authoritative printed grandTotal
 * with no explicit `billDiscounts` entry (F04: $12 item, $7 printed total -> $5 discount).
 */
function getEffectiveBillDiscountMinor(
  bill: BillSession,
  itemsNetMinor: number,
  serviceMinor: number,
  currency: string
): number {
  const explicitMinor = Math.max(
    0,
    toScaledMinorUnits(getEffectiveBillDiscountTotal(bill), currency)
  );
  if (explicitMinor > 0) return Math.min(explicitMinor, itemsNetMinor + serviceMinor);
  if (
    !bill.isManual &&
    bill.splitMode !== 'even' &&
    itemsNetMinor > 0 &&
    bill.taxSummary?.grandTotal > 0
  ) {
    const printedGrandMinor = Math.max(0, toScaledMinorUnits(bill.taxSummary.grandTotal, currency));
    const diff = itemsNetMinor + serviceMinor - printedGrandMinor;
    if (diff > 0) return diff;
  }
  return 0;
}

function emptyParticipantAllocation(participantId: string): ParticipantAllocation {
  return {
    participantId,
    itemsShare: 0,
    copertoShare: 0,
    discountShare: 0,
    vatShare: 0,
    tipShare: 0,
    totalDue: 0,
    claimedItemCount: 0,
    itemsMinor: 0,
    copertoMinor: 0,
    discountMinor: 0,
    vatMinor: 0,
    tipMinor: 0,
    netPreTipMinor: 0,
    netPreTip: 0,
    totalDueMinor: 0,
    settledMinor: 0,
    remainingDueMinor: 0,
    remainingDue: 0,
    isSettledInBillCurrency: false,
  };
}

function resolveParticipantClaimUnits(
  bill: BillSession,
  item: LineItem,
  participant: Participant
): number {
  const claimedMap = item.claimedQuantities || {};
  const pIsOrg = isOrganizerParticipant(bill, participant);
  if (pIsOrg) {
    const raw =
      claimedMap[participant.id] ??
      claimedMap[bill.organizerId] ??
      claimedMap['user_me'] ??
      0;
    return Number.isFinite(raw) && raw > 0 ? Math.max(0, Math.floor(raw)) : 0;
  }
  const raw = claimedMap[participant.id] || 0;
  return Number.isFinite(raw) && raw > 0 ? Math.max(0, Math.floor(raw)) : 0;
}

function computeLineItemAllocationMap(
  bill: BillSession,
  item: LineItem,
  canonicalParticipants: Participant[],
  currency: string
): {
  allocByPid: Map<string, number>;
  unitsByPid: Map<string, number>;
  itemTotalMinor: number;
  unclaimedMinor: number;
} {
  const itemTotalMinor = getNetLineTotalMinor(item, currency);
  const allocByPid = new Map<string, number>();
  const unitsByPid = new Map<string, number>();
  if (itemTotalMinor <= 0) {
    return { allocByPid, unitsByPid, itemTotalMinor: 0, unclaimedMinor: 0 };
  }

  const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
  const claimers: Array<{ pid: string; units: number }> = [];
  let totalClaimedUnits = 0;

  for (const p of canonicalParticipants) {
    const q = resolveParticipantClaimUnits(bill, item, p);
    if (q > 0) {
      claimers.push({ pid: p.id, units: q });
      totalClaimedUnits += q;
    }
  }

  if (totalClaimedUnits > 0 && totalClaimedUnits <= qty) {
    const unclaimedUnits = Math.max(0, qty - totalClaimedUnits);
    const buckets: Array<{ id: string; weight: number; sortPriority: number }> = claimers.map(
      (c) => ({ id: c.pid, weight: c.units, sortPriority: 0 })
    );
    if (unclaimedUnits > 0) {
      buckets.push({ id: '__unclaimed__', weight: unclaimedUnits, sortPriority: 1 });
    }
    const alloc = allocateProportionalMinorUnits(itemTotalMinor, buckets);
    let allocated = 0;
    for (const c of claimers) {
      const share = alloc.get(c.pid) || 0;
      allocByPid.set(c.pid, share);
      unitsByPid.set(c.pid, c.units);
      allocated += share;
    }
    return {
      allocByPid,
      unitsByPid,
      itemTotalMinor,
      unclaimedMinor: Math.max(0, itemTotalMinor - allocated),
    };
  }

  const assignedIds = item.assignedParticipantIds || [];
  if (assignedIds.length > 0) {
    const assignedSet = new Set(assignedIds);
    const matchedParticipants = canonicalParticipants.filter((p) => {
      if (assignedSet.has(p.id)) return true;
      if (isOrganizerParticipant(bill, p)) {
        return assignedSet.has(bill.organizerId) || assignedSet.has('user_me');
      }
      return false;
    });

    if (matchedParticipants.length > 0) {
      // Rotate tied remainders only within the same newly identified offer and
      // identical sharing set. Individual shares and the bill use this same path.
      let offset = 0;
      if (item.promotionGroup && matchedParticipants.length > 1) {
        for (const previous of bill.items) {
          if (previous.id === item.id) break;
          if (previous.promotionGroup !== item.promotionGroup ||
              Object.values(previous.claimedQuantities ?? {}).some(q => q > 0)) continue;
          const prior = new Set(previous.assignedParticipantIds);
          if (prior.size === assignedSet.size && assignedIds.every(id => prior.has(id))) {
            offset = (offset + getNetLineTotalMinor(previous, currency)) % matchedParticipants.length;
          }
        }
      }
      const orderedIds = matchedParticipants.map(p => p.id).sort(compareCodePoints);
      const buckets = matchedParticipants.map((p) => ({
        id: p.id,
        weight: 1,
        sortPriority: offset ? (orderedIds.indexOf(p.id) + orderedIds.length - offset) % orderedIds.length : 0,
      }));
      const alloc = allocateProportionalMinorUnits(itemTotalMinor, buckets);
      let allocated = 0;
      for (const p of matchedParticipants) {
        const share = alloc.get(p.id) || 0;
        allocByPid.set(p.id, share);
        unitsByPid.set(p.id, 1);
        allocated += share;
      }
      return {
        allocByPid,
        unitsByPid,
        itemTotalMinor,
        unclaimedMinor: Math.max(0, itemTotalMinor - allocated),
      };
    }
  }

  return { allocByPid, unitsByPid, itemTotalMinor, unclaimedMinor: itemTotalMinor };
}

/**
 * Returns a participant's exact allocated minor-unit and major-unit share of a
 * single line item, matching `calculateBillAllocation(bill)` (never naive
 * `claimedCount * unitPrice` on discounted/non-divisible multi-unit lines).
 */
export function getLineItemParticipantShare(
  bill: BillSession | null | undefined,
  item: LineItem,
  participantId: string
): { minor: number; amount: number; claimedUnits: number } {
  if (!bill) return { minor: 0, amount: 0, claimedUnits: 0 };
  const currency = normalizeBillCurrency(bill.currency);
  const canonicalParticipants = getCanonicalParticipantOrder(bill);
  const { allocByPid, unitsByPid } = computeLineItemAllocationMap(
    bill,
    item,
    canonicalParticipants,
    currency
  );
  const target = canonicalParticipants.find(
    (p) =>
      p.id === participantId ||
      (isOrganizerParticipant(bill, p) &&
        (participantId === bill.organizerId || participantId === 'user_me'))
  );
  const key = target ? target.id : participantId;
  const minor = allocByPid.get(key) || 0;
  return {
    minor,
    amount: fromScaledMinorUnits(minor, currency),
    claimedUnits: unitsByPid.get(key) || 0,
  };
}

function computeOrganizerTipMinor(
  bill: BillSession,
  organizerEligibleBaseMinor: number,
  currency: string
): number {
  if (organizerEligibleBaseMinor <= 0) return 0;
  if (bill.tipCustomAmount !== undefined && Number.isFinite(bill.tipCustomAmount)) {
    const customMinor = Math.max(0, toScaledMinorUnits(bill.tipCustomAmount, currency));
    if (customMinor > 0) return customMinor;
  }
  const pct = Number(bill.tipPercentage);
  if (Number.isFinite(pct) && pct > 0 && organizerEligibleBaseMinor > 0) {
    const cappedPct = Math.min(100, pct);
    return roundDecimalRatio(cappedPct, organizerEligibleBaseMinor, 100);
  }
  return 0;
}

function settleShares(
  bill: BillSession,
  currency: string,
  canonicalParticipants: Participant[],
  byParticipantId: Record<string, ParticipantAllocation>,
  unallocatedPreTipMinor: number,
  payableTotalMinor: number
) {
  let totalSettledMinor = 0;
  let totalOutstandingMinor = unallocatedPreTipMinor;

  for (const p of canonicalParticipants) {
    const entry = byParticipantId[p.id];
    entry.totalDueMinor = Math.max(0, entry.netPreTipMinor + entry.tipMinor);
    entry.itemsShare = fromScaledMinorUnits(entry.itemsMinor, currency);
    entry.copertoShare = fromScaledMinorUnits(entry.copertoMinor, currency);
    entry.discountShare = fromScaledMinorUnits(entry.discountMinor, currency);
    entry.vatShare = fromScaledMinorUnits(entry.vatMinor, currency);
    entry.tipShare = fromScaledMinorUnits(entry.tipMinor, currency);
    entry.netPreTip = fromScaledMinorUnits(entry.netPreTipMinor, currency);
    entry.totalDue = fromScaledMinorUnits(entry.totalDueMinor, currency);

    const automatic = (p.autoCovered && isOrganizerParticipant(bill, p)) ||
      (isOrganizerAutoSettled(bill, p) && !isParticipantEffectivelySettled(p));
    const paid = isParticipantSettledInCurrency(p, currency);
    const covered = !p.needsAdjustment && (automatic || paid);
    entry.settledMinor = covered
      ? automatic || p.paidAmount === undefined
        ? entry.totalDueMinor
        : Math.max(0, toScaledMinorUnits(p.paidAmount, currency))
      : 0;
    entry.remainingDueMinor = Math.max(0, entry.totalDueMinor - entry.settledMinor);
    entry.isSettledInBillCurrency = covered && entry.remainingDueMinor === 0;
    totalSettledMinor += entry.settledMinor;
    totalOutstandingMinor += entry.remainingDueMinor;
    entry.remainingDue = fromScaledMinorUnits(entry.remainingDueMinor, currency);
  }

  // Overpayment on one seat cannot settle a different seat.
  const isFullySettled = payableTotalMinor > 0 && totalOutstandingMinor === 0;
  return { totalSettledMinor, totalOutstandingMinor, isFullySettled };
}

// Assignment, participant and payment edits never change this tax basis.
export function sameReceiptRows(before: LineItem[], after: LineItem[]): boolean {
  const basis = (items: LineItem[]) => items.map(i => JSON.stringify([
    i.name, i.quantity, i.unitPrice, i.totalPrice, i.vatRate, !!i.isCoperto,
    i.originalPrice, i.discountAmount, i.promotionGroup,
    i.measurement?.value, i.measurement?.unit, i.measurement?.unitPrice,
  ])).sort();
  return JSON.stringify(basis(before)) === JSON.stringify(basis(after));
}

export function allocationFees(bill: BillSession, currency: string) {
  const t = bill.taxSummary;
  const minor = (value?: number) => toScaledMinorUnits(value ?? 0, currency);
  return Math.max(0, minor(t?.serviceCharge) + (t?.receiptRounding !== undefined
    ? minor(t.additionalTax ?? t.unverifiedAdjustment) + minor(t.receiptRounding) : 0));
}

/**
 * Single canonical source of truth for whole-bill allocation, fees, discounts,
 * included VAT, organizer-only tips, prior payments, and remaining dues.
 * All arithmetic operates strictly in integer minor units scaled to `bill.currency`.
 */
export function calculateBillAllocation(
  bill: BillSession | null | undefined
): BillAllocationResult {
  if (!bill) {
    return {
      currency: 'EUR',
      byParticipantId: {},
      receiptTotalMinor: 0,
      receiptTotal: 0,
      allocatedPreTipMinor: 0,
      allocatedPreTip: 0,
      unallocatedPreTipMinor: 0,
      unallocatedPreTip: 0,
      totalTipMinor: 0,
      totalTip: 0,
      payableTotalMinor: 0,
      payableTotal: 0,
      totalSettledMinor: 0,
      totalSettled: 0,
      totalOutstandingMinor: 0,
      totalOutstanding: 0,
      organizerEligibleTipBaseMinor: 0,
      organizerEligibleTipBase: 0,
      effectiveDiscountMinor: 0,
      effectiveDiscount: 0,
      copertoTotalMinor: 0,
      serviceChargeMinor: 0,
      isFullySettled: false,
    };
  }

  const currency = normalizeBillCurrency(bill.currency);
  const canonicalParticipants = getCanonicalParticipantOrder(bill);
  const organizerParticipant = canonicalParticipants.find((p) => isOrganizerParticipant(bill, p));

  const byParticipantId: Record<string, ParticipantAllocation> = {};
  for (const p of canonicalParticipants) {
    byParticipantId[p.id] = emptyParticipantAllocation(p.id);
  }

  const items = Array.isArray(bill.items) ? bill.items : [];
  const allowCoperto = !bill.receiptCategory || bill.receiptCategory === 'restaurant';
  const serviceChargeMinor = allocationFees(bill, currency);
  const itemsTotalMinor = items.reduce(
    (sum, it) => sum + getNetLineTotalMinor(it, currency),
    0
  );

  // --- Mode 1: Equal Split Mode (`even`) ---
  if (bill.splitMode === 'even') {
    const inclusion = bill.includedParticipantIds && new Set(bill.includedParticipantIds);
    const includedIds = canonicalParticipants.map(p => p.id).filter(id => !inclusion || inclusion.has(id));
    const explicitDiscountMinor = Math.max(
      0,
      toScaledMinorUnits(getEffectiveBillDiscountTotal(bill), currency)
    );
    const manualMinor =
      bill.manualTotalAmount !== undefined && bill.manualTotalAmount > 0
        ? toScaledMinorUnits(bill.manualTotalAmount, currency)
        : 0;
    const taxGrandMinor = Math.max(
      0,
      toScaledMinorUnits(bill.taxSummary?.grandTotal || 0, currency)
    );

    let receiptTotalMinor = manualMinor > 0 ? manualMinor : taxGrandMinor;
    // Guard against callers leaving manualTotalAmount at gross itemsSum without deducting billDiscounts
    if (
      !bill.isManual &&
      explicitDiscountMinor > 0 &&
      itemsTotalMinor > 0 &&
      Math.abs(receiptTotalMinor - (itemsTotalMinor + serviceChargeMinor)) <= 1
    ) {
      receiptTotalMinor = Math.max(0, itemsTotalMinor + serviceChargeMinor - explicitDiscountMinor);
    }

    const count = includedIds.length;
    let allocatedPreTipMinor = 0;

    if (count > 0) {
      const baseShare = Math.floor(receiptTotalMinor / count);
      const remShare = receiptTotalMinor % count;
      const baseDisc = Math.floor(explicitDiscountMinor / count);
      const remDisc = explicitDiscountMinor % count;

      includedIds.forEach((pid, idx) => {
        const shareMinor = baseShare + (idx < remShare ? 1 : 0);
        const discMinor = baseDisc + (idx < remDisc ? 1 : 0);
        const entry = byParticipantId[pid];
        if (!entry) return;
        entry.itemsMinor = shareMinor;
        entry.discountMinor = discMinor;
        entry.netPreTipMinor = shareMinor;
        entry.claimedItemCount = 1;
        allocatedPreTipMinor += shareMinor;
      });
    }

    const unallocatedPreTipMinor = Math.max(0, receiptTotalMinor - allocatedPreTipMinor);

    // Included VAT (informational only; never added to totalDue)
    const printedVatMinor = Math.max(
      0,
      toScaledMinorUnits(bill.taxSummary?.totalVat || 0, currency)
    );
    const billVatMinor = printedVatMinor <= receiptTotalMinor ? printedVatMinor : 0;
    if (billVatMinor > 0 && receiptTotalMinor > 0) {
      const vatBuckets = includedIds.map((pid, idx) => ({
        id: pid,
        weight: byParticipantId[pid]?.netPreTipMinor || 0,
        sortPriority: idx,
      }));
      if (unallocatedPreTipMinor > 0) {
        vatBuckets.push({
          id: '__unclaimed_vat__',
          weight: unallocatedPreTipMinor,
          sortPriority: includedIds.length + 1,
        });
      }
      const vatAlloc = allocateProportionalMinorUnits(billVatMinor, vatBuckets);
      for (const pid of includedIds) {
        byParticipantId[pid].vatMinor = vatAlloc.get(pid) || 0;
      }
    }

    // Organizer-only extra tip on eligible net pre-tip share
    const organizerIsIncluded = Boolean(
      organizerParticipant && includedIds.includes(organizerParticipant.id)
    );
    const organizerEligibleTipBaseMinor =
      organizerParticipant && organizerIsIncluded
        ? byParticipantId[organizerParticipant.id].netPreTipMinor
        : 0;
    const totalTipMinor =
      organizerParticipant && organizerIsIncluded
        ? computeOrganizerTipMinor(bill, organizerEligibleTipBaseMinor, currency)
        : 0;
    if (organizerParticipant && organizerIsIncluded) {
      byParticipantId[organizerParticipant.id].tipMinor = totalTipMinor;
    }

    const payableTotalMinor = receiptTotalMinor + totalTipMinor;
    const { totalSettledMinor, totalOutstandingMinor, isFullySettled } = settleShares(
      bill, currency, canonicalParticipants, byParticipantId, unallocatedPreTipMinor, payableTotalMinor
    );
    return {
      currency,
      byParticipantId,
      receiptTotalMinor,
      receiptTotal: fromScaledMinorUnits(receiptTotalMinor, currency),
      allocatedPreTipMinor,
      allocatedPreTip: fromScaledMinorUnits(allocatedPreTipMinor, currency),
      unallocatedPreTipMinor,
      unallocatedPreTip: fromScaledMinorUnits(unallocatedPreTipMinor, currency),
      totalTipMinor,
      totalTip: fromScaledMinorUnits(totalTipMinor, currency),
      payableTotalMinor,
      payableTotal: fromScaledMinorUnits(payableTotalMinor, currency),
      totalSettledMinor,
      totalSettled: fromScaledMinorUnits(totalSettledMinor, currency),
      totalOutstandingMinor,
      totalOutstanding: fromScaledMinorUnits(totalOutstandingMinor, currency),
      organizerEligibleTipBaseMinor,
      organizerEligibleTipBase: fromScaledMinorUnits(organizerEligibleTipBaseMinor, currency),
      effectiveDiscountMinor: explicitDiscountMinor,
      effectiveDiscount: fromScaledMinorUnits(explicitDiscountMinor, currency),
      copertoTotalMinor: 0,
      serviceChargeMinor: toScaledMinorUnits(bill.taxSummary.serviceCharge || 0, currency),
      isFullySettled,
    };
  }

  // --- Mode 2: Itemized Mode (`by_item`) ---
  let totalNonCopertoItemsMinor = 0;
  let copertoTotalMinor = 0;
  let copertoTotalQty = 0;
  let hasCopertoLineItem = false;

  for (const item of items) {
    if (item.isCoperto && allowCoperto) {
      hasCopertoLineItem = true;
      copertoTotalMinor += getNetLineTotalMinor(item, currency);
      copertoTotalQty += Math.max(1, Math.round(Number(item.quantity) || 1));
      continue;
    }

    const { allocByPid, unitsByPid, itemTotalMinor } = computeLineItemAllocationMap(
      bill,
      item,
      canonicalParticipants,
      currency
    );
    totalNonCopertoItemsMinor += itemTotalMinor;

    for (const [pid, shareMinor] of allocByPid.entries()) {
      const entry = byParticipantId[pid];
      if (!entry) continue;
      entry.itemsMinor += shareMinor;
    }
    for (const [pid, units] of unitsByPid.entries()) {
      const entry = byParticipantId[pid];
      if (!entry) continue;
      entry.claimedItemCount += units;
    }
  }

  if (!hasCopertoLineItem && allowCoperto && (bill.taxSummary?.copertoTotal || 0) > 0) {
    copertoTotalMinor = Math.max(0, toScaledMinorUnits(bill.taxSummary.copertoTotal, currency));
    copertoTotalQty = Math.max(canonicalParticipants.length, 1);
  }

  // Pool ALL coperto items (F03) across active claimers, keeping unclaimed covers explicit
  const activeClaimers = canonicalParticipants.filter((p) => {
    const entry = byParticipantId[p.id];
    return entry && (entry.claimedItemCount > 0 || entry.itemsMinor > 0);
  });

  if (copertoTotalMinor > 0 && activeClaimers.length > 0) {
    const divisor = Math.max(
      copertoTotalQty || 1,
      activeClaimers.length,
      canonicalParticipants.length
    );
    const baseCopertoMinor = Math.floor(copertoTotalMinor / divisor);
    const remCopertoMinor = copertoTotalMinor % divisor;
    activeClaimers.forEach((p, idx) => {
      const entry = byParticipantId[p.id];
      if (!entry) return;
      entry.copertoMinor += baseCopertoMinor + (idx < remCopertoMinor ? 1 : 0);
    });
  }

  // Allocate receipt-level serviceCharge deterministically across non-coperto item weights + unclaimed
  if (serviceChargeMinor > 0) {
    let sumClaimedItemsMinor = 0;
    const svcBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
    for (const p of canonicalParticipants) {
      const w = byParticipantId[p.id]?.itemsMinor || 0;
      if (w > 0) {
        sumClaimedItemsMinor += w;
        svcBuckets.push({ id: p.id, weight: w, sortPriority: 0 });
      }
    }
    const unclaimedItemsMinor = Math.max(0, totalNonCopertoItemsMinor - sumClaimedItemsMinor);
    if (unclaimedItemsMinor > 0) {
      svcBuckets.push({ id: '__unclaimed_svc__', weight: unclaimedItemsMinor, sortPriority: 1 });
    }
    if (svcBuckets.length > 0) {
      const svcAlloc = allocateProportionalMinorUnits(serviceChargeMinor, svcBuckets);
      for (const p of canonicalParticipants) {
        const svcShare = svcAlloc.get(p.id) || 0;
        if (svcShare > 0) {
          if (bill.taxSummary.receiptRounding !== undefined)
            byParticipantId[p.id].receiptAdjustmentMinor = svcShare;
          else byParticipantId[p.id].copertoMinor += svcShare;
        }
      }
    }
  }

  // Receipt-level (Tier B) discount reconciliation (F04: never lose printed receipt discount)
  const itemsPlusCopertoMinor = totalNonCopertoItemsMinor + copertoTotalMinor;
  const effectiveDiscountMinor = getEffectiveBillDiscountMinor(
    bill,
    itemsPlusCopertoMinor,
    serviceChargeMinor,
    currency
  );

  if (effectiveDiscountMinor > 0 && activeClaimers.length > 0) {
    let sumClaimedItemsMinor = 0;
    const itemBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
    for (const p of canonicalParticipants) {
      const pMinor = byParticipantId[p.id]?.itemsMinor || 0;
      if (pMinor > 0) {
        sumClaimedItemsMinor += pMinor;
        itemBuckets.push({ id: p.id, weight: pMinor, sortPriority: 0 });
      }
    }

    const unclaimedItemsMinor = Math.max(0, totalNonCopertoItemsMinor - sumClaimedItemsMinor);
    if (unclaimedItemsMinor > 0) {
      itemBuckets.push({ id: '__unclaimed__', weight: unclaimedItemsMinor, sortPriority: 1 });
    }

    const totalItemsWeight = sumClaimedItemsMinor + unclaimedItemsMinor;
    const itemDiscountPool = Math.min(effectiveDiscountMinor, totalItemsWeight);
    // New loyalty rows share equally across active claims, capped at each
    // participant's available amount. Unmarked historical discounts retain
    // the original proportional policy, including the unclaimed bucket.
    const loyalty = Math.min(itemDiscountPool, (bill.billDiscounts ?? []).reduce(
      (sum, d) => d.sharing === 'equal' ? sum + toScaledMinorUnits(d.amount, currency) : sum, 0
    ));
    const itemDiscountAlloc = allocateProportionalMinorUnits(itemDiscountPool - loyalty, itemBuckets);
    let remaining = loyalty;
    let eligible = itemBuckets.filter(b => b.sortPriority === 0);
    while (remaining > 0 && eligible.length) {
      const shares = allocateProportionalMinorUnits(remaining, eligible.map(b => ({ id: b.id, weight: 1 })));
      eligible = eligible.filter(b => {
        const used = itemDiscountAlloc.get(b.id) ?? 0;
        const applied = Math.min(b.weight - used, shares.get(b.id) ?? 0);
        itemDiscountAlloc.set(b.id, used + applied);
        remaining -= applied;
        return used + applied < b.weight;
      });
    }

    for (const p of canonicalParticipants) {
      const entry = byParticipantId[p.id];
      if (!entry || entry.itemsMinor <= 0) continue;
      entry.discountMinor += itemDiscountAlloc.get(p.id) || 0;
    }

    // Spill remaining voucher discount onto coperto / service fees if voucher exceeds all items
    const excessDiscountMinor = effectiveDiscountMinor - itemDiscountPool;
    if (excessDiscountMinor > 0) {
      const feeBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
      let sumClaimedFeesMinor = 0;
      for (const p of canonicalParticipants) {
        const fMinor = byParticipantId[p.id]?.copertoMinor || 0;
        if (fMinor > 0) {
          sumClaimedFeesMinor += fMinor;
          feeBuckets.push({ id: p.id, weight: fMinor, sortPriority: 0 });
        }
      }
      const totalFeesPool = Math.max(sumClaimedFeesMinor, copertoTotalMinor + serviceChargeMinor);
      if (totalFeesPool > sumClaimedFeesMinor) {
        feeBuckets.push({
          id: '__unclaimed_coperto__',
          weight: totalFeesPool - sumClaimedFeesMinor,
          sortPriority: 1,
        });
      }
      const feeDiscountAlloc = allocateProportionalMinorUnits(
        Math.min(excessDiscountMinor, totalFeesPool),
        feeBuckets
      );
      for (const p of canonicalParticipants) {
        const entry = byParticipantId[p.id];
        if (!entry || entry.copertoMinor <= 0) continue;
        entry.discountMinor += feeDiscountAlloc.get(p.id) || 0;
      }
    }
  }

  let allocatedPreTipMinor = 0;
  for (const p of canonicalParticipants) {
    const entry = byParticipantId[p.id];
    entry.netPreTipMinor = Math.max(
      0,
      entry.itemsMinor + entry.copertoMinor + (entry.receiptAdjustmentMinor ?? 0) - entry.discountMinor
    );
    allocatedPreTipMinor += entry.netPreTipMinor;
  }

  const grossPoolMinor = itemsPlusCopertoMinor + serviceChargeMinor;
  const receiptTotalMinor =
    grossPoolMinor > 0
      ? Math.max(0, grossPoolMinor - effectiveDiscountMinor)
      : Math.max(0, toScaledMinorUnits(bill.taxSummary?.grandTotal || 0, currency));

  const unallocatedPreTipMinor = Math.max(0, receiptTotalMinor - allocatedPreTipMinor);

  // Informational included VAT (never added to totalDue; fixes F10)
  const printedVatMinor = Math.max(
    0,
    toScaledMinorUnits(bill.taxSummary?.totalVat || 0, currency)
  );
  const billVatMinor = printedVatMinor <= receiptTotalMinor ? printedVatMinor : 0;
  if (billVatMinor > 0 && receiptTotalMinor > 0) {
    const vatBuckets: Array<{ id: string; weight: number; sortPriority: number }> = [];
    for (const p of canonicalParticipants) {
      const w = byParticipantId[p.id]?.netPreTipMinor || 0;
      if (w > 0) {
        vatBuckets.push({ id: p.id, weight: w, sortPriority: 0 });
      }
    }
    if (unallocatedPreTipMinor > 0) {
      vatBuckets.push({
        id: '__unclaimed_vat__',
        weight: unallocatedPreTipMinor,
        sortPriority: 1,
      });
    }
    const vatAlloc = allocateProportionalMinorUnits(billVatMinor, vatBuckets);
    for (const p of canonicalParticipants) {
      byParticipantId[p.id].vatMinor = vatAlloc.get(p.id) || 0;
    }
  }

  // Organizer-only extra tip strictly on organizer's eligible net pre-tip share (F18)
  const organizerEligibleTipBaseMinor = organizerParticipant
    ? byParticipantId[organizerParticipant.id].netPreTipMinor
    : 0;
  const totalTipMinor = organizerParticipant
    ? computeOrganizerTipMinor(bill, organizerEligibleTipBaseMinor, currency)
    : 0;
  if (organizerParticipant) {
    byParticipantId[organizerParticipant.id].tipMinor = totalTipMinor;
  }

  const payableTotalMinor = receiptTotalMinor + totalTipMinor;
  const { totalSettledMinor, totalOutstandingMinor, isFullySettled } = settleShares(
    bill, currency, canonicalParticipants, byParticipantId, unallocatedPreTipMinor, payableTotalMinor
  );
  return {
    currency,
    byParticipantId,
    receiptTotalMinor,
    receiptTotal: fromScaledMinorUnits(receiptTotalMinor, currency),
    allocatedPreTipMinor,
    allocatedPreTip: fromScaledMinorUnits(allocatedPreTipMinor, currency),
    unallocatedPreTipMinor,
    unallocatedPreTip: fromScaledMinorUnits(unallocatedPreTipMinor, currency),
    totalTipMinor,
    totalTip: fromScaledMinorUnits(totalTipMinor, currency),
    payableTotalMinor,
    payableTotal: fromScaledMinorUnits(payableTotalMinor, currency),
    totalSettledMinor,
    totalSettled: fromScaledMinorUnits(totalSettledMinor, currency),
    totalOutstandingMinor,
    totalOutstanding: fromScaledMinorUnits(totalOutstandingMinor, currency),
    organizerEligibleTipBaseMinor,
    organizerEligibleTipBase: fromScaledMinorUnits(organizerEligibleTipBaseMinor, currency),
    effectiveDiscountMinor,
    effectiveDiscount: fromScaledMinorUnits(effectiveDiscountMinor, currency),
    copertoTotalMinor,
    serviceChargeMinor: toScaledMinorUnits(bill.taxSummary.serviceCharge || 0, currency),
    isFullySettled,
  };
}

/**
 * Single source of truth for participant share breakdown. Reads directly from
 * `calculateBillAllocation(bill)` so all screens, sync rows, and exports match.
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
  const allocation = calculateBillAllocation(bill);
  const direct = allocation.byParticipantId[participantId];
  if (direct) {
    return {
      participantId: direct.participantId,
      itemsShare: direct.itemsShare,
      copertoShare: direct.copertoShare,
      discountShare: direct.discountShare,
      vatShare: direct.vatShare,
      tipShare: direct.tipShare,
      totalDue: direct.totalDue,
      claimedItemCount: direct.claimedItemCount,
    };
  }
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

/**
 * Recomputes grandTotal (net of billDiscounts), copertoTotal, copertoPerPerson,
 * subtotal, and totalVat from line items using `bill.currency` minor-unit scale.
 * Sums ALL `isCoperto` rows (F03).
 */
export function recalculateBillTotalsFromItems(
  bill: BillSession,
  items: LineItem[],
  participantCountOverride?: number
): Pick<BillSession, 'items' | 'copertoPerPerson' | 'taxSummary'> {
  const currency = normalizeBillCurrency(bill.currency);
  const allowCoperto = !bill.receiptCategory || bill.receiptCategory === 'restaurant';

  let itemsTotalMinor = 0;
  let copertoTotalMinor = 0;
  let copertoTotalQty = 0;
  items.forEach((it) => {
    const lineMinor = getNetLineTotalMinor(it, currency);
    itemsTotalMinor += lineMinor;
    if (allowCoperto && it.isCoperto) {
      copertoTotalMinor += lineMinor;
      copertoTotalQty += Math.max(1, Math.round(Number(it.quantity) || 1));
    }
  });

  const unchanged = sameReceiptRows(bill.items, items);
  const serviceChargeMinor = allocationFees(bill, currency);
  const previousItemsMinor = bill.items.reduce((sum, item) => sum + getNetLineTotalMinor(item, currency), 0);
  const discountMinor = getEffectiveBillDiscountMinor(bill, previousItemsMinor, serviceChargeMinor, currency);
  const grandTotalMinor = Math.max(0, itemsTotalMinor + serviceChargeMinor - discountMinor);

  const pCount = participantCountOverride ?? bill.participants.length;
  const coversCount =
    copertoTotalQty > 0 ? Math.max(copertoTotalQty, pCount) : Math.max(pCount, 1);
  const copertoPerPerson =
    copertoTotalMinor > 0 && coversCount > 0
      ? roundToCurrency(fromScaledMinorUnits(copertoTotalMinor, currency) / coversCount, currency)
      : 0;

  const grandTotal = fromScaledMinorUnits(grandTotalMinor, currency);
  // Participant changes retain printed tax. A changed receipt or unprinted manual bill never invents a 10% rate.
  const preserveVerifiedVat = unchanged &&
    grandTotal === bill.taxSummary.grandTotal &&
    (bill.taxSummary.taxPrinted === true || (bill.taxSummary.taxPrinted == null && bill.taxSummary.totalVat > 0)) &&
    Number.isFinite(bill.taxSummary.totalVat) &&
    bill.taxSummary.totalVat >= 0 &&
    bill.taxSummary.totalVat <= grandTotal;
  const totalVat = preserveVerifiedVat ? roundToCurrency(bill.taxSummary.totalVat, currency) : 0;
  const subtotal = fromScaledMinorUnits(
    Math.max(0, grandTotalMinor - toScaledMinorUnits(totalVat, currency)),
    currency
  );

  return {
    items,
    copertoPerPerson,
    taxSummary: {
      ...bill.taxSummary,
      copertoTotal: fromScaledMinorUnits(copertoTotalMinor, currency),
      serviceCharge: bill.taxSummary.serviceCharge,
      ...(!unchanged ? {
        totalSource: undefined,
        unverifiedAdjustment: bill.taxSummary.receiptRounding !== undefined
          ? bill.taxSummary.additionalTax ?? bill.taxSummary.unverifiedAdjustment : undefined,
      } : {}),
      discount: fromScaledMinorUnits(discountMinor, currency),
      grandTotal,
      subtotal,
      totalVat,
      taxPrinted: preserveVerifiedVat,
      ...(preserveVerifiedVat ? {} : { includedTax: undefined, additionalTax: undefined, vatBreakdown: undefined }),
    },
  };
}

/**
 * Identifies settled or pending-confirmation participants whose owed share
 * changes by at least 1 minor unit, whose currency changes, or who are being
 * removed between `prevBill` and `nextBill`.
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
  const prevCurrency = normalizeBillCurrency(prevBill.currency);
  const nextCurrency = normalizeBillCurrency(nextBill.currency);
  const currencyChanged = prevCurrency !== nextCurrency;
  const prevAlloc = calculateBillAllocation(prevBill);
  // Price-edit previews can still carry the previous printed total. Carry
  // forward the original discount instead of inferring one from a price rise.
  const nextAlloc = nextBill.items !== prevBill.items && nextBill.taxSummary === prevBill.taxSummary &&
    nextBill.splitMode !== 'even' && !nextBill.isManual
    ? calculateBillAllocation({ ...nextBill, ...recalculateBillTotalsFromItems(prevBill, nextBill.items) })
    : calculateBillAllocation(nextBill);
  const affected: AffectedSettlement[] = [];

  for (const prevP of prevBill.participants || []) {
    if (!includeOrganizer && isOrganizerParticipant(prevBill, prevP)) {
      continue;
    }
    if (prevBill.isManual && prevP.autoCovered && isOrganizerParticipant(prevBill, prevP)) {
      continue;
    }
    if (prevP.needsAdjustment) {
      continue;
    }
    const isSettledOrPending =
      prevP.status === 'paid' ||
      prevP.status === 'pending_confirmation' ||
      prevP.paid === true;
    if (!isSettledOrPending) continue;

    const prevPaidCurrency = normalizeBillCurrency(prevP.paidCurrency || prevCurrency);
    const prevDueMinor = prevAlloc.byParticipantId[prevP.id]?.totalDueMinor ?? 0;
    const prevDue = fromScaledMinorUnits(prevDueMinor, prevCurrency);
    const settledBasis =
      typeof prevP.paidAmount === 'number' && prevP.paidAmount > 0
        ? roundToCurrency(prevP.paidAmount, prevPaidCurrency)
        : prevDue;

    if (removedSet.has(prevP.id) || !nextBill.participants.some(p => p.id === prevP.id)) {
      affected.push({
        id: prevP.id,
        name: prevP.name,
        previousPaidAmount: settledBasis,
        previousPaidCurrency: prevPaidCurrency,
        newTotalDue: 0,
        previousStatus: prevP.status,
      });
      continue;
    }

    const nextDueMinor = nextAlloc.byParticipantId[prevP.id]?.totalDueMinor ?? 0;
    const nextDue = fromScaledMinorUnits(nextDueMinor, nextCurrency);
    const didChange = currencyChanged || prevPaidCurrency !== nextCurrency ||
      nextDueMinor !== prevDueMinor;

    if (options?.forceAll || didChange) {
      affected.push({
        id: prevP.id,
        name: prevP.name,
        previousPaidAmount: settledBasis,
        previousPaidCurrency: prevPaidCurrency,
        newTotalDue: nextDue,
        previousStatus: prevP.status,
      });
    }
  }

  return affected;
}

/**
 * Determines whether the paid-participant reset confirmation modal should be shown.
 *
 * Guarantees:
 * - NEVER triggers for the organizer's own `paid`/host status.
 * - NEVER triggers when no non-organizer participant has settled/marked paid.
 * - Triggers when a settled/pending-confirmation non-organizer participant
 *   experiences a real change (>= 1 minor unit), a currency change, or removal.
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
 * settled or pending-confirmation participant whose share or currency changed,
 * preserving original `previouslyPaidAmount`, `previouslyPaidCurrency`, method,
 * timestamp, and status across successive edits (no duplicate adjustments or lost history).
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
  const prevCurrency = normalizeBillCurrency(prevBill.currency);
  const nextCurrency = normalizeBillCurrency(nextBill.currency);
  const nextAlloc = calculateBillAllocation(nextBill);
  const invalidated = getAffectedSettledParticipants(prevBill, nextBill, {
    forceAll: options?.forceAll,
    includeOrganizer: !options?.excludeOrganizer,
  });
  const invalidatedById = new Map<string, AffectedSettlement>();
  invalidated.forEach((entry) => invalidatedById.set(entry.id, entry));

  const prevParticipantsById = new Map<string, Participant>();
  for (const p of prevBill.participants || []) {
    prevParticipantsById.set(p.id, p);
  }

  const updatedParticipants: Participant[] = nextBill.participants.map((p) => {
    const prevP = prevParticipantsById.get(p.id);
    const newDue = nextAlloc.byParticipantId[p.id]?.totalDue ?? 0;

    // Automatic manual organizer coverage always follows the recalculated share
    // without fabricating a payment-history invalidation.
    if (
      nextBill.isManual &&
      p.autoCovered &&
      p.status === 'paid' &&
      isOrganizerParticipant(nextBill, p)
    ) {
      return {
        ...p,
        owedAmount: newDue,
        paidAmount: newDue,
        paidCurrency: nextCurrency,
      };
    }

    // Already invalidated on a prior edit: preserve the original payment history verbatim
    // and only update the fresh `owedAmount`.
    if (prevP?.needsAdjustment) {
      return {
        ...p,
        status: 'pending' as const,
        paid: false,
        paidAmount: 0,
        owedAmount: newDue,
        needsAdjustment: true,
        previouslyPaidAmount: prevP.previouslyPaidAmount ?? p.previouslyPaidAmount,
        previouslyPaidCurrency:
          prevP.previouslyPaidCurrency || prevP.paidCurrency || prevCurrency,
        previousPaymentMethod:
          prevP.previousPaymentMethod || p.previousPaymentMethod || prevP.paymentMethodUsed || prevP.paymentMethod,
        previousPaidAt: prevP.previousPaidAt || p.previousPaidAt || prevP.paidAt,
        previousPaymentStatus: prevP.previousPaymentStatus || p.previousPaymentStatus,
        adjustmentReason: prevP.adjustmentReason || options?.reason || 'bill_modified',
      };
    }

    const hit = invalidatedById.get(p.id);
    if (hit) {
      const origin = prevP || p;
      return {
        ...p,
        status: 'pending' as const,
        paid: false,
        autoCovered: false,
        previouslyPaidAmount: hit.previousPaidAmount,
        previouslyPaidCurrency: hit.previousPaidCurrency,
        previousPaymentMethod: origin.paymentMethodUsed || origin.paymentMethod,
        previousPaidAt: origin.paidAt,
        previousPaymentStatus:
          hit.previousStatus === 'pending_confirmation' ? 'pending_confirmation' : 'paid',
        paidAmount: 0,
        paidCurrency: undefined,
        owedAmount: newDue,
        needsAdjustment: true,
        adjustmentReason:
          options?.reason || (prevCurrency !== nextCurrency ? 'currency_changed' : 'bill_modified'),
      };
    }

    if (p.status !== 'paid') {
      return {
        ...p,
        owedAmount: newDue,
      };
    }

    // Unaffected settled participant: preserve payment history untouched
    return {
      ...p,
      ...(p.paidCurrency ? {} : { paidCurrency: nextCurrency }),
    };
  });

  const billForStatus: BillSession = {
    ...nextBill,
    participants: updatedParticipants,
  };
  const finalAlloc = calculateBillAllocation(billForStatus);

  let nextStatus = nextBill.status;
  if (finalAlloc.isFullySettled) {
    nextStatus = 'settled';
  } else if (nextBill.status === 'settled' || invalidated.length > 0) {
    nextStatus = 'collecting';
  }

  const prevAlloc = calculateBillAllocation(prevBill);
  const financialChanged =
    prevCurrency !== nextCurrency ||
    prevAlloc.receiptTotalMinor !== finalAlloc.receiptTotalMinor ||
    prevAlloc.totalTipMinor !== finalAlloc.totalTipMinor ||
    prevBill.splitMode !== nextBill.splitMode ||
    prevBill.participants.length !== updatedParticipants.length;

  const shouldStampStructural =
    invalidated.length > 0 || (Boolean(options?.markStructuralChange) && financialChanged);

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

// The organizer and guest Edge Function must project the same binary settlement.
export const splitIdForSeat = (bill: BillSession, p: Participant) =>
  p.splitId || `split_${bill.id.replace(/^bill_/, '')}_${p.id.replace(/^part_/, '')}`;

export function projectBillSplit(next: BillSession, p: Participant, nextAllocation: ReturnType<typeof calculateBillAllocation>) {
  const billId = next.id;
  const settled = p.status !== 'pending_confirmation' && isParticipantSettledInCurrency(p, nextAllocation.currency) &&
    nextAllocation.byParticipantId[p.id].remainingDueMinor === 0;
  return {
    id: splitIdForSeat(next, p), bill_id: billId, organizer_id: next.organizerId,
    participant_id: p.id, participant_name: p.name,
    owed_amount: nextAllocation.byParticipantId[p.id]?.totalDue ?? 0,
    status: settled ? 'paid' : 'unpaid',
    payment_method: settled ? p.paymentMethodUsed || p.paymentMethod || null : null,
    paid_at: settled ? p.paidAt || null : null,
  };
}
