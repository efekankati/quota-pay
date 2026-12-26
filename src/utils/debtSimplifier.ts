import { BillSession, Participant } from '../types/bill';
import {
  formatCurrency,
  fromScaledMinorUnits,
  getCurrencyDecimals,
  toScaledMinorUnits,
} from './formatCurrency';
import {
  calculateBillAllocation,
  isOrganizerParticipant,
  isParticipantSettledInCurrency,
} from './settlementIntegrity';

export interface SimplifiedTransfer {
  from: string;
  to: string;
  fromKey: string;
  toKey: string;
  currency: string;
  amount: number;
  amountCents: number;
  amountMinor: number;
}

export interface PersonNetBalance {
  key: string;
  name: string;
  currency: string;
  netAmount: number;
  netCents: number;
  netMinor: number;
}

export interface CurrencyGroupDebtSummary {
  currency: string;
  totalSpend: number;
  totalSpendMinor: number;
  balances: PersonNetBalance[];
  transfers: SimplifiedTransfer[];
}

export interface GroupDebtSummary {
  currencies: string[];
  byCurrency: Record<string, CurrencyGroupDebtSummary>;
  currencySummaries: CurrencyGroupDebtSummary[];
  /** Primary currency total (kept for backwards compatibility; prefer `byCurrency`). */
  totalSpend: number;
  totalSpendCents: number;
  balances: PersonNetBalance[];
  transfers: SimplifiedTransfer[];
}

function cleanDisplayName(name: string): string {
  return name.replace(/\s*\(Organizer\)/i, '').trim() || 'Guest';
}

function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeEmail(email?: string): string | null {
  const trimmed = (email || '').trim().toLowerCase();
  return trimmed.includes('@') ? trimmed : null;
}

function resolveParticipantIdentityKey(
  bill: BillSession,
  participant: Participant,
  nameCollisionIds: Set<string>
): string {
  const uid = (participant.userId || '').trim();
  if (uid) return `uid:${uid}`;
  const email = normalizeEmail(participant.email);
  if (email) return `email:${email}`;
  const normalizedName = cleanDisplayName(participant.name).toLowerCase();
  // F15: Never merge homonym participants without matching userId/email
  if (nameCollisionIds.has(participant.id)) {
    return `seat:${bill.id}:${participant.id}`;
  }
  return `name:${normalizedName}:${bill.id}:${participant.id}`;
}

/**
 * Computes per-currency, per-person net balances and minimal greedy transfers
 * across all bills in a group using exact integer currency-scaled minor units.
 *
 * Cross-bill identity matching uses `userId`, then normalized `email`, then
 * unique name only when the name is unambiguous across the same bill (F15).
 */
