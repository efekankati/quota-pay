import { Platform, Share } from 'react-native';
import { BillSession } from '../types/bill';

/**
 * Escapes a single CSV cell per RFC-4180.
 */
function escapeCsvCell(value: string | number | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value: string | number | undefined | null): string {
  const str = value === undefined || value === null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getSafeFilenameSlug(restaurantName: string): string {
  const slug = (restaurantName || 'receipt')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'receipt';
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
 * Generates an RFC-4180 escaped CSV of the bill items and summary totals.
 * On web, triggers a browser file download; on native mobile, opens the system Share sheet.
 */
export async function exportBillToCsv(bill: BillSession): Promise<boolean> {
  const participantMap = new Map(bill.participants.map((p) => [p.id, p.name]));

  const rows: string[][] = [
    ['Item', 'Qty', 'Unit Price', 'Line Total', 'Claimed By', 'Paid Status'],
  ];

  if (bill.items && bill.items.length > 0) {
    bill.items.forEach((item) => {
      const claimIds = new Set<string>(item.assignedParticipantIds || []);
      Object.entries(item.claimedQuantities || {}).forEach(([pId, qty]) => {
        if (qty > 0) claimIds.add(pId);
      });
      const claimedIdsArr = Array.from(claimIds);
      const claimedNames =
        claimedIdsArr.length > 0
          ? claimedIdsArr.map((id) => participantMap.get(id) || id).join('; ')
          : 'Unclaimed';

      rows.push([
        item.name,
        String(item.quantity),
        item.unitPrice.toFixed(2),
        item.totalPrice.toFixed(2),
        claimedNames,
        resolveItemPaidStatus(bill, claimedIdsArr),
      ]);
    });
  } else {
    const total = bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0;
    const allNames = bill.participants.map((p) => p.name).join('; ');
    const allIds = bill.participants.map((p) => p.id);
    rows.push([
      bill.title || bill.restaurantName,
      '1',
      total.toFixed(2),
      total.toFixed(2),
      allNames,
      resolveItemPaidStatus(bill, allIds),
    ]);
  }

  const subtotal = bill.taxSummary?.subtotal ?? 0;
  const copertoAndService =
    (bill.taxSummary?.copertoTotal ?? 0) + (bill.taxSummary?.serviceCharge ?? 0);
  const totalVat = bill.taxSummary?.totalVat ?? 0;
  const grandTotal = bill.taxSummary?.grandTotal ?? bill.manualTotalAmount ?? 0;

  rows.push([]);
  rows.push(['Subtotal', '', '', subtotal.toFixed(2), '', '']);
  rows.push(['Coperto / Service', '', '', copertoAndService.toFixed(2), '', '']);
  rows.push(['VAT', '', '', totalVat.toFixed(2), '', '']);
  rows.push(['Grand Total', '', '', grandTotal.toFixed(2), '', bill.currency || 'EUR']);

  const csvContent = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
  const datePart = (bill.createdAt || new Date().toISOString()).slice(0, 10);
  const filename = `quotapay-${getSafeFilenameSlug(bill.restaurantName)}-${datePart}.csv`;

  if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  try {
    await Share.share({
      message: csvContent,
      title: filename,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens a clean, self-contained print-styled receipt report window on web and invokes `window.print()`.
 */
export function exportBillToPrintablePdf(bill: BillSession): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return false;
  }

  const printWin = window.open('', '_blank', 'width=840,height=960');
  if (!printWin) {
    return false;
  }

  const participantMap = new Map(bill.participants.map((p) => [p.id, p.name]));
  const dateStr = (() => {
    try {
      return new Date(bill.createdAt).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return bill.createdAt.slice(0, 10);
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
                <td class="num">€${item.unitPrice.toFixed(2)}</td>
                <td class="num"><strong>€${item.totalPrice.toFixed(2)}</strong></td>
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
          <td class="num">€${(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0).toFixed(2)}</td>
          <td class="num"><strong>€${(bill.manualTotalAmount ?? bill.taxSummary?.grandTotal ?? 0).toFixed(2)}</strong></td>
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
          <td class="num">€${amount.toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  const subtotal = bill.taxSummary?.subtotal ?? 0;
  const coperto = (bill.taxSummary?.copertoTotal ?? 0) + (bill.taxSummary?.serviceCharge ?? 0);
  const vat = bill.taxSummary?.totalVat ?? 0;
  const grandTotal = bill.taxSummary?.grandTotal ?? bill.manualTotalAmount ?? 0;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>QuotaPay Receipt — ${escapeHtml(bill.restaurantName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      color: #1A1412;
      margin: 0;
      padding: 32px;
      background: #FFFFFF;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #FF5A1F;
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    h1 { margin: 0 0 4px 0; font-size: 22px; }
    .meta { color: #6B5E58; font-size: 13px; }
    .brand { font-weight: 800; color: #FF5A1F; font-size: 14px; letter-spacing: 0.5px; }
    h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.6px; color: #6B5E58; margin: 24px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border-bottom: 1px solid #EAE2DD; padding: 8px 6px; text-align: left; }
    th { font-size: 11px; text-transform: uppercase; color: #6B5E58; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .totals { margin-top: 20px; width: 280px; margin-left: auto; font-size: 13px; }
    .totals-row { display: flex; justify-content: space-between; padding: 4px 0; }
    .totals-grand { border-top: 2px solid #1A1412; margin-top: 6px; padding-top: 8px; font-weight: 800; font-size: 16px; }
    .footer { margin-top: 36px; font-size: 11px; color: #8A7E78; text-align: center; }
    @media print {
      body { padding: 16px; }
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
    <div class="totals-row"><span>Subtotal</span><span>€${subtotal.toFixed(2)}</span></div>
    <div class="totals-row"><span>Coperto / Service</span><span>€${coperto.toFixed(2)}</span></div>
    <div class="totals-row"><span>VAT</span><span>€${vat.toFixed(2)}</span></div>
    <div class="totals-row totals-grand"><span>Grand Total</span><span>€${grandTotal.toFixed(2)}</span></div>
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
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.print(); }, 150);
    });
  </script>
</body>
</html>`;

  printWin.document.open();
  printWin.document.write(html);
  printWin.document.close();
  return true;
}
