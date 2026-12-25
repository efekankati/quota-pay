import { BillDiscount, BillSession, LineItem, Participant } from '../../types/bill';
import { normalizeCurrencyCode } from '../../utils/currencyDetection';
import { getCurrencySymbol } from '../../utils/formatCurrency';

export interface ExchangeRateResult {
  from: string;
  to: string;
  rate: number;
  date?: string;
  source: 'live' | 'cache';
}

interface CacheEntry {
  rate: number;
  date?: string;
  fetchedAt: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FETCH_TIMEOUT_MS = 6000;
const rateCache = new Map<string, CacheEntry>();
const latestFetch = new Map<string, AbortController>();

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatExchangeRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0';
  if (rate >= 100) return rate.toFixed(2);
  if (rate >= 1) return rate.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return rate.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

export function clearExchangeRateCache(): void {
  rateCache.clear();
  latestFetch.clear();
}

/**
 * Fetches live reference FX rate from the free, no-key Frankfurter API v2:
 * https://api.frankfurter.dev/v2/rate/{from}/{to}
 * Uses a 15-minute in-memory cache and handles network failures cleanly so UI
 * can fall back to manual rate input.
 */
export async function fetchExchangeRate(
  rawFrom: string,
  rawTo: string,
  signal?: AbortSignal
): Promise<ExchangeRateResult> {
  if (signal?.aborted) throw new Error('Exchange rate request cancelled.');
  const from = normalizeCurrencyCode(rawFrom) || rawFrom.trim().toUpperCase();
  const to = normalizeCurrencyCode(rawTo) || rawTo.trim().toUpperCase();

  if (!from || !to) {
    throw new Error('Invalid currency codes.');
  }
  if (from === to) {
    return { from, to, rate: 1, source: 'cache' };
  }

  const cacheKey = `${from}_${to}`;
  const cached = rateCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      from,
      to,
      rate: cached.rate,
      date: cached.date,
      source: 'cache',
    };
  }

  const controller = new AbortController();
  latestFetch.set(cacheKey, controller);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const url = `https://api.frankfurter.dev/v2/rate/${encodeURIComponent(from)}/${encodeURIComponent(to)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Exchange rate unavailable (HTTP ${response.status}).`);
    }

    const data: any = await response.json();
    if (controller.signal.aborted) throw new Error('Exchange rate request cancelled.');
    // Validate the provider's pair before attaching the requested codes or caching a rate.
    const base = data?.base ?? data?.from;
    const quote = data?.quote ?? data?.to;
    const hasTargetRate = typeof data?.rates?.[to] === 'number';
    if (base !== from || (quote !== to && !(quote == null && hasTargetRate))) {
      throw new Error('Exchange rate currency pair does not match the request.');
    }
    let parsedRate: number | undefined;
    if (quote === to && typeof data?.rate === 'number' && Number.isFinite(data.rate) && data.rate > 0) {
      parsedRate = data.rate;
    } else if (
      data?.rates &&
      typeof data.rates[to] === 'number' &&
      Number.isFinite(data.rates[to]) &&
      data.rates[to] > 0
    ) {
      parsedRate = data.rates[to];
    }

    if (!parsedRate) {
      throw new Error(`Exchange rate for ${from} to ${to} was not returned.`);
    }

    const date = typeof data?.date === 'string' ? data.date : undefined;
    if (latestFetch.get(cacheKey) === controller) {
      rateCache.set(cacheKey, { rate: parsedRate, date, fetchedAt: Date.now() });
    }

    return {
      from,
      to,
      rate: parsedRate,
      date,
      source: 'live',
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Exchange rate request timed out.');
    }
    throw err instanceof Error ? err : new Error('Failed to fetch exchange rate.');
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', cancel);
    if (latestFetch.get(cacheKey) === controller) latestFetch.delete(cacheKey);
  }
}

/**
 * Pure helper that converts all monetary values on a BillSession by `rate`
 * into `targetCurrency`, preserving mathematical consistency between line items,
 * coperto/service charge, tip, taxSummary, and participant amounts.
 */