export function simplifyGroupDebts(
  bills: BillSession[],
  getShareAmount?: (bill: BillSession, participantId: string) => number
): GroupDebtSummary {
  const billsByCurrency = new Map<string, BillSession[]>();
  bills.forEach((bill) => {
    const cur = (bill.currency || 'EUR').toUpperCase();
    const list = billsByCurrency.get(cur) || [];
    list.push(bill);
    billsByCurrency.set(cur, list);
  });

  const orderedCurrencies = Array.from(billsByCurrency.keys()).sort(compareCodePoints);
  const byCurrency: Record<string, CurrencyGroupDebtSummary> = {};
  const currencySummaries: CurrencyGroupDebtSummary[] = [];

  for (const currency of orderedCurrencies) {
    const currencyBills = billsByCurrency.get(currency) || [];
    const decimals = getCurrencyDecimals(currency);
    const netMinorMap = new Map<string, number>();
    const displayNameMap = new Map<string, string>();
    const keyByUniqueNameAcrossBills = new Map<string, string>();
    const ambiguousNames = new Set<string>();
    let totalSpendMinor = 0;

    // Detect any name appearing more than once within any single bill (homonyms)
    for (const bill of currencyBills) {
      const counts = new Map<string, number>();
      for (const p of bill.participants || []) {
        const n = cleanDisplayName(p.name).toLowerCase();
        counts.set(n, (counts.get(n) || 0) + 1);
      }
      counts.forEach((count, n) => {
        if (count > 1) ambiguousNames.add(n);
      });
    }

    const getIdentityKey = (bill: BillSession, p: Participant): string => {
      const uid = (p.userId || '').trim();
      if (uid) return `uid:${uid}`;
      const email = normalizeEmail(p.email);
      if (email) return `email:${email}`;
      const normalizedName = cleanDisplayName(p.name).toLowerCase();
      if (ambiguousNames.has(normalizedName)) {
        return `seat:${bill.id}:${p.id}`;
      }
      const existing = keyByUniqueNameAcrossBills.get(normalizedName);
      if (existing) return existing;
      const key = `name:${normalizedName}`;
      keyByUniqueNameAcrossBills.set(normalizedName, key);
      return key;
    };

    const ensurePerson = (bill: BillSession, p: Participant, collisionIds: Set<string>): string => {
      const rawClean = cleanDisplayName(p.name);
      const key = collisionIds.has(p.id)
        ? resolveParticipantIdentityKey(bill, p, collisionIds)
        : getIdentityKey(bill, p);
      if (!displayNameMap.has(key)) {
        const label =
          collisionIds.has(p.id) && !p.userId && !p.email
            ? `${rawClean} (${p.id.slice(-4)})`
            : rawClean;
        displayNameMap.set(key, label);
      }
      if (!netMinorMap.has(key)) {
        netMinorMap.set(key, 0);
      }
      return key;
    };

    for (const bill of currencyBills) {
      const allocation = calculateBillAllocation(bill);
      totalSpendMinor += allocation.payableTotalMinor;

      if (!bill.participants || bill.participants.length === 0) continue;

      const nameCounts = new Map<string, number>();
      bill.participants.forEach((p) => {
        const n = cleanDisplayName(p.name).toLowerCase();
        nameCounts.set(n, (nameCounts.get(n) || 0) + 1);
      });
      const collisionIds = new Set<string>();
      bill.participants.forEach((p) => {
        const n = cleanDisplayName(p.name).toLowerCase();
        if ((nameCounts.get(n) || 0) > 1 && !p.userId && !p.email) {
          collisionIds.add(p.id);
        }
      });

      const payer =
        bill.participants.find((p) => isOrganizerParticipant(bill, p)) ||
        bill.participants[0];

      const payerKey = ensurePerson(bill, payer, collisionIds);

      for (const p of bill.participants) {
        const pKey = ensurePerson(bill, p, collisionIds);
        if (p.id === payer.id || pKey === payerKey) continue;
        if (!p.needsAdjustment && isParticipantSettledInCurrency(p, currency)) continue;

        const shareAmount = getShareAmount
          ? getShareAmount(bill, p.id)
          : allocation.byParticipantId[p.id]?.totalDue ?? 0;
        const shareMinor = Math.max(0, toScaledMinorUnits(shareAmount, currency));

        if (shareMinor > 0) {
          netMinorMap.set(pKey, (netMinorMap.get(pKey) || 0) - shareMinor);
          netMinorMap.set(payerKey, (netMinorMap.get(payerKey) || 0) + shareMinor);
        }
      }
    }

    const balances: PersonNetBalance[] = Array.from(netMinorMap.entries())
      .map(([key, netMinor]) => ({
        key,
        name: displayNameMap.get(key) || key,
        currency,
        netAmount: fromScaledMinorUnits(netMinor, currency),
        netCents: decimals === 2 ? netMinor : Math.round(fromScaledMinorUnits(netMinor, currency) * 100),
        netMinor,
      }))
      .sort((a, b) => b.netMinor - a.netMinor || compareCodePoints(a.key, b.key));

    const creditors = balances
      .filter((b) => b.netMinor > 0)
      .map((b) => ({ key: b.key, name: b.name, minor: b.netMinor }));

    const debtors = balances
      .filter((b) => b.netMinor < 0)
      .map((b) => ({ key: b.key, name: b.name, minor: Math.abs(b.netMinor) }))
      .sort((a, b) => b.minor - a.minor || compareCodePoints(a.key, b.key));

    const transfers: SimplifiedTransfer[] = [];
    let cIdx = 0;
    let dIdx = 0;

    while (cIdx < creditors.length && dIdx < debtors.length) {
      const creditor = creditors[cIdx];
      const debtor = debtors[dIdx];
      const transferMinor = Math.min(creditor.minor, debtor.minor);

      if (transferMinor > 0) {
        const amount = fromScaledMinorUnits(transferMinor, currency);
        transfers.push({
          from: debtor.name,
          to: creditor.name,
          fromKey: debtor.key,
          toKey: creditor.key,
          currency,
          amount,
          amountCents: decimals === 2 ? transferMinor : Math.round(amount * 100),
          amountMinor: transferMinor,
        });
      }

      creditor.minor -= transferMinor;
      debtor.minor -= transferMinor;

      if (creditor.minor === 0) cIdx++;
      if (debtor.minor === 0) dIdx++;
    }

    const summary: CurrencyGroupDebtSummary = {
      currency,
      totalSpend: fromScaledMinorUnits(totalSpendMinor, currency),
      totalSpendMinor,
      balances,
      transfers,
    };
    byCurrency[currency] = summary;
    currencySummaries.push(summary);
  }

  const primary = currencySummaries[0] || {
    currency: 'EUR',
    totalSpend: 0,
    totalSpendMinor: 0,
    balances: [],
    transfers: [],
  };

  return {
    currencies: orderedCurrencies,
    byCurrency,
    currencySummaries,
    totalSpend: primary.totalSpend,
    totalSpendCents: Math.round(primary.totalSpend * 100),
    balances: currencySummaries.flatMap((s) => s.balances),
    transfers: currencySummaries.flatMap((s) => s.transfers),
  };
}

