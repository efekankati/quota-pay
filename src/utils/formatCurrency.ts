/**
 * Centralized currency precision, minor-unit conversion, parsing, and display
 * formatter for Quota Pay.
 *
 * Zero external imports so this module can be shared cleanly across React Native
 * (Hermes), Web, Node test runners, and the Supabase Deno Edge Function runtime.
 *
 * Formatting contract (UI display, cards, summaries, exports, share text):
 * - Always uses comma (`,`) thousands separators for 4+ digit amounts (`>= 1000`).
 * - Always uses dot (`.`) as the decimal separator with fixed fraction digits.
 * - Deterministic across Android (Hermes), iOS, Web, and Node — never affected by OS locale.
 *
 * IMPORTANT: NEVER pass formatted strings to payment providers (Revolut, Wise,
 * PayPal, Satispay, SEPA/EPC QR, Stripe), deep links, or numeric form inputs.
 * Payment services must always use raw unformatted dot-decimal strings
 * (`toDecimalUnits` / `formatRawDecimal`) or integer minor units (`toMinorUnits`).
 */

export const ZERO_DECIMAL_CURRENCIES = new Set<string>(['JPY', 'KRW', 'VND', 'CLP', 'ISK']);

export const THREE_DECIMAL_CURRENCIES = new Set<string>(['BHD', 'KWD', 'OMR', 'JOD', 'TND']);

export const SUPPORTED_ISO_CURRENCIES = new Set<string>([
  'EUR',
  'TRY',
  'USD',
  'GBP',
  'CHF',
  'PLN',
  'CAD',
  'AUD',
  'JPY',
  'SEK',
  'NOK',
  'DKK',
  'KRW',
  'BHD',
  'KWD',
  'OMR',
  'JOD',
  'TND',
]);

/**
 * Explicit safe bound for integer minor-unit arithmetic (safely below
 * Number.MAX_SAFE_INTEGER = 9_007_199_254_740_991 so addition/multiplication
 * checks remain exact without overflow).
 */
export const MAX_SAFE_MINOR_UNITS = 9_000_000_000_000;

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
  KRW: '₩',
  VND: '₫',
  CLP: 'CLP$',
  ISK: 'ISK ',
  BHD: 'BHD ',
  KWD: 'KWD ',
  OMR: 'OMR ',
  JOD: 'JOD ',
  TND: 'TND ',
};

const SYMBOL_TO_ISO_CODE: Record<string, string> = {
  '€': 'EUR',
  '$': 'USD',
  '£': 'GBP',
  '₺': 'TRY',
  '¥': 'JPY',
  '₩': 'KRW',
  '₫': 'VND',
  'CA$': 'CAD',
  'A$': 'AUD',
  'ZŁ': 'PLN',
};

function resolveIsoCodeCandidate(currencyOrSymbol?: string | null): string | null {
  if (typeof currencyOrSymbol !== 'string') return null;
  const trimmed = currencyOrSymbol.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (SUPPORTED_ISO_CURRENCIES.has(upper)) return upper;
  if (SYMBOL_TO_ISO_CODE[upper]) return SYMBOL_TO_ISO_CODE[upper];
  if (SYMBOL_TO_ISO_CODE[trimmed]) return SYMBOL_TO_ISO_CODE[trimmed];
  return null;
}

/**
 * Returns true if `code` is an explicitly supported 3-letter ISO 4217 currency code.
 */
export function isSupportedCurrencyCode(code?: string | null): boolean {
  if (typeof code !== 'string') return false;
  const upper = code.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) && SUPPORTED_ISO_CURRENCIES.has(upper);
}

/**
 * Single precision source for all supported currencies.
 * - Zero-decimal (`0`): JPY, KRW, VND, CLP, ISK
 * - Three-decimal (`3`): BHD, KWD, OMR, JOD, TND
 * - Two-decimal (`2`): EUR, TRY, USD, GBP, CHF, PLN, CAD, AUD, SEK, NOK, DKK
 */
export function getCurrencyDecimals(currency?: string | null): 0 | 2 | 3 {
  const iso = resolveIsoCodeCandidate(currency);
  if (iso && ZERO_DECIMAL_CURRENCIES.has(iso)) return 0;
  if (iso && THREE_DECIMAL_CURRENCIES.has(iso)) return 3;
  return 2;
}

/**
 * Returns the integer minor-unit scale factor (1, 100, or 1000) for a currency.
 */
export function getCurrencyScale(currency?: string | null): 1 | 100 | 1000 {
  const decimals = getCurrencyDecimals(currency);
  if (decimals === 0) return 1;
  if (decimals === 3) return 1000;
  return 100;
}

/**
 * Returns true when `minor` is a finite safe integer within explicit bounds.
 */
