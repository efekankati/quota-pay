import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  normalizePaypalUsername,
  normalizeRevolutTag,
  normalizeWiseTag,
} from '../auth/AuthService';
import { generateQrMatrix } from '../../utils/qrCodeGenerator';
import {
  formatRawDecimal,
  getCurrencyDecimals,
  getCurrencyScale,
  isSafeMinorUnitInteger,
  isSupportedCurrencyCode,
  MAX_SAFE_MINOR_UNITS,
} from '../../utils/formatCurrency';
import { organizerIban } from './SepaPayoutService';

export interface SepaEpcQrParams {
  beneficiaryName: string;
  iban: string;
  amount: number;
  currency: string;
  reference?: string;
}

/**
 * Computes the UTF-8 byte length of a string without requiring Node Buffer.
 */
function getUtf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c < 0xd800 || c >= 0xe000) bytes += 3;
    else {
      i++;
      bytes += 4;
    }
  }
  return bytes;
}

/**
 * Truncates a string so its UTF-8 byte length does not exceed `maxBytes`.
 */
function truncateToUtf8Bytes(str: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  let result = '';
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = ch.charCodeAt(0);
    let charBytes = 1;
    if (code >= 0xd800 && code < 0xe000 && i + 1 < str.length) {
      charBytes = 4;
      const pair = str.slice(i, i + 2);
      if (bytes + charBytes > maxBytes) break;
      result += pair;
      bytes += charBytes;
      i++;
      continue;
    } else if (code >= 0x800) {
      charBytes = 3;
    } else if (code >= 0x80) {
      charBytes = 2;
    }
    if (bytes + charBytes > maxBytes) break;
    result += ch;
    bytes += charBytes;
  }
  return result;
}

function normalizeSupportedCurrency(currency?: string | null): string | null {
  if (typeof currency !== 'string') return null;
  const clean = currency.trim().toUpperCase();
  return isSupportedCurrencyCode(clean) ? clean : null;
}

function validateExactMinorUnits(amount: number, currency?: string | null): {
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
  if (Math.abs(scaled - minor) > 1e-6) return null;
  if (Number((minor / scale).toFixed(decimals)) !== amount) return null;
  return { currency: cleanCurrency, minor, decimals };
}

/**
 * Formats an amount in exact integer minor units for APIs like Revolut.me:
 * - Zero-decimal currencies (JPY, KRW, ...): integer string (e.g. "2790")
 * - Two-decimal currencies (EUR, USD, GBP, CHF, TRY, ...): e.g. 27.9 -> "2790"
 * - Three-decimal currencies (BHD, KWD, OMR, JOD, TND): e.g. 1.234 -> "1234"
 * Throws RangeError on invalid, non-finite, non-positive, sub-minor, out-of-bounds,
 * or unsupported currency inputs.
 */
export function toMinorUnits(amount: number, currency = 'EUR'): string {
  const validated = validateExactMinorUnits(amount, currency);
  if (!validated) {
    throw new RangeError(
      `Invalid payment amount (${String(amount)}) or unsupported currency (${String(currency)}).`
    );
  }
  return String(validated.minor);
}

/**
 * Formats an amount in exact raw dot-decimal units (never locale commas):
 * - Zero-decimal currencies: integer string (e.g. "1234")
 * - Two-decimal currencies: e.g. 27.9 -> "27.90"
 * - Three-decimal currencies: e.g. 1.234 -> "1.234"
 * Throws RangeError on invalid, non-finite, non-positive, sub-minor, out-of-bounds,
 * or unsupported currency inputs.
 */
export function toDecimalUnits(amount: number, currency = 'EUR'): string {
  const validated = validateExactMinorUnits(amount, currency);
  if (!validated) {
    throw new RangeError(
      `Invalid payment amount (${String(amount)}) or unsupported currency (${String(currency)}).`
    );
  }
  return formatRawDecimal(validated.minor / getCurrencyScale(validated.currency), validated.decimals);
}

