import { BillDiscount, LineItemMeasurement, ReceiptCategory, VatBreakdownEntry } from '../types/bill';
import {
  SUPPORTED_ISO_CURRENCIES,
  fromScaledMinorUnits,
  roundToCurrency,
  toScaledMinorUnits,
} from './formatCurrency';
import { normalizeCurrencyCode } from './currencyDetection';
import {
  detectReceiptCategory, normalizeMeasurementUnit,
  normalizeReceiptItemsAndDiscounts,
} from './receiptEngine';
import { resolvePromotions, markLoyalty } from './receiptPromotions';
import {
  Issue,
  Reconciliation,
  checkRow,
  reconcile,
  validMoney, validTaxBands,
} from './receiptReconciliation';

export type ScanPipelineStage =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | 'analyzing'
  | 'reconciling'
  | 'needs_correction'
  | 'ready'
  | 'error';

export type ScanErrorCode =
  | 'cancelled'
  | 'timeout'
  | 'network'
  | 'quota_paused'
  | 'payload_too_large'
  | 'no_items'
  | 'invalid_image'
  | 'server_error'
  | 'reconciliation_required'
  | 'unknown';

export interface ScanPipelineErrorOptions {
  retryable?: boolean;
  statusCode?: number;
  cause?: unknown;
}

export class ScanPipelineError extends Error {
  public readonly code: ScanErrorCode;
  public readonly retryable: boolean;
  public readonly statusCode?: number;
  public readonly cause?: unknown;

  constructor(code: ScanErrorCode, message?: string, options?: ScanPipelineErrorOptions) {
    super(message || code);
    this.name = 'ScanPipelineError';
    this.code = code;
    this.retryable = options?.retryable ?? (code === 'timeout' || code === 'network' || code === 'server_error');
    this.statusCode = options?.statusCode;
    this.cause = options?.cause;
    Object.setPrototypeOf(this, ScanPipelineError.prototype);
  }
}

export function isScanCancelledError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof ScanPipelineError) return err.code === 'cancelled';
  if (typeof err === 'object') {
    const e = err as { name?: string; code?: string; message?: string };
    if (e.code === 'cancelled' || e.name === 'AbortError') return true;
  }
  return false;
}

export function classifyScanError(err: unknown): {
  code: ScanErrorCode;
  retryable: boolean;
  statusCode?: number;
} {
  if (err instanceof ScanPipelineError) {
    return { code: err.code, retryable: err.retryable, statusCode: err.statusCode };
  }
  if (isScanCancelledError(err)) {
    return { code: 'cancelled', retryable: false };
  }
  const msg = String((err as { message?: string })?.message || err || '').toLowerCase();
  if (msg.includes('ai quota paused') || msg.includes('quota paused')) {
    return { code: 'quota_paused', retryable: false, statusCode: 429 };
  }
  if (msg.includes('too large') || msg.includes('413') || msg.includes('payload_too_large')) {
    return { code: 'payload_too_large', retryable: false, statusCode: 413 };
  }
  if (msg.includes('timed out') || msg.includes('timeout')) {
    return { code: 'timeout', retryable: true };
  }
  if (msg.includes('nessuna voce') || msg.includes('no items') || msg.includes('no_items')) {
    return { code: 'no_items', retryable: false };
  }
  if (msg.includes('unsupported file') || msg.includes('invalid image') || msg.includes('failed to decode')) {
    return { code: 'invalid_image', retryable: false };
  }
  if (
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('impossibile contattare') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('offline')
  ) {
    return { code: 'network', retryable: true };
  }
  const httpMatch = msg.match(/\bhttp\s+(\d{3})\b/);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    if (status === 429) return { code: 'quota_paused', retryable: false, statusCode: 429 };
    if (status === 413) return { code: 'payload_too_large', retryable: false, statusCode: 413 };
    if (status === 400 || status === 422) return { code: 'invalid_image', retryable: false, statusCode: status };
    if (status >= 500) return { code: 'server_error', retryable: true, statusCode: status };
  }
  if (msg.includes('requires review') || msg.includes('reconciliation')) {
    return { code: 'reconciliation_required', retryable: false };
  }
  return { code: 'unknown', retryable: true };
}

