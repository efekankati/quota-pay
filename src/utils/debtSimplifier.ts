import { BillSession } from '../types/bill';
import { formatCurrency } from './formatCurrency';

export interface SimplifiedTransfer {
  from: string;
  to: string;
  amount: number;
  amountCents: number;
}

export interface PersonNetBalance {
  name: string;
  netAmount: number;
  netCents: number;
}

export interface GroupDebtSummary {
  totalSpend: number;
  totalSpendCents: number;
  balances: PersonNetBalance[];
  transfers: SimplifiedTransfer[];
}

function cleanDisplayName(name: string): string {
  return name.replace(/\s*\(Organizer\)/i, '').trim() || 'Guest';
}

function normalizePersonKey(name: string): string {
  return cleanDisplayName(name).toLowerCase();
}

/**
 * Fallback cent-exact share calculator when no external store breakdown function is provided.
 */
function defaultGetParticipantShareEur(bill: BillSession, participantId: string): number {
  const grandTotal = bill.taxSummary?.grandTotal ?? bill.manualTotalAmount ?? 0;

  if (bill.splitMode === 'even' && (bill.isManual || !bill.items || bill.items.length === 0)) {
    const includedIds =
      bill.includedParticipantIds && bill.includedParticipantIds.length > 0
        ? bill.includedParticipantIds
        : bill.participants.map((p) => p.id);
    if (!includedIds.includes(participantId) || includedIds.length === 0) return 0;
    const totalCents = Math.round(grandTotal * 100);
    const count = includedIds.length;
    const base = Math.floor(totalCents / count);
    const rem = totalCents % count;
    const idx = includedIds.indexOf(participantId);
    return (base + (idx >= 0 && idx < rem ? 1 : 0)) / 100;
  }

  let itemsCents = 0;
  let claimedCount = 0;

  (bill.items || []).forEach((item) => {
    if (item.isCoperto) return;
    const claimedMap = item.claimedQuantities || {};
    const totalClaimedUnits = Object.values(claimedMap).reduce((s, q) => s + (q || 0), 0);
    const myUnits = claimedMap[participantId] || 0;

    if (totalClaimedUnits > 0 && totalClaimedUnits <= item.quantity && myUnits > 0) {
      claimedCount += myUnits;
      itemsCents += Math.round(myUnits * item.unitPrice * 100);
    } else if ((item.assignedParticipantIds || []).includes(participantId)) {
      claimedCount += 1;
      const sorted = [...(item.assignedParticipantIds || [])].sort();
      const totalCents = Math.round(item.totalPrice * 100);
      const base = Math.floor(totalCents / sorted.length);
      const rem = totalCents % sorted.length;
      const idx = sorted.indexOf(participantId);
      itemsCents += base + (idx >= 0 && idx < rem ? 1 : 0);
    }
  });

  const copertoItem = (bill.items || []).find((it) => it.isCoperto);
  let copertoCents = 0;
  if (copertoItem && (claimedCount > 0 || itemsCents > 0) && copertoItem.totalPrice > 0) {
    const divisor = Math.max(copertoItem.quantity || 1, bill.participants.length, 1);
    const copertoTotalCents = Math.round(copertoItem.totalPrice * 100);
    const sortedP = [...bill.participants.map((p) => p.id)].sort();
    const idx = sortedP.indexOf(participantId);
    const base = Math.floor(copertoTotalCents / divisor);
    const rem = copertoTotalCents % divisor;
    copertoCents = base + (idx >= 0 && idx < rem ? 1 : 0);
  }

  return (itemsCents + copertoCents) / 100;
}

/**
 * Computes per-person net balances and the minimal greedy transfer list
 * across all bills in a group using exact integer cent arithmetic.
 */
