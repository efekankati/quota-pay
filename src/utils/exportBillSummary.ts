import { Platform, Share } from 'react-native';
import * as Print from 'expo-print';
import { BillSession, LineItem, ReceiptCategory } from '../types/bill';
import { SupportedLanguage, TRANSLATIONS, TranslationKey } from '../i18n/translations';
import { useLanguageStore } from '../store/useLanguageStore';
import {
  formatCurrency,
  fromScaledMinorUnits,
  getCurrencyDecimals,
  toScaledMinorUnits,
} from './formatCurrency';
import { toLocaleUpper } from './localeText';
import {
  calculateBillAllocation,
  getNetLineTotalMinor,
} from './settlementIntegrity';
import {
  isUnreliableMerchantName,
  normalizeReceiptDateIso,
  resolveBillReceiptCategory,
  stripRedundantBillPrefixes,
} from './receiptEngine';
import { formatExchangeRate } from '../services/currency/ExchangeRateService';

export type PdfTranslateFn = (
  key: TranslationKey,
  defaultValueOrParams?: string | Record<string, string | number>,
  params?: Record<string, string | number>
) => string;

export interface PdfLocaleOptions {
  language?: SupportedLanguage;
  locale?: string;
  t?: PdfTranslateFn;
  paperSize?: 'A4' | 'Letter';
  mode?: 'export' | 'print';
  generatedAt?: Date;
}

const BCP47_LOCALES: Record<SupportedLanguage, string> = {
  en: 'en-GB',
  it: 'it-IT',
  tr: 'tr-TR',
  es: 'es-ES',
  de: 'de-DE',
  fr: 'fr-FR',
};

const CATEGORY_LABEL_KEYS: Record<ReceiptCategory, TranslationKey> = {
  restaurant: 'categoryRestaurant',
  grocery: 'categoryGrocery',
  fuel_travel: 'categoryFuelTravel',
  activity: 'categoryActivity',
  retail: 'categoryRetail',
  other: 'categoryOther',
};

const CATEGORY_FALLBACK_KEYS: Record<ReceiptCategory, TranslationKey> = {
  restaurant: 'pdfCategoryFallbackRestaurant',
  grocery: 'pdfCategoryFallbackGrocery',
  fuel_travel: 'pdfCategoryFallbackFuel',
  activity: 'pdfCategoryFallbackActivity',
  retail: 'pdfCategoryFallbackRetail',
  other: 'pdfCategoryFallbackOther',
};

const WINDOWS_RESERVED_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

// Compact inline SVG Quota Pay emblem — zero external image/font requests.
const QUOTA_PAY_LOGO_SVG = `<svg width="28" height="28" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="0.5" y="0.5" width="31" height="31" rx="8" fill="#1C1917" stroke="#292524"/>
  <circle cx="15.2" cy="15.2" r="6.8" stroke="#FFFFFF" stroke-width="3.2"/>
  <path d="M18.6 18.6L23.4 23.4" stroke="#F97316" stroke-width="3.2" stroke-linecap="round"/>
</svg>`;

function escapeHtml(value: string | number | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createFallbackTranslator(lang: SupportedLanguage): PdfTranslateFn {
  const dictionary = (TRANSLATIONS[lang] || TRANSLATIONS.en) as Record<string, string>;
  const enDict = TRANSLATIONS.en as Record<string, string>;
  return (key, defaultValueOrParams, maybeParams) => {
    const defaultValue = typeof defaultValueOrParams === 'string' ? defaultValueOrParams : undefined;
    const params =
      typeof defaultValueOrParams === 'object' && defaultValueOrParams
        ? defaultValueOrParams
        : maybeParams;
    let text = dictionary[key] || enDict[key] || defaultValue || key;
    if (params) {
      Object.entries(params).forEach(([placeholder, value]) => {
        text = text.replace(new RegExp(`\\{${placeholder}\\}`, 'g'), String(value));
      });
    }
    return text;
  };
}

function resolveLocaleContext(options?: PdfLocaleOptions) {
  const storeState = useLanguageStore.getState();
  const lang: SupportedLanguage = options?.language || storeState.language || 'en';
  const locale = options?.locale || BCP47_LOCALES[lang] || 'en-GB';
  const t: PdfTranslateFn = options?.t || createFallbackTranslator(lang);
  return { lang, locale, t };
}

function isKnownGenericFallback(name: string, t: PdfTranslateFn): boolean {
  const cleaned = stripRedundantBillPrefixes(name).toLowerCase();
  if (!cleaned) return true;
  const fallbackCandidates = [
    t('ocrReceiptFallbackMerchant', 'Receipt'),
    t('newExpenseTitle', 'New Expense'),
    'ocr receipt',
    'receipt',
    'scanned receipt',
    'new expense',
    'expense',
  ].map((s) => s.trim().toLowerCase());
  return fallbackCandidates.includes(cleaned);
}

/**
 * Resolves the clean human-facing merchant/heading for a bill, stripping
 * redundant prefixes (e.g. "Bill: Expense:") and falling back to a localized
 * category name when merchant info is missing or unreliable (e.g. "UTTS").
 */
export function resolveBillDisplayMerchant(
  bill: BillSession,
  options?: PdfLocaleOptions
): string {
  const { t } = resolveLocaleContext(options);
  const category = resolveBillReceiptCategory(bill);
  const fallback = t(CATEGORY_FALLBACK_KEYS[category] || 'pdfCategoryFallbackOther', 'Expense');

  const candidates = [bill.restaurantName, bill.title];
  for (const raw of candidates) {
    const cleaned = stripRedundantBillPrefixes(raw);
    if (!cleaned) continue;
    if (isUnreliableMerchantName(cleaned) || isKnownGenericFallback(cleaned, t)) continue;
    return cleaned;
  }
  return fallback;
}

/**
 * Resolves the effective `YYYY-MM-DD` date for filenames and metadata:
 * prefers verified `bill.receiptDate`, otherwise falls back to `bill.createdAt`
 * in the local timezone.
 */
export function resolveBillEffectiveDateIso(bill: BillSession): string {
  const verified = normalizeReceiptDateIso(bill.receiptDate);
  if (verified) return verified;

  const raw = bill.createdAt;
  if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    const isoFromRaw = normalizeReceiptDateIso(raw);
    if (isoFromRaw) return isoFromRaw;
  }

  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

function formatHumanDate(isoDate: string, locale: string): string {
  const parts = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts) return isoDate;
  const dt = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  if (Number.isNaN(dt.getTime())) return isoDate;
  try {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(dt);
  } catch {
    return isoDate;
  }
}