/** Never round a different payable amount into a checkout instruction. */
export function isExactPaymentAmount(amount: number, currency: string): boolean {
  return validateExactMinorUnits(amount, currency) !== null;
}

/** Copy and EPC both use the same validated, unformatted transfer fields. */
export function sepaInstructions(params: SepaEpcQrParams) {
  const iban = organizerIban(params.iban);
  const beneficiaryName = params.beneficiaryName?.replace(/[\r\n]+/g, ' ').trim();
  if (
    params.currency !== 'EUR' || !isExactPaymentAmount(params.amount, params.currency) ||
    !iban || !beneficiaryName || beneficiaryName.length > 70
  ) return null;
  const decimal = toDecimalUnits(params.amount, params.currency);
  return {
    ...params,
    iban,
    beneficiaryName,
    decimal,
    clipboard: `${beneficiaryName}\n${iban}\n${params.currency} ${decimal}`,
  };
}

/**
 * Zero-fee Peer-to-Peer payment link & SEPA EPC069-12 QR builder for QuotaPay.
 */
export class P2PPaymentService {
  /**
   * Builds a PayPal.Me URL that pre-fills exact decimal amount and currency.
   */
  public static buildPayPalMeUrl(
    username: string,
    amount: number,
    currency = 'EUR'
  ): string | null {
    const cleanUsername = normalizePaypalUsername(username)?.replace(/\s+/g, '');
    if (!cleanUsername) return null;
    const validated = validateExactMinorUnits(amount, currency);
    if (!validated) return null;
    const decimalAmount = formatRawDecimal(
      validated.minor / getCurrencyScale(validated.currency),
      validated.decimals
    );
    return `https://paypal.me/${encodeURIComponent(cleanUsername)}/${decimalAmount}${validated.currency}`;
  }

  /**
   * Builds a Revolut.me URL with minor-unit amount (e.g. 27.90 -> 2790), currency, and note.
   */
  public static buildRevolutMeUrl(
    tag: string,
    amount: number,
    note = 'Quota Bill',
    currency = 'EUR'
  ): string | null {
    const cleanTag = normalizeRevolutTag(tag);
    if (!cleanTag) return null;
    const validated = validateExactMinorUnits(amount, currency);
    if (!validated) return null;
    const cleanNote = (note || 'Quota Bill').trim();
    const minorAmount = String(validated.minor);
    return `https://revolut.me/${encodeURIComponent(cleanTag)}?amount=${minorAmount}&currency=${validated.currency}&note=${encodeURIComponent(cleanNote)}`;
  }

  /**
   * Builds a Wise Pay URL:
   * - Full `https://wise.com/pay/business/...` open links get decimal-unit query params appended.
   * - Personal Wisetags open `https://wise.com/pay/me/${cleanWiseTag}` with no unsupported query params.
   */
  public static buildWiseUrl(
    wiseTagOrLink: string,
    amount: number,
    note = 'Quota Bill',
    currency = 'EUR'
  ): { url: string; isFullOpenLink: boolean } | null {
    const normalized = normalizeWiseTag(wiseTagOrLink);
    if (!normalized) return null;

    const validated = validateExactMinorUnits(amount, currency);
    if (!validated) return null;
    const cleanCurrency = validated.currency;
    const cleanNote = (note || 'Quota Bill').trim();
    const decimalAmount = formatRawDecimal(
      validated.minor / getCurrencyScale(cleanCurrency),
      validated.decimals
    );

    if (/^https?:\/\/(www\.)?wise\.com\/pay\//i.test(normalized)) {
      // Replace any amount embedded in a saved business link. Appending would
      // leave two amounts, or put the new one behind a fragment.
      const link = new URL(normalized);
      link.searchParams.set('amount', decimalAmount);
      link.searchParams.set('currency', cleanCurrency);
      link.searchParams.set('description', cleanNote);
      return { url: link.toString(), isFullOpenLink: true };
    }

    return {
      url: `https://wise.com/pay/me/${encodeURIComponent(normalized)}`,
      isFullOpenLink: false,
    };
  }