export function simplifyGroupDebts(
  bills: BillSession[],
  getShareAmount?: (bill: BillSession, participantId: string) => number
): GroupDebtSummary {
  const netCentsMap = new Map<string, number>();
  const displayNameMap = new Map<string, string>();
  let totalSpendCents = 0;

  const ensurePerson = (rawName: string): string => {
    const clean = cleanDisplayName(rawName);
    const key = normalizePersonKey(clean);
    if (!displayNameMap.has(key)) {
      displayNameMap.set(key, clean);
    }
    if (!netCentsMap.has(key)) {
      netCentsMap.set(key, 0);
    }
    return key;
  };

  bills.forEach((bill) => {
    const billTotal = bill.taxSummary?.grandTotal ?? bill.manualTotalAmount ?? 0;
    totalSpendCents += Math.round(billTotal * 100);

    if (!bill.participants || bill.participants.length === 0) return;

    const payer =
      bill.participants.find(
        (p) => Boolean(p.isOrganizer) || p.id === bill.organizerId || p.id === 'user_me'
      ) || bill.participants[0];

    const payerKey = ensurePerson(payer.name);

    bill.participants.forEach((p) => {
      const pKey = ensurePerson(p.name);
      if (p.id === payer.id || pKey === payerKey) return;
      if (p.status === 'paid') return;

      const shareEur = getShareAmount
        ? getShareAmount(bill, p.id)
        : defaultGetParticipantShareEur(bill, p.id);
      const shareCents = Math.max(0, Math.round(shareEur * 100));

      if (shareCents > 0) {
        netCentsMap.set(pKey, (netCentsMap.get(pKey) || 0) - shareCents);
        netCentsMap.set(payerKey, (netCentsMap.get(payerKey) || 0) + shareCents);
      }
    });
  });

  const balances: PersonNetBalance[] = Array.from(netCentsMap.entries())
    .map(([key, netCents]) => ({
      name: displayNameMap.get(key) || key,
      netAmount: netCents / 100,
      netCents,
    }))
    .sort((a, b) => b.netCents - a.netCents || a.name.localeCompare(b.name));

  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ name: b.name, cents: b.netCents }));

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ name: b.name, cents: Math.abs(b.netCents) }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));

  const transfers: SimplifiedTransfer[] = [];
  let cIdx = 0;
  let dIdx = 0;

  while (cIdx < creditors.length && dIdx < debtors.length) {
    const creditor = creditors[cIdx];
    const debtor = debtors[dIdx];
    const transferCents = Math.min(creditor.cents, debtor.cents);

    if (transferCents > 0) {
      transfers.push({
        from: debtor.name,
        to: creditor.name,
        amount: transferCents / 100,
        amountCents: transferCents,
      });
    }

    creditor.cents -= transferCents;
    debtor.cents -= transferCents;

    if (creditor.cents === 0) cIdx++;
    if (debtor.cents === 0) dIdx++;
  }

  return {
    totalSpend: totalSpendCents / 100,
    totalSpendCents,
    balances,
    transfers,
  };
}

/**
 * Formats a shareable WhatsApp/Telegram summary for a Multi-Receipt Group.
 */
export function formatGroupDebtSummaryText(
  groupName: string,
  summary: GroupDebtSummary,
  billCount: number,
  language = 'en'
): string {
  const formattedTotal = formatCurrency(summary.totalSpend, 'EUR');
  const header =
    language === 'it'
      ? `🧾 *${groupName}* (${billCount} conti) — Totale ${formattedTotal}`
      : language === 'tr'
      ? `🧾 *${groupName}* (${billCount} hesap) — Toplam ${formattedTotal}`
      : `🧾 *${groupName}* (${billCount} receipts) — Total ${formattedTotal}`;

  if (summary.transfers.length === 0) {
    const settledMsg =
      language === 'it'
        ? '✅ Tutto saldato! Nessun trasferimento necessario.'
        : language === 'tr'
        ? '✅ Her şey ödendi! Transfer gerekmiyor.'
        : '✅ All settled! No transfers needed.';
    return `${header}\n\n${settledMsg}`;
  }

  const lines = summary.transfers.map((tr) =>
    language === 'it'
      ? `💸 ${tr.from} → ${tr.to}: ${formatCurrency(tr.amount, 'EUR')}`
      : language === 'tr'
      ? `💸 ${tr.from} → ${tr.to}: ${formatCurrency(tr.amount, 'EUR')}`
      : `💸 ${tr.from} pays ${tr.to} ${formatCurrency(tr.amount, 'EUR')}`
  );

  return `${header}\n\n${lines.join('\n')}`;
}
