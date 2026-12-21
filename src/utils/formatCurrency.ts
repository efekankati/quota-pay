/**
 * Centralized currency display formatter for Quota Pay.
 *
 * Formatting contract (UI display, cards, summaries, exports, share text):
 * - Always uses comma (`,`) thousands separators for 4+ digit amounts (`>= 1000`).
 * - Always uses dot (`.`) as the decimal separator with fixed fraction digits (default 2).
 * - Deterministic across Android (Hermes), iOS, Web, and Node — never affected by OS locale.
 *
 * Examples:
 * - formatAmount(80)          -> "80.00"
 * - formatAmount(999.99)      -> "999.99"
 * - formatAmount(1000)        -> "1,000.00"
 * - formatAmount(80000)       -> "80,000.00"
 * - formatAmount(1234567.89)  -> "1,234,567.89"
 * - formatCurrency(80000)     -> "€80,000.00"
 *
 * IMPORTANT: NEVER pass formatted strings to payment providers (Revolut, Wise,
 * PayPal, Satispay, SEPA/EPC QR, Stripe), deep links, or numeric form inputs.
 * Payment services must always use raw unformatted dot-decimal strings
 * (`toDecimalUnits` / `formatRawDecimal`) or integer minor units (`toMinorUnits`).
 */

const CURRENCY_SYMBOLS: Record<string, string> = {
  EUR: '€',
  USD: '$',
  GBP: '£',
  TRY: '₺',
  CHF: 'CHF ',
  PLN: 'zł ',
  CAD: 'CA$',
  AUD: 'A$',
  JPY: '¥',
  SEK: 'kr ',
  NOK: 'kr ',
  DKK: 'kr ',
};

/**
 * Resolves an ISO currency code (e.g. `'EUR'`) or literal symbol (e.g. `'€'`)
 * into its display symbol prefix.
 */
export function getCurrencySymbol(currencyOrSymbol?: string | null): string {
  if (!currencyOrSymbol) return '€';
  const trimmed = currencyOrSymbol.trim();
  if (!trimmed) return '€';
  const upper = trimmed.toUpperCase();
  if (CURRENCY_SYMBOLS[upper]) {
    return CURRENCY_SYMBOLS[upper];
  }
  // If caller already passed a symbol like "€", "$", "£", "₺", return it as-is
  if (/^[^\w]/.test(trimmed) || trimmed.length <= 2) {
    return trimmed;
  }
  return `${upper} `;
}

/**
 * Formats a numeric value with comma thousands separators and dot decimals.
 * Safe for `NaN`, `Infinity`, `-0`, and very large numbers.
 */
export function formatAmount(
  amount: number | null | undefined,
  decimals = 2
): string {
  const safeDecimals = Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  // Prevent "-0.00"
  const fixed = (Math.abs(num) < 1e-9 ? 0 : num).toFixed(safeDecimals);
  const [intPart, fracPart] = fixed.split('.');
  const isNegative = intPart.startsWith('-');
  const unsignedInt = isNegative ? intPart.slice(1) : intPart;
  const withCommas = unsignedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const signed = isNegative ? `-${withCommas}` : withCommas;
  return fracPart !== undefined ? `${signed}.${fracPart}` : signed;
}

/**
 * Formats a monetary value with currency symbol prefix, comma thousands
 * separators for 4+ digit amounts, and dot decimals.
 *
 * Examples:
 * - formatCurrency(80)             -> "€80.00"
 * - formatCurrency(1000, 'EUR')    -> "€1,000.00"
 * - formatCurrency(80000, '$')     -> "$80,000.00"
 * - formatCurrency(-1234.5, '€')   -> "-€1,234.50"
 */
export function formatCurrency(
  amount: number | null | undefined,
  currencyOrSymbol = 'EUR',
  options?: { decimals?: number }
): string {
  const decimals = options?.decimals ?? 2;
  const formatted = formatAmount(amount, decimals);
  const symbol = getCurrencySymbol(currencyOrSymbol);
  if (formatted.startsWith('-')) {
    return `-${symbol}${formatted.slice(1)}`;
  }
  return `${symbol}${formatted}`;
}

/**
 * Raw unformatted dot-decimal string (NO thousands commas).
 * Strictly for payment provider URLs, QR payloads, SDK inputs, and text inputs.
 */
export function formatRawDecimal(
  amount: number | null | undefined,
  decimals = 2
): string {
  const safeDecimals = Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  const num = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return (Math.abs(num) < 1e-9 ? 0 : num).toFixed(safeDecimals);
}
