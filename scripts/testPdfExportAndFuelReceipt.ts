import assert from 'node:assert/strict';
import Module from 'node:module';

(globalThis as any).__DEV__ = false;
const origResolve = (Module as any)._resolveFilename;
(Module as any)._resolveFilename = function (request: string, parent: any, isMain: boolean, options: any) {
  if (request === 'react-native') return '__mock_rn__';
  if (request === 'expo-print') return '__mock_print__';
  if (request === 'expo-file-system/legacy' || request === 'expo-file-system') return '__mock_fs__';
  if (request === 'expo-intent-launcher') return '__mock_il__';
  if (request === 'expo-constants') return '__mock_const__';
  if (request === 'expo') return '__mock_expo__';
  if (request === 'expo-web-browser' || request === 'expo-linking' || request === 'expo-auth-session' || request === 'expo-secure-store') return '__mock_expo__';
  if (request.includes('useLanguageStore')) return '__mock_lang__';
  return origResolve.call(this, request, parent, isMain, options);
};
require.cache['__mock_rn__'] = {
  id: '__mock_rn__',
  filename: '__mock_rn__',
  loaded: true,
  exports: { Platform: { OS: 'android' }, Share: { share: async () => ({ action: 'sharedAction' }) } },
} as any;
require.cache['__mock_print__'] = {
  id: '__mock_print__',
  filename: '__mock_print__',
  loaded: true,
  exports: { printAsync: async () => {}, printToFileAsync: async () => ({ uri: 'file:///tmp/print.pdf' }) },
} as any;
require.cache['__mock_fs__'] = { id: '__mock_fs__', filename: '__mock_fs__', loaded: true, exports: {} } as any;
require.cache['__mock_il__'] = { id: '__mock_il__', filename: '__mock_il__', loaded: true, exports: {} } as any;
require.cache['__mock_const__'] = {
  id: '__mock_const__',
  filename: '__mock_const__',
  loaded: true,
  exports: { default: { expoConfig: {} } },
} as any;
require.cache['__mock_expo__'] = { id: '__mock_expo__', filename: '__mock_expo__', loaded: true, exports: { requireNativeModule: () => ({}) } } as any;
require.cache['__mock_lang__'] = { id: '__mock_lang__', filename: '__mock_lang__', loaded: true, exports: { useLanguageStore: { getState: () => ({ language: 'en' }) } } } as any;

const {
  buildBillPdfFilename,
  buildBillPrintableHtml,
  resolveBillDisplayMerchant,
  resolveBillEffectiveDateIso,
  sanitizeFilenameSegment,
} = require('../src/utils/exportBillSummary') as typeof import('../src/utils/exportBillSummary');
const { ReceiptParser } = require('../src/services/ocr/ReceiptParser') as typeof import('../src/services/ocr/ReceiptParser');
const { GeminiReceiptService } = require('../src/services/ai/GeminiReceiptService') as typeof import('../src/services/ai/GeminiReceiptService');
const { calculateBillAllocation, recalculateBillTotalsFromItems } = require('../src/utils/settlementIntegrity') as typeof import('../src/utils/settlementIntegrity');
const { convertBillAmounts } = require('../src/services/currency/ExchangeRateService') as typeof import('../src/services/currency/ExchangeRateService');
const { isUnreliableMerchantName, normalizeReceiptDateIso, parseMeasurementNumber, stripRedundantBillPrefixes } = require('../src/utils/receiptEngine') as typeof import('../src/utils/receiptEngine');
const { DeepLinkService } = require('../src/services/deepLink/DeepLinkService') as typeof import('../src/services/deepLink/DeepLinkService');

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

function makeBaseBill(overrides: Record<string, any> = {}): any {
  return {
    id: 'bill_test_1',
    title: 'Expense: Osteria Brera Milano',
    restaurantName: 'Osteria Brera Milano',
    receiptCategory: 'restaurant',
    receiptDate: '2026-12-23',
    createdAt: '2026-12-28T01:00:00.000Z',
    currency: 'EUR',
    status: 'collecting',
    organizerId: 'org_1',
    participants: [
      { id: 'org_1', name: 'Host User', isOrganizer: true, status: 'pending' },
    ],
    items: [],
    copertoPerPerson: 0,
    tipPercentage: 0,
    taxSummary: {
      subtotal: 0,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0,
      grandTotal: 0,
      taxPrinted: false,
    },
    ...overrides,
  };
}

