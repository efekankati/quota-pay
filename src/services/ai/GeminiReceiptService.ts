import { resolvePromotions, multiOffer, markLoyalty } from '../../utils/receiptPromotions';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { BillDiscount, LineItem, LineItemMeasurement, ReceiptCategory, VatBreakdownEntry } from '../../types/bill';
import { ENV } from '../../config/env';
import {
  SUPPORTED_ISO_CURRENCIES,
  getCurrencyDecimals,
  getCurrencySymbol,
  roundToCurrency,
} from '../../utils/formatCurrency';
import { detectCurrencyFromText, normalizeCurrencyCode } from '../../utils/currencyDetection';
import {
  detectReceiptCategory,
  isDiscountLineCandidate,
  isUnreliableMerchantName,
  normalizeMeasurementUnit,
  normalizeReceiptDateIso,
  normalizeReceiptItemsAndDiscounts,
  parseMeasurementNumber,
} from '../../utils/receiptEngine';

import { checkRow, informational, Issue, reconcile, Reconciliation, roundingLine, summary, tax, validMoney } from '../../utils/receiptReconciliation';
import {
  ScanPipelineError,
  delayWithAbort,
  throwIfAborted,
} from '../../utils/scanLifecycle';

export const MAX_CLIENT_RECEIPT_BASE64_BYTES = 9_500_000;

export interface ParseReceiptOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  maxTransientRetries?: number;
  onStageChange?: (
    stage: 'uploading' | 'analyzing' | 'reconciling',
    meta?: { attempt?: number; retrying?: boolean }
  ) => void;
}

export interface GeminiParsedItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  promotionGroup?: string;
  measurement?: LineItemMeasurement;
  weightText?: string;
  isCoperto: boolean;
  vatRate?: number | null;
}

