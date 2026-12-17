import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  normalizePaypalUsername,
  normalizeRevolutTag,
  normalizeWiseTag,
} from '../auth/AuthService';
import { generateQrMatrix } from '../../utils/qrCodeGenerator';

export interface SepaEpcQrParams {
  beneficiaryName: string;
  iban: string;
  amount: number;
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

const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'HUF', 'TWD', 'KRW']);

function normalizeCurrency(currency = 'EUR'): string {
  const clean = (currency || 'EUR').trim().toUpperCase();
  return clean.length === 3 ? clean : 'EUR';
}

function getCurrencySymbol(currency: string): string {
  switch (currency) {
    case 'EUR':
      return '€';
    case 'USD':
      return '$';
    case 'GBP':
      return '£';
    case 'TRY':
      return '₺';
    default:
      return `${currency} `;
  }
}

/**
 * Formats an amount in minor units (cents) for APIs like Revolut.me:
 * - Zero-decimal currencies (JPY, HUF, TWD, KRW): integer string (e.g. "2790")
 * - Standard 2-decimal currencies (EUR, USD, GBP, CHF): Math.round(amount * 100) (e.g. 27.9 -> "2790")
 */
export function toMinorUnits(amount: number, currency = 'EUR'): string {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0.01;
  const cleanCurrency = normalizeCurrency(currency);
  if (ZERO_DECIMAL_CURRENCIES.has(cleanCurrency)) {
    return String(Math.max(1, Math.round(safeAmount)));
  }
  return String(Math.max(1, Math.round(safeAmount * 100)));
}

/**
 * Formats an amount in decimal units using '.' separator (never locale commas):
 * - Zero-decimal currencies: integer string
 * - Standard 2-decimal currencies: amount.toFixed(2) (e.g. 27.9 -> "27.90")
 */
export function toDecimalUnits(amount: number, currency = 'EUR'): string {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0.01;
  const cleanCurrency = normalizeCurrency(currency);
  if (ZERO_DECIMAL_CURRENCIES.has(cleanCurrency)) {
    return String(Math.max(1, Math.round(safeAmount)));
  }
  return Math.max(0.01, safeAmount).toFixed(2);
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
    const cleanCurrency = normalizeCurrency(currency);
    const decimalAmount = toDecimalUnits(amount, cleanCurrency);
    return `https://paypal.me/${encodeURIComponent(cleanUsername)}/${decimalAmount}${cleanCurrency}`;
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
    const cleanCurrency = normalizeCurrency(currency);
    const cleanNote = (note || 'Quota Bill').trim();
    const minorAmount = toMinorUnits(amount, cleanCurrency);
    return `https://revolut.me/${encodeURIComponent(cleanTag)}?amount=${minorAmount}&currency=${cleanCurrency}&note=${encodeURIComponent(cleanNote)}`;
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

    const cleanCurrency = normalizeCurrency(currency);
    const cleanNote = (note || 'Quota Bill').trim();
    const decimalAmount = toDecimalUnits(amount, cleanCurrency);

    if (/^https?:\/\/(www\.)?wise\.com\/pay\//i.test(normalized)) {
      const separator = normalized.includes('?') ? '&' : '?';
      return {
        url: `${normalized}${separator}amount=${decimalAmount}&currency=${cleanCurrency}&description=${encodeURIComponent(cleanNote)}`,
        isFullOpenLink: true,
      };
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
  public static buildSepaEpcQrPayload(params: SepaEpcQrParams): string {
    const cleanIban = (params.iban || '').replace(/\s+/g, '').toUpperCase();
    const safeAmount = toDecimalUnits(params.amount || 0.01, 'EUR');
    const cleanName = (params.beneficiaryName || 'Organizer')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 70);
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
      cleanName,
      cleanIban,
      `EUR${safeAmount}`,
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
    return generateQrMatrix(payload, 'M');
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
    onAmountCopied?: (message: string) => void,
    currency = 'EUR'
  ): Promise<boolean> {
    const cleanCurrency = normalizeCurrency(currency);
    const url = this.buildRevolutMeUrl(tag, amount, note, cleanCurrency);
    if (!url) return false;
    try {
      await Clipboard.setStringAsync(toDecimalUnits(amount, cleanCurrency));
      onAmountCopied?.('Amount copied in case Revolut asks for it');
    } catch {
      // Ignore clipboard failures on restricted contexts
    }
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
    onAmountCopied?: (message: string) => void,
    currency = 'EUR'
  ): Promise<boolean> {
    const cleanCurrency = normalizeCurrency(currency);
    const built = this.buildWiseUrl(wiseTagOrLink, amount, note, cleanCurrency);
    if (!built) return false;
    if (!built.isFullOpenLink) {
      const decimalAmount = toDecimalUnits(amount, cleanCurrency);
      const symbol = getCurrencySymbol(cleanCurrency);
      try {
        await Clipboard.setStringAsync(decimalAmount);
        onAmountCopied?.(`${symbol}${decimalAmount} copied — paste it in Wise`);
      } catch {
        // Ignore clipboard failures
      }
    }
    await Linking.openURL(built.url);
    return true;
  }
}