// 1. Intelligent Filename Tests
test('Preferred filename format for restaurant, grocery, and Turkish fuel fallback', () => {
  assert.equal(
    buildBillPdfFilename(makeBaseBill({ restaurantName: 'Osteria Brera Milano', receiptDate: '2026-12-23' }), { language: 'en' }),
    'Quota Pay - Osteria Brera Milano - 2026-12-23.pdf'
  );
  assert.equal(
    buildBillPdfFilename(makeBaseBill({ restaurantName: 'Supermercato Porta Romana', receiptCategory: 'grocery', receiptDate: '2026-12-23' }), { language: 'en' }),
    'Quota Pay - Supermercato Porta Romana - 2026-12-23.pdf'
  );
  assert.equal(
    buildBillPdfFilename(makeBaseBill({ restaurantName: 'UTTS', title: 'Expense: UTTS', receiptCategory: 'fuel_travel', receiptDate: '2025-01-15' }), { language: 'en' }),
    'Quota Pay - Fuel Purchase - 2025-01-15.pdf'
  );
  assert.equal(
    buildBillPdfFilename(makeBaseBill({ restaurantName: 'UTTS', title: 'Expense: UTTS', receiptCategory: 'fuel_travel', receiptDate: '2025-01-15' }), { language: 'tr' }),
    'Quota Pay - Akaryakıt Alımı - 2025-01-15.pdf'
  );
});