/**
 * Formats a shareable WhatsApp/Telegram summary for a Multi-Receipt Group,
 * keeping each currency cleanly separated.
 */
export function formatGroupDebtSummaryText(
  groupName: string,
  summary: GroupDebtSummary,
  billCount: number,
  language = 'en'
): string {
  const sections =
    summary.currencySummaries && summary.currencySummaries.length > 0
      ? summary.currencySummaries
      : [
          {
            currency: 'EUR',
            totalSpend: summary.totalSpend,
            totalSpendMinor: summary.totalSpendCents,
            balances: summary.balances,
            transfers: summary.transfers,
          },
        ];

  const isMulti = sections.length > 1;
  const totalsLabel = sections
    .map((s) => formatCurrency(s.totalSpend, s.currency))
    .join(' + ');

  const header =
    language === 'it'
      ? `🧾 *${groupName}* (${billCount} conti) — Totale ${totalsLabel}`
      : language === 'tr'
      ? `🧾 *${groupName}* (${billCount} hesap) — Toplam ${totalsLabel}`
      : language === 'es'
      ? `🧾 *${groupName}* (${billCount} recibos) — Total ${totalsLabel}`
      : language === 'de'
      ? `🧾 *${groupName}* (${billCount} Belege) — Gesamt ${totalsLabel}`
      : language === 'fr'
      ? `🧾 *${groupName}* (${billCount} additions) — Total ${totalsLabel}`
      : `🧾 *${groupName}* (${billCount} receipts) — Total ${totalsLabel}`;

  if (summary.transfers.length === 0) {
    const settledMsg =
      language === 'it'
        ? '✅ Tutto saldato! Nessun trasferimento necessario.'
        : language === 'tr'
        ? '✅ Her şey ödendi! Transfer gerekmiyor.'
        : language === 'es'
        ? '✅ ¡Todo saldado! No se necesitan transferencias.'
        : language === 'de'
        ? '✅ Alles beglichen! Keine Überweisungen nötig.'
        : language === 'fr'
        ? '✅ Tout est réglé ! Aucun virement nécessaire.'
        : '✅ All settled! No transfers needed.';
    return `${header}\n\n${settledMsg}`;
  }

  const lines: string[] = [];
  sections.forEach((sec) => {
    if (isMulti && sec.transfers.length > 0) {
      lines.push(`[${sec.currency}]`);
    }
    sec.transfers.forEach((tr) => {
      const formattedAmt = formatCurrency(tr.amount, tr.currency || sec.currency);
      lines.push(
        language === 'en'
          ? `💸 ${tr.from} pays ${tr.to} ${formattedAmt}`
          : `💸 ${tr.from} → ${tr.to}: ${formattedAmt}`
      );
    });
  });

  return `${header}\n\n${lines.join('\n')}`;
}