function formatTimestamp(date: Date, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/**
 * Sanitizes a filename segment while preserving Unicode letters (including Turkish
 * characters like `ğüşıöçĞÜŞİÖÇ` and European accented characters).
 */
export function sanitizeFilenameSegment(raw: string, maxLen = 64): string {
  let clean = stripRedundantBillPrefixes(raw)
    // Strip URLs, invitation tokens, UUIDs, IBANs, and license plates BEFORE stripping punctuation
    .replace(/(?:https?:\/\/\S+|quota:\/\/\S+)/gi, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, ' ')
    .replace(/\b\d{2}\s*[A-ZÇĞİÖŞÜ]{1,3}\s*\d{2,4}\b/gi, ' ')
    // Remove control chars and invalid filesystem characters
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();

  if (!clean || WINDOWS_RESERVED_NAME_RE.test(clean)) {
    return '';
  }

  if (clean.length > maxLen) {
    clean = clean.slice(0, maxLen).replace(/[\s.\-_]+$/g, '').trim();
  }
  return clean;
}

/**
 * Builds an intelligent, filesystem-safe, collision-resistant PDF filename:
 * `Quota Pay - {Merchant Name} - {YYYY-MM-DD}.pdf`
 */
export function buildBillPdfFilename(
  bill: BillSession,
  options?: PdfLocaleOptions,
  existingNames?: ReadonlySet<string> | ReadonlyArray<string>
): string {
  const { t } = resolveLocaleContext(options);
  const category = resolveBillReceiptCategory(bill);
  const fallbackLabel = t(CATEGORY_FALLBACK_KEYS[category] || 'pdfCategoryFallbackOther', 'Expense');
  const rawMerchant = resolveBillDisplayMerchant(bill, options);
  const safeMerchant =
    sanitizeFilenameSegment(rawMerchant, 64) ||
    sanitizeFilenameSegment(fallbackLabel, 64) ||
    'Expense';
  const dateIso = resolveBillEffectiveDateIso(bill);

  const prefix = 'Quota Pay - ';
  const suffix = ` - ${dateIso}`;
  const maxBaseLength = 100;
  const allowedMerchantLen = Math.max(12, maxBaseLength - prefix.length - suffix.length);
  const finalMerchant =
    safeMerchant.length > allowedMerchantLen
      ? safeMerchant.slice(0, allowedMerchantLen).replace(/[\s.\-_]+$/g, '').trim()
      : safeMerchant;

  const baseName = `${prefix}${finalMerchant}${suffix}`;
  const candidate = `${baseName}.pdf`;

  if (!existingNames) return candidate;
  const taken = new Set<string>(
    Array.from(existingNames, (n) => n.toLocaleLowerCase('en-US'))
  );
  if (!taken.has(candidate.toLocaleLowerCase('en-US'))) {
    return candidate;
  }

  for (let i = 2; i < 1000; i++) {
    const next = `${baseName} (${i}).pdf`;
    if (!taken.has(next.toLocaleLowerCase('en-US'))) {
      return next;
    }
  }
  return `${baseName} (${Date.now()}).pdf`;
}

function formatMeasuredQty(
  item: LineItem,
  currency: string,
  decimals: 0 | 2 | 3
): { display: string; unitPriceDisplay: string } | null {
  if (!item.measurement) return null;
  const { value, unit, unitPrice, precision } = item.measurement;
  if (!Number.isFinite(value) || value <= 0 || !unit) return null;
  const fracDigits =
    typeof precision === 'number' && precision >= 0 && precision <= 4
      ? precision
      : Number.isInteger(value)
      ? 0
      : 3;
  const qtyText = value.toFixed(fracDigits);
  const rateText = `${formatCurrency(unitPrice, currency, { decimals })}/${unit}`;
  return {
    display: `${qtyText} ${unit}`,
    unitPriceDisplay: rateText,
  };
}

type StatusTone = 'paid' | 'partial' | 'unpaid' | 'unclaimed' | 'neutral' | 'warning';

function badgeHtml(label: string, tone: StatusTone): string {
  return `<span class="badge badge-${tone}">${escapeHtml(label)}</span>`;
}

function getItemClaimEntries(item: LineItem): { ids: string[]; totalClaimedUnits: number } {
  const ids = new Set<string>(item.assignedParticipantIds || []);
  let totalClaimedUnits = 0;
  const mapEntries = Object.entries(item.claimedQuantities || {}).filter(([, q]) => Number(q) > 0);
  if (mapEntries.length > 0) {
    for (const [pId, qty] of mapEntries) {
      ids.add(pId);
      totalClaimedUnits += Math.max(0, Math.floor(Number(qty) || 0));
    }
  } else {
    totalClaimedUnits = ids.size > 0 ? Math.max(1, Math.round(Number(item.quantity) || 1)) : 0;
  }
  return { ids: Array.from(ids), totalClaimedUnits };
}

function resolveItemAllocationAndPaymentStatus(
  bill: BillSession,
  item: LineItem,
  allocation: ReturnType<typeof calculateBillAllocation>,
  claimedIds: string[],
  totalClaimedUnits: number,
  t: PdfTranslateFn
): { label: string; tone: StatusTone } {
  if (claimedIds.length === 0 || totalClaimedUnits <= 0) {
    return { label: t('pdfStatusUnclaimed', 'Unclaimed'), tone: 'unclaimed' };
  }

  const itemQty = Math.max(1, Math.round(Number(item.quantity) || 1));
  const isPartiallyClaimed = !item.measurement && totalClaimedUnits < itemQty;
  const assignedParticipants = bill.participants.filter((p) => claimedIds.includes(p.id));

  if (isPartiallyClaimed) {
    return {
      label: t('pdfStatusPartiallyClaimed', 'Partially claimed'),
      tone: 'partial',
    };
  }

  if (assignedParticipants.length === 0) {
    return {
      label: t('pdfStatusFullyClaimed', 'Fully claimed'),
      tone: 'neutral',
    };
  }

  const settledCount = assignedParticipants.filter(
    (p) => allocation.byParticipantId[p.id]?.isSettledInBillCurrency
  ).length;
  const anyPartialPaid = assignedParticipants.some((p) => {
    const alloc = allocation.byParticipantId[p.id];
    return alloc && alloc.settledMinor > 0 && alloc.remainingDueMinor > 0;
  });
  const anyPending = assignedParticipants.some(
    (p) => !p.needsAdjustment && p.status === 'pending_confirmation'
  );

  if (settledCount === assignedParticipants.length) {
    return { label: t('pdfStatusPaid', 'Paid'), tone: 'paid' };
  }
  if (settledCount > 0 || anyPartialPaid) {
    return { label: t('pdfStatusPartiallyPaid', 'Partially paid'), tone: 'partial' };
  }
  if (anyPending) {
    return { label: t('pdfStatusPending', 'Pending Verification'), tone: 'warning' };
  }
  return { label: t('pdfStatusUnpaid', 'Unpaid'), tone: 'unpaid' };
}

function resolveParticipantRowStatus(
  participant: BillSession['participants'][number],
  alloc: ReturnType<typeof calculateBillAllocation>['byParticipantId'][string],
  t: PdfTranslateFn
): { label: string; tone: StatusTone } {
  if (participant.needsAdjustment) {
    return { label: t('needsAdjustmentBadge', 'Needs adjustment'), tone: 'warning' };
  }
  if (alloc.totalDueMinor === 0 && alloc.settledMinor === 0) {
    return { label: t('pdfStatusNoShareAssigned', 'No share assigned'), tone: 'neutral' };
  }
  if (alloc.isSettledInBillCurrency) {
    return { label: t('pdfStatusPaid', 'Paid'), tone: 'paid' };
  }
  if (participant.status === 'pending_confirmation') {
    return { label: t('pdfStatusPending', 'Pending Verification'), tone: 'warning' };
  }
  if (alloc.settledMinor > 0 && alloc.remainingDueMinor > 0) {
    return { label: t('pdfStatusPartiallyPaid', 'Partially paid'), tone: 'partial' };
  }
  return { label: t('pdfStatusUnpaid', 'Unpaid'), tone: 'unpaid' };
}

/**
 * Builds the localized, print-styled, self-contained HTML financial summary
 * used for named PDF export, native printing, and Web Save-as-PDF.
 * Contains ZERO external font/image/CDN dependencies.
 */
export function buildBillPrintableHtml(bill: BillSession, options?: PdfLocaleOptions): string {
  const { lang, locale, t } = resolveLocaleContext(options);
  const billCurrency = (bill.currency || 'EUR').toUpperCase();
  const decimals = getCurrencyDecimals(billCurrency);
  const allocation = calculateBillAllocation(bill);
  const category = resolveBillReceiptCategory(bill);
  const categoryLabel = t(CATEGORY_LABEL_KEYS[category] || 'categoryOther', category);
  const displayMerchant = resolveBillDisplayMerchant(bill, options);
  const effectiveDateIso = resolveBillEffectiveDateIso(bill);
  const dateDisplay = formatHumanDate(effectiveDateIso, locale);
  const generatedTimestamp = formatTimestamp(options?.generatedAt || new Date(), locale);
  const docTitle = buildBillPdfFilename(bill, options).replace(/\.pdf$/i, '');
  const participantMap = new Map(bill.participants.map((p) => [p.id, p.name]));
  const paperRule =
    options?.paperSize === 'Letter'
      ? '@page { size: letter portrait; margin: 14mm 12mm; }'
      : '@page { margin: 14mm 12mm; }';

  const items = Array.isArray(bill.items) ? bill.items : [];
  const itemDiscountSumMinor = items.reduce((sum, it) => {
    const d = Number(it.discountAmount || 0);
    return sum + (Number.isFinite(d) && d > 0 ? toScaledMinorUnits(d, billCurrency) : 0);
  }, 0);
  const itemsGrossBeforeItemDiscountsMinor = items.reduce((sum, it) => {
    if (it.isCoperto && category === 'restaurant') return sum;
    const netMinor = getNetLineTotalMinor(it, billCurrency);
    const dMinor =
      it.discountAmount && it.discountAmount > 0
        ? toScaledMinorUnits(it.discountAmount, billCurrency)
        : 0;
    return sum + netMinor + dMinor;
  }, 0);
  const copertoItemsMinor =
    category === 'restaurant'
      ? items
          .filter((it) => it.isCoperto)
          .reduce((sum, it) => sum + getNetLineTotalMinor(it, billCurrency), 0)
      : 0;
  const coverTotalMinor =
    category === 'restaurant'
      ? Math.max(copertoItemsMinor, toScaledMinorUnits(bill.taxSummary?.copertoTotal || 0, billCurrency))
      : 0;
  const serviceChargeMinor = Math.max(0, toScaledMinorUnits(bill.taxSummary?.serviceCharge || 0, billCurrency));
  const billDiscountMinor = allocation.effectiveDiscountMinor;
  const totalVatMinor = Math.max(0, toScaledMinorUnits(bill.taxSummary?.totalVat || 0, billCurrency));
  const rawTaxPrinted = bill.taxSummary?.taxPrinted;
  const hasVerifiedVat = rawTaxPrinted === true || (rawTaxPrinted !== false && totalVatMinor > 0);
  const includedTaxMinor =
    typeof bill.taxSummary?.includedTax === 'number' && bill.taxSummary.includedTax >= 0
      ? toScaledMinorUnits(bill.taxSummary.includedTax, billCurrency)
      : hasVerifiedVat
      ? Math.max(0, totalVatMinor - toScaledMinorUnits(bill.taxSummary?.additionalTax || 0, billCurrency))
      : 0;
  const additionalTaxMinor =
    typeof bill.taxSummary?.additionalTax === 'number' && bill.taxSummary.additionalTax > 0
      ? toScaledMinorUnits(bill.taxSummary.additionalTax, billCurrency)
      : 0;
  const netAmountMinor = hasVerifiedVat
    ? Math.max(0, allocation.receiptTotalMinor - includedTaxMinor - additionalTaxMinor)
    : allocation.receiptTotalMinor;
  const tipTotalMinor = allocation.totalTipMinor;
  const payableTotalMinor = allocation.payableTotalMinor;
  const fmtMinor = (minor: number) =>
    formatCurrency(fromScaledMinorUnits(minor, billCurrency), billCurrency, { decimals });

  const itemsRowsHtml =
    items.length > 0
      ? items
          .map((item) => {
            const { ids: claimedIds, totalClaimedUnits } = getItemClaimEntries(item);
            const namesText =
              claimedIds.length > 0
                ? claimedIds.map((id) => participantMap.get(id) || id).join(', ')
                : '—';
            const status = resolveItemAllocationAndPaymentStatus(
              bill,
              item,
              allocation,
              claimedIds,
              totalClaimedUnits,
              t
            );
            const measured = formatMeasuredQty(item, billCurrency, decimals);
            const netLineMinor = getNetLineTotalMinor(item, billCurrency);
            const hasItemDiscount = Boolean(item.discountAmount && item.discountAmount > 0);
            const qtyCell = measured
              ? escapeHtml(measured.display)
              : escapeHtml(String(item.quantity));
            const unitCell = measured
              ? escapeHtml(measured.unitPriceDisplay)
              : escapeHtml(formatCurrency(item.unitPrice, billCurrency, { decimals }));
            const itemSublineParts: string[] = [];
            if (measured) {
              itemSublineParts.push(`${measured.display} × ${measured.unitPriceDisplay}`);
            }
            if (hasItemDiscount && item.discountAmount) {
              const discText = `−${formatCurrency(item.discountAmount, billCurrency, { decimals })}`;
              itemSublineParts.push(
                item.discountLabel ? `${item.discountLabel} (${discText})` : discText
              );
            }
            const sublineHtml =
              itemSublineParts.length > 0
                ? `<div class="item-sub">${escapeHtml(itemSublineParts.join(' · '))}</div>`
                : '';

            return `
              <tr>
                <td class="col-item wrap">
                  <div class="item-name">${escapeHtml(item.name)}</div>
                  ${sublineHtml}
                </td>
                <td class="col-qty num">${qtyCell}</td>
                <td class="col-unit num">${unitCell}</td>
                <td class="col-total num"><strong>${escapeHtml(fmtMinor(netLineMinor))}</strong></td>
                <td class="col-claimed wrap">${escapeHtml(namesText)}</td>
                <td class="col-status">${badgeHtml(status.label, status.tone)}</td>
              </tr>
            `;
          })
          .join('')
      : (() => {
          const fallbackAmtMinor = toScaledMinorUnits(
            bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0,
            billCurrency
          );
          const allNames =
            bill.participants.length > 0
              ? bill.participants.map((p) => p.name).join(', ')
              : '—';
          const status = allocation.isFullySettled
            ? { label: t('pdfStatusPaid', 'Paid'), tone: 'paid' as StatusTone }
            : allocation.totalSettledMinor > 0
            ? { label: t('pdfStatusPartiallyPaid', 'Partially paid'), tone: 'partial' as StatusTone }
            : { label: t('pdfStatusUnpaid', 'Unpaid'), tone: 'unpaid' as StatusTone };
          return `
            <tr>
              <td class="col-item wrap"><div class="item-name">${escapeHtml(displayMerchant)}</div></td>
              <td class="col-qty num">1</td>
              <td class="col-unit num">${escapeHtml(fmtMinor(fallbackAmtMinor))}</td>
              <td class="col-total num"><strong>${escapeHtml(fmtMinor(fallbackAmtMinor))}</strong></td>
              <td class="col-claimed wrap">${escapeHtml(allNames)}</td>
              <td class="col-status">${badgeHtml(status.label, status.tone)}</td>
            </tr>
          `;
        })();

  const participantRowsHtml = bill.participants
    .map((p) => {
      const alloc = allocation.byParticipantId[p.id];
      const status = resolveParticipantRowStatus(p, alloc, t);
      return `
        <tr>
          <td class="p-col-name wrap">
            <span class="p-name">${escapeHtml(p.name)}</span>
            ${p.isOrganizer ? `<span class="host-tag">${escapeHtml(t('organizerBadge', 'Host'))}</span>` : ''}
          </td>
          <td class="p-col-num num">${escapeHtml(fmtMinor(alloc.totalDueMinor))}</td>
          <td class="p-col-num num ${alloc.settledMinor > 0 ? 'amt-paid' : 'amt-muted'}">${escapeHtml(fmtMinor(alloc.settledMinor))}</td>
          <td class="p-col-num num ${alloc.remainingDueMinor > 0 ? 'amt-amber' : 'amt-muted'}">${escapeHtml(fmtMinor(alloc.remainingDueMinor))}</td>
          <td class="p-col-status">${badgeHtml(status.label, status.tone)}</td>
        </tr>
      `;
    })
    .join('');

  const breakdownRows: string[] = [];
  if (itemsGrossBeforeItemDiscountsMinor > 0 && items.length > 0 && (itemDiscountSumMinor > 0 || billDiscountMinor > 0 || coverTotalMinor > 0 || serviceChargeMinor > 0)) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('subtotal', 'Subtotal'))}</span><span class="num">${escapeHtml(fmtMinor(itemsGrossBeforeItemDiscountsMinor))}</span></div>`
    );
  } else if (hasVerifiedVat) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('pdfNetAmount', 'Net Amount'))}</span><span class="num">${escapeHtml(fmtMinor(netAmountMinor))}</span></div>`
    );
  }
  if (itemDiscountSumMinor > 0) {
    breakdownRows.push(
      `<div class="bd-row bd-discount"><span>${escapeHtml(t('pdfItemDiscounts', 'Item Discounts'))}</span><span class="num">−${escapeHtml(fmtMinor(itemDiscountSumMinor))}</span></div>`
    );
  }
  if (billDiscountMinor > 0) {
    if (Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0) {
      for (const disc of bill.billDiscounts) {
        if (!disc || !Number.isFinite(disc.amount) || disc.amount <= 0) continue;
        breakdownRows.push(
          `<div class="bd-row bd-discount"><span>${escapeHtml(disc.label || t('pdfBillDiscounts', 'Bill Discounts'))}</span><span class="num">−${escapeHtml(formatCurrency(disc.amount, billCurrency, { decimals }))}</span></div>`
        );
      }
    } else {
      breakdownRows.push(
        `<div class="bd-row bd-discount"><span>${escapeHtml(t('pdfBillDiscounts', 'Bill Discounts'))}</span><span class="num">−${escapeHtml(fmtMinor(billDiscountMinor))}</span></div>`
      );
    }
  }
  if (coverTotalMinor > 0) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('pdfCoverCharges', 'Cover Charges'))}</span><span class="num">${escapeHtml(fmtMinor(coverTotalMinor))}</span></div>`
    );
  }
  if (serviceChargeMinor > 0) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('pdfServiceCharges', 'Service Charges'))}</span><span class="num">${escapeHtml(fmtMinor(serviceChargeMinor))}</span></div>`
    );
  }
  const adjustments = toScaledMinorUnits(bill.taxSummary?.receiptRounding ?? 0, billCurrency)
    + toScaledMinorUnits(bill.taxSummary?.unverifiedAdjustment ?? 0, billCurrency);
  if (adjustments) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('receiptAdjustments', 'Added tax and rounding'))}</span><span class="num">${escapeHtml(fmtMinor(adjustments))}</span></div>`
    );
  }
  if (hasVerifiedVat) {
    const vatEntries = Array.isArray(bill.taxSummary?.vatBreakdown) ? bill.taxSummary.vatBreakdown : [];
    if (vatEntries.length > 0) {
      for (const entry of vatEntries) {
        const entryMinor = toScaledMinorUnits(entry.taxAmount, billCurrency);
        const label = entry.inclusive === false
          ? `${t('pdfAdditionalVat', 'Additional VAT')} (${entry.rate}%)`
          : `${t('pdfIncludedVat', 'Included VAT')} (${entry.rate}%)`;
        breakdownRows.push(
          `<div class="bd-row bd-muted"><span>${escapeHtml(label)}</span><span class="num">${escapeHtml(fmtMinor(entryMinor))}</span></div>`
        );
      }
    } else {
      if (includedTaxMinor > 0 || (rawTaxPrinted === true && additionalTaxMinor === 0)) {
        breakdownRows.push(
          `<div class="bd-row bd-muted"><span>${escapeHtml(t('pdfIncludedVat', 'Included VAT'))}</span><span class="num">${escapeHtml(fmtMinor(includedTaxMinor))}</span></div>`
        );
      }
      if (additionalTaxMinor > 0) {
        breakdownRows.push(
          `<div class="bd-row bd-muted"><span>${escapeHtml(t('pdfAdditionalVat', 'Additional VAT'))}</span><span class="num">${escapeHtml(fmtMinor(additionalTaxMinor))}</span></div>`
        );
      }
    }
  }
  if (tipTotalMinor > 0) {
    breakdownRows.push(
      `<div class="bd-row"><span>${escapeHtml(t('tipSectionLabel', 'Tip'))}</span><span class="num">${escapeHtml(fmtMinor(tipTotalMinor))}</span></div>`
    );
  }

  const fxNoteHtml =
    bill.originalCurrency &&
    bill.exchangeRate &&
    Number.isFinite(bill.exchangeRate) &&
    bill.exchangeRate > 0 &&
    bill.originalCurrency.toUpperCase() !== billCurrency
      ? `<div class="fx-banner">${escapeHtml(
          t('fxConvertedBanner', {
            from: bill.originalCurrency.toUpperCase(),
            to: billCurrency,
            rate: formatExchangeRate(bill.exchangeRate),
          })
        )}${bill.convertedAt ? ` · ${escapeHtml(bill.convertedAt.slice(0, 10))}` : ''}</div>`
      : '';

  const upperLabel = (s: string) => escapeHtml(toLocaleUpper(s, lang));
  const summaryBadge = toLocaleUpper(t('pdfBillSummaryBadge', 'Bill Summary'), lang);

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    * { box-sizing: border-box; }
    ${paperRule}
    @page {
      @bottom-right {
        content: "${escapeHtml(t('pdfPageLabel', 'Page'))} " counter(page) " / " counter(pages);
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", Helvetica, Arial, sans-serif;
        font-size: 9px;
        color: #78716C;
      }
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #1C1917;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", "Liberation Sans", Helvetica, Arial, sans-serif;
      font-size: 11.5px;
      line-height: 1.42;
      -webkit-font-smoothing: antialiased;
    }
    .doc {
      max-width: 794px;
      margin: 0 auto;
      padding: 20px 24px 16px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 14px;
      border-bottom: 1.5px solid #E7E5E4;
      position: relative;
    }
    .header::after {
      content: "";
      position: absolute;
      left: 0;
      bottom: -1.5px;
      width: 84px;
      height: 2.5px;
      background: #EA580C;
      border-radius: 2px;
    }
    .brand-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
    }
    .wordmark {
      font-size: 13px;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: #1C1917;
    }
    .wordmark-accent {
      color: #EA580C;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.2;
      color: #1C1917;
      overflow-wrap: break-word;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      color: #57534E;
      font-size: 11px;
    }
    .meta-pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      background: #FAF8F6;
      border: 1px solid #E7E5E4;
      font-weight: 600;
      font-size: 10px;
      color: #44403C;
    }
    .doc-badge {
      padding: 5px 10px;
      border-radius: 6px;
      background: #FFF7ED;
      border: 1px solid #FED7AA;
      color: #C2410C;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.06em;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .fx-banner {
      margin-top: 12px;
      padding: 7px 11px;
      border-radius: 6px;
      background: #FFF7ED;
      border: 1px solid #FED7AA;
      color: #7C2D12;
      font-size: 10.5px;
      font-weight: 600;
    }
    .overview-grid {
      display: flex;
      gap: 12px;
      margin-top: 16px;
      break-inside: avoid;
    }
    .overview-card {
      flex: 1;
      background: #FAF8F6;
      border: 1px solid #E7E5E4;
      border-radius: 8px;
      padding: 11px 13px;
    }
    .overview-title {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.07em;
      color: #78716C;
      margin-bottom: 8px;
    }
    .overview-metrics {
      display: flex;
      justify-content: space-between;
      gap: 10px;
    }
    .metric {
      min-width: 0;
      flex: 1;
    }
    .metric-label {
      font-size: 9.5px;
      color: #78716C;
      margin-bottom: 2px;
    }
    .metric-val {
      font-size: 13.5px;
      font-weight: 700;
      color: #1C1917;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .metric-val.paid { color: #15803D; }
    .metric-val.amber { color: #B45309; }
    .section-title {
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.07em;
      color: #57534E;
      margin: 20px 0 7px;
      padding-bottom: 4px;
      border-bottom: 1px solid #E7E5E4;
      break-after: avoid;
    }
    table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 10.5px;
    }
    thead {
      display: table-header-group;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #78716C;
      background: #FAF8F6;
      border-top: 1px solid #E7E5E4;
      border-bottom: 1px solid #D6D3D1;
      padding: 7px 6px;
      text-align: left;
      vertical-align: bottom;
      overflow-wrap: break-word;
    }
    td {
      border-bottom: 1px solid #F0ECE8;
      padding: 7px 6px;
      text-align: left;
      vertical-align: top;
    }
    .wrap {
      overflow-wrap: break-word;
      word-break: normal;
    }
    .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .col-item { width: 29%; }
    .col-qty { width: 10%; }
    .col-unit { width: 12%; }
    .col-total { width: 13%; padding-right: 10px; }
    .col-claimed { width: 20%; padding-left: 12px; }
    .col-status { width: 16%; }
    .item-name {
      font-weight: 600;
      color: #1C1917;
    }
    .item-sub {
      font-size: 9.5px;
      color: #78716C;
      margin-top: 1px;
      font-variant-numeric: tabular-nums;
    }
    .p-col-name { width: 32%; }
    .p-col-num { width: 16%; }
    .p-col-status { width: 20%; padding-left: 10px; }
    .p-name { font-weight: 600; color: #1C1917; }
    .host-tag {
      display: inline-block;
      margin-left: 5px;
      padding: 1px 5px;
      border-radius: 4px;
      background: #F5F5F4;
      border: 1px solid #E7E5E4;
      font-size: 8.5px;
      font-weight: 600;
      color: #57534E;
      vertical-align: middle;
    }
    .amt-paid { color: #15803D; font-weight: 600; }
    .amt-amber { color: #B45309; font-weight: 600; }
    .amt-muted { color: #78716C; }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 999px;
      font-size: 9px;
      font-weight: 600;
      line-height: 1.25;
      white-space: normal;
      border: 1px solid transparent;
    }
    .badge-paid { background: #ECFDF5; color: #15803D; border-color: #BBF7D0; }
    .badge-partial { background: #FFFBEB; color: #B45309; border-color: #FDE68A; }
    .badge-unpaid { background: #FEF2F2; color: #B91C1C; border-color: #FECACA; }
    .badge-unclaimed { background: #FFFBEB; color: #92400E; border-color: #FDE68A; }
    .badge-warning { background: #FFF7ED; color: #C2410C; border-color: #FED7AA; }
    .badge-neutral { background: #F5F5F4; color: #57534E; border-color: #E7E5E4; }
    .breakdown-wrap {
      margin-top: 14px;
      display: flex;
      justify-content: flex-end;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .breakdown-card {
      width: 320px;
      max-width: 100%;
      background: #FAF8F6;
      border: 1px solid #E7E5E4;
      border-radius: 8px;
      padding: 10px 13px;
    }
    .bd-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 3px 0;
      font-size: 10.5px;
      color: #292524;
    }
    .bd-muted { color: #57534E; font-size: 10px; }
    .bd-discount { color: #15803D; font-weight: 600; }
    .bd-grand {
      border-top: 1.5px solid #1C1917;
      margin-top: 6px;
      padding-top: 7px;
      font-size: 13.5px;
      font-weight: 800;
      color: #1C1917;
    }
    .bd-grand.solo {
      border-top: none;
      margin-top: 0;
      padding-top: 0;
    }
    .footer {
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid #E7E5E4;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 9px;
      color: #78716C;
      break-inside: avoid;
    }
    .footer-right {
      text-align: right;
      white-space: nowrap;
    }
    @media print {
      .doc { padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="doc">
    <div class="header">
      <div style="min-width:0;flex:1;">
        <div class="brand-row">
          ${QUOTA_PAY_LOGO_SVG}
          <span class="wordmark">Quota <span class="wordmark-accent">Pay</span></span>
        </div>
        <h1>${escapeHtml(displayMerchant)}</h1>
        <div class="meta-row">
          <span>${escapeHtml(dateDisplay)}</span>
          <span class="meta-pill">${escapeHtml(categoryLabel)}</span>
          <span class="meta-pill">${escapeHtml(billCurrency)}</span>
        </div>
      </div>
      <div class="doc-badge">${escapeHtml(summaryBadge)}</div>
    </div>
    ${fxNoteHtml}

    <div class="overview-grid">
      <div class="overview-card">
        <div class="overview-title">${upperLabel(t('pdfSectionAllocation', 'Allocation'))}</div>
        <div class="overview-metrics">
          <div class="metric">
            <div class="metric-label">${escapeHtml(t('pdfGrandTotal', 'Grand Total'))}</div>
            <div class="metric-val">${escapeHtml(fmtMinor(allocation.receiptTotalMinor))}</div>
          </div>
          <div class="metric">
            <div class="metric-label">${escapeHtml(t('pdfOverviewClaimed', 'Claimed'))}</div>
            <div class="metric-val">${escapeHtml(fmtMinor(allocation.allocatedPreTipMinor))}</div>
          </div>
          <div class="metric">
            <div class="metric-label">${escapeHtml(t('pdfOverviewUnclaimed', 'Unclaimed'))}</div>
            <div class="metric-val ${allocation.unallocatedPreTipMinor > 0 ? 'amber' : ''}">${escapeHtml(fmtMinor(allocation.unallocatedPreTipMinor))}</div>
          </div>
        </div>
      </div>
      <div class="overview-card">
        <div class="overview-title">${upperLabel(t('pdfSectionSettlement', 'Settlement'))}</div>
        <div class="overview-metrics">
          <div class="metric">
            <div class="metric-label">${escapeHtml(t('pdfOverviewRecorded', 'Recorded Payments'))}</div>
            <div class="metric-val ${allocation.totalSettledMinor > 0 ? 'paid' : ''}">${escapeHtml(fmtMinor(allocation.totalSettledMinor))}</div>
          </div>
          <div class="metric">
            <div class="metric-label">${escapeHtml(t('pdfOverviewOutstanding', 'Outstanding'))}</div>
            <div class="metric-val ${allocation.totalOutstandingMinor > 0 ? 'amber' : 'paid'}">${escapeHtml(fmtMinor(allocation.totalOutstandingMinor))}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="section-title">${upperLabel(t('pdfSectionItems', 'Itemized Breakdown'))}</div>
    <table>
      <thead>
        <tr>
          <th class="col-item">${upperLabel(t('pdfColItem', 'Item'))}</th>
          <th class="col-qty num">${upperLabel(t('pdfColQtyMeasure', 'Qty / Measure'))}</th>
          <th class="col-unit num">${upperLabel(t('pdfColUnit', 'Unit'))}</th>
          <th class="col-total num">${upperLabel(t('pdfColTotal', 'Total'))}</th>
          <th class="col-claimed">${upperLabel(t('pdfColClaimedBy', 'Claimed By'))}</th>
          <th class="col-status">${upperLabel(t('pdfColStatus', 'Status'))}</th>
        </tr>
      </thead>
      <tbody>${itemsRowsHtml}</tbody>
    </table>

    <div class="breakdown-wrap">
      <div class="breakdown-card">
        ${breakdownRows.join('\n        ')}
        <div class="bd-row bd-grand${breakdownRows.length === 0 ? ' solo' : ''}">
          <span>${escapeHtml(tipTotalMinor > 0 ? t('totalDueLabel', 'Total Payable') : t('pdfGrandTotal', 'Grand Total'))}</span>
          <span class="num">${escapeHtml(fmtMinor(tipTotalMinor > 0 ? payableTotalMinor : allocation.receiptTotalMinor))}</span>
        </div>
      </div>
    </div>

    <div class="section-title">${upperLabel(t('pdfSectionParticipants', 'Participants'))}</div>
    <table>
      <thead>
        <tr>
          <th class="p-col-name">${upperLabel(t('pdfColParticipant', 'Participant'))}</th>
          <th class="p-col-num num">${upperLabel(t('pdfColAssignedShare', 'Assigned Share'))}</th>
          <th class="p-col-num num">${upperLabel(t('pdfOverviewRecorded', 'Recorded Payments'))}</th>
          <th class="p-col-num num">${upperLabel(t('pdfColRemaining', 'Remaining'))}</th>
          <th class="p-col-status">${upperLabel(t('pdfColStatus', 'Status'))}</th>
        </tr>
      </thead>
      <tbody>${participantRowsHtml}</tbody>
    </table>

    <div class="footer">
      <div>${escapeHtml(t('pdfNonFiscalNote', 'Informational split summary generated by Quota Pay · not a merchant fiscal invoice.'))}</div>
      <div class="footer-right">${escapeHtml(t('pdfGeneratedOn', 'Generated'))}: ${escapeHtml(generatedTimestamp)}</div>
    </div>
  </div>
</body>
</html>`;
}