test('Filename strips redundant prefixes, preserves Turkish Unicode, sanitizes invalid chars & collisions', () => {
  assert.equal(stripRedundantBillPrefixes('Bill: Expense: Şehir Fırını'), 'Şehir Fırını');
  const trBill = makeBaseBill({
    restaurantName: 'Bill: Expense: Çağdaş Şarküteri: <Merkez> / Kadıköy?',
    receiptDate: '2026-11-05',
  });
  const fn1 = buildBillPdfFilename(trBill, { language: 'tr' });
  assert.ok(fn1.includes('Çağdaş Şarküteri'), `Expected Turkish chars preserved, got: ${fn1}`);
  assert.ok(!/[<>:"/\\|?*]/.test(fn1), `Expected invalid FS chars removed, got: ${fn1}`);
  assert.ok(!fn1.includes('Bill:') && !fn1.includes('Expense:'));

  const fn2 = buildBillPdfFilename(trBill, { language: 'tr' }, [fn1]);
  assert.ok(fn2.endsWith(' (2).pdf'), `Expected collision suffix (2).pdf, got: ${fn2}`);
  const fn3 = buildBillPdfFilename(trBill, { language: 'tr' }, [fn1, fn2]);
  assert.ok(fn3.endsWith(' (3).pdf'), `Expected collision suffix (3).pdf, got: ${fn3}`);
});

test('Filename excludes tokens, UUIDs, license plates, IBANs, and handles long names', () => {
  const sanitized = sanitizeFilenameSegment(
    'Shell Station 34 ABC 123 https://quotapay.me/j?token=secret TR120006200119000006672315 550e8400-e29b-41d4-a716-446655440000'
  );
  assert.ok(!sanitized.includes('secret'));
  assert.ok(!sanitized.includes('TR1200062'));
  assert.ok(!sanitized.includes('550e8400'));
  assert.ok(!sanitized.includes('34 ABC 123'));

  const longName = 'Very Long Restaurant Name '.repeat(6);
  const longFile = buildBillPdfFilename(makeBaseBill({ restaurantName: longName }), { language: 'en' });
  assert.ok(longFile.length <= 104, `Filename too long (${longFile.length}): ${longFile}`);
  assert.ok(longFile.endsWith('.pdf'));
});

test('Effective date prefers verified receiptDate and falls back to local createdAt', () => {
  assert.equal(normalizeReceiptDateIso('TARİH : 15-01-2025'), '2025-01-15');
  assert.equal(normalizeReceiptDateIso('23.12.2026'), '2026-12-23');
  assert.equal(normalizeReceiptDateIso('32-01-2025'), undefined);
  assert.equal(
    resolveBillEffectiveDateIso(makeBaseBill({ receiptDate: '2025-01-15', createdAt: '2026-12-28T00:00:00.000Z' })),
    '2025-01-15'
  );
  const fallbackIso = resolveBillEffectiveDateIso(makeBaseBill({ receiptDate: undefined, createdAt: '2026-12-23T12:00:00.000Z' }));
  assert.match(fallbackIso, /^\d{4}-\d{2}-\d{2}$/);
});

// 2. Turkish Fuel Receipt & Universal Measurement Regression
test('Turkish decimal measurement parser handles 10,000 LT, 12,456 L, 0,850 kg, 2,50 m', () => {
  assert.deepEqual(parseMeasurementNumber('10,000'), { value: 10, precision: 3 });
  assert.deepEqual(parseMeasurementNumber('12,456'), { value: 12.456, precision: 3 });
  assert.deepEqual(parseMeasurementNumber('0,850'), { value: 0.85, precision: 3 });
  assert.deepEqual(parseMeasurementNumber('2,50'), { value: 2.5, precision: 2 });
  assert.equal(isUnreliableMerchantName('UTTS'), true);
  assert.equal(isUnreliableMerchantName('34 ABC 123'), true);
  assert.equal(isUnreliableMerchantName('Osteria Brera Milano'), false);
});

test('ReceiptParser parses real Turkish fuel receipt with UTTS, 10,000 LT, ₺68.34 KDV, and 15-01-2025 date', () => {
  const parsed = ReceiptParser.parse([
    'UTTS',
    'TARİH : 15-01-2025',
    'SAAT : 14:32',
    '10,000 LT x 41,00',
    'MOTORİN %20 *410,00',
    'TOPKDV *68,34',
    'TOPLAM *410,00',
  ]);
  assert.equal(parsed.receiptCategory, 'fuel_travel');
  assert.equal(parsed.currency, 'TRY');
  assert.equal(parsed.date, '2025-01-15');
  assert.equal(parsed.merchantName, undefined, 'UTTS must never be used as merchant name');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].name, 'MOTORİN');
  assert.equal(parsed.items[0].quantity, 1, 'Measured fuel must stay 1 claimable row');
  assert.equal(parsed.items[0].totalPrice, 410);
  assert.equal(parsed.items[0].vatRate, 20);
  assert.deepEqual(parsed.items[0].measurement, {
    value: 10,
    unit: 'L',
    unitPrice: 41,
    rawUnit: 'LT',
    precision: 3,
  });
  assert.equal(parsed.vatAmount, 68.34, 'Explicit printed KDV must be preserved exactly (1-kuruş difference kept)');
  assert.equal(parsed.taxPrinted, true);
  assert.equal(parsed.total, 410);
  assert.deepEqual(parsed.reconciliation?.issues, []);
});

test('GeminiReceiptService sanitizes UTTS and normalizes measured fuel & exact VAT', () => {
  const normalized = GeminiReceiptService.normalizeReceiptResult({
    restaurantName: 'UTTS',
    receiptDate: '2025-01-15',
    receiptCategory: 'fuel_travel',
    currency: 'TRY',
    items: [
      {
        name: 'MOTORİN',
        quantity: 1,
        unitPrice: 410,
        totalPrice: 410,
        isCoperto: false,
        vatRate: 20,
        measurement: { value: 10, unit: 'LT', unitPrice: 41, precision: 3 },
      },
    ],
    copertoTotal: 0,
    subtotal: 341.66,
    vatAmount: 68.34,
    vatBreakdown: [{ rate: 20, taxAmount: 68.34, inclusive: true }],
    total: 410,
    printedTotalPresent: true,
    taxPrinted: true,
  });
  assert.equal(normalized.restaurantName, '');
  assert.equal(normalized.receiptDate, '2025-01-15');
  assert.equal(normalized.items[0].quantity, 1);
  assert.equal(normalized.items[0].measurement?.unit, 'L');
  assert.equal(normalized.vatAmount, 68.34);
  assert.deepEqual(normalized.reconciliation?.issues, []);
  const lineItems = GeminiReceiptService.toLineItems(normalized);
  assert.deepEqual(lineItems[0].measurement, { value: 10, unit: 'L', unitPrice: 41, precision: 3 });
});