export function convertBillAmounts(
  bill: BillSession,
  rawTargetCurrency: string,
  rate: number,
  convertedAtIso?: string
): BillSession {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Exchange rate must be a positive finite number.');
  }

  const fromCurrency = normalizeCurrencyCode(bill.currency) || bill.currency || 'EUR';
  const targetCurrency = normalizeCurrencyCode(rawTargetCurrency) || rawTargetCurrency.trim().toUpperCase();
  const symbol = getCurrencySymbol(targetCurrency);

  const nextItems: LineItem[] = (bill.items || []).map((item) => {
    const qty = Math.max(Number(item.quantity) || 1, 1);
    let nextUnitPrice: number;
    let nextTotalPrice: number;

    if (qty > 1) {
      // Keep unitPrice * quantity consistent with totalPrice
      nextUnitPrice = round2((item.unitPrice || item.totalPrice / qty) * rate);
      nextTotalPrice = round2(nextUnitPrice * qty);
    } else {
      nextTotalPrice = round2((item.totalPrice || item.unitPrice || 0) * rate);
      nextUnitPrice = nextTotalPrice;
    }

    return {
      ...item,
      unitPrice: nextUnitPrice,
      totalPrice: nextTotalPrice,
      ...(item.originalUnitPrice !== undefined
        ? { originalUnitPrice: round2(item.originalUnitPrice * rate) }
        : {}),
      ...(item.originalPrice !== undefined
        ? { originalPrice: round2(item.originalPrice * rate) }
        : {}),
      ...(item.discountAmount !== undefined
        ? { discountAmount: round2(item.discountAmount * rate) }
        : {}),
      rawText: `${qty > 1 ? `${qty}x ` : ''}${item.name} ${symbol}${nextTotalPrice.toFixed(2)}`,
    };
  });

  const copertoTotalFromItems = round2(
    nextItems.filter((it) => it.isCoperto).reduce((sum, it) => sum + (it.totalPrice || 0), 0)
  );
  const itemsGrandTotal = round2(
    nextItems.reduce((sum, it) => sum + (it.totalPrice || 0), 0)
  );

  const nextCopertoTotal =
    nextItems.some((it) => it.isCoperto)
      ? copertoTotalFromItems
      : round2((bill.taxSummary?.copertoTotal || 0) * rate);

  const nextServiceCharge = round2((bill.taxSummary?.serviceCharge || 0) * rate);
  const nextBillDiscounts: BillDiscount[] | undefined =
    Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0
      ? bill.billDiscounts.map((d) => ({
          ...d,
          amount: round2((d.amount || 0) * rate),
        }))
      : undefined;
  const nextDiscount = nextBillDiscounts
    ? round2(nextBillDiscounts.reduce((sum, d) => sum + d.amount, 0))
    : round2(((bill.discountTotal ?? bill.taxSummary?.discount) || 0) * rate);
  const nextTipCustomAmount =
    bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0
      ? round2(bill.tipCustomAmount * rate)
      : bill.tipCustomAmount;

  const isEvenMode = bill.splitMode === 'even';
  const nextManualTotal =
    bill.manualTotalAmount !== undefined && bill.manualTotalAmount > 0
      ? round2(bill.manualTotalAmount * rate)
      : isEvenMode
      ? round2((bill.taxSummary?.grandTotal || 0) * rate)
      : bill.manualTotalAmount;

  const nextGrandTotal = isEvenMode
    ? round2(Math.max(0, nextManualTotal || 0))
    : round2(
        Math.max(
          0,
          (nextItems.length > 0 ? itemsGrandTotal : (bill.taxSummary?.grandTotal || 0) * rate) +
            nextServiceCharge -
            nextDiscount
        )
      );

  const nextSubtotal = round2(nextGrandTotal / 1.1);
  const nextTotalVat = round2(nextGrandTotal - nextSubtotal);

  const copertoItem = nextItems.find((it) => it.isCoperto);
  const coversCount =
    copertoItem && copertoItem.quantity > 0
      ? Math.max(copertoItem.quantity, bill.participants?.length || 1)
      : Math.max(bill.participants?.length || 1, 1);
  const nextCopertoPerPerson =
    nextCopertoTotal > 0
      ? round2(nextCopertoTotal / coversCount)
      : bill.copertoPerPerson > 0
      ? round2(bill.copertoPerPerson * rate)
      : 0;

  const nextParticipants: Participant[] = (bill.participants || []).map((p) => ({
    ...p,
    owedAmount: p.owedAmount !== undefined ? round2(p.owedAmount * rate) : undefined,
    paidAmount: p.paidAmount !== undefined ? round2(p.paidAmount * rate) : undefined,
  }));

  return {
    ...bill,
    currency: targetCurrency,
    originalCurrency: fromCurrency,
    exchangeRate: rate,
    convertedAt: convertedAtIso || new Date().toISOString(),
    items: nextItems,
    ...(nextBillDiscounts ? { billDiscounts: nextBillDiscounts } : {}),
    ...(nextDiscount > 0 ? { discountTotal: nextDiscount } : {}),
    copertoPerPerson: nextCopertoPerPerson,
    tipCustomAmount: nextTipCustomAmount,
    manualTotalAmount: nextManualTotal,
    participants: nextParticipants,
    taxSummary: {
      subtotal: nextSubtotal,
      totalVat: nextTotalVat,
      copertoTotal: nextCopertoTotal,
      serviceCharge: nextServiceCharge,
      discount: nextDiscount,
      grandTotal: nextGrandTotal,
    },
  };
}
