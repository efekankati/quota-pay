import type { BillSession } from '../../types/bill';
import type { useLanguageStore } from '../../store/useLanguageStore';
import { formatCurrency, fromScaledMinorUnits } from '../../utils/formatCurrency';
import { calculateBillAllocation, isOrganizerParticipant } from '../../utils/settlementIntegrity';

export interface ActivityNotificationItem {
  id: string;
  kind: 'settled' | 'paid' | 'pending';
  billId: string;
  title: string;
  description: string;
  isRead: boolean;
  timestampMs: number;
}

export function buildBillActivity(
  bills: BillSession[],
  readIds: string[],
  t: ReturnType<typeof useLanguageStore.getState>['t']
): ActivityNotificationItem[] {
  const list: ActivityNotificationItem[] = [];
  const validBills = bills.filter(
    (b) =>
      (b.items && b.items.length > 0) ||
      (b.taxSummary && b.taxSummary.grandTotal > 0) ||
      (b.manualTotalAmount && b.manualTotalAmount > 0)
  );

  for (const bill of validBills) {
    const restaurant = bill.restaurantName || bill.title || 'Quota Pay';
    const baseTime = new Date(bill.createdAt || 0).getTime() || 0;

    const billCurrency = bill.currency || 'EUR';
    const allocation = calculateBillAllocation(bill);
    const grandTotal = allocation.payableTotal;
    let unpaidCount = 0;
    let pendingMinor = allocation.unallocatedPreTipMinor;

    for (const p of bill.participants) {
      const isOrg = isOrganizerParticipant(bill, p);
      const entry = allocation.byParticipantId[p.id];
      const dueMinor = entry.totalDueMinor;
      const isSettled = entry.isSettledInBillCurrency;
      if (!isOrg) {
        if (isSettled) {
          const paidAmount =
            p.paidAmount !== undefined && p.paidAmount > 0
              ? p.paidAmount
              : fromScaledMinorUnits(dueMinor, billCurrency);
          const paidId = `paid_${bill.id}_${p.id}`;
          list.push({
            id: paidId,
            kind: 'paid',
            billId: bill.id,
            title: t('notifParticipantPaidTitle', {
              name: p.name,
            }),
            description: t('notifParticipantPaidDesc', {
              restaurant,
              amount: formatCurrency(paidAmount, billCurrency),
            }),
            isRead: readIds.includes(paidId),
            timestampMs: new Date(p.paidAt || bill.createdAt || 0).getTime() || baseTime,
          });
        } else if (entry.remainingDueMinor > 0) {
          pendingMinor += entry.remainingDueMinor;
          unpaidCount += 1;
        }
      }
    }

    const isSettled = allocation.isFullySettled;

    if (isSettled) {
      const settledId = `settled_${bill.id}`;
      list.push({
        id: settledId,
        kind: 'settled',
        billId: bill.id,
        title: t('notifBillSettledTitle'),
        description: t('notifBillSettledDesc', {
          restaurant,
          amount: formatCurrency(grandTotal, billCurrency),
        }),
        isRead: readIds.includes(settledId),
        timestampMs: baseTime + 1,
      });
    } else if (unpaidCount > 0 && pendingMinor > 0) {
      const remaining = fromScaledMinorUnits(
        Math.max(0, pendingMinor),
        billCurrency
      );
      const pendingId = `pending_${bill.id}`;
      list.push({
        id: pendingId,
        kind: 'pending',
        billId: bill.id,
        title: t('notifPendingBalanceTitle', {
          amount: formatCurrency(remaining, billCurrency),
        }),
        description: t(
          'notifPendingBalanceDesc',
          { restaurant, count: unpaidCount }
        ),
        isRead: readIds.includes(pendingId),
        timestampMs: baseTime,
      });
    }
  }

  return list.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 12);
}