function invokeWebPrintWithTitle(html: string, filenameBase: string): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }

  const prevTitle = document.title;
  const restoreTitle = () => {
    try {
      document.title = prevTitle;
    } catch {}
  };

  try {
    document.title = filenameBase;
  } catch {}

  try {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    const frameDoc = frameWin?.document || iframe.contentDocument;

    if (frameWin && frameDoc) {
      const cleanup = () => {
        restoreTitle();
        setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1000);
      };

      frameWin.addEventListener('afterprint', cleanup, { once: true });

      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();
      try {
        frameDoc.title = filenameBase;
      } catch {}

      setTimeout(() => {
        try {
          frameWin.focus();
          frameWin.print();
        } catch {
          cleanup();
        }
        setTimeout(cleanup, 60_000);
      }, 200);

      return true;
    }

    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  } catch {
    // Fallback to popup window below
  }

  const printWin = window.open('', '_blank', 'width=840,height=960');
  if (!printWin) {
    restoreTitle();
    return false;
  }
  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  try {
    printWin.document.title = filenameBase;
  } catch {}
  setTimeout(() => {
    try {
      printWin.focus();
      printWin.print();
    } catch {}
    setTimeout(restoreTitle, 2000);
  }, 200);
  return true;
}

/**
 * Pure helper selecting stale cached PDF exports to remove while always keeping
 * the actively exported file (`keepName`).
 */