test('PDF renders Turkish fuel receipt with Net ₺341.66, Included VAT ₺68.34, Grand Total ₺410.00, 10.000 L × ₺41.00/L', () => {
  const bill = makeBaseBill({
    title: 'Expense: UTTS',
    restaurantName: 'UTTS',
    receiptCategory: 'fuel_travel',
    receiptDate: '2025-01-15',
    currency: 'TRY',
    participants: [{ id: 'org_1', name: 'Efekan KATI', isOrganizer: true, status: 'pending' }],
    items: [
      {
        id: 'fuel_1',
        name: 'MOTORİN',
        rawText: '10.000 L × 41.00/L',
        quantity: 1,
        unitPrice: 410,
        totalPrice: 410,
        vatRate: 20,
        measurement: { value: 10, unit: 'L', unitPrice: 41, precision: 3 },
        isCoperto: false,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
    ],
    taxSummary: {
      subtotal: 341.66,
      totalVat: 68.34,
      includedTax: 68.34,
      taxPrinted: true,
      vatBreakdown: [{ rate: 20, taxAmount: 68.34, inclusive: true }],
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0,
      grandTotal: 410,
    },
  });
  const html = buildBillPrintableHtml(bill, { language: 'en' });
  assert.ok(html.includes('Fuel Purchase'));
  assert.ok(html.includes('10.000 L × ₺41.00/L'));
  assert.ok(html.includes('₺341.66'));
  assert.ok(html.includes('₺68.34'));
  assert.ok(!html.includes('₺37.27'), 'Must never fabricate 10% VAT');
  assert.ok(!html.includes('₺372.73'), 'Must never fabricate 1/1.1 subtotal');
  // Scenario A: Participant with zero assigned share MUST say "No share assigned", NEVER "Paid"
  assert.ok(html.includes('No share assigned'), 'Zero-share participant must show No share assigned');
  assert.ok(!html.includes('badge-paid">Paid<'), 'Zero-share unclaimed bill must never show Paid badge');
});

// 3. No synthetic / 1.1 VAT fabrication anywhere
test('recalculateBillTotalsFromItems, ExchangeRateService, and DeepLinkService never invent 10% VAT', () => {
  const manualBill = makeBaseBill({
    isManual: true,
    splitMode: 'even',
    manualTotalAmount: 410,
    currency: 'TRY',
    items: [{ id: 'm1', name: 'Fuel', rawText: 'Fuel', quantity: 1, unitPrice: 410, totalPrice: 410, isCoperto: false, assignedParticipantIds: ['org_1'] }],
    taxSummary: { subtotal: 410, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 410, taxPrinted: false },
  });
  const recalc = recalculateBillTotalsFromItems(manualBill, manualBill.items);
  assert.equal(recalc.taxSummary.totalVat, 0);
  assert.equal(recalc.taxSummary.subtotal, 410);
  assert.equal(recalc.taxSummary.taxPrinted, false);

  const fx = convertBillAmounts(manualBill, 'EUR', 0.025, '2026-12-28T00:00:00.000Z');
  assert.equal(fx.taxSummary.totalVat, 0);
  assert.equal(fx.taxSummary.taxPrinted, false);

  const encoded = DeepLinkService.encodeBillData(manualBill);
  const decoded = DeepLinkService.decodeBillData(encoded)!;
  assert.equal(decoded.taxSummary.totalVat, 0);
});

// 4. Scenario B: Partial claim on 10-unit item settled by 1 person must be "Partially claimed", NOT "Paid"
test('Partial claim (2/10 units settled) shows Partially claimed, not Paid; missing VAT row omitted', () => {
  const bill = makeBaseBill({
    restaurantName: 'Fuel Station Sample',
    receiptCategory: 'fuel_travel',
    currency: 'TRY',
    participants: [
      { id: 'org_1', name: 'Alice', isOrganizer: true, status: 'paid', paidAmount: 82, paidCurrency: 'TRY' },
      { id: 'p_2', name: 'Bob', isOrganizer: false, status: 'pending' },
    ],
    items: [
      {
        id: 'it_1',
        name: 'Item Ten Units',
        rawText: '10x Item',
        quantity: 10,
        unitPrice: 41,
        totalPrice: 410,
        isCoperto: false,
        assignedParticipantIds: ['org_1'],
        claimedQuantities: { org_1: 2 },
      },
    ],
    taxSummary: {
      subtotal: 410,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0,
      grandTotal: 410,
      taxPrinted: false,
    },
  });
  const html = buildBillPrintableHtml(bill, { language: 'en' });
  assert.ok(html.includes('Partially claimed'), '2/10 claimed item must show Partially claimed');
  assert.ok(html.includes('No share assigned'), 'Bob with 0 share must show No share assigned');
  assert.ok(!html.includes('Included VAT') && !html.includes('Additional VAT'), 'Missing VAT must be omitted');
});

// 5. Phase 5A €497 / 8 rounding regression
test('Restaurant €497.00 split among 8 remains exactly 4×€62.13 + 4×€62.12', () => {
  const participants = Array.from({ length: 8 }, (_, i) => ({
    id: i === 0 ? 'org_1' : `p_${i}`,
    name: `Guest ${i + 1}`,
    isOrganizer: i === 0,
    status: i === 0 ? 'paid' : 'pending',
    ...(i === 0 ? { paidAmount: 62.13, paidCurrency: 'EUR' } : {}),
  }));
  const bill = makeBaseBill({
    splitMode: 'even',
    manualTotalAmount: 497,
    participants,
    includedParticipantIds: participants.map((p) => p.id),
    taxSummary: { subtotal: 451.82, totalVat: 45.18, includedTax: 45.18, taxPrinted: true, copertoTotal: 24, serviceCharge: 0, discount: 10, grandTotal: 497 },
  });
  const alloc = calculateBillAllocation(bill);
  const minors = participants.map((p) => alloc.byParticipantId[p.id].totalDueMinor).sort((a, b) => b - a);
  assert.deepEqual(minors, [6213, 6213, 6213, 6213, 6212, 6212, 6212, 6212]);
  assert.equal(minors.reduce((s, n) => s + n, 0), 49700);
});

// 6. All 6 locales, XSS escaping, and zero external resource requests
test('All 6 locales render cleanly without XSS or external resource URLs', () => {
  const bill = makeBaseBill({
    restaurantName: '<script>alert(1)</script> Café',
    participants: [{ id: 'org_1', name: '<b>Bob</b>', isOrganizer: true, status: 'pending' }],
    items: [{ id: 'i1', name: '<img src=x onerror=alert(1)>', rawText: 'x', quantity: 1, unitPrice: 12, totalPrice: 12, isCoperto: false, assignedParticipantIds: [] }],
    taxSummary: { subtotal: 12, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 12, taxPrinted: false },
  });
  for (const lang of ['en', 'it', 'tr', 'es', 'de', 'fr'] as const) {
    const html = buildBillPrintableHtml(bill, { language: lang });
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!/(?:src|href)=["']https?:\/\//i.test(html), `External URL found in ${lang} HTML`);
    assert.ok(!/@import\s+url\(/i.test(html));
    assert.ok(html.includes('&lt;script&gt;'));
  }
});

console.log(`\nALL ${passed} PDF EXPORT, FILENAME, FUEL RECEIPT & VAT CONSISTENCY TESTS PASSED!`);
