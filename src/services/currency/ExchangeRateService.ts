import { BillDiscount, BillSession, LineItem, Participant } from '../../types/bill';
import { normalizeCurrencyCode } from '../../utils/currencyDetection';
import {
  formatRawDecimal,
  fromScaledMinorUnits,
  getCurrencyDecimals,
  getCurrencyScale,
  roundDecimalRatio,
  getCurrencySymbol,
  isSupportedCurrencyCode,
  roundToCurrency,
  toScaledMinorUnits,
} from '../../utils/formatCurrency';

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

function roundTarget(value: number, currency: string): number {
  return roundToCurrency(value, currency);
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

  const fromCurrency = normalizeCurrencyCode(bill.currency) || bill.currency?.trim().toUpperCase() || '';
  const targetCurrency = normalizeCurrencyCode(rawTargetCurrency) || rawTargetCurrency.trim().toUpperCase();
  if (!isSupportedCurrencyCode(fromCurrency) || !isSupportedCurrencyCode(targetCurrency)) {
    throw new Error(`Unsupported currency conversion pair: ${fromCurrency} -> ${targetCurrency}.`);
  }
  // Normalize stored major units at source precision. Keep the full rate
  // until the converted line or fee reaches the destination currency.
  const sourceScale = getCurrencyScale(fromCurrency);
  const targetScale = getCurrencyScale(targetCurrency);
  const convert = (amount: number) => {
    const sourceMinor = toScaledMinorUnits(amount, fromCurrency);
    const converted = roundDecimalRatio(rate, sourceMinor * targetScale, sourceScale);
    return fromScaledMinorUnits(converted, targetCurrency);
  };
  const symbol = getCurrencySymbol(targetCurrency);
  const targetDecimals = getCurrencyDecimals(targetCurrency);

  const nextItems: LineItem[] = (bill.items || []).map((item) => {
    const qty = Math.max(Number(item.quantity) || 1, 1);
    // Total-first conversion (F09): convert authoritative line total once at destination
    // currency precision so multi-unit lines never drift by multiplying rounded unit prices.
    const sourceTotal =
      typeof item.totalPrice === 'number' && Number.isFinite(item.totalPrice) && item.totalPrice >= 0
        ? item.totalPrice
        : Math.max(0, (item.unitPrice || 0) * qty);
    const nextTotalPrice = convert(sourceTotal);
    const nextUnitPrice = roundTarget(nextTotalPrice / qty, targetCurrency);

    return {
      ...item,
      unitPrice: nextUnitPrice,
      ...(item.measurement ? { measurement: { ...item.measurement, unitPrice: convert(item.measurement.unitPrice) } } : {}),
      totalPrice: nextTotalPrice,
      ...(item.originalUnitPrice !== undefined
        ? { originalUnitPrice: convert(item.originalUnitPrice) }
        : {}),
      ...(item.originalPrice !== undefined
        ? { originalPrice: convert(item.originalPrice) }
        : {}),
      ...(item.discountAmount !== undefined
        ? { discountAmount: convert(item.discountAmount) }
        : {}),
      rawText: `${qty > 1 ? `${qty}x ` : ''}${item.name} ${symbol}${formatRawDecimal(nextTotalPrice, targetDecimals)}`,
    };
  });

  const copertoTotalFromItemsMinor = nextItems
    .filter((it) => it.isCoperto)
    .reduce((sum, it) => sum + toScaledMinorUnits(it.totalPrice || 0, targetCurrency), 0);
  const itemsGrandTotalMinor = nextItems.reduce(
    (sum, it) => sum + toScaledMinorUnits(it.totalPrice || 0, targetCurrency),
    0
  );

  const nextCopertoTotal = nextItems.some((it) => it.isCoperto)
    ? fromScaledMinorUnits(copertoTotalFromItemsMinor, targetCurrency)
    : convert(bill.taxSummary?.copertoTotal || 0);

  const nextServiceCharge = convert(bill.taxSummary?.serviceCharge || 0);
  const nextBillDiscounts: BillDiscount[] | undefined =
    Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0
      ? bill.billDiscounts.map((d) => ({
          ...d,
          amount: convert(d.amount || 0),
        }))
      : undefined;
  const nextDiscountMinor = nextBillDiscounts
    ? nextBillDiscounts.reduce((sum, d) => sum + toScaledMinorUnits(d.amount, targetCurrency), 0)
    : toScaledMinorUnits(convert(bill.discountTotal ?? bill.taxSummary?.discount ?? 0), targetCurrency);
  const nextDiscount = fromScaledMinorUnits(nextDiscountMinor, targetCurrency);
  const nextTipCustomAmount =
    bill.tipCustomAmount !== undefined && bill.tipCustomAmount > 0
      ? convert(bill.tipCustomAmount)
      : bill.tipCustomAmount;

  const isEvenMode = bill.splitMode === 'even';
  const nextManualTotal =
    bill.manualTotalAmount !== undefined && bill.manualTotalAmount > 0
      ? convert(bill.manualTotalAmount)
      : isEvenMode
      ? convert(bill.taxSummary?.grandTotal || 0)
      : bill.manualTotalAmount;

  const nextRounding = bill.taxSummary?.receiptRounding === undefined ? undefined : convert(bill.taxSummary.receiptRounding);
  const nextServiceMinor = Math.max(
    0,
    toScaledMinorUnits(nextServiceCharge, targetCurrency) +
      (nextRounding === undefined
        ? 0
        : toScaledMinorUnits(nextRounding, targetCurrency) +
          toScaledMinorUnits(convert(bill.taxSummary?.additionalTax ?? bill.taxSummary?.unverifiedAdjustment ?? 0), targetCurrency))
  );
  const baseGrandMinor = isEvenMode
    ? toScaledMinorUnits(Math.max(0, nextManualTotal || 0), targetCurrency)
    : Math.max(
        0,
        (nextItems.length > 0
          ? itemsGrandTotalMinor
          : toScaledMinorUnits(convert(bill.taxSummary?.grandTotal || 0), targetCurrency)) +
          nextServiceMinor -
          nextDiscountMinor
      );
  const nextGrandTotal = fromScaledMinorUnits(baseGrandMinor, targetCurrency);

  const sourceVat = bill.taxSummary?.totalVat || 0;
  const sourceGrand = bill.taxSummary?.grandTotal || 0;
  const hasPrintedVat = (bill.taxSummary?.taxPrinted === true || (bill.taxSummary?.taxPrinted == null && sourceVat > 0)) && sourceVat >= 0 && sourceVat <= sourceGrand;
  const nextTotalVat = hasPrintedVat ? Math.min(nextGrandTotal, convert(sourceVat)) : 0;
  const nextSubtotal = fromScaledMinorUnits(
    Math.max(0, baseGrandMinor - toScaledMinorUnits(nextTotalVat, targetCurrency)),
    targetCurrency
  );
  const nextIncludedTax =
    typeof bill.taxSummary?.includedTax === 'number' && bill.taxSummary.includedTax >= 0
      ? convert(bill.taxSummary.includedTax)
      : undefined;
  const nextAdditionalTax =
    typeof bill.taxSummary?.additionalTax === 'number' && bill.taxSummary.additionalTax >= 0
      ? convert(bill.taxSummary.additionalTax)
      : undefined;
  const nextVatBreakdown = Array.isArray(bill.taxSummary?.vatBreakdown)
    ? bill.taxSummary.vatBreakdown.map((entry) => ({
        ...entry,
        taxAmount: convert(entry.taxAmount),
        ...(entry.netAmount !== undefined ? { netAmount: convert(entry.netAmount) } : {}),
        ...(entry.grossAmount !== undefined ? { grossAmount: convert(entry.grossAmount) } : {}),
      }))
    : undefined;

  const copertoTotalQty = nextItems
    .filter((it) => it.isCoperto)
    .reduce((sum, it) => sum + Math.max(it.quantity || 1, 1), 0);
  const coversCount =
    copertoTotalQty > 0
      ? Math.max(copertoTotalQty, bill.participants?.length || 1)
      : Math.max(bill.participants?.length || 1, 1);
  const nextCopertoPerPerson =
    nextCopertoTotal > 0
      ? roundTarget(nextCopertoTotal / coversCount, targetCurrency)
      : bill.copertoPerPerson > 0
      ? convert(bill.copertoPerPerson)
      : 0;

  // Preserve actual historical paidAmount & paidCurrency untouched (F12).
  // Only owedAmount (and manual auto-covered organizer allocations) move into targetCurrency.
  const nextParticipants: Participant[] = (bill.participants || []).map((p) => {
    const isAuto = Boolean(bill.isManual && p.autoCovered && p.isOrganizer);
    return {
      ...p,
      owedAmount: p.owedAmount !== undefined ? convert(p.owedAmount) : undefined,
      ...(isAuto && p.paidAmount !== undefined
        ? { paidAmount: convert(p.paidAmount), paidCurrency: targetCurrency }
        : p.paidAmount !== undefined && p.paidAmount > 0 && !p.paidCurrency
        ? { paidCurrency: fromCurrency }
        : {}),
    };
  });

  return {
    ...bill,
    currency: targetCurrency,
    originalCurrency: fromCurrency,
    exchangeRate: rate,
    convertedAt: convertedAtIso || new Date().toISOString(),
    items: nextItems,
    ...(nextBillDiscounts ? { billDiscounts: nextBillDiscounts } : {}),
    discountTotal: nextDiscount,
    copertoPerPerson: nextCopertoPerPerson,
    tipCustomAmount: nextTipCustomAmount,
    manualTotalAmount: nextManualTotal,
    participants: nextParticipants,
    taxSummary: {
      subtotal: nextSubtotal,
      totalVat: nextTotalVat,
      copertoTotal: nextCopertoTotal,
      serviceCharge: nextServiceCharge,
      ...(nextRounding !== undefined ? { receiptRounding: nextRounding } : {}),
      ...(bill.taxSummary?.unverifiedAdjustment !== undefined
        ? { unverifiedAdjustment: convert(bill.taxSummary.unverifiedAdjustment) }
        : {}),
      ...(bill.taxSummary?.totalSource !== undefined
        ? { totalSource: bill.taxSummary.totalSource }
        : {}),
      discount: nextDiscount,
      grandTotal: nextGrandTotal,
      ...(bill.taxSummary?.taxPrinted !== undefined ? { taxPrinted: bill.taxSummary.taxPrinted } : {}),
      ...(nextIncludedTax !== undefined ? { includedTax: nextIncludedTax } : {}),
      ...(nextAdditionalTax !== undefined ? { additionalTax: nextAdditionalTax } : {}),
      ...(nextVatBreakdown && nextVatBreakdown.length > 0 ? { vatBreakdown: nextVatBreakdown } : {}),
    },
  };
}
