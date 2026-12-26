import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { BillDiscount, LineItem, ReceiptCategory } from '../../types/bill';
import { ENV } from '../../config/env';
import {
  fromScaledMinorUnits,
  getCurrencyDecimals,
  getCurrencySymbol,
  roundToCurrency,
  toScaledMinorUnits,
} from '../../utils/formatCurrency';
import { detectCurrencyFromText, normalizeCurrencyCode } from '../../utils/currencyDetection';
import {
  detectReceiptCategory,
  isDiscountLineCandidate,
  normalizeReceiptItemsAndDiscounts,
} from '../../utils/receiptEngine';

export interface GeminiParsedItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  isCoperto: boolean;
  vatRate?: number;
}

export interface GeminiReceiptResult {
  restaurantName: string;
  receiptCategory?: ReceiptCategory;
  currency: string;
  items: GeminiParsedItem[];
  billDiscounts?: BillDiscount[];
  discountTotal?: number;
  copertoTotal: number;
  subtotal: number;
  vatAmount: number;
  total: number;
}

export interface LastAiParseTelemetry {
  proxyBaseUrl: string;
  endpoint: string;
  modelUsed: string;
  responseTimeMs: number;
  parsedItemCount: number;
  nonCopertoItemCount: number;
  copertoTotal: number;
  total: number;
  restaurantName: string;
  receiptCategory?: ReceiptCategory;
  currency: string;
  usage: Record<string, any> | null;
  timestamp: string;
}

export class GeminiReceiptService {
  private static fastestProxyBaseUrl: string | null = null;
  private static dynamicOrchestratorUrls: string[] = [];
  private static lastDynamicRefreshAt: number = 0;
  public static lastParseTelemetry: LastAiParseTelemetry | null = null;

