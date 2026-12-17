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

/**
 * Zero-fee Peer-to-Peer payment link & SEPA EPC069-12 QR builder for QuotaPay.
 */
export class P2PPaymentService {
  /**
   * Builds a PayPal.Me URL that pre-fills exact amount and EUR currency.
   */
  public static buildPayPalMeUrl(username: string, amount: number): string | null {
    const cleanUsername = normalizePaypalUsername(username);
    if (!cleanUsername) return null;
    const safeAmount = Math.max(0.01, amount).toFixed(2);
    return `https://paypal.me/${encodeURIComponent(cleanUsername)}/${safeAmount}EUR`;
  }

  /**
   * Builds a Revolut.me URL with pre-filled amount, EUR currency, and note.
   */
  public static buildRevolutMeUrl(tag: string, amount: number, note = 'Quota Bill'): string | null {
    const cleanTag = normalizeRevolutTag(tag);
    if (!cleanTag) return null;
    const safeAmount = Math.max(0.01, amount).toFixed(2);
    return `https://revolut.me/${encodeURIComponent(cleanTag)}?amount=${safeAmount}&currency=EUR&note=${encodeURIComponent(note)}`;
  }

  /**
   * Builds a Wise Pay URL:
   * - Full `https://wise.com/pay/...` open links (e.g. `/pay/business/...`) get query params appended.
   * - Plain Wise tags open `https://wise.com/pay/me/${cleanWiseTag}`.
   */
  public static buildWiseUrl(
    wiseTagOrLink: string,
    amount: number,
    note = 'Quota Bill'
  ): { url: string; isFullOpenLink: boolean } | null {
    const normalized = normalizeWiseTag(wiseTagOrLink);
    if (!normalized) return null;

    const safeAmount = Math.max(0.01, amount).toFixed(2);
    if (/^https?:\/\/(www\.)?wise\.com\/pay\//i.test(normalized)) {
      const separator = normalized.includes('?') ? '&' : '?';
      return {
        url: `${normalized}${separator}amount=${safeAmount}&currency=EUR&description=${encodeURIComponent(note)}`,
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
   */
  public static buildSepaEpcQrPayload(params: SepaEpcQrParams): string {
    const cleanIban = (params.iban || '').replace(/\s+/g, '').toUpperCase();
    const safeAmount = Math.max(0.01, params.amount || 0.01).toFixed(2);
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
  public static async openPayPal(username: string, amount: number): Promise<boolean> {
    const url = this.buildPayPalMeUrl(username, amount);
    if (!url) return false;
    await Linking.openURL(url);
    return true;
  }

  /**
   * Copies the exact amount to clipboard as a mobile universal-link fallback,
   * then opens Revolut.me.
   */
  public static async openRevolut(
    tag: string,
    amount: number,
    note: string,
    onAmountCopied?: (message: string) => void
  ): Promise<boolean> {
    const url = this.buildRevolutMeUrl(tag, amount, note);
    if (!url) return false;
    try {
      await Clipboard.setStringAsync(Math.max(0.01, amount).toFixed(2));
      onAmountCopied?.('Amount copied in case Revolut asks for it');
    } catch {
      // Ignore clipboard failures on restricted contexts
    }
    await Linking.openURL(url);
    return true;
  }

  /**
   * Opens Wise Pay; copies amount to clipboard when using a `/pay/me/` tag.
   */
  public static async openWise(
    wiseTagOrLink: string,
    amount: number,
    note: string,
    onAmountCopied?: (message: string) => void
  ): Promise<boolean> {
    const built = this.buildWiseUrl(wiseTagOrLink, amount, note);
    if (!built) return false;
    if (!built.isFullOpenLink) {
      try {
        await Clipboard.setStringAsync(Math.max(0.01, amount).toFixed(2));
        onAmountCopied?.('Amount copied in case Wise asks for it');
      } catch {
        // Ignore clipboard failures
      }
    }
    await Linking.openURL(built.url);
    return true;
  }
}