export interface GeminiReceiptResult {
  reconciliation?: Reconciliation;
  additionalTax?: number;
  rounding?: number;
  incomplete?: boolean;
  taxPrinted?: boolean;
  printedTotalPresent?: boolean;
  restaurantName: string;
  receiptDate?: string;
  receiptCategory?: ReceiptCategory;
  currency: string;
  items: GeminiParsedItem[];
  billDiscounts?: BillDiscount[];
  discountTotal?: number;
  copertoTotal: number;
  subtotal: number;
  vatAmount: number;
  vatBreakdown?: VatBreakdownEntry[];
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
  public static async refreshDynamicEndpointsFromSupabase(signal?: AbortSignal): Promise<string[]> {
    throwIfAborted(signal);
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
    let externallyAborted = false;
    const onExternalAbort = () => {
      externallyAborted = true;
      try {
        controller.abort();
      } catch {}
    };
    if (signal) {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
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
      if (externallyAborted || signal?.aborted) {
        throw new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false });
      }
    } finally {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort);
      }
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
        const hostPart = hostUri
          .replace(/^https?:\/\//, '')
          .split('/')[0]
          .split(':')[0];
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
    return isHttpsWeb ? uniqueCandidates.filter((u) => u.startsWith('https://')) : uniqueCandidates;
  }

  /**
   * Races a tiny 1200ms `/api/health` ping across candidate proxy servers in parallel
   * so receipt parsing immediately uses the lowest-latency live server without waiting
   * on sequential connection timeouts.
   */
  public static async resolveOrderedProxyUrls(signal?: AbortSignal): Promise<string[]> {
    throwIfAborted(signal);
    await this.refreshDynamicEndpointsFromSupabase(signal);
    throwIfAborted(signal);
    const candidates = this.getProxyCandidateBaseUrls();
    if (candidates.length <= 1) return candidates;

    try {
      const checks = candidates.map(async (baseUrl) => {
        throwIfAborted(signal);
        const controller = new AbortController();
        const onExternalAbort = () => {
          try {
            controller.abort();
          } catch {}
        };
        if (signal) {
          signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const timer = setTimeout(() => controller.abort(), 1200);
        try {
          const res = await fetch(`${baseUrl}/api/health`, {
            method: 'GET',
            signal: controller.signal,
          });
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && contentType.includes('application/json')) return baseUrl;
          throw new Error('Unhealthy');
        } finally {
          clearTimeout(timer);
          if (signal) {
            signal.removeEventListener('abort', onExternalAbort);
          }
        }
      });

      const winner = await Promise.any(checks);
      throwIfAborted(signal);
      if (winner) {
        this.fastestProxyBaseUrl = winner;
        return [winner, ...candidates.filter((u) => u !== winner)];
      }
    } catch {
      throwIfAborted(signal);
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
   * with full AbortSignal cancellation, client-side payload guards, proxy failover, and
   * bounded transient retry.
   */
  public static async parseReceipt(
    base64Data: string,
    mimeType: string = 'image/jpeg',
    options?: ParseReceiptOptions
  ): Promise<GeminiReceiptResult> {
    const signal = options?.signal;
    const timeoutMs = options?.timeoutMs ?? 28000;
    const maxTransientRetries = Math.max(0, options?.maxTransientRetries ?? 1);
    throwIfAborted(signal);

    let cleanBase64 = base64Data || '';
    let detectedMime = mimeType || 'image/jpeg';

    const dataUriMatch = cleanBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (dataUriMatch) {
      detectedMime = dataUriMatch[1];
      cleanBase64 = dataUriMatch[2];
    } else {
      cleanBase64 = cleanBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
    }

    if (!cleanBase64) {
      throw new ScanPipelineError('invalid_image', 'Missing receipt image data.', {
        retryable: false,
      });
    }
    if (cleanBase64.length > MAX_CLIENT_RECEIPT_BASE64_BYTES) {
      throw new ScanPipelineError(
        'payload_too_large',
        'Receipt image payload exceeds the maximum supported size.',
        { retryable: false, statusCode: 413 }
      );
    }

    options?.onStageChange?.('uploading', { attempt: 1, retrying: false });
    const baseUrls = await this.resolveOrderedProxyUrls(signal);
    throwIfAborted(signal);

    let lastError: ScanPipelineError | null = null;

    for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
      throwIfAborted(signal);
      let hadRetryableFailure = false;

      for (const baseUrl of baseUrls) {
        throwIfAborted(signal);
        const endpoint = `${baseUrl}/api/ai/parse-receipt`;
        const controller = new AbortController();
        let timedOut = false;
        let externallyAborted = false;
        const onExternalAbort = () => {
          externallyAborted = true;
          try {
            controller.abort();
          } catch {}
        };
        if (signal) {
          if (signal.aborted) {
            throw new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false });
          }
          signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const timeoutId = setTimeout(() => {
          timedOut = true;
          try {
            controller.abort();
          } catch {}
        }, timeoutMs);
        const reqStart = Date.now();

        try {
          options?.onStageChange?.('analyzing', {
            attempt: attempt + 1,
            retrying: attempt > 0,
          });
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

          if (externallyAborted || signal?.aborted) {
            throw new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false });
          }

          if (response.status === 429) {
            const payload = await response.json().catch(() => ({}));
            throw new ScanPipelineError(
              'quota_paused',
              payload?.error || 'AI Quota Paused by Administrator',
              { retryable: false, statusCode: 429 }
            );
          }

          if (response.status === 413) {
            const payload = await response.json().catch(() => ({}));
            throw new ScanPipelineError(
              'payload_too_large',
              payload?.error || 'Receipt image is too large.',
              { retryable: false, statusCode: 413 }
            );
          }

          if (response.status === 400 || response.status === 422) {
            const payload = await response.json().catch(() => ({}));
            throw new ScanPipelineError(
              'invalid_image',
              payload?.error || `HTTP ${response.status} from AI proxy (${endpoint})`,
              { retryable: false, statusCode: response.status }
            );
          }

          if (!response.ok) {
            const payload = await response.json().catch(() => null);
            const errMessage =
              payload?.error || `HTTP ${response.status} from AI proxy (${endpoint})`;
            throw new ScanPipelineError('server_error', errMessage, {
              retryable: response.status >= 500,
              statusCode: response.status,
            });
          }

          const data = await response.json();
          if (externallyAborted || signal?.aborted) {
            throw new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false });
          }

          const rawParsed = (data?.result || data) as GeminiReceiptResult;
          if (!rawParsed || !Array.isArray(rawParsed.items) || rawParsed.items.length === 0) {
            throw new ScanPipelineError(
              'no_items',
              'Nessuna voce rilevata nello scontrino.',
              { retryable: false }
            );
          }

          options?.onStageChange?.('reconciling', {
            attempt: attempt + 1,
            retrying: attempt > 0,
          });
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
          if (
            externallyAborted ||
            signal?.aborted ||
            (err instanceof ScanPipelineError && err.code === 'cancelled')
          ) {
            throw new ScanPipelineError('cancelled', 'Scan cancelled', {
              retryable: false,
              cause: err,
            });
          }
          if (err instanceof ScanPipelineError) {
            if (!err.retryable) {
              throw err;
            }
            lastError = err;
            hadRetryableFailure = true;
          } else if (timedOut) {
            lastError = new ScanPipelineError(
              'timeout',
              `AI proxy request timed out after ${timeoutMs}ms (${endpoint}).`,
              { retryable: true, cause: err }
            );
            hadRetryableFailure = true;
          } else {
            const msg = String(err?.message || err);
            if (msg.includes('AI Quota Paused by Administrator')) {
              throw new ScanPipelineError('quota_paused', 'AI Quota Paused by Administrator', {
                retryable: false,
                statusCode: 429,
                cause: err,
              });
            }
            lastError = new ScanPipelineError('network', msg, {
              retryable: true,
              cause: err,
            });
            hadRetryableFailure = true;
          }
        } finally {
          clearTimeout(timeoutId);
          if (signal) {
            signal.removeEventListener('abort', onExternalAbort);
          }
        }
      }

      if (hadRetryableFailure && attempt < maxTransientRetries) {
        await delayWithAbort(900, signal);
        continue;
      }
      break;
    }

    throw (
      lastError ||
      new ScanPipelineError(
        'network',
        'Impossibile contattare il server proxy Gemini AI (/api/ai/parse-receipt).',
        { retryable: true }
      )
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
    const issues: Issue[] = [];
    if (Array.isArray(raw?.reconciliation?.issues)) {
      for (const issue of raw.reconciliation.issues) issues.push(issue);
    }
    const rawRestaurantName = typeof raw?.restaurantName === 'string' ? raw.restaurantName.trim() : '';
    const restaurantName = isUnreliableMerchantName(rawRestaurantName) ? '' : rawRestaurantName;
    const receiptDate = normalizeReceiptDateIso(raw?.receiptDate);
    const explicit = raw?.currency === '₩' ? 'KRW' : normalizeCurrencyCode(raw?.currency);
    const currency =
      explicit && SUPPORTED_ISO_CURRENCIES.has(explicit)
        ? explicit
        : detectCurrencyFromText(restaurantName);
    if (currency !== explicit) issues.push('ambiguous_currency');
    if (
      raw?.incomplete ||
      (raw?.printedTotalPresent != null && typeof raw.printedTotalPresent !== 'boolean')
    )
      issues.push('incomplete_extraction');
    const money = (v: unknown) => validMoney(v, currency);
    const items: GeminiParsedItem[] = [];
    for (const it of Array.isArray(raw?.items) ? raw.items : []) {
      if (it?.promotionGroup != null && typeof it.promotionGroup !== 'string') issues.push('ambiguous_discount');
      if (typeof it?.name !== 'string' || !it.name.trim()) {
        issues.push('invalid_item');
        continue;
      }
      let name = it.name.trim().replace(/\s+/g, ' ');
      if (informational(name) || summary.test(name) || tax.test(name) || roundingLine.test(name))
        continue;
      if (/^PROMOZIONE\b/i.test(name) && !multiOffer(name) && it.totalPrice > 0) issues.push('ambiguous_discount');
      if (/^Conto /i.test(name) && raw?.printedTotalPresent === undefined && raw.items.length === 1)
        issues.push('incomplete_extraction');
      if (
        [it.discountAmount, it.originalPrice, it.originalUnitPrice].some(
          (v) => v != null && (!money(v) || v < 0)
        ) ||
        (it.discountLabel != null && typeof it.discountLabel !== 'string')
      ) {
        issues.push('ambiguous_discount');
        continue;
      }
      if (!isDiscountLineCandidate(name, it.totalPrice)) {
        const prefix = name.match(/^(\d+)\s*[x×]\s+/i);
        if (prefix && Number(prefix[1]) !== it.quantity) issues.push('ambiguous_quantity');
        name = name
          .replace(/^(\d+)\s*[x×]\s+/i, (prefix, n) => (Number(n) === it.quantity ? '' : prefix))
          .replace(/\s+(?:IVA|VAT|KDV)\s*\d+%$/i, '');
      }
      let normalizedMeasurement: LineItemMeasurement | undefined;
      if (it.measurement && typeof it.measurement === 'object') {
        const unit = normalizeMeasurementUnit(it.measurement.unit);
        const value = Number(it.measurement.value);
        const mUnitPrice = Number(it.measurement.unitPrice);
        if (unit && Number.isFinite(value) && value > 0 && value <= 100000 && money(mUnitPrice) && mUnitPrice >= 0) {
          normalizedMeasurement = {
            value,
            unit,
            unitPrice: mUnitPrice,
            ...(typeof it.measurement.rawUnit === 'string' && it.measurement.rawUnit.trim()
              ? { rawUnit: it.measurement.rawUnit.trim() }
              : {}),
            ...(typeof it.measurement.precision === 'number' && Number.isInteger(it.measurement.precision)
              ? { precision: Math.min(4, Math.max(0, it.measurement.precision)) }
              : {}),
          };
        }
      } else if (typeof it.weightText === 'string') {
        const wm = it.weightText.match(
          /(\d+(?:[.,]\d+)?)\s*(LT|LTR|L[Iİ]TRE(?:S|LER)?|LITERS?|LITRI|KG|KGS|GR?|ML|CL|MT|METRE|METER|CM|KWH|GAL|LBS?|OZ|L|M)\s*[x×*]\s*([\d.,]+)/i
        );
        if (wm) {
          const parsedQty = parseMeasurementNumber(wm[1]);
          const unit = normalizeMeasurementUnit(wm[2]);
          const parsedUnit = Number(wm[3].replace(',', '.'));
          if (parsedQty && unit && Number.isFinite(parsedUnit) && money(parsedUnit) && parsedUnit >= 0) {
            normalizedMeasurement = {
              value: parsedQty.value,
              unit,
              unitPrice: parsedUnit,
              rawUnit: wm[2].toUpperCase(),
              precision: parsedQty.precision,
            };
          }
        }
      }
      const checked = checkRow(
        {
          ...it,
          name,
          ...(normalizedMeasurement
            ? { measurement: normalizedMeasurement, quantity: 1, unitPrice: it.totalPrice }
            : {}),
          rawLine: typeof it.weightText === 'string' ? it.weightText : undefined,
        },
        currency,
        issues
      );
      if (checked) items.push({ ...checked, isCoperto: it.isCoperto === true });
    }
    const receiptCategory = detectReceiptCategory({
      merchantName: restaurantName,
      itemNames: items.filter((i) => !isDiscountLineCandidate(i.name, i.totalPrice)).map((i) => i.name),
      hintCategory: typeof raw?.receiptCategory === 'string' ? raw.receiptCategory : undefined,
    });
    if (raw?.billDiscounts != null && !Array.isArray(raw.billDiscounts))
      issues.push('ambiguous_discount');
    const discounts = (Array.isArray(raw?.billDiscounts) ? raw.billDiscounts : []).filter((d) => {
      if (
        !d ||
        (d.id != null && typeof d.id !== 'string') ||
        typeof d.label !== 'string' ||
        !d.label.trim() ||
        !money(d.amount) ||
        d.amount <= 0 ||
        /^disc_reconcile_/.test(String(d.id)) ||
        d.label === 'Receipt Discount' ||
        /refund|rimborso|reso\b/i.test(d.label)
      ) {
        issues.push('ambiguous_discount');
        return false;
      }
      return true;
    });
    const offers = resolvePromotions(items, currency);
    const normalized = normalizeReceiptItemsAndDiscounts({
      items: offers.items,
      existingBillDiscounts: discounts.filter(d=>!(/^SCONTO$/i.test(d.label.trim()) &&
        discounts.some(detail=>/^SCONTO (?:GRUPPO|TOTALE)$/i.test(detail.label.trim()) && detail.amount===d.amount))),
      receiptCategory,
      currency,
    });
    if (offers.unresolved.length) issues.push('ambiguous_discount');
    for (const d of normalized.billDiscounts) {
      if (multiOffer(d.label)) issues.push('ambiguous_discount');
      markLoyalty(d);
      if (
        normalized.items.some(
          (i) => i.discountAmount === d.amount && i.discountLabel?.trim() === d.label.trim()
        )
      ) {
        issues.push('ambiguous_discount');
      }
    }
    if (raw?.discountTotal != null && raw.discountTotal !== normalized.discountTotal)
      issues.push('ambiguous_discount');
    if (
      raw?.copertoTotal != null &&
      receiptCategory === 'restaurant' &&
      raw.copertoTotal !== normalized.copertoTotal
    )
      issues.push('ambiguous_charge');
    if (raw?.subtotal != null && (!money(raw.subtotal) || raw.subtotal < 0))
      issues.push('invalid_amount');
    const optional = (value: number | undefined) => {
      if (value == null) return 0;
      if (money(value)) return value;
      issues.push('invalid_amount');
      return 0;
    };
    const vat = raw?.taxPrinted === false || raw?.vatAmount == null ? null : optional(raw.vatAmount);
    const additionalTax = optional(raw?.additionalTax);
    const rounding = optional(raw?.rounding);
    if (
      rounding < 0 ||
      (rounding + additionalTax > 0 && !normalized.items.some((i) => !i.isCoperto && i.totalPrice > 0))
    )
      issues.push('ambiguous_charge'); // Existing proportional fee pool is nonnegative.
    const reconciliation = reconcile(
      normalized,
      currency,
      issues,
      raw?.printedTotalPresent === false ? null : raw?.total,
      vat,
      additionalTax,
      rounding
    );
    if (offers.unresolved.length) reconciliation.unresolvedPromotions = offers.unresolved;
    else if (raw?.reconciliation?.unresolvedPromotions) reconciliation.unresolvedPromotions=raw.reconciliation.unresolvedPromotions;
    const vatBreakdown = Array.isArray(raw?.vatBreakdown)
      ? raw.vatBreakdown
          .filter(
            (e) =>
              e &&
              typeof e.rate === 'number' &&
              Number.isFinite(e.rate) &&
              e.rate >= 0 &&
              e.rate <= 100 &&
              money(e.taxAmount) &&
              e.taxAmount >= 0
          )
          .map((e) => ({
            rate: e.rate,
            taxAmount: e.taxAmount,
            ...(e.netAmount != null && money(e.netAmount) ? { netAmount: e.netAmount } : {}),
            ...(e.grossAmount != null && money(e.grossAmount) ? { grossAmount: e.grossAmount } : {}),
            ...(typeof e.inclusive === 'boolean' ? { inclusive: e.inclusive } : {}),
          }))
      : undefined;
    return {
      restaurantName,
      ...(receiptDate ? { receiptDate } : {}),
      currency,
      receiptCategory,
      printedTotalPresent: reconciliation.printedTotal === null ? false : raw?.printedTotalPresent,
      taxPrinted: vat !== null || additionalTax > 0,
      items: normalized.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        totalPrice: i.totalPrice,
        weightText: i.rawLine.includes(' × ') ? i.rawLine : undefined,
        originalUnitPrice: i.originalUnitPrice,
        originalPrice: i.originalPrice,
        discountAmount: i.discountAmount,
        discountLabel: i.discountLabel,
        promotionGroup: i.promotionGroup,
        ...(i.measurement ? { measurement: { ...i.measurement } } : {}),
        isCoperto: i.isCoperto,
        vatRate: i.vatRate,
      })),
      billDiscounts: normalized.billDiscounts,
      discountTotal: normalized.discountTotal,
      copertoTotal: normalized.copertoTotal,
      subtotal: optional(raw?.subtotal),
      vatAmount: vat ?? 0,
      ...(vatBreakdown && vatBreakdown.length > 0 ? { vatBreakdown } : {}),
      total: reconciliation.printedTotal ?? 0,
      additionalTax,
      rounding,
      reconciliation,
    };
  }

  /**
   * Converts Gemini parsed items into strongly typed Quota LineItem[]
   */
  public static toLineItems(rawParsed: GeminiReceiptResult): LineItem[] {
    const parsed = this.normalizeReceiptResult(rawParsed);
    if (parsed.reconciliation?.issues.length || rawParsed.reconciliation?.issues.length)
      throw new Error('Receipt requires review');
    const normalizedCur = normalizeCurrencyCode(parsed.currency) || 'EUR';
    const symbol = getCurrencySymbol(normalizedCur);
    const decimals = getCurrencyDecimals(normalizedCur);
    return parsed.items.map((item, idx) => ({
      id: `item_${Date.now()}_${idx}`,
      name: item.name,
      rawText:
        item.weightText ??
        `${item.quantity > 1 ? `${item.quantity}x ` : ''}${item.name} ${symbol}${roundToCurrency(item.totalPrice, normalizedCur).toFixed(decimals)}`,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      ...(item.originalUnitPrice !== undefined ? { originalUnitPrice: item.originalUnitPrice } : {}),
      ...(item.originalPrice !== undefined ? { originalPrice: item.originalPrice } : {}),
      ...(item.discountAmount !== undefined ? { discountAmount: item.discountAmount } : {}),
      ...(item.discountLabel ? { discountLabel: item.discountLabel } : {}),
      promotionGroup: item.promotionGroup,
      ...(item.measurement ? { measurement: { ...item.measurement } } : {}),
      vatRate: item.vatRate,
      isCoperto: item.isCoperto,
      assignedParticipantIds: [],
    }));
  }
}