export function throwIfAborted(signal?: AbortSignal, message = 'Scan cancelled'): void {
  if (signal?.aborted) {
    throw new ScanPipelineError('cancelled', message, { retryable: false });
  }
}

export function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ScanPipelineError('cancelled', 'Scan cancelled', { retryable: false }));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Fast deterministic sampled FNV-1a fingerprint for duplicate-scan protection.
 * Avoids allocating copies or scanning multi-MB base64 buffers end-to-end.
 */
export function computeImageFingerprint(
  base64: string,
  width?: number,
  height?: number
): string {
  const clean = (base64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  const len = clean.length;
  let hash = 2166136261 >>> 0;

  const mixStr = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  };

  mixStr(`${len}|${width ?? 0}|${height ?? 0}|`);

  if (len <= 2048) {
    mixStr(clean);
  } else {
    const sampleSize = 512;
    const positions = [
      0,
      Math.floor(len * 0.25),
      Math.floor(len * 0.5),
      Math.floor(len * 0.75),
      Math.max(0, len - sampleSize),
    ];
    for (const pos of positions) {
      mixStr(clean.slice(pos, pos + sampleSize));
    }
  }

  return `fp_${len.toString(36)}_${hash.toString(16).padStart(8, '0')}`;
}

export type BeginScanRunResult =
  | { started: true; runId: number; signal: AbortSignal }
  | { started: false; reason: 'in_flight' }
  | { started: false; reason: 'duplicate_recent'; existingBillId: string };

export const DEFAULT_DUPLICATE_SCAN_WINDOW_MS = 12_000;

/**
 * Single-flight scan coordinator preventing concurrent double-submissions,
 * stale async completions after cancel/unmount, and accidental rapid re-scans
 * of the exact same receipt image.
 */
export class ScanSessionCoordinator {
  private activeRunId = 0;
  private inFlight = false;
  private activeController: AbortController | null = null;
  private recentCommitted: {
    fingerprint: string;
    billId: string;
    timestamp: number;
  } | null = null;

  public isInFlight(): boolean {
    return this.inFlight;
  }

  public getActiveRunId(): number {
    return this.activeRunId;
  }

  public beginRun(opts?: {
    fingerprint?: string;
    allowDuplicate?: boolean;
    duplicateWindowMs?: number;
    nowMs?: number;
  }): BeginScanRunResult {
    if (this.inFlight) {
      return { started: false, reason: 'in_flight' };
    }

    const now = opts?.nowMs ?? Date.now();
    const dupWindow = opts?.duplicateWindowMs ?? DEFAULT_DUPLICATE_SCAN_WINDOW_MS;
    if (
      !opts?.allowDuplicate &&
      opts?.fingerprint &&
      this.recentCommitted &&
      this.recentCommitted.fingerprint === opts.fingerprint &&
      now - this.recentCommitted.timestamp < dupWindow
    ) {
      return {
        started: false,
        reason: 'duplicate_recent',
        existingBillId: this.recentCommitted.billId,
      };
    }

    this.activeRunId += 1;
    const controller = new AbortController();
    this.activeController = controller;
    this.inFlight = true;
    return {
      started: true,
      runId: this.activeRunId,
      signal: controller.signal,
    };
  }

  public isCurrent(runId: number): boolean {
    return runId === this.activeRunId && !this.activeController?.signal.aborted;
  }

  public recordCommittedBill(
    runId: number,
    fingerprint: string | undefined,
    billId: string,
    nowMs?: number
  ): void {
    if (runId !== this.activeRunId || !fingerprint || !billId) return;
    this.recentCommitted = {
      fingerprint,
      billId,
      timestamp: nowMs ?? Date.now(),
    };
  }

  public finishRun(runId: number): void {
    if (runId === this.activeRunId) {
      this.inFlight = false;
      this.activeController = null;
    }
  }

  public cancelActive(): void {
    const ctrl = this.activeController;
    this.activeRunId += 1;
    this.activeController = null;
    this.inFlight = false;
    if (ctrl && !ctrl.signal.aborted) {
      try {
        ctrl.abort();
      } catch {}
    }
  }