  /**
   * Generates an official SEPA EPC069-12 v3.1 (Version 002) QR payload string.
   * LF-separated (`\n`), no trailing newline, max 331 bytes, Error Correction Level M.
   * Line 8 strictly uses `EUR{toDecimalUnits(amount, 'EUR')}`.
   */
  public static buildSepaEpcQrPayload(params: SepaEpcQrParams): string | null {
    const transfer = sepaInstructions(params);
    if (!transfer) return null;
    const rawRef = (params.reference || 'Quota Bill')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 140);

    const headerLines = [
      'BCD',
      '002',
      '1',
      'SCT',
      '',
      transfer.beneficiaryName,
      transfer.iban,
      `${transfer.currency}${transfer.decimal}`,
      '',
      '',
    ];

    const prefix = `${headerLines.join('\n')}\n`;
    const remainingBytes = Math.max(0, 331 - getUtf8ByteLength(prefix));
    const boundedRef = truncateToUtf8Bytes(rawRef, remainingBytes);

    return `${prefix}${boundedRef}`;
  }

  /**
   * Generates a 2D boolean QR matrix at Error Correction Level M for a SEPA EPC069-12 payload.
   */
  public static buildSepaEpcQrMatrix(params: SepaEpcQrParams): boolean[][] {
    const payload = this.buildSepaEpcQrPayload(params);
    return payload ? generateQrMatrix(payload, 'M') : [];
  }

  /**
   * Opens PayPal.Me in the browser / native app.
   */
  public static async openPayPal(
    username: string,
    amount: number,
    currency = 'EUR'
  ): Promise<boolean> {
    const url = this.buildPayPalMeUrl(username, amount, currency);
    if (!url) return false;
    await Linking.openURL(url);
    return true;
  }

  /**
   * Copies the decimal amount to clipboard as a mobile universal-link fallback,
   * then opens Revolut.me with minor-unit query param.
   */
  public static async openRevolut(
    tag: string,
    amount: number,
    note: string,
    onAmountCopied?: () => void,
    currency = 'EUR',
    signal?: AbortSignal
  ): Promise<boolean> {
    const validated = validateExactMinorUnits(amount, currency);
    if (!validated) return false;
    const cleanCurrency = validated.currency;
    const url = this.buildRevolutMeUrl(tag, amount, note, cleanCurrency);
    if (!url || signal?.aborted) return false;
    try {
      const copied = await Clipboard.setStringAsync(toDecimalUnits(amount, cleanCurrency));
      if (copied && !signal?.aborted) onAmountCopied?.();
    } catch {
      // Ignore clipboard failures on restricted contexts
    }
    if (signal?.aborted) return false;
    await Linking.openURL(url);
    return true;
  }

  /**
   * Opens Wise Pay; copies decimal amount to clipboard when using a personal `/pay/me/` tag.
   */
  public static async openWise(
    wiseTagOrLink: string,
    amount: number,
    note: string,
    onAmountCopied?: () => void,
    currency = 'EUR',
    signal?: AbortSignal
  ): Promise<boolean> {
    const validated = validateExactMinorUnits(amount, currency);
    if (!validated) return false;
    const cleanCurrency = validated.currency;
    const built = this.buildWiseUrl(wiseTagOrLink, amount, note, cleanCurrency);
    if (!built || signal?.aborted) return false;
    if (!built.isFullOpenLink) {
      const decimalAmount = toDecimalUnits(amount, cleanCurrency);
      try {
        // A personal link has no amount. Never invite pasting a previous payment.
        const copied = await Clipboard.setStringAsync(decimalAmount);
        if (!copied || signal?.aborted) return false;
        onAmountCopied?.();
      } catch {
        return false;
      }
    }
    if (signal?.aborted) return false;
    await Linking.openURL(built.url);
    return true;
  }
}