export function isSafeMinorUnitInteger(minor: number): boolean {
  return (
    typeof minor === 'number' &&
    Number.isSafeInteger(minor) &&
    Math.abs(minor) <= MAX_SAFE_MINOR_UNITS
  );
}

/**
 * Round a decimal factor times an integer ratio, halfway away from zero.
 * Use the decimal representation including its exponent so FX rates keep all
 * supplied digits and binary floating point never decides a half-unit tie.
 */
export function roundDecimalRatio(factor: number, numerator: number, denominator = 1): number {
  if (!Number.isFinite(factor) || !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new RangeError('Invalid decimal ratio.');
  }
  const [mantissa, exponent = '0'] = Math.abs(factor).toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const power = Number(exponent) - fraction.length;
  const product = BigInt(whole + fraction) * BigInt(Math.abs(numerator)) * 10n ** BigInt(Math.max(power, 0));
  const divisor = BigInt(denominator) * 10n ** BigInt(Math.max(-power, 0));
  const result = Number((product + divisor / 2n) / divisor);
  if (!isSafeMinorUnitInteger(result)) throw new RangeError('Amount exceeds safe minor-unit bounds.');
  return result && (factor < 0) !== (numerator < 0) ? -result : result;
}

/**
 * Converts a major-unit monetary value into exact integer minor units for
 * `currency` using deterministic half-away-from-zero rounding.
 * Clamps invalid/non-finite inputs to 0; throws RangeError if out of safe bounds.
 */
export function toScaledMinorUnits(
  amount: number | null | undefined,
  currency?: string | null
): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 0;
  if (Math.abs(amount) < 1e-12) return 0;
  const scale = getCurrencyScale(currency);
  const absScaled = Math.abs(amount) * scale;
  if (!Number.isFinite(absScaled) || absScaled > MAX_SAFE_MINOR_UNITS + 0.5) {
    throw new RangeError(`Amount out of safe minor-unit bounds for ${currency || 'EUR'}.`);
  }
  const roundedAbs = Number.isInteger(absScaled) ? absScaled : roundDecimalRatio(Math.abs(amount), scale);
  if (!isSafeMinorUnitInteger(roundedAbs)) {
    throw new RangeError(`Amount out of safe minor-unit bounds for ${currency || 'EUR'}.`);
  }
  const signed = amount < 0 ? -roundedAbs : roundedAbs;
  return signed === 0 ? 0 : signed;
}

/**
 * Converts integer minor units back into major units rounded strictly to the
 * currency's native decimal exponent (preventing binary float artifacts).
 */
export function fromScaledMinorUnits(
  minor: number,
  currency?: string | null
): number {
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return 0;
  const safeMinor = Math.round(minor);
  if (!isSafeMinorUnitInteger(safeMinor)) {
    throw new RangeError(`Minor unit value out of safe bounds for ${currency || 'EUR'}.`);
  }
  if (safeMinor === 0) return 0;
  const decimals = getCurrencyDecimals(currency);
  const scale = getCurrencyScale(currency);
  const value = Number((safeMinor / scale).toFixed(decimals));
  return value === 0 ? 0 : value;
}

/**
 * Rounds a major-unit monetary amount to the currency's native minor-unit scale.
 */
export function roundToCurrency(
  amount: number | null | undefined,
  currency?: string | null
): number {
  return fromScaledMinorUnits(toScaledMinorUnits(amount, currency), currency);
}

function normalizeSupportedCurrency(currency?: string | null): string | null {
  if (typeof currency !== 'string') return null;
  const clean = currency.trim().toUpperCase();
  return isSupportedCurrencyCode(clean) ? clean : null;
}

export function validateExactMinorUnits(amount: number, currency?: string | null): {
  currency: string;
  minor: number;
  decimals: 0 | 2 | 3;
} | null {
  const cleanCurrency = normalizeSupportedCurrency(currency);
  if (!cleanCurrency) return null;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null;
  const decimals = getCurrencyDecimals(cleanCurrency);
  const scale = getCurrencyScale(cleanCurrency);
  const scaled = amount * scale;
  if (!Number.isFinite(scaled) || scaled > MAX_SAFE_MINOR_UNITS) return null;
  const minor = Math.round(scaled);
  if (minor <= 0 || !isSafeMinorUnitInteger(minor)) return null;
  if (Number((minor / scale).toFixed(decimals)) !== amount) return null;
  return { currency: cleanCurrency, minor, decimals };
}

/** Never round a different payable amount into a checkout instruction. */
export function isExactPaymentAmount(amount: number, currency: string): boolean {
  return validateExactMinorUnits(amount, currency) !== null;
}