  public resetRecentDuplicate(): void {
    this.recentCommitted = null;
  }
}

export interface ScanCorrectionItemInput {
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

export interface ScanCorrectionReceiptInput {
  restaurantName: string;
  receiptDate?: string;
  receiptCategory?: ReceiptCategory;
  currency: string;
  items: ScanCorrectionItemInput[];
  billDiscounts?: BillDiscount[];
  discountTotal?: number;
  copertoTotal: number;
  subtotal: number;
  vatAmount: number;
  vatBreakdown?: VatBreakdownEntry[];
  total: number;
  printedTotalPresent?: boolean;
  taxPrinted?: boolean;
  additionalTax?: number;
  rounding?: number;
  incomplete?: boolean;
  reconciliation?: Reconciliation;
}

export interface ScanCorrectionDraftItem {
  draftId: string;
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

export interface ScanCorrectionDraft {
  restaurantName: string;
  receiptDate?: string;
  receiptCategory?: ReceiptCategory;
  currency: string;
  printedTotal: number | null;
  useCalculatedTotal: boolean;
  items: ScanCorrectionDraftItem[];
  billDiscounts: BillDiscount[];
  copertoTotal: number;
  vatAmount: number;
  taxPrinted: boolean;
  vatBreakdown?: VatBreakdownEntry[];
  additionalTax: number;
  rounding: number;
  sourceIssues: Issue[];
  originalPrintedTotal: number | null;
  detectedCurrency: string;
  initialBasis: string;
  initialPromotions: string;
  unresolvedPromotion: boolean;
  reviewed?: Partial<Record<Issue, string>>;
  acceptedBasis?: string;
}

const ISSUE_PRIORITY: Issue[] = [
  'ambiguous_currency',
  'missing_total',
  'unexplained_difference',
  'line_total_mismatch',
  'ambiguous_discount',
  'ambiguous_tax',
  'duplicate_candidate',
  'incomplete_extraction',
  'ambiguous_quantity',
  'ambiguous_charge',
  'negative_adjustment',
  'invalid_amount',
  'invalid_item',
];

export function describeReconciliationIssues(issues: Issue[]): Issue[] {
  if (!Array.isArray(issues) || issues.length === 0) return [];
  const unique = new Set<Issue>(issues);
  const ordered: Issue[] = [];
  for (const code of ISSUE_PRIORITY) {
    if (unique.has(code)) ordered.push(code);
  }
  for (const code of unique) {
    if (!ordered.includes(code)) ordered.push(code);
  }
  return ordered;
}

export function createCorrectionDraft(parsed: ScanCorrectionReceiptInput): ScanCorrectionDraft {
  const sourceIssues = describeReconciliationIssues(parsed.reconciliation?.issues ?? []);
  const normalizedCurrency = normalizeCurrencyCode(parsed.currency) || '';
  const hasPrintedTotal =
    parsed.printedTotalPresent !== false &&
    typeof parsed.reconciliation?.printedTotal === 'number'
      ? parsed.reconciliation.printedTotal !== null
      : parsed.printedTotalPresent !== false &&
        Number.isFinite(parsed.total) &&
        parsed.total >= 0 &&
        !sourceIssues.includes('missing_total');

  const printedTotal = parsed.printedTotalPresent === false || sourceIssues.includes('missing_total') ? null :
    parsed.reconciliation?.printedTotal !== undefined
      ? parsed.reconciliation.printedTotal
      : hasPrintedTotal
        ? parsed.total
        : null;

  if (parsed.incomplete && !sourceIssues.includes('incomplete_extraction')) sourceIssues.push('incomplete_extraction');
  const draft: ScanCorrectionDraft = {
    originalPrintedTotal: printedTotal,
    detectedCurrency: normalizedCurrency,
    initialBasis: '',
    initialPromotions: '',
    unresolvedPromotion: !!parsed.reconciliation?.unresolvedPromotions?.length,
    restaurantName: parsed.restaurantName || '',
    ...(parsed.receiptDate ? { receiptDate: parsed.receiptDate } : {}),
    ...(parsed.receiptCategory ? { receiptCategory: parsed.receiptCategory } : {}),
    currency:
      !sourceIssues.includes('ambiguous_currency') && SUPPORTED_ISO_CURRENCIES.has(normalizedCurrency)
        ? normalizedCurrency : '',
    printedTotal,
    useCalculatedTotal: false,
    items: (parsed.items || []).map((item, idx) => ({
      draftId: `draft_item_${idx}_${Date.now().toString(36)}`,
      name: item.name,
      quantity: item.quantity === undefined ? 1 : item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      ...(item.originalUnitPrice !== undefined ? { originalUnitPrice: item.originalUnitPrice } : {}),
      ...(item.originalPrice !== undefined ? { originalPrice: item.originalPrice } : {}),
      ...(item.discountAmount !== undefined ? { discountAmount: item.discountAmount } : {}),
      ...(item.discountLabel ? { discountLabel: item.discountLabel } : {}),
      ...(item.promotionGroup ? { promotionGroup: item.promotionGroup } : {}),
      ...(item.measurement ? { measurement: { ...item.measurement } } : {}),
      ...(item.weightText ? { weightText: item.weightText } : {}),
      isCoperto: item.isCoperto === true,
      vatRate: item.vatRate,
    })),
    billDiscounts: (parsed.billDiscounts || []).map((d) => ({ ...d })),
    copertoTotal: Number.isFinite(parsed.copertoTotal) ? parsed.copertoTotal : 0,
    vatAmount: parsed.vatAmount ?? 0,
    taxPrinted: parsed.taxPrinted === true,
    ...(parsed.vatBreakdown && parsed.vatBreakdown.length > 0
      ? { vatBreakdown: parsed.vatBreakdown.map((e) => ({ ...e })) }
      : {}),
    additionalTax: parsed.additionalTax ?? 0,
    rounding: parsed.rounding ?? 0,
    sourceIssues,
  };
  draft.initialBasis = financialBasis(draft);
  draft.initialPromotions = promotionBasis(draft);
  return draft;
}

// Draft-only evidence. Never serialize the review keys into a bill.
function financialBasis(d: ScanCorrectionDraft) {
  return JSON.stringify([d.currency, d.items.map(i => [i.draftId, i.quantity, i.totalPrice,
    i.measurement, i.vatRate, i.isCoperto, i.discountAmount]), d.billDiscounts, d.additionalTax, d.rounding]);
}
function promotionBasis(d: ScanCorrectionDraft) {
  return JSON.stringify(d.items.filter(i => i.promotionGroup || i.discountAmount).map(i =>
    [i.draftId, i.name, i.quantity, i.totalPrice, i.originalPrice, i.discountAmount, i.promotionGroup, i.discountLabel]));
}
function reviewKey(d: ScanCorrectionDraft) {
  return JSON.stringify([financialBasis(d), d.items.map(i => i.name), d.printedTotal,
    d.taxPrinted, d.vatAmount, d.vatBreakdown, d.useCalculatedTotal]);
}
export function reviewCorrectionIssue(d: ScanCorrectionDraft, issue: Issue): ScanCorrectionDraft {
  if (!reconcileCorrectionDraft(d).warnings.includes(issue)) return d;
  return { ...d, reviewed: { ...d.reviewed, [issue]: reviewKey(d) } };
}
export function acceptCalculatedTotal(d: ScanCorrectionDraft): ScanCorrectionDraft {
  return { ...d, useCalculatedTotal: true, acceptedBasis: financialBasis(d) };
}

export interface ReconcileCorrectionDraftResult<T extends ScanCorrectionReceiptInput = ScanCorrectionReceiptInput> {
  valid: boolean;
  result: T;
  reconciliation: Reconciliation;
  calculatedTotal: number;
  validCurrency: boolean;
  warnings: Issue[];
}

/**
 * Pure live reconciliation for Guided Correction Mode.
 * Computes exact minor-unit totals and verifies all invariants without ever
 * inventing synthetic 10% VAT or silent balancing discounts.
 */
export function reconcileCorrectionDraft(
  draft: ScanCorrectionDraft
): ReconcileCorrectionDraftResult<ScanCorrectionReceiptInput> {
  const issues: Issue[] = [];
  const normalizedCurrency = normalizeCurrencyCode(draft.currency);
  const validCurrency = Boolean(normalizedCurrency && SUPPORTED_ISO_CURRENCIES.has(normalizedCurrency));
  const currency = validCurrency && normalizedCurrency ? normalizedCurrency : 'EUR';
  if (!validCurrency) {
    issues.push('ambiguous_currency');
  }

  const money = (n: unknown): n is number => validMoney(n, currency) && n >= 0;
  const minor = (n: number) => toScaledMinorUnits(n, currency);
  const basis = financialBasis(draft);
  const pending = new Set(draft.sourceIssues);
  if (draft.unresolvedPromotion || promotionBasis(draft) !== draft.initialPromotions) issues.push('ambiguous_discount');
  const checkedItems: ScanCorrectionItemInput[] = [];
  for (const item of draft.items || []) {
    const trimmedName = (item.name || '').trim();
    if (!trimmedName) {
      issues.push('invalid_item');
      continue;
    }
    const cleanQty = item.quantity;
    const cleanTotal = item.totalPrice;
    if (!Number.isSafeInteger(cleanQty) || cleanQty < 1 || cleanQty > 10000) {
      issues.push('ambiguous_quantity');
      continue;
    }
    if (!money(cleanTotal)) {
      issues.push('invalid_amount');
      continue;
    }
    if (/^(RESO|REFUND|RETURN|RIMBORSO|STORNO|RETOUR|DEVOLUCI[ÓO]N)\b/i.test(trimmedName)) issues.push('negative_adjustment');
    if (item.vatRate != null && (!Number.isFinite(item.vatRate) || item.vatRate < 0 || item.vatRate > 100))
      issues.push('ambiguous_tax');
    if ((item.discountAmount !== undefined || item.originalPrice !== undefined || item.promotionGroup) &&
        (!money(item.discountAmount) || !money(item.originalPrice) ||
         minor(item.originalPrice) - minor(item.discountAmount) !== minor(cleanTotal))) {
      issues.push('ambiguous_discount');
      continue;
    }
    if (item.measurement) {
      const m = item.measurement;
      if (cleanQty !== 1 || !normalizeMeasurementUnit(m.unit) || !money(m.unitPrice) ||
          (m.precision !== undefined && (!Number.isInteger(m.precision) || m.precision < 0 || m.precision > 9))) {
        issues.push('ambiguous_quantity');
        continue;
      }
    }
    const keepMeasurement = item.measurement;

    if (keepMeasurement) {
      const checked = checkRow(
        {
          ...item,
          name: trimmedName,
          quantity: 1,
          unitPrice: cleanTotal,
          totalPrice: cleanTotal,
          measurement: keepMeasurement,
          rawLine: item.weightText,
        },
        currency,
        issues
      );
      if (checked) {
        checkedItems.push({
          ...checked,
          isCoperto: item.isCoperto === true,
          ...(item.weightText ? { weightText: item.weightText } : {}),
        });
      }
      continue;
    }

    const effectiveUnit = roundToCurrency(cleanTotal / cleanQty, currency);
    if (!money(item.unitPrice) || minor(item.unitPrice) !== minor(effectiveUnit)) {
      issues.push('line_total_mismatch');
    }
    checkedItems.push({
      name: trimmedName,
      quantity: cleanQty,
      unitPrice: effectiveUnit,
      totalPrice: cleanTotal,
      ...(item.originalPrice !== undefined && item.discountAmount !== undefined
        ? {
            originalUnitPrice: item.originalUnitPrice,
            originalPrice: item.originalPrice,
            discountAmount: item.discountAmount,
            discountLabel: item.discountLabel,
            promotionGroup: item.promotionGroup,
          }
        : {}),
      ...(item.vatRate !== undefined ? { vatRate: item.vatRate } : {}),
      isCoperto: item.isCoperto === true,
    });
  }

  const receiptCategory = detectReceiptCategory({
    merchantName: draft.restaurantName,
    itemNames: checkedItems.map((i) => i.name),
    hintCategory: draft.receiptCategory,
  });

  let requestedDiscount = 0;
  const cleanDiscounts = (draft.billDiscounts || []).filter(d => {
    if (!d || typeof d.label !== 'string' || !d.label.trim() || /\b(refund|return|reso|rimborso|storno)\b/i.test(d.label) || !money(d.amount)) {
      issues.push('ambiguous_discount');
      return false;
    }
    requestedDiscount += minor(d.amount);
    return d.amount > 0;
  });
  const offers = resolvePromotions(checkedItems, currency);
  const normalized = normalizeReceiptItemsAndDiscounts({
    items: offers.items,
    existingBillDiscounts: cleanDiscounts,
    receiptCategory,
    currency,
  });
  if (offers.unresolved.length) issues.push('ambiguous_discount');
  for (const d of normalized.billDiscounts) {
    markLoyalty(d);
  }

  const itemsMinor = normalized.items.reduce(
    (sum, item) => sum + toScaledMinorUnits(item.totalPrice, currency),
    0
  );
  const discountMinor = toScaledMinorUnits(normalized.discountTotal, currency);
  if (draft.items.some(item => item.discountAmount && cleanDiscounts.some(d =>
        d.label.trim() === item.discountLabel?.trim() && d.amount === item.discountAmount)))
    issues.push('ambiguous_discount');
  if (requestedDiscount !== discountMinor || requestedDiscount > itemsMinor ||
      normalized.items.length !== draft.items.length) issues.push('ambiguous_discount');
  const additional = money(draft.additionalTax) ? draft.additionalTax : 0;
  const rounding = validMoney(draft.rounding, currency) ? draft.rounding : 0;
  if (additional !== draft.additionalTax || !money(draft.vatAmount) ||
      (!draft.taxPrinted && draft.vatAmount !== 0)) issues.push('ambiguous_tax');
  if (additional + rounding > 0 && !normalized.items.some(i => !i.isCoperto && i.totalPrice > 0))
    issues.push('ambiguous_charge');
  if (rounding !== draft.rounding || rounding < 0) issues.push('invalid_amount');
  const vat = draft.taxPrinted && money(draft.vatAmount) ? draft.vatAmount : null;
  if (!validTaxBands(draft.vatBreakdown, currency, vat, additional)) issues.push('ambiguous_tax');
  if (basis !== draft.initialBasis && (draft.taxPrinted || additional || draft.vatBreakdown?.length))
    pending.add('ambiguous_tax');

  const calculatedMinor = itemsMinor - discountMinor + minor(additional) + minor(rounding);
  const calculatedTotal = fromScaledMinorUnits(calculatedMinor, currency);
  const accepted = draft.useCalculatedTotal && draft.originalPrintedTotal === null &&
    draft.printedTotal === null && (!draft.acceptedBasis || draft.acceptedBasis === basis);
  const effectivePrintedTotal = draft.printedTotal;
  if (draft.originalPrintedTotal !== null && effectivePrintedTotal === null) issues.push('missing_total');
  const reconciliation = reconcile(normalized, currency, issues, effectivePrintedTotal, vat, additional, rounding);
  if (accepted) reconciliation.issues = reconciliation.issues.filter(i => i !== 'missing_total');
  if (accepted) reconciliation.totalSource = 'accepted_calculation';
  else if (reconciliation.printedTotal !== null)
    reconciliation.totalSource = draft.originalPrintedTotal === effectivePrintedTotal ? 'printed' : 'corrected';
  reconciliation.originalPrintedTotal = draft.originalPrintedTotal;
  const warnings: Issue[] = [];
  for (const issue of pending) {
    if (issue === 'missing_total' || issue === 'ambiguous_currency') continue;
    if (issue === 'unexplained_difference' &&
        (draft.originalPrintedTotal !== draft.printedTotal || basis !== draft.initialBasis)) continue;
    if (['incomplete_extraction','ambiguous_discount','ambiguous_tax','ambiguous_charge',
         'duplicate_candidate','ambiguous_quantity','line_total_mismatch'].includes(issue)) {
      if (reconciliation.issues.includes(issue) || draft.reviewed?.[issue] === reviewKey(draft)) continue;
      warnings.push(issue);
    }
    reconciliation.issues.push(issue);
  }
  reconciliation.issues = describeReconciliationIssues(reconciliation.issues);

  const result: ScanCorrectionReceiptInput = {
    restaurantName: (draft.restaurantName || '').trim(),
    ...(draft.receiptDate ? { receiptDate: draft.receiptDate } : {}),
    receiptCategory,
    currency,
    printedTotalPresent: reconciliation.printedTotal !== null,
    taxPrinted: draft.taxPrinted === true || (draft.additionalTax || 0) > 0,
    items: normalized.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      totalPrice: i.totalPrice,
      ...(i.rawLine.includes(' × ') ? { weightText: i.rawLine } : {}),
      ...(i.originalUnitPrice !== undefined ? { originalUnitPrice: i.originalUnitPrice } : {}),
      ...(i.originalPrice !== undefined ? { originalPrice: i.originalPrice } : {}),
      ...(i.discountAmount !== undefined ? { discountAmount: i.discountAmount } : {}),
      ...(i.discountLabel ? { discountLabel: i.discountLabel } : {}),
      ...(i.promotionGroup ? { promotionGroup: i.promotionGroup } : {}),
      ...(i.measurement ? { measurement: { ...i.measurement } } : {}),
      isCoperto: i.isCoperto,
      vatRate: i.vatRate,
    })),
    billDiscounts: normalized.billDiscounts,
    discountTotal: normalized.discountTotal,
    copertoTotal: receiptCategory === 'restaurant' ? normalized.copertoTotal : 0,
    subtotal: fromScaledMinorUnits(
      Math.max(0, calculatedMinor - minor(additional) - (vat !== null ? toScaledMinorUnits(vat, currency) : 0)),
      currency
    ),
    vatAmount: vat ?? 0,
    ...(draft.vatBreakdown && draft.vatBreakdown.length > 0
      ? { vatBreakdown: draft.vatBreakdown.map((e) => ({ ...e })) }
      : {}),
    total: accepted ? calculatedTotal : reconciliation.printedTotal ?? 0,
    additionalTax: draft.additionalTax || 0,
    rounding: draft.rounding || 0,
    incomplete: reconciliation.issues.includes('incomplete_extraction'),
    reconciliation,
  };

  return {
    warnings,
    valid: validCurrency && normalized.items.length > 0 && reconciliation.issues.length === 0,
    result,
    reconciliation,
    calculatedTotal,
    validCurrency,
  };
}

