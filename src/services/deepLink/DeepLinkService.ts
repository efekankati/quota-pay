import { roundToCurrency } from '../../utils/formatCurrency';
import { remoteReceiptUrl } from '../../utils/receiptUrl';
import { Platform, NativeModules } from 'react-native';
import Constants from 'expo-constants';
import { ENV } from '../../config/env';
import { BillDiscount, BillSession, Participant, LineItem } from '../../types/bill';
import { SupportedLanguage } from '../../i18n/translations';
import { billPayout, organizerPayoutFields } from '../payment/organizerPayout';
import { normalizeReceiptCategory } from '../../utils/receiptEngine';
import {
  calculateParticipantShare,
  getEffectiveBillDiscountTotal,
} from '../../utils/settlementIntegrity';

/**
 * Universal Links, Web Sharing & App Links Service for Quota.
 * Allows diners and friends to view and settle bills instantly in the browser or mobile app.
 * Encodes bill snapshots so links are self-contained and immediately loadable on any browser.
 */
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(str: string): string {
  try {
    const utf8Bytes: number[] = [];
    for (let i = 0; i < str.length; i++) {
      let charCode = str.charCodeAt(i);
      if (charCode < 0x80) {
        utf8Bytes.push(charCode);
      } else if (charCode < 0x800) {
        utf8Bytes.push(0xc0 | (charCode >> 6), 0x80 | (charCode & 0x3f));
      } else if (charCode < 0xd800 || charCode >= 0xe000) {
        utf8Bytes.push(
          0xe0 | (charCode >> 12),
          0x80 | ((charCode >> 6) & 0x3f),
          0x80 | (charCode & 0x3f)
        );
      } else {
        i++;
        charCode = 0x10000 + (((charCode & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
        utf8Bytes.push(
          0xf0 | (charCode >> 18),
          0x80 | ((charCode >> 12) & 0x3f),
          0x80 | ((charCode >> 6) & 0x3f),
          0x80 | (charCode & 0x3f)
        );
      }
    }

    let result = '';
    let i = 0;
    while (i < utf8Bytes.length) {
      const b1 = utf8Bytes[i++];
      const b2 = i < utf8Bytes.length ? utf8Bytes[i++] : NaN;
      const b3 = i < utf8Bytes.length ? utf8Bytes[i++] : NaN;

      result += BASE64_CHARS[b1 >> 2];
      result += BASE64_CHARS[((b1 & 3) << 4) | (isNaN(b2) ? 0 : b2 >> 4)];
      if (!isNaN(b2)) {
        result += BASE64_CHARS[((b2 & 15) << 2) | (isNaN(b3) ? 0 : b3 >> 6)];
      }
      if (!isNaN(b3)) {
        result += BASE64_CHARS[b3 & 63];
      }
    }
    return result;
  } catch {
    return encodeURIComponent(str);
  }
}

export function fromBase64Url(str: string): string {
  try {
    const chars = BASE64_CHARS;
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;

    for (let i = 0; i < str.length; i++) {
      const val = chars.indexOf(str.charAt(i));
      if (val === -1) continue;
      buffer = (buffer << 6) | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
      }
    }

    let result = '';
    let i = 0;
    while (i < bytes.length) {
      const b1 = bytes[i++];
      if (b1 < 0x80) {
        result += String.fromCharCode(b1);
      } else if (b1 > 0xbf && b1 < 0xe0) {
        const b2 = bytes[i++];
        result += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
      } else if (b1 > 0xdf && b1 < 0xf0) {
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        result += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
      } else {
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        const b4 = bytes[i++];
        const cp =
          (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) -
          0x10000;
        result += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return result;
  } catch {
    return str;
  }
}

export class DeepLinkService {
  private static pendingDeepLinkUrl: string | null = null;
  private static initialUrlConsumed = false;
  private static lastHandledUrl: string | null = null;
  private static lastHandledAt = 0;

  public static setPendingDeepLink(url: string | null): void {
    DeepLinkService.pendingDeepLinkUrl = url;
  }

  public static getPendingDeepLink(): string | null {
    return DeepLinkService.pendingDeepLinkUrl;
  }

  public static clearPendingDeepLink(): void {
    DeepLinkService.pendingDeepLinkUrl = null;
    DeepLinkService.initialUrlConsumed = true;
  }

  public static isInitialUrlConsumed(): boolean {
    return DeepLinkService.initialUrlConsumed;
  }

  public static shouldHandleIncomingUrl(url: string, isInitial = false): boolean {
    if (!url) return false;
    if (isInitial && DeepLinkService.initialUrlConsumed) {
      return false;
    }
    if (
      DeepLinkService.lastHandledUrl === url &&
      Date.now() - DeepLinkService.lastHandledAt < 1500
    ) {
      return false;
    }
    return true;
  }

  public static markUrlHandled(url: string, isInitial = false): void {
    DeepLinkService.pendingDeepLinkUrl = null;
    DeepLinkService.lastHandledUrl = url;
    DeepLinkService.lastHandledAt = Date.now();
    // A foreground event can beat the asynchronous getInitialURL result.
    DeepLinkService.initialUrlConsumed = true;
  }

  /**
   * Compresses essential bill session fields into an ultra-compact Base64URL string.
   * Strips local device paths and redundant fields for lightweight sharing.
   */
  public static encodeBillData(bill: BillSession): string {
    try {
      const image = remoteReceiptUrl(bill.receiptImageUrl);

      const payout = organizerPayoutFields(billPayout(bill));
      const billDiscountTotal = getEffectiveBillDiscountTotal(bill);
      const compact = {
        v: 2,
        id: bill.id.replace(/^bill_/, ''),
        r: bill.restaurantName,
        ...(bill.receiptCategory ? { rc: bill.receiptCategory } : {}),
        cur: bill.currency,
        sm: bill.splitMode === 'even' ? 'e' : 'i',
        ...(bill.isManual ? { mn: 1 } : {}),
        ...(bill.organizerId && bill.organizerId !== 'user_me' ? { oid: bill.organizerId } : {}),
        mt: bill.manualTotalAmount || bill.taxSummary?.grandTotal || 0,
        cp: bill.copertoPerPerson || 0,
        tp: bill.tipPercentage || 0,
        ...(bill.tipCustomAmount && bill.tipCustomAmount > 0 ? { tc: bill.tipCustomAmount } : {}),
        ...(bill.billDiscounts && bill.billDiscounts.length > 0
          ? { bd: bill.billDiscounts.map((d) => [d.label, d.amount, d.sharing === 'equal' ? 1 : 0]) }
          : billDiscountTotal > 0
          ? { dt: billDiscountTotal }
          : {}),
        ...(image ? { img: image } : {}),
        ...(bill.currency === 'EUR' && payout.organizerIban && payout.organizerAccountHolder
          ? { ib: payout.organizerIban, bn: payout.organizerBankName, ah: payout.organizerAccountHolder }
          : {}),
        p: bill.participants.map((p) => {
          const isOrg = Boolean(p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me');
          // Compact URL snapshots are public hints and convey no payment state.
          return [p.name, isOrg ? 1 : 0, 0, 0];
        }),
        it: bill.items.map((it) => {
          const orgP = bill.participants.find(
            (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
          );
          const orgClaimed =
            (orgP ? it.claimedQuantities?.[orgP.id] : undefined) ??
            it.claimedQuantities?.[bill.organizerId || 'user_me'] ??
            it.claimedQuantities?.['user_me'] ??
            ((orgP && it.assignedParticipantIds?.includes(orgP.id)) ||
            it.assignedParticipantIds?.includes(bill.organizerId || 'user_me') ||
            it.assignedParticipantIds?.includes('user_me')
              ? 1
              : 0);
          return [
            it.name,
            it.quantity,
            it.unitPrice,
            it.isCoperto ? 1 : 0,
            orgClaimed,
            it.totalPrice,
          ];
        }),
      };

      return toBase64Url(JSON.stringify(compact));
    } catch {
      return '';
    }
  }

  /**
   * Restores a full BillSession from an encoded URL data string (supports Base64URL and legacy JSON).
   */
  public static decodeBillData(dataStr: string): BillSession | null {
    try {
      if (!dataStr) return null;
      let raw: any = null;

      // 1. Try Base64Url decoding first
      if (!dataStr.startsWith('{') && !dataStr.startsWith('%7B') && !dataStr.startsWith('%7b')) {
        try {
          const decodedStr = fromBase64Url(dataStr);
          raw = JSON.parse(decodedStr);
        } catch {}
      }

      // 2. Fallback to raw JSON or percent-encoded JSON
      if (!raw) {
        let rawJson = dataStr;
        if (rawJson.startsWith('%7B') || rawJson.startsWith('%7b')) {
          try {
            rawJson = decodeURIComponent(rawJson);
          } catch {}
        }
        try {
          raw = JSON.parse(rawJson);
        } catch {
          try {
            raw = JSON.parse(decodeURIComponent(dataStr));
          } catch {
            return null;
          }
        }
      }

      if (!raw) return null;

      // Handle v2 ultra-compact array format
      if (raw.v === 2) {
        const rawId = raw.id || raw.i || raw.billId || '';
        const fullId = rawId
          ? String(rawId).startsWith('bill_')
            ? String(rawId)
            : `bill_${rawId}`
          : `bill_${Date.now()}`;
        const organizerParticipant: Participant = {
          id: 'user_me',
          name: (raw.p && raw.p[0] && raw.p[0][0]) || 'You (Organizer)',
          isOrganizer: true,
          status: raw.p && raw.p[0] && raw.p[0][2] === 1 ? 'paid' : 'pending',
          paidAmount: (raw.p && raw.p[0] && raw.p[0][3]) || 0,
          paymentMethod: 'card',
        };

        const participants: Participant[] = [organizerParticipant];
        if (Array.isArray(raw.p)) {
          raw.p.slice(1).forEach((pArr: any, idx: number) => {
            participants.push({
              id: `part_${idx + 1}`,
              name: pArr[0] || `Guest ${idx + 1}`,
              isOrganizer: Boolean(pArr[1]),
              status: pArr[2] === 1 ? 'paid' : 'pending',
              paidAmount: pArr[3] || 0,
            });
          });
        }

        const rounded = (n: number) => roundToCurrency(n, raw.cur || 'EUR');
        let runningSubtotal = 0;
        let runningCopertoTotal = 0;
        let runningOrgSubtotal = 0;
        let orgHasClaimed = false;

        const items: LineItem[] = (raw.it || []).map((arr: any, idx: number) => {
          const name = String(arr[0]);
          const quantity = Number(arr[1]) || 1;
          const unitPrice = Number(arr[2]) || 0;
          const isCoperto = Boolean(arr[3]);
          const orgClaimed = Number(arr[4]) || 0;
          const totalPrice = rounded(Number.isFinite(arr[5]) && arr[5] >= 0 ? arr[5] : quantity * unitPrice);

          if (isCoperto) {
            runningCopertoTotal += totalPrice;
          } else {
            runningSubtotal += totalPrice;
            if (orgClaimed > 0) {
              orgHasClaimed = true;
              runningOrgSubtotal += orgClaimed * unitPrice;
            }
          }

          const assigned = orgClaimed > 0 ? ['user_me'] : [];
          const claimedMap = orgClaimed > 0 ? { user_me: orgClaimed } : {};

          return {
            id: `item_${fullId}_${idx}`,
            name,
            rawText: name,
            quantity,
            unitPrice,
            totalPrice,
            vatRate: null,
            isCoperto,
            assignedParticipantIds: assigned,
            claimedQuantities: claimedMap,
          };
        });

        const resolvedCopertoPerPerson =
          raw.cp !== undefined
            ? Number(raw.cp) || 0
            : runningCopertoTotal > 0
            ? runningCopertoTotal
            : 0;
        const computedOrgShare = Math.round(
          (runningOrgSubtotal + (orgHasClaimed && runningCopertoTotal > 0 ? resolvedCopertoPerPerson : 0)) * 100
        ) / 100;
        if ((!organizerParticipant.paidAmount || organizerParticipant.paidAmount <= 0) && computedOrgShare > 0) {
          organizerParticipant.paidAmount = computedOrgShare;
          organizerParticipant.status = 'paid';
        }

        const restoredDiscounts: BillDiscount[] = Array.isArray(raw.bd)
          ? raw.bd
              .map((arr: any, idx: number) => ({
                id: `disc_${idx + 1}`,
                label: String(arr?.[0] || 'Discount'),
                amount: Math.max(0, rounded(Number(arr?.[1] || 0))),
                ...(arr?.[2] === 1 ? { sharing: 'equal' as const } : {}),
              }))
              .filter((d: BillDiscount) => d.amount > 0)
          : [];
        const restoredDiscountTotal =
          restoredDiscounts.length > 0
            ? rounded(restoredDiscounts.reduce((s, d) => s + d.amount, 0))
            : raw.dt !== undefined
            ? Math.max(0, rounded(Number(raw.dt)))
            : 0;

        const itemsGrandTotal = Math.max(
          0,
          rounded(runningSubtotal + runningCopertoTotal - restoredDiscountTotal)
        );
        const grandTotal =
          itemsGrandTotal > 0 ? itemsGrandTotal : Number(raw.mt) || 0;
        const totalVat = 0;

        const restoredCategory = normalizeReceiptCategory(raw.rc);
        const restored: BillSession = {
          id: fullId,
          title: `${raw.r || 'Restaurant'}`,
          restaurantName: raw.r || 'Restaurant',
          ...(restoredCategory ? { receiptCategory: restoredCategory } : {}),
          createdAt: new Date().toISOString(),
          currency: typeof raw.cur === 'string' ? raw.cur : '',
          status: 'collecting',
          organizerId: raw.oid ? String(raw.oid) : 'user_me',
          isManual: raw.mn !== undefined ? Boolean(raw.mn) : undefined,
          splitMode: raw.sm === 'e' ? 'even' : 'by_item',
          manualTotalAmount: raw.mt !== undefined ? Number(raw.mt) : grandTotal,
          copertoPerPerson:
            raw.cp !== undefined
              ? raw.cp
              : runningCopertoTotal > 0
              ? runningCopertoTotal
              : 0,
          tipPercentage: raw.tp || 0,
          tipCustomAmount: raw.tc || undefined,
          receiptImageUrl: remoteReceiptUrl(raw.img),
          ...organizerPayoutFields(rawId && raw.oid && raw.oid !== 'user_me' && raw.cur === 'EUR'
            ? { iban: raw.ib, bankName: raw.bn, ibanHolderName: raw.ah }
            : {}),
          participants,
          items,
          ...(restoredDiscounts.length > 0 ? { billDiscounts: restoredDiscounts } : {}),
          ...(restoredDiscountTotal > 0 ? { discountTotal: restoredDiscountTotal } : {}),
          taxSummary: {
            subtotal: runningSubtotal > 0 ? runningSubtotal : grandTotal,
            copertoTotal: runningCopertoTotal,
            totalVat,
            grandTotal,
            serviceCharge: 0,
            discount: restoredDiscountTotal,
            taxPrinted: false,
          },
        };
        if (
          (!organizerParticipant.paidAmount || organizerParticipant.paidAmount <= 0) &&
          orgHasClaimed
        ) {
          const exactOrgDue = calculateParticipantShare(restored, organizerParticipant.id).totalDue;
          if (exactOrgDue > 0) {
            organizerParticipant.paidAmount = exactOrgDue;
            organizerParticipant.status = 'paid';
          }
        }
        return restored;
      }

      // Legacy v1 format compatibility
      if (raw.id) {
        const restored: BillSession = {
          id: raw.id,
          title: raw.t || 'Table Bill',
          restaurantName: raw.r || 'Restaurant',
          createdAt: new Date().toISOString(),
          currency: raw.c || 'EUR',
          status: raw.st || 'collecting',
          organizerId: raw.o || 'user_me',
          copertoPerPerson: raw.cp !== undefined ? raw.cp : 0,
          tipPercentage: raw.tp !== undefined ? raw.tp : 0,
          receiptImageUrl: remoteReceiptUrl(raw.img),
          participants: (raw.p || []).map((p: any) => ({
            id: p.i,
            name: p.n,
            isOrganizer: Boolean(p.o),
            status: p.s || 'pending',
            paidAmount: p.a || 0,
            paymentMethod: p.m,
          })),
          items: (raw.items || []).map((it: any) => ({
            id: it.i,
            name: it.n,
            rawText: it.n,
            quantity: it.q,
            unitPrice: it.u,
            totalPrice: it.t,
            vatRate: null,
            isCoperto: Boolean(it.c),
            assignedParticipantIds: it.p || [],
            claimedQuantities: it.cq || {},
          })),
          taxSummary: {
            subtotal: raw.tax?.s || 0,
            copertoTotal: raw.tax?.c || 0,
            totalVat: raw.tax?.v || 0,
            grandTotal: raw.tax?.g || 0,
            serviceCharge: raw.tax?.sc || 0,
            discount: raw.tax?.d || 0,
          },
        };
        return restored;
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Resolves the local Wi-Fi development origin using a proper domain hostname
   * (e.g. http://desktop-v1197o1.fritz.box:8081) so messaging apps (WhatsApp, Telegram,
   * SMS, Notes) recognize the pasted URL as a clickable hyperlink while phones on the
   * same Wi-Fi resolve it directly to the PC.
   */
  public static getLanDevOrigin(): string {
    // 1. On HTTPS web domains (e.g., https://quotapay.me, *.pages.dev, *.workers.dev),
    // guest share links must point back to the hosted web frontend rather than the API proxy origin.
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname || '';
      const protocol = window.location.protocol || 'http:';
      const isRawIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
      if (
        protocol === 'https:' &&
        hostname &&
        hostname !== 'localhost' &&
        hostname !== '127.0.0.1' &&
        !isRawIp &&
        window.location.origin
      ) {
        return window.location.origin.replace(/\/+$/, '');
      }
    }

    // 2. When a production frontend domain is configured (EXPO_PUBLIC_DEEP_LINK_DOMAIN, e.g. quotapay.me),
    // share guest links on that HTTPS web domain rather than the API proxy host (api.quotapay.me).
    const configuredDomain = (ENV.DEEP_LINK_DOMAIN || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    if (
      configuredDomain.length > 0 &&
      configuredDomain !== 'quota.eu' &&
      configuredDomain !== 'localhost' &&
      configuredDomain !== '127.0.0.1' &&
      !/^\d{1,3}(\.\d{1,3}){3}$/.test(configuredDomain)
    ) {
      return `https://${configuredDomain}`;
    }

    // 3. If a public AWS / cloud proxy server is configured (EXPO_PUBLIC_AI_PROXY_URL / EXPO_PUBLIC_API_URL),
    // route shared guest links directly to the server (using direct IPv4 or domain
    // to avoid router DNS search-domain hijacking on .sslip.io and browser HTTPS auto-upgrade on port 80).
    if (ENV.AI_PROXY_URL && ENV.AI_PROXY_URL.trim().length > 0) {
      try {
        const parsedCloud = new URL(ENV.AI_PROXY_URL.trim());
        const host = parsedCloud.hostname;
        const portSuffix = parsedCloud.port ? `:${parsedCloud.port}` : '';
        return `${parsedCloud.protocol}//${host}${portSuffix}`;
      } catch {
        // fallback below
      }
    }

    const lanDomainHost = ENV.LOCAL_DEV_HOST || 'desktop-v1197o1.fritz.box';
    const lanIp = ENV.LOCAL_DEV_IP || '192.168.178.114';
    const defaultPort = ENV.LOCAL_DEV_PORT || '8081';

    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname || '';
      const explicitPort = window.location.port || '';
      const protocol = window.location.protocol || 'http:';

      // If accessed via a real domain name (not localhost and not a raw IPv4 address), keep it
      const isRawIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
      if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1' && !isRawIp) {
        return `${protocol}//${hostname}${explicitPort ? `:${explicitPort}` : ''}`;
      }

      // Replace localhost or raw IP with the local network domain (.fritz.box) so pasted links are clickable URLs
      return `${protocol}//${lanDomainHost}:${explicitPort || defaultPort}`;
    }

    // On native mobile (Android / iOS), inspect the live Expo Metro port if available,
    // and map raw IP 192.168.178.114 to desktop-v1197o1.fritz.box so pasted links have a valid TLD (.box)
    try {
      const hostUri: string | undefined =
        Constants.expoConfig?.hostUri ||
        (Constants as any).manifest2?.extra?.expoClient?.hostUri ||
        (Constants as any).manifest?.debuggerHost;

      if (hostUri && typeof hostUri === 'string') {
        const cleanHostUri = hostUri.replace(/^https?:\/\//, '').split('/')[0];
        const [hostPart, portPart] = cleanHostUri.split(':');
        if (
          hostPart &&
          hostPart !== 'localhost' &&
          hostPart !== '127.0.0.1' &&
          !hostPart.endsWith('.exp.direct')
        ) {
          const resolvedHost =
            hostPart === lanIp || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostPart)
              ? lanDomainHost
              : hostPart;
          return `http://${resolvedHost}:${portPart || defaultPort}`;
        }
      }

      const scriptURL: string | undefined = NativeModules?.SourceCode?.scriptURL;
      if (scriptURL && typeof scriptURL === 'string') {
        const match = scriptURL.match(/^https?:\/\/([^/:]+)(?::(\d+))?/);
        if (
          match &&
          match[1] &&
          match[1] !== 'localhost' &&
          match[1] !== '127.0.0.1' &&
          !match[1].endsWith('.exp.direct')
        ) {
          const resolvedHost =
            match[1] === lanIp || /^\d{1,3}(\.\d{1,3}){3}$/.test(match[1])
              ? lanDomainHost
              : match[1];
          return `http://${resolvedHost}:${match[2] || defaultPort}`;
        }
      }
    } catch {}

    return `http://${lanDomainHost}:${defaultPort}`;
  }

  /**
   * Generates public guest link in standard format: https://quotapay.me/pay/[splitId]
   */
  public static getPublicPayUrl(splitId: string): string {
    return `https://quotapay.me/pay/${encodeURIComponent(splitId)}`;
  }

  /**
   * Generates a clean, short web link for sharing the bill session.
   * Uses the PC's local Wi-Fi IP so other phones on the Wi-Fi can access it.
   * Strips the heavy encoded payload since Supabase cloud sync provides living state.
   */
  public static getUniversalLink(
    billOrId: string | BillSession,
    participantId?: string
  ): string {
    const isObject = typeof billOrId !== 'string';
    const billId = isObject ? billOrId.id : billOrId;
    const origin = DeepLinkService.getLanDevOrigin();

    // Keep the query for older web clients, but use an Android-verified path.
    const path = participantId ? 'pay' : 'join';
    const baseUrl = `${origin}/${path}?bill=${encodeURIComponent(billId)}`;
    return participantId ? `${baseUrl}&claim=${encodeURIComponent(participantId)}` : baseUrl;
  }

  /**
   * Generates local browser development link: e.g. http://192.168.178.114:8081/join?bill={billId}
   */
  public static getBrowserDevUrl(
    billOrId: string | BillSession,
    participantId?: string
  ): string {
    return DeepLinkService.getUniversalLink(billOrId, participantId);
  }

  /**
   * Generates custom app URI scheme: quota://bill/{billId}
   */
  public static getAppSchemeUri(billId: string, claimId?: string): string {
    const scheme = ENV.STRIPE_URL_SCHEME || 'quota';
    const base = `${scheme}://bill/${encodeURIComponent(billId)}`;
    return claimId ? `${base}?claim=${encodeURIComponent(claimId)}` : base;
  }

  /**
   * Returns true if the incoming URL is an email confirmation deep link (e.g.
   * `quota://auth/confirm`, `https://quotapay.me/auth/confirm`, or `http://localhost:8081/auth/confirm`)
   * so it is never misrouted as a bill-claim deep link.
   */
  public static isAuthConfirmUrl(url: string | null | undefined): boolean {
    if (!url || typeof url !== 'string') return false;
    try {
      const normalized = url
        .replace(/^quota:\/\/+auth(\/|$)/i, 'https://quotapay.me/auth$1')
        .replace(/^quota:\/\/+/i, 'https://quotapay.me/');
      const parsed = new URL(normalized);
      const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      return cleanPath === '/auth/confirm';
    } catch {
      return /(?:^|\/)auth\/confirm(?:[?#]|$)/i.test(url);
    }
  }

  /**
   * Extracts `token_hash`, `type`, and `confirmed` parameters from an `/auth/confirm` URL.
   */
  public static parseAuthConfirmUrl(url: string | null | undefined): {
    tokenHash: string | null;
    type: string | null;
    confirmed: boolean;
  } {
    if (!url || typeof url !== 'string') {
      return { tokenHash: null, type: null, confirmed: false };
    }
    try {
      const normalized = url
        .replace(/^quota:\/\/+auth(\/|$)/i, 'https://quotapay.me/auth$1')
        .replace(/^quota:\/\/+/i, 'https://quotapay.me/');
      const parsed = new URL(normalized);
      const tokenHash =
        parsed.searchParams.get('token_hash') ||
        parsed.searchParams.get('tokenHash') ||
        null;
      const rawType = parsed.searchParams.get('type');
      const confirmed =
        parsed.searchParams.get('confirmed') === '1' ||
        parsed.searchParams.get('confirmed') === 'true';
      return {
        tokenHash: tokenHash ? tokenHash.trim() : null,
        type: rawType ? rawType.trim().toLowerCase() : 'email',
        confirmed,
      };
    } catch {
      return { tokenHash: null, type: null, confirmed: false };
    }
  }

  /**
   * Generates the custom app URI scheme to jump straight into the QuotaPay mobile app
   * from a Gmail/Outlook in-app webview after email confirmation.
   */
  public static getAuthConfirmSchemeUri(options?: {
    tokenHash?: string | null;
    type?: string | null;
    confirmed?: boolean;
  }): string {
    const scheme = ENV.STRIPE_URL_SCHEME || 'quota';
    const params = new URLSearchParams();
    if (options?.tokenHash) {
      params.set('token_hash', options.tokenHash);
      params.set('type', options.type || 'email');
    } else if (options?.confirmed) {
      params.set('confirmed', '1');
    }
    const qs = params.toString();
    return `${scheme}://auth/confirm${qs ? `?${qs}` : ''}`;
  }

  /**
   * Generates an Android `intent://` link so Chrome / Gmail webviews hand off cleanly
   * into the installed QuotaPay Android app (falling back to quotapay.me if not installed).
   */
  public static getAuthConfirmAndroidIntentUri(options?: {
    tokenHash?: string | null;
    type?: string | null;
    confirmed?: boolean;
  }): string {
    const params = new URLSearchParams();
    if (options?.tokenHash) {
      params.set('token_hash', options.tokenHash);
      params.set('type', options.type || 'email');
    } else if (options?.confirmed) {
      params.set('confirmed', '1');
    }
    const qs = params.toString();
    const fallbackUrl = encodeURIComponent(`https://quotapay.me/auth/confirm${qs ? `?${qs}` : ''}`);
    return `intent://auth/confirm${qs ? `?${qs}` : ''}#Intent;scheme=quota;package=me.quotapay.app;S.browser_fallback_url=${fallbackUrl};end`;
  }

  /**
   * Returns true if the incoming URL is an OAuth redirect callback (e.g.
   * `quota://auth/callback`, `https://quotapay.me/auth/callback`, or `http://localhost:8081/auth/callback`)
   * so it is never misrouted as a bill-claim deep link.
   */
  public static isAuthCallbackUrl(url: string | null | undefined): boolean {
    if (!url || typeof url !== 'string') return false;
    try {
      const normalized = url
        .replace(/^quota:\/\/+auth(\/|$)/i, 'https://quota.eu/auth$1')
        .replace(/^quota:\/\/+/i, 'https://quota.eu/');
      const parsed = new URL(normalized);
      const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      return cleanPath === '/auth/callback';
    } catch {
      return /(?:^|\/)auth\/callback(?:[?#]|$)/i.test(url);
    }
  }

  /**
   * Parses incoming URL from web query parameters, cold boot, or deep link.
   * Accepts standard /pay/[splitId] format as well as &d= and legacy query parameters.
   */
  public static parseBillUrl(url: string): {
    billId: string | null;
    claimId: string | null;
    isGuest: boolean;
    billData?: BillSession | null;
    lang?: SupportedLanguage | null;
  } {
    try {
      if (!url || DeepLinkService.isAuthCallbackUrl(url) || DeepLinkService.isAuthConfirmUrl(url)) {
        return { billId: null, claimId: null, isGuest: false, billData: null, lang: null };
      }

      // Handle custom scheme: quota://bill/123?claim=456, quota:///bill/123, quota://claim/123, quota://s/123, quota://join/123, quota://pay/split_123
      const cleanUrl = url
        .replace(/^quota:\/\/+pay\//i, 'https://quotapay.me/pay/')
        .replace(/^quota:\/\/+/i, 'https://quotapay.me/');
      const parsed = new URL(cleanUrl);

      const segments = parsed.pathname.split('/').slice(1);
      if (segments[segments.length - 1] === '') segments.pop();
      const [route, encodedId] = segments;
      const invalid = { billId: null, claimId: null, isGuest: false, billData: null, lang: null };
      if (segments.length > 2 || (segments.length && !['bill', 'claim', 's', 'join', 'pay'].includes(route))) {
        return invalid;
      }
      const pathId = encodedId ? decodeURIComponent(encodedId) : null;
      if (pathId && (!pathId.trim() || pathId.includes('/'))) return invalid;
      const splitIdFromPath = route === 'pay' ? pathId : null;
      const queryBill = parsed.searchParams.get('bill') ||
        parsed.searchParams.get('billId') || parsed.searchParams.get('b');
      if (route !== 'pay' && pathId && queryBill && queryBill !== pathId) return invalid;
      let billId = queryBill || (route !== 'pay' ? pathId : null);

      const claimId =
        parsed.searchParams.get('claim') ||
        parsed.searchParams.get('participant') ||
        parsed.searchParams.get('split') ||
        parsed.searchParams.get('splitId') ||
        splitIdFromPath;

      if (splitIdFromPath && claimId !== splitIdFromPath) return invalid;
      const mode = parsed.searchParams.get('mode');
      const isOrganizerExplicit = mode === 'host' || mode === 'organizer' || parsed.searchParams.get('role') === 'host';
      const isGuest = !isOrganizerExplicit && (mode === 'guest' || Boolean(claimId) || (!claimId && Boolean(billId)));

      // Check both compact &d= and legacy &data=
      const dataParam = parsed.searchParams.get('d') || parsed.searchParams.get('data');
      const snapshot = dataParam ? DeepLinkService.decodeBillData(dataParam) : null;
      // An embedded snapshot belongs to its original bill. Never relabel another
      // organizer's payment details with the ID from the address bar.
      const billData = billId && snapshot?.id !== billId ? null : snapshot;
      if (!billId && billData) billId = billData.id;

      const rawLang = parsed.searchParams.get('lang');
      const lang =
        rawLang && ['en', 'it', 'tr', 'es', 'de', 'fr'].includes(rawLang)
          ? (rawLang as SupportedLanguage)
          : null;

      return { billId, claimId, isGuest, billData, lang };
    } catch {
      return { billId: null, claimId: null, isGuest: false, billData: null, lang: null };
    }
  }

  /**
   * Persists the current browser tab's guest participant ID and screen in `sessionStorage`
   * (isolated per browser tab so multiple guest tabs on the same PC never collide, while
   * surviving page refreshes F5 without throwing the guest back to the name prompt).
   */
  public static saveGuestTabSession(
    billId: string,
    update: { participantId?: string | null; screen?: string }
  ): void {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !billId) return;
    try {
      const key = `quota_tab_guest_${billId}`;
      const existingRaw = window.sessionStorage?.getItem(key);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const next = {
        ...existing,
        ...(update.participantId !== undefined ? { participantId: update.participantId } : {}),
        ...(update.screen !== undefined ? { screen: update.screen } : {}),
        updatedAt: Date.now(),
      };
      window.sessionStorage?.setItem(key, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }

  /**
   * Reads the current browser tab's persisted guest participant ID and screen from `sessionStorage`.
   */
  public static getGuestTabSession(billId: string | null | undefined): {
    participantId: string | null;
    screen: string | null;
  } {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !billId) {
      return { participantId: null, screen: null };
    }
    try {
      const key = `quota_tab_guest_${billId}`;
      const raw = window.sessionStorage?.getItem(key);
      if (!raw) return { participantId: null, screen: null };
      const parsed = JSON.parse(raw);
      return {
        participantId: parsed.participantId || null,
        screen: parsed.screen || null,
      };
    } catch {
      return { participantId: null, screen: null };
    }
  }

  /**
   * Clears ONLY the specified bill's tab guest session entry without touching any other tab or bill.
   */
  public static clearGuestTabSession(billId: string | null | undefined): void {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !billId) return;
    try {
      window.sessionStorage?.removeItem(`quota_tab_guest_${billId}`);
    } catch {
      // ignore storage errors
    }
  }
}