/**
 * Full-string monetary input parser with explicit grouping & precision checks.
 * Supports unambiguous European (`1.234,56`, `78,80`, `1.234.567`) and US/plain
 * (`1,234.56`, `78.80`, `80000`, `1,234,567`) strings.
 *
 * Rejects:
 * - empty, negative, scientific notation, trailing junk (`12abc`)
 * - mixed malformed grouping (`1.2,34`, `1,2.34`)
 * - single-separator 3-decimal ambiguity (`80.000` or `80,000` on 2-decimal currencies)
 * - fractional digits exceeding the currency's native exponent (e.g. `10.5` in `JPY`)
 * - zero (unless `options.allowZero === true`)
 * - values exceeding `MAX_SAFE_MINOR_UNITS`
 */
export function parseMonetaryInput(
  raw: string,
  options?: { currency?: string; allowZero?: boolean }
): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[\s\u00A0\u202F]+/g, '');
  if (!cleaned) return null;
  if (/[^0-9.,]/.test(cleaned)) return null;

  const currency = options?.currency || 'EUR';
  const decimals = getCurrencyDecimals(currency);
  const scale = getCurrencyScale(currency);
  const allowZero = Boolean(options?.allowZero);

  const dots = (cleaned.match(/\./g) || []).length;
  const commas = (cleaned.match(/,/g) || []).length;

  let intDigits = '';
  let fracDigits = '';

  if (dots > 0 && commas > 0) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    const decimalSep = lastComma > lastDot ? ',' : '.';
    const groupSep = decimalSep === ',' ? '.' : ',';
    const parts = cleaned.split(decimalSep);
    if (parts.length !== 2) return null;
    const [rawInt, rawFrac] = parts;
    if (!rawInt || !rawFrac) return null;
    if (rawInt.includes(decimalSep) || rawFrac.includes(groupSep)) return null;
    const groupRegex = groupSep === '.' ? /^\d{1,3}(?:\.\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
    if (!groupRegex.test(rawInt)) return null;
    if (!/^\d+$/.test(rawFrac)) return null;
    intDigits = rawInt.replace(groupSep === '.' ? /\./g : /,/g, '');
    fracDigits = rawFrac;
  } else if (dots > 1 || commas > 1) {
    // Multiple occurrences of the same separator can only be thousands grouping.
    const sep = dots > 1 ? '.' : ',';
    const groupRegex = sep === '.' ? /^\d{1,3}(?:\.\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
    if (!groupRegex.test(cleaned)) return null;
    intDigits = cleaned.replace(sep === '.' ? /\./g : /,/g, '');
    fracDigits = '';
  } else if (dots === 1 || commas === 1) {
    const sep = dots === 1 ? '.' : ',';
    const parts = cleaned.split(sep);
    if (parts.length !== 2) return null;
    const [rawInt, rawFrac] = parts;
    if (!rawFrac) return null;
    if (!rawInt) {
      // Leading decimal like ".50" or ",50"
      if (decimals === 0) return null;
      intDigits = '0';
      fracDigits = rawFrac;
    } else if (decimals === 0) {
      // On zero-decimal currencies, only valid thousands grouping (e.g. "1,000" or "1.000") is allowed.
      const groupRegex = /^\d{1,3}$/;
      if (groupRegex.test(rawInt) && rawFrac.length === 3 && rawInt !== '0') {
        intDigits = `${rawInt}${rawFrac}`;
        fracDigits = '';
      } else {
        return null;
      }
    } else if (rawFrac.length === 3 && decimals === 2) {
      // Single separator with exactly 3 trailing digits on a 2-decimal currency is ambiguous ("1.234" vs "1234").
      return null;
    } else {
      intDigits = rawInt;
      fracDigits = rawFrac;
    }
  } else {
    intDigits = cleaned;
    fracDigits = '';
  }

  if (!/^\d+$/.test(intDigits) || (fracDigits && !/^\d+$/.test(fracDigits))) return null;
  if (fracDigits.length > decimals) return null;

  const normalizedInt = intDigits.replace(/^0+(?=\d)/, '') || '0';
  const paddedFrac = fracDigits.padEnd(decimals, '0');
  const minorBig = BigInt(normalizedInt) * BigInt(scale) + BigInt(paddedFrac || '0');
  if (minorBig > BigInt(MAX_SAFE_MINOR_UNITS)) return null;
  if (!allowZero && minorBig <= 0n) return null;

  const minor = Number(minorBig);
  if (!isSafeMinorUnitInteger(minor)) return null;
  return fromScaledMinorUnits(minor, currency);
}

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
 * Defaults to at least 2 fraction digits (3 for BHD/KWD/OMR/JOD/TND) so
 * existing display expectations (including `¥1,234.00`) stay consistent; pass
 * `{ decimals: getCurrencyDecimals(code) }` when exact native exponent display
 * is desired.
 */
export function formatCurrency(
  amount: number | null | undefined,
  currencyOrSymbol = 'EUR',
  options?: { decimals?: number }
): string {
  const nativeDecimals = getCurrencyDecimals(currencyOrSymbol);
  const decimals = options?.decimals ?? Math.max(2, nativeDecimals);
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