  /**
   * Fetches active Cloud/Edge URLs published to Supabase `orchestrator_endpoints`
   * after Terraform applies, so APKs discover new Spot IPs dynamically without rebuilding.
   */
  public static async refreshDynamicEndpointsFromSupabase(): Promise<string[]> {
    const now = Date.now();
    if (now - this.lastDynamicRefreshAt < 30000 && this.dynamicOrchestratorUrls.length > 0) {
      return this.dynamicOrchestratorUrls;
    }

    const supabaseUrl = ENV.SUPABASE_URL?.trim();
    const supabaseKey = ENV.SUPABASE_ANON_KEY?.trim();
    if (!supabaseUrl || !supabaseKey) {
      return this.dynamicOrchestratorUrls;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);

    try {
      const endpoint = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/orchestrator_endpoints?id=eq.active&select=edge_url,cloud_url`;
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
          const row = rows[0] || {};
          const discovered: string[] = [];
          for (const candidate of [row.edge_url, row.cloud_url]) {
            if (typeof candidate === 'string' && candidate.trim().startsWith('http')) {
              discovered.push(candidate.trim().replace(/\/+$/, ''));
            }
          }
          if (discovered.length > 0) {
            this.dynamicOrchestratorUrls = Array.from(new Set(discovered));
            this.lastDynamicRefreshAt = now;
          }
        }
      }
    } catch {
      clearTimeout(timer);
    }

    return this.dynamicOrchestratorUrls;
  }

  /**
   * Resolves candidate backend proxy URLs for `/api/ai/*` endpoints.
   * Never includes `localhost` on physical mobile devices (where `localhost` is the phone itself).
   */
  public static getProxyCandidateBaseUrls(): string[] {
    const isHttpsWeb =
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      window.location?.protocol === 'https:' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1';

    const candidates: string[] = [];

    if (this.fastestProxyBaseUrl) {
      candidates.push(this.fastestProxyBaseUrl);
    }

    for (const url of this.dynamicOrchestratorUrls) {
      candidates.push(url);
    }

    const configuredProxyUrl = ENV.AI_PROXY_URL?.trim().replace(/\/+$/, '') || '';
    if (configuredProxyUrl.startsWith('https://')) {
      candidates.push(configuredProxyUrl);
    }

    // Dynamically detect Metro host LAN IP if connected over Wi-Fi
    try {
      const hostUri: string | undefined =
        Constants.expoConfig?.hostUri ||
        (Constants as any).manifest2?.extra?.expoClient?.hostUri ||
        (Constants as any).manifest?.debuggerHost;
      if (hostUri && typeof hostUri === 'string') {
        const hostPart = hostUri.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
        if (
          hostPart &&
          hostPart !== 'localhost' &&
          hostPart !== '127.0.0.1' &&
          !hostPart.endsWith('.exp.direct') &&
          !hostPart.endsWith('.ngrok-free.app') &&
          !hostPart.endsWith('.ngrok.io')
        ) {
          candidates.push(`http://${hostPart}:3000`);
        }
      }
    } catch {}

    if (ENV.LOCAL_DEV_IP) {
      candidates.push(`http://${ENV.LOCAL_DEV_IP}:3000`);
    }

    // Proxmox Edge Container candidate
    candidates.push('http://192.168.178.128:3000');
    candidates.push('http://192.168.178.128');

    if (configuredProxyUrl.length > 0) {
      candidates.push(configuredProxyUrl);
    }

    // AWS Milan Spot fallback
    candidates.push('http://15.160.125.0:3000');

    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
      candidates.push(window.location.origin.replace(/\/+$/, ''));
      if (window.location.port === '8081' || window.location.port === '19006') {
        candidates.push(`http://${window.location.hostname || 'localhost'}:3000`);
      }
      candidates.push('http://localhost:3000');
    }

    if (typeof __DEV__ !== 'undefined' && __DEV__ && Platform.OS === 'android') {
      candidates.push('http://127.0.0.1:3000');
      candidates.push('http://10.0.2.2:3000');
    }

    const uniqueCandidates = Array.from(new Set(candidates));
    return isHttpsWeb
      ? uniqueCandidates.filter((u) => u.startsWith('https://'))
      : uniqueCandidates;
  }

  /**
   * Races a tiny 1200ms `/api/health` ping across candidate proxy servers in parallel
   * so receipt parsing immediately uses the lowest-latency live server without waiting
   * on sequential connection timeouts.
   */
  public static async resolveOrderedProxyUrls(): Promise<string[]> {
    await this.refreshDynamicEndpointsFromSupabase();
    const candidates = this.getProxyCandidateBaseUrls();
    if (candidates.length <= 1) return candidates;

    try {
      const checks = candidates.map(async (baseUrl) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1200);
        try {
          const res = await fetch(`${baseUrl}/api/health`, {
            method: 'GET',
            signal: controller.signal,
          });
          clearTimeout(timer);
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && contentType.includes('application/json')) return baseUrl;
          throw new Error('Unhealthy');
        } catch (e) {
          clearTimeout(timer);
          throw e;
        }
      });

