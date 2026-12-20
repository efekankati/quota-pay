import { Platform } from 'react-native';
import * as Print from 'expo-print';
import { BillSession } from '../types/bill';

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
  const code = (currency || 'EUR').toUpperCase();
  if (code === 'EUR') return '€';
  if (code === 'USD') return '$';
  if (code === 'GBP') return '£';
  if (code === 'TRY') return '₺';
  return `${code} `;
}

function resolveItemPaidStatus(bill: BillSession, assignedIds: string[]): string {
  if (!assignedIds || assignedIds.length === 0) return 'Unclaimed';
  const assignedParticipants = bill.participants.filter((p) => assignedIds.includes(p.id));
  if (assignedParticipants.length === 0) return 'Unpaid';
  if (assignedParticipants.every((p) => p.status === 'paid')) return 'Paid';
  if (assignedParticipants.some((p) => p.status === 'pending_confirmation')) {
    return 'Pending Verification';
  }
  return 'Unpaid';
}

/**
 * Builds the print-styled HTML receipt report used for both Web printing and
 * native iOS/Android PDF generation via `expo-print`.
 */
export function buildBillPrintableHtml(bill: BillSession): string {
  const sym = getCurrencySymbol(bill.currency);
  const participantMap = new Map(bill.participants.map((p) => [p.id, p.name]));
  const dateStr = (() => {
    try {
      return new Date(bill.createdAt).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return (bill.createdAt || new Date().toISOString()).slice(0, 10);
    }
  })();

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
                : 'Unclaimed';
            return `
              <tr>
                <td>${escapeHtml(item.name)}</td>
                <td class="num">${escapeHtml(item.quantity)}</td>
                <td class="num">${escapeHtml(sym)}${item.unitPrice.toFixed(2)}</td>
                <td class="num"><strong>${escapeHtml(sym)}${item.totalPrice.toFixed(2)}</strong></td>
                <td>${escapeHtml(names)}</td>
                <td>${escapeHtml(resolveItemPaidStatus(bill, claimedArr))}</td>
              </tr>
            `;
          })
          .join('')
      : `
        <tr>
          <td>${escapeHtml(bill.title || bill.restaurantName)}</td>
          <td class="num">1</td>
          <td class="num">${escapeHtml(sym)}${(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0).toFixed(2)}</td>
          <td class="num"><strong>${escapeHtml(sym)}${(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0).toFixed(2)}</strong></td>
          <td>${escapeHtml(bill.participants.map((p) => p.name).join(', '))}</td>
          <td>${escapeHtml(bill.status)}</td>
        </tr>
      `;

  const participantRowsHtml = bill.participants
    .map((p) => {
      const statusLabel =
        p.status === 'paid'
          ? 'Paid'
          : p.status === 'pending_confirmation'
          ? 'Pending Verification'
          : 'Unpaid';
      const amount = p.paidAmount ?? p.owedAmount ?? 0;
      return `
        <tr>
          <td>${escapeHtml(p.name)}</td>
          <td>${escapeHtml(statusLabel)}</td>
          <td class="num">${escapeHtml(sym)}${amount.toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  const subtotal = bill.taxSummary?.subtotal ?? 0;
  const coperto = (bill.taxSummary?.copertoTotal ?? 0) + (bill.taxSummary?.serviceCharge ?? 0);
  const vat = bill.taxSummary?.totalVat ?? 0;
  const grandTotal = bill.taxSummary?.grandTotal ?? bill.manualTotalAmount ?? 0;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>QuotaPay Receipt — ${escapeHtml(bill.restaurantName)}</title>
  <style>
    * { box-sizing: border-box; }
    @page { margin: 18mm 14mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      color: #1A1412;
      margin: 0;
      padding: 24px;
      background: #FFFFFF;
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
    h1 { margin: 0 0 4px 0; font-size: 22px; line-height: 1.2; }
    .meta { color: #6B5E58; font-size: 13px; }
    .brand { font-weight: 800; color: #FF5A1F; font-size: 13px; letter-spacing: 0.6px; white-space: nowrap; }
    h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.6px; color: #6B5E58; margin: 24px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border-bottom: 1px solid #EAE2DD; padding: 8px 6px; text-align: left; }
    th { font-size: 11px; text-transform: uppercase; color: #6B5E58; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals { margin-top: 20px; width: 280px; max-width: 100%; margin-left: auto; font-size: 13px; }
    .totals-row { display: flex; justify-content: space-between; padding: 4px 0; font-variant-numeric: tabular-nums; }
    .totals-grand { border-top: 2px solid #1A1412; margin-top: 6px; padding-top: 8px; font-weight: 800; font-size: 16px; }
    .footer { margin-top: 36px; font-size: 11px; color: #8A7E78; text-align: center; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapeHtml(bill.restaurantName)}</h1>
      <div class="meta">${escapeHtml(bill.title)} · ${escapeHtml(dateStr)}</div>
    </div>
    <div class="brand">QUOTAPAY RECEIPT</div>
  </div>

  <h2>Itemized Breakdown</h2>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        <th class="num">Unit</th>
        <th class="num">Total</th>
        <th>Claimed By</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>${itemsRowsHtml}</tbody>
  </table>

  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${escapeHtml(sym)}${subtotal.toFixed(2)}</span></div>
    <div class="totals-row"><span>Coperto / Service</span><span>${escapeHtml(sym)}${coperto.toFixed(2)}</span></div>
    <div class="totals-row"><span>VAT</span><span>${escapeHtml(sym)}${vat.toFixed(2)}</span></div>
    <div class="totals-row totals-grand"><span>Grand Total</span><span>${escapeHtml(sym)}${grandTotal.toFixed(2)}</span></div>
  </div>

  <h2>Participants</h2>
  <table>
    <thead>
      <tr>
        <th>Participant</th>
        <th>Status</th>
        <th class="num">Recorded</th>
      </tr>
    </thead>
    <tbody>${participantRowsHtml}</tbody>
  </table>

  <div class="footer">Generated by QuotaPay · Zero-fee peer-to-peer bill splitting</div>
</body>
</html>`;
}

/**
 * Generates and actually opens the print / Save-as-PDF dialog on both Web and Mobile.
 * - On Web: prints via a hidden off-screen iframe (popup-blocker safe), falling back to a new window.
 * - On iOS & Android: opens the native AirPrint / Android Print Spooler dialog via `expo-print`.
 */
export async function exportBillToPrintablePdf(bill: BillSession): Promise<boolean> {
  const html = buildBillPrintableHtml(bill);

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