export function selectStalePdfExportsToPrune(
  entries: Array<{ name: string; modificationTimeMs?: number }>,
  keepName: string,
  nowMs: number = Date.now(),
  options?: { maxAgeMs?: number; maxFiles?: number }
): string[] {
  const maxAgeMs = options?.maxAgeMs ?? 24 * 60 * 60 * 1000;
  const maxFiles = Math.max(1, options?.maxFiles ?? 10);
  const toDelete = new Set<string>();

  const candidates = entries
    .filter((entry) => entry && entry.name && entry.name !== keepName)
    .sort((a, b) => (b.modificationTimeMs ?? 0) - (a.modificationTimeMs ?? 0));

  const kept: Array<{ name: string; modificationTimeMs?: number }> = [];
  for (const entry of candidates) {
    if (
      typeof entry.modificationTimeMs === 'number' &&
      Number.isFinite(entry.modificationTimeMs) &&
      nowMs - entry.modificationTimeMs > maxAgeMs
    ) {
      toDelete.add(entry.name);
      continue;
    }
    kept.push(entry);
  }

  // Reserve 1 slot for `keepName`
  const maxOtherFiles = Math.max(0, maxFiles - 1);
  if (kept.length > maxOtherFiles) {
    for (const overflow of kept.slice(maxOtherFiles)) {
      toDelete.add(overflow.name);
    }
  }

  return Array.from(toDelete);
}