      const winner = await Promise.any(checks);
      if (winner) {
        this.fastestProxyBaseUrl = winner;
        return [winner, ...candidates.filter((u) => u !== winner)];
      }
    } catch {
      // Fallback to default candidate order
    }

    return candidates;
  }

  public static getApiKey(): string {
    return 'SERVER_MANAGED_PROXY';
  }

  public static hasApiKey(): boolean {
    return true;
  }

  /**
   * Parses a receipt image via the fastest healthy backend proxy (`POST /api/ai/parse-receipt`),
   * recording real-time token usage into the Supabase `ai_token_ledger`.
   */
  public static async parseReceipt(
    base64Data: string,
    mimeType: string = 'image/jpeg'
  ): Promise<GeminiReceiptResult> {
    let cleanBase64 = base64Data;
    let detectedMime = mimeType || 'image/jpeg';

    const dataUriMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (dataUriMatch) {
      detectedMime = dataUriMatch[1];
      cleanBase64 = dataUriMatch[2];
    } else {
      cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
    }

    const baseUrls = await this.resolveOrderedProxyUrls();
    let lastError: Error | null = null;

    for (const baseUrl of baseUrls) {
      const endpoint = `${baseUrl}/api/ai/parse-receipt`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 28000);
      const reqStart = Date.now();
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            base64Data: cleanBase64,
            mimeType: detectedMime,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (response.status === 429) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload?.error || 'AI Quota Paused by Administrator');
        }

        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          const errMessage =
            payload?.error || `HTTP ${response.status} from AI proxy (${endpoint})`;
          throw new Error(errMessage);
        }

        const data = await response.json();
        const rawParsed = (data?.result || data) as GeminiReceiptResult;

        if (!rawParsed || !Array.isArray(rawParsed.items) || rawParsed.items.length === 0) {
          throw new Error('Nessuna voce rilevata nello scontrino.');
        }

        const parsed = this.normalizeReceiptResult(rawParsed);

        this.fastestProxyBaseUrl = baseUrl;
        const telemetry: LastAiParseTelemetry = {
          proxyBaseUrl: baseUrl,
          endpoint,
          modelUsed: String(data?.modelUsed || 'unknown'),
          responseTimeMs: Date.now() - reqStart,
          parsedItemCount: parsed.items.length,
          nonCopertoItemCount: parsed.items.filter((it) => !it.isCoperto).length,
          copertoTotal: parsed.copertoTotal,
          total: parsed.total,
          restaurantName: parsed.restaurantName,
          receiptCategory: parsed.receiptCategory,
          currency: parsed.currency,
          usage: data?.usage || null,
          timestamp: new Date().toISOString(),
        };
        this.lastParseTelemetry = telemetry;
        (globalThis as any).__QUOTA_LAST_AI_PARSE__ = telemetry;
        return parsed;
      } catch (err: any) {
        clearTimeout(timeoutId);
        lastError = err;
        const msg = String(err?.message || err);
        if (msg.includes('AI Quota Paused by Administrator')) {
          throw new Error('AI Quota Paused by Administrator');
        }
      }
    }

    throw (
      lastError ||
      new Error('Impossibile contattare il server proxy Gemini AI (/api/ai/parse-receipt).')
    );
  }

  /**
   * Deterministic, idempotent post-parse normalizer ensuring:
   * 1. Accurate universal `receiptCategory` classification
   * 2. Zero false-positive coperto classification (e.g. supermarket bread)
   * 3. Two-tier discount normalization (Tier A item-linked promos merged into items;
   *    Tier B loyalty/group discounts moved to `billDiscounts` so no negative/discount
   *    items ever appear as claimable BillItems).
   */
  public static normalizeReceiptResult(raw: GeminiReceiptResult): GeminiReceiptResult {
    const rawItems = Array.isArray(raw.items) ? raw.items : [];
    const hintText = [
      raw.restaurantName,
      ...rawItems.map((it) => it?.name || ''),
    ]
      .filter(Boolean)
      .join(' ');
    const normalizedCurrency =
      normalizeCurrencyCode(raw.currency) || detectCurrencyFromText(hintText);

    const positiveNames = rawItems
      .filter(
        (it) =>
          it &&
          Number(it.totalPrice) > 0 &&
          !isDiscountLineCandidate(it.name, Number(it.totalPrice))
      )
      .map((it) => it.name || '');

    const receiptCategory = detectReceiptCategory({
      merchantName: raw.restaurantName,
      itemNames: positiveNames.length > 0 ? positiveNames : rawItems.map((it) => it?.name || ''),
      hintCategory: raw.receiptCategory,
    });

    const discountNormalized = normalizeReceiptItemsAndDiscounts({
      items: rawItems.map((it) => ({
        name: it.name,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        totalPrice: it.totalPrice,
        originalUnitPrice: it.originalUnitPrice,
        originalPrice: it.originalPrice,
        discountAmount: it.discountAmount,
        discountLabel: it.discountLabel,
        vatRate: it.vatRate,
        isCoperto: it.isCoperto,
      })),
      existingBillDiscounts: raw.billDiscounts,
      receiptCategory,
      currency: normalizedCurrency,
    });

    const normalizedItems: GeminiParsedItem[] = discountNormalized.items.map((it) => ({
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      totalPrice: it.totalPrice,
      ...(it.originalUnitPrice !== undefined ? { originalUnitPrice: it.originalUnitPrice } : {}),
      ...(it.originalPrice !== undefined ? { originalPrice: it.originalPrice } : {}),
      ...(it.discountAmount !== undefined ? { discountAmount: it.discountAmount } : {}),
      ...(it.discountLabel ? { discountLabel: it.discountLabel } : {}),
      isCoperto: it.isCoperto,
      vatRate: it.vatRate,
    }));

    const itemsNetMinor = normalizedItems.reduce(
      (sum, it) => sum + toScaledMinorUnits(it.totalPrice || 0, normalizedCurrency),
      0
    );
    const explicitDiscountMinor = toScaledMinorUnits(
      discountNormalized.discountTotal,
      normalizedCurrency
    );
    const computedNetMinor = Math.max(0, itemsNetMinor - explicitDiscountMinor);
    const rawTotal = Number(raw.total);
    const effectiveTotalMinor =
      Number.isFinite(rawTotal) && rawTotal > 0
        ? toScaledMinorUnits(rawTotal, normalizedCurrency)
        : computedNetMinor;

    // F04: Preserve authoritative printed total when items exceed net receipt total
    // by recording the signed balancing receipt discount exactly once.
    const nextBillDiscounts = [...discountNormalized.billDiscounts];
    let finalDiscountMinor = explicitDiscountMinor;
    if (effectiveTotalMinor > 0 && computedNetMinor > effectiveTotalMinor) {
      const gapMinor = computedNetMinor - effectiveTotalMinor;
      nextBillDiscounts.push({
        id: `disc_reconcile_${nextBillDiscounts.length + 1}`,
        label: 'Receipt Discount',
        amount: fromScaledMinorUnits(gapMinor, normalizedCurrency),
      });
      finalDiscountMinor += gapMinor;
    }

    return {
      ...raw,
      receiptCategory,
      currency: normalizedCurrency,
      items: normalizedItems,
      billDiscounts: nextBillDiscounts,
      discountTotal: fromScaledMinorUnits(finalDiscountMinor, normalizedCurrency),
      copertoTotal: discountNormalized.copertoTotal,
      total: fromScaledMinorUnits(effectiveTotalMinor, normalizedCurrency),
    };
  }

  /**
   * Converts Gemini parsed items into strongly typed Quota LineItem[]
   */
  public static toLineItems(rawParsed: GeminiReceiptResult): LineItem[] {
    const parsed = this.normalizeReceiptResult(rawParsed);
    const normalizedCur = normalizeCurrencyCode(parsed.currency) || 'EUR';
    const symbol = getCurrencySymbol(normalizedCur);
    const decimals = getCurrencyDecimals(normalizedCur);
    return parsed.items.map((item, idx) => ({
      id: `item_${Date.now()}_${idx}`,
      name: item.name,
      rawText: `${item.quantity > 1 ? `${item.quantity}x ` : ''}${item.name} ${symbol}${roundToCurrency(item.totalPrice, normalizedCur).toFixed(decimals)}`,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      ...(item.originalUnitPrice !== undefined ? { originalUnitPrice: item.originalUnitPrice } : {}),
      ...(item.originalPrice !== undefined ? { originalPrice: item.originalPrice } : {}),
      ...(item.discountAmount !== undefined ? { discountAmount: item.discountAmount } : {}),
      ...(item.discountLabel ? { discountLabel: item.discountLabel } : {}),
      vatRate: item.vatRate || 10,
      isCoperto: item.isCoperto,
      assignedParticipantIds: [],
    }));
  }
}