/**
 * Returns a localized user-facing error message for a scan pipeline error code.
 */
export function getLocalizedScanErrorMessage(
  err: unknown,
  t: (key: string, fallback?: string) => string
): string {
  const { code } = classifyScanError(err);
  switch (code) {
    case 'timeout':
      return t('scanErrorTimeout', 'The scan timed out. Please try again.');
    case 'network':
      return t('scanErrorNetwork', 'Could not reach the scanning server. Check your connection and try again.');
    case 'quota_paused':
      return t('scanErrorQuotaPaused', 'AI scanning quota is temporarily paused.');
    case 'payload_too_large':
      return t('scanErrorPayloadTooLarge', 'This photo is too large to scan. Try retaking it closer or picking a smaller image.');
    case 'no_items':
      return t('noItemsInReceipt', 'No items detected in the receipt.');
    case 'invalid_image':
      return t('scanErrorInvalidImage', 'Could not read this image. Please choose a clear receipt photo.');
    case 'server_error':
      return t('scanErrorServer', 'The scanning server encountered an error. Please try again.');
    case 'reconciliation_required':
      return t('receiptNeedsReview', 'Check the receipt. Try scanning again or enter it manually if needed.');
    default:
      if (err instanceof Error && err.message && err.message.length < 180) {
        return err.message;
      }
      return t('aiErrorTitle', 'Scan Failed');
  }
}