/**
 * Generates a PDF file with an intelligent filename (`Quota Pay - {Merchant} - {YYYY-MM-DD}.pdf`)
 * and opens the platform-native viewer/share sheet on iOS/Android, or browser Save-as-PDF
 * dialog with matching default document title on Web.
 */
export async function exportBillToNamedPdf(
  bill: BillSession,
  options?: PdfLocaleOptions
): Promise<boolean> {
  const html = buildBillPrintableHtml(bill, options);
  const filename = buildBillPdfFilename(bill, options);
  const filenameBase = filename.replace(/\.pdf$/i, '');

  if (Platform.OS === 'web') {
    return invokeWebPrintWithTitle(html, filenameBase);
  }

  try {
    const paperWidth = options?.paperSize === 'Letter' ? 612 : 595;
    const paperHeight = options?.paperSize === 'Letter' ? 792 : 842;
    const printed = await Print.printToFileAsync({
      html,
      width: paperWidth,
      height: paperHeight,
    });
    if (!printed?.uri) {
      await Print.printAsync({ html });
      return true;
    }

    const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
    const cacheDir = FileSystem.cacheDirectory;
    let targetUri = printed.uri;

    if (cacheDir) {
      const exportDir = `${cacheDir.replace(/\/+$/, '')}/pdf-exports/`;
      try {
        await FileSystem.makeDirectoryAsync(exportDir, { intermediates: true });
      } catch {}

      let existingNames: string[] = [];
      try {
        existingNames = await FileSystem.readDirectoryAsync(exportDir);
      } catch {}

      const uniqueName = buildBillPdfFilename(bill, options, existingNames);
      const destUri = `${exportDir}${uniqueName}`;
      await FileSystem.copyAsync({ from: printed.uri, to: destUri });
      targetUri = destUri;

      // Remove redundant source temp PDF created by Print.printToFileAsync
      if (printed.uri !== destUri) {
        try {
          await FileSystem.deleteAsync(printed.uri, { idempotent: true });
        } catch {}
      }

      // Best-effort pruning of stale cached PDF exports (never deletes `uniqueName`)
      try {
        const entryInfos = await Promise.all(
          existingNames.map(async (name) => {
            try {
              const info = await FileSystem.getInfoAsync(`${exportDir}${name}`);
              const modSec = (info as { modificationTime?: number })?.modificationTime;
              return {
                name,
                modificationTimeMs:
                  typeof modSec === 'number' && Number.isFinite(modSec)
                    ? modSec * 1000
                    : undefined,
              };
            } catch {
              return { name, modificationTimeMs: undefined };
            }
          })
        );
        const staleNames = selectStalePdfExportsToPrune(entryInfos, uniqueName);
        for (const stale of staleNames) {
          try {
            await FileSystem.deleteAsync(`${exportDir}${stale}`, { idempotent: true });
          } catch {}
        }
      } catch {}
    }

    if (Platform.OS === 'ios') {
      await Share.share({
        url: targetUri,
        title: filenameBase,
      });
      return true;
    }

    if (Platform.OS === 'android') {
      const IntentLauncher = require('expo-intent-launcher') as typeof import('expo-intent-launcher');
      const contentUri = await FileSystem.getContentUriAsync(targetUri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        type: 'application/pdf',
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      });
      return true;
    }

    await Print.printAsync({ html });
    return true;
  } catch (err) {
    console.warn('Named PDF export failed, falling back to print dialog:', err);
    try {
      await Print.printAsync({ html });
      return true;
    } catch (printErr) {
      console.warn('Print PDF fallback error:', printErr);
      return false;
    }
  }
}

/**
 * Directly invokes conventional printing (AirPrint / Android Print Spooler / browser print).
 * Note: Android's system print spooler controls the filename when choosing "Save as PDF"
 * and may ignore the HTML `<title>`; use `exportBillToNamedPdf` for guaranteed named files.
 */
export async function printBillSummary(
  bill: BillSession,
  options?: PdfLocaleOptions
): Promise<boolean> {
  const html = buildBillPrintableHtml(bill, options);
  const filenameBase = buildBillPdfFilename(bill, options).replace(/\.pdf$/i, '');

  if (Platform.OS === 'web') {
    return invokeWebPrintWithTitle(html, filenameBase);
  }

  try {
    await Print.printAsync({ html });
    return true;
  } catch (err) {
    console.warn('Print PDF error:', err);
    return false;
  }
}

/**
 * Backwards-compatible entry point: defaults to named PDF export on native platforms
 * (and title-hinted print/Save-as-PDF on Web), or direct printing when `options.mode === 'print'`.
 */
export async function exportBillToPrintablePdf(
  bill: BillSession,
  options?: PdfLocaleOptions
): Promise<boolean> {
  if (options?.mode === 'print') {
    return printBillSummary(bill, options);
  }
  return exportBillToNamedPdf(bill, options);
}
