import { Platform } from 'react-native';
import * as Print from 'expo-print';
import { BillSession } from '../types/bill';
import { SupportedLanguage, TRANSLATIONS, TranslationKey } from '../i18n/translations';
import { useLanguageStore } from '../store/useLanguageStore';
import {
  formatAmount,
  fromScaledMinorUnits,
  formatCurrency,
  getCurrencyDecimals,
  getCurrencySymbol as resolveCurrencySymbol,
} from './formatCurrency';
import {
  calculateBillAllocation,
  getNetLineTotalMinor,
} from './settlementIntegrity';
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
}

const BCP47_LOCALES: Record<SupportedLanguage, string> = {
  en: 'en-GB',
  it: 'it-IT',
  tr: 'tr-TR',
  es: 'es-ES',
  de: 'de-DE',
  fr: 'fr-FR',
};

function escapeHtml(value: string | number | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCurrencySymbol(currency?: string): string {
  return resolveCurrencySymbol(currency);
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

function formatBillDate(createdAt: string | undefined, locale: string): string {
  const raw = createdAt || new Date().toISOString();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.slice(0, 10);
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(parsed);
  } catch {
    return raw.slice(0, 10);
  }
}

function formatBillTitleMeta(
  rawTitle: string | undefined,
  restaurantName: string | undefined,
  t: PdfTranslateFn
): string {
  const prefix = t('pdfBillMetaPrefix', 'Bill:');
  const trimmed = (rawTitle || '').trim();
  if (!trimmed) {
    return restaurantName ? `${prefix} ${restaurantName}` : '';
  }
  // Replace only the app-generated English "Bill:" prefix while keeping the user's bill/restaurant name untouched
  const stripped = trimmed.replace(/^bill\s*:\s*/i, '');
  return `${prefix} ${stripped}`;
}

function resolveParticipantStatusLabel(status: string | undefined, t: PdfTranslateFn): string {
  if (status === 'paid') return t('pdfStatusPaid', 'Paid');
  if (status === 'pending_confirmation') return t('pdfStatusPending', 'Pending Verification');
  return t('pdfStatusUnpaid', 'Unpaid');
}

function resolveBillStatusLabel(status: string | undefined, t: PdfTranslateFn): string {
  const normalized = (status || '').toLowerCase();
  if (normalized === 'settled' || normalized === 'paid') return t('pdfStatusPaid', 'Paid');
  if (normalized === 'partial') return t('pdfStatusPartial', 'Partial');
  if (normalized === 'pending' || normalized === 'pending_confirmation') {
    return t('pdfStatusPending', 'Pending Verification');
  }
  if (normalized === 'open' || normalized === 'active') return t('pdfStatusOpen', 'Open');
  return t('pdfStatusUnpaid', 'Unpaid');
}

function resolveItemPaidStatus(
  bill: BillSession,
  allocation: ReturnType<typeof calculateBillAllocation>,
  assignedIds: string[],
  t: PdfTranslateFn
): string {
  if (!assignedIds || assignedIds.length === 0) {
    return t('pdfStatusUnclaimed', 'Unclaimed');
  }
  const assignedParticipants = bill.participants.filter((p) => assignedIds.includes(p.id));
  if (assignedParticipants.length === 0) {
    return t('pdfStatusUnpaid', 'Unpaid');
  }
  const paidCount = assignedParticipants.filter(p => allocation.byParticipantId[p.id].isSettledInBillCurrency).length;
  if (paidCount === assignedParticipants.length) {
    return t('pdfStatusPaid', 'Paid');
  }
  if (paidCount > 0) {
    return t('pdfStatusPartial', 'Partial');
  }
  if (assignedParticipants.some((p) => p.status === 'pending_confirmation')) {
    return t('pdfStatusPending', 'Pending Verification');
  }
  return t('pdfStatusUnpaid', 'Unpaid');
}

/**
 * Builds the localized, print-styled HTML receipt report used for both Web printing
 * and native iOS/Android PDF generation via `expo-print`.
 */
export function buildBillPrintableHtml(bill: BillSession, options?: PdfLocaleOptions): string {
  const storeState = useLanguageStore.getState();
  const lang: SupportedLanguage = options?.language || storeState.language || 'en';
  const locale = options?.locale || BCP47_LOCALES[lang] || 'en-GB';
  const t: PdfTranslateFn = options?.t || createFallbackTranslator(lang);

  const billCurrency = bill.currency || 'EUR';
  const decimals = getCurrencyDecimals(billCurrency);
  const allocation = calculateBillAllocation(bill);
  const sym = getCurrencySymbol(billCurrency);
  const participantMap = new Map(bill.participants.map((p) => [p.id, p.name]));
  const dateStr = formatBillDate(bill.createdAt, locale);
  const billMetaText = formatBillTitleMeta(bill.title, bill.restaurantName, t);
  const metaLine = billMetaText ? `${billMetaText} · ${dateStr}` : dateStr;

  const unclaimedLabel = t('pdfStatusUnclaimed', 'Unclaimed');

  const itemsRowsHtml =
    bill.items && bill.items.length > 0
      ? bill.items
          .map((item) => {
            const claimIds = new Set<string>(item.assignedParticipantIds || []);
            Object.entries(item.claimedQuantities || {}).forEach(([pId, qty]) => {
              if (qty > 0) claimIds.add(pId);
            });
            const claimedArr = Array.from(claimIds);
            const names =
              claimedArr.length > 0
                ? claimedArr.map((id) => participantMap.get(id) || id).join(', ')
                : unclaimedLabel;
            return `
              <tr>
                <td class="col-item wrap">${escapeHtml(item.name)}</td>
                <td class="col-qty num">${escapeHtml(item.quantity)}</td>
                <td class="col-unit num">${escapeHtml(formatCurrency(item.unitPrice, billCurrency, { decimals }))}</td>
                <td class="col-total num"><strong>${escapeHtml(formatCurrency(fromScaledMinorUnits(getNetLineTotalMinor(item, billCurrency), billCurrency), billCurrency, { decimals }))}</strong></td>
                <td class="col-claimed wrap">${escapeHtml(names)}</td>
                <td class="col-status wrap">${escapeHtml(resolveItemPaidStatus(bill, allocation, claimedArr, t))}</td>
              </tr>
            `;
          })
          .join('')
      : `
        <tr>
          <td class="col-item wrap">${escapeHtml(bill.title || bill.restaurantName)}</td>
          <td class="col-qty num">1</td>
          <td class="col-unit num">${escapeHtml(formatCurrency(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0, billCurrency, { decimals }))}</td>
          <td class="col-total num"><strong>${escapeHtml(formatCurrency(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0, billCurrency, { decimals }))}</strong></td>
          <td class="col-claimed wrap">${escapeHtml(bill.participants.map((p) => p.name).join(', '))}</td>
          <td class="col-status wrap">${escapeHtml(resolveBillStatusLabel(allocation.isFullySettled ? 'settled' : 'collecting', t))}</td>
        </tr>
      `;

  const participantRowsHtml = bill.participants
    .map((p) => {
      const alloc = allocation.byParticipantId[p.id];
      const isSettled = alloc.isSettledInBillCurrency;
      const statusLabel = p.needsAdjustment
        ? t('needsAdjustmentBadge', 'Needs adjustment')
        : isSettled
        ? t('pdfStatusPaid', 'Paid')
        : resolveParticipantStatusLabel(p.status === 'paid' ? 'pending' : p.status, t);
      const amount = isSettled ? alloc.totalDue : alloc.remainingDue;
      return `
        <tr>
          <td class="p-col-name wrap">${escapeHtml(p.name)}</td>
          <td class="p-col-status wrap">${escapeHtml(statusLabel)}</td>
          <td class="p-col-recorded num">${escapeHtml(formatCurrency(amount, billCurrency, { decimals }))}</td>
        </tr>
      `;
    })
    .join('');

  const subtotal = bill.taxSummary?.subtotal ?? 0;
  const coperto = (bill.taxSummary?.copertoTotal ?? 0) + (bill.taxSummary?.serviceCharge ?? 0);
  const discount = allocation.effectiveDiscount;
  const vat = bill.taxSummary?.totalVat ?? 0;
  const grandTotal = allocation.receiptTotal;
  const tipTotal = allocation.totalTip;
  const payableTotal = allocation.payableTotal;
  const unallocatedTotal = allocation.unallocatedPreTip;
  const showCopertoInPdf = coperto > 0 || !bill.receiptCategory || bill.receiptCategory === 'restaurant';

  const fxNoteHtml =
    bill.originalCurrency &&
    bill.exchangeRate &&
    Number.isFinite(bill.exchangeRate) &&
    bill.exchangeRate > 0 &&
    bill.originalCurrency.toUpperCase() !== (bill.currency || 'EUR').toUpperCase()
      ? `<div style="margin:12px 0 0;padding:8px 12px;border-radius:8px;background:#FFF4EE;border:1px solid #FF5A1F33;font-size:12px;color:#4A3F3A;font-weight:600;">${escapeHtml(
          t('fxConvertedBanner', {
            from: bill.originalCurrency.toUpperCase(),
            to: (bill.currency || 'EUR').toUpperCase(),
            rate: formatExchangeRate(bill.exchangeRate),
          })
        )}${bill.convertedAt ? ` (${escapeHtml(bill.convertedAt.slice(0, 10))})` : ''}</div>`
      : '';

  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(t('pdfDocTitle', 'QuotaPay Receipt'))} — ${escapeHtml(bill.restaurantName)}</title>
  <style>
    * { box-sizing: border-box; }
    @page { margin: 16mm 13mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", "Liberation Sans", Helvetica, Arial, sans-serif;
      color: #1A1412;
      margin: 0;
      padding: 24px;
      background: #FFFFFF;
      -webkit-font-smoothing: antialiased;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #FF5A1F;
      padding-bottom: 16px;
      margin-bottom: 24px;
      gap: 16px;
    }
    h1 {
      margin: 0 0 4px 0;
      font-size: 21px;
      line-height: 1.25;
      overflow-wrap: break-word;
    }
    .meta {
      color: #6B5E58;
      font-size: 13px;
      line-height: 1.4;
      overflow-wrap: break-word;
    }
    .brand {
      font-weight: 800;
      color: #FF5A1F;
      font-size: 12px;
      letter-spacing: 0.6px;
      text-transform: uppercase;
      white-space: nowrap;
      flex-shrink: 0;
    }
    h2 {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.6px;
      color: #6B5E58;
      margin: 24px 0 8px;
    }
    table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    th, td {
      border-bottom: 1px solid #EAE2DD;
      padding: 8px 5px;
      text-align: left;
      vertical-align: top;
    }
    th {
      font-size: 10px;
      line-height: 1.25;
      text-transform: uppercase;
      letter-spacing: 0.3px;
      color: #6B5E58;
      overflow-wrap: break-word;
      word-break: normal;
      hyphens: auto;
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
    .col-item { width: 27%; }
    .col-qty { width: 8%; }
    .col-unit { width: 12%; }
    .col-total { width: 13%; }
    .col-claimed { width: 23%; }
    .col-status { width: 17%; }
    .p-col-name { width: 46%; }
    .p-col-status { width: 34%; }
    .p-col-recorded { width: 20%; }
    .totals {
      margin-top: 20px;
      width: 300px;
      max-width: 100%;
      margin-left: auto;
      font-size: 13px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 0;
      font-variant-numeric: tabular-nums;
    }
    .totals-row span:last-child {
      white-space: nowrap;
      text-align: right;
    }
    .totals-grand {
      border-top: 2px solid #1A1412;
      margin-top: 6px;
      padding-top: 8px;
      font-weight: 800;
      font-size: 15.5px;
    }
    .footer {
      margin-top: 36px;
      font-size: 11px;
      color: #8A7E78;
      text-align: center;
      line-height: 1.4;
    }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapeHtml(bill.restaurantName)}</h1>
      <div class="meta">${escapeHtml(metaLine)}</div>
    </div>
    <div class="brand">${escapeHtml(t('pdfReceiptBadge', 'QUOTAPAY RECEIPT'))}</div>
  </div>
  ${fxNoteHtml}

  <h2>${escapeHtml(t('pdfSectionItems', 'Itemized Breakdown'))}</h2>
  <table>
    <thead>
      <tr>
        <th class="col-item">${escapeHtml(t('pdfColItem', 'Item'))}</th>
        <th class="col-qty num">${escapeHtml(t('pdfColQty', 'Qty'))}</th>
        <th class="col-unit num">${escapeHtml(t('pdfColUnit', 'Unit'))}</th>
        <th class="col-total num">${escapeHtml(t('pdfColTotal', 'Total'))}</th>
        <th class="col-claimed">${escapeHtml(t('pdfColClaimedBy', 'Claimed By'))}</th>
        <th class="col-status">${escapeHtml(t('pdfColStatus', 'Status'))}</th>
      </tr>
    </thead>
    <tbody>${itemsRowsHtml}</tbody>
  </table>

  <div class="totals">
    <div class="totals-row"><span>${escapeHtml(t('subtotal', 'Subtotal'))}</span><span>${escapeHtml(sym)}${formatAmount(subtotal, decimals)}</span></div>
    ${showCopertoInPdf ? `<div class="totals-row"><span>${escapeHtml(t('pdfCopertoService', 'Coperto / Service'))}</span><span>${escapeHtml(sym)}${formatAmount(coperto, decimals)}</span></div>` : ''}
    ${discount > 0 ? `<div class="totals-row"><span>${escapeHtml(t('discountRow', 'Discount'))}</span><span>-${escapeHtml(sym)}${formatAmount(discount, decimals)}</span></div>` : ''}
    <div class="totals-row"><span>${escapeHtml(t('vat', 'VAT'))}</span><span>${escapeHtml(sym)}${formatAmount(vat, decimals)}</span></div>
    ${tipTotal > 0 ? `<div class="totals-row"><span>${escapeHtml(t('tipSectionLabel', 'Tip'))}</span><span>${escapeHtml(sym)}${formatAmount(tipTotal, decimals)}</span></div>` : ''}
    ${unallocatedTotal > 0 ? `<div class="totals-row"><span>${escapeHtml(t('pdfStatusUnclaimed', 'Unclaimed'))}</span><span>${escapeHtml(sym)}${formatAmount(unallocatedTotal, decimals)}</span></div>` : ''}
    <div class="totals-row totals-grand"><span>${escapeHtml(tipTotal > 0 ? t('totalDueLabel', 'Total Payable') : t('pdfGrandTotal', 'Grand Total'))}</span><span>${escapeHtml(sym)}${formatAmount(tipTotal > 0 ? payableTotal : grandTotal, decimals)}</span></div>
  </div>

  <h2>${escapeHtml(t('pdfSectionParticipants', 'Participants'))}</h2>
  <table>
    <thead>
      <tr>
        <th class="p-col-name">${escapeHtml(t('pdfColParticipant', 'Participant'))}</th>
        <th class="p-col-status">${escapeHtml(t('pdfColStatus', 'Status'))}</th>
        <th class="p-col-recorded num">${escapeHtml(t('pdfColRecorded', 'Recorded'))}</th>
      </tr>
    </thead>
    <tbody>${participantRowsHtml}</tbody>
  </table>

  <div class="footer">${escapeHtml(t('pdfFooter', 'Generated by QuotaPay · Zero-fee peer-to-peer bill splitting'))}</div>
</body>
</html>`;
}

/**
 * Generates and opens the localized print / Save-as-PDF dialog on both Web and Mobile.
 * - On Web: prints via a hidden off-screen iframe (popup-blocker safe), falling back to a new window.
 * - On iOS & Android: opens the native AirPrint / Android Print Spooler dialog via `expo-print`.
 */
export async function exportBillToPrintablePdf(
  bill: BillSession,
  options?: PdfLocaleOptions
): Promise<boolean> {
  const html = buildBillPrintableHtml(bill, options);

  if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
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

        // Allow layout/fonts to settle before invoking the browser's Print / Save as PDF dialog
        setTimeout(() => {
          try {
            frameWin.focus();
            frameWin.print();
          } catch {
            cleanup();
          }
          // Safety cleanup in case afterprint does not fire on some mobile browsers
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
      return false;
    }
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    setTimeout(() => {
      try {
        printWin.focus();
        printWin.print();
      } catch {}
    }, 200);
    return true;
  }

  try {
    await Print.printAsync({ html });
    return true;
  } catch (err) {
    console.warn('Print PDF error:', err);
    return false;
  }
}
