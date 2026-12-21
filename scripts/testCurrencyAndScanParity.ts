import { detectCurrencyFromText, normalizeCurrencyCode } from '../src/utils/currencyDetection';
import { ReceiptParser } from '../src/services/ocr/ReceiptParser';
import { convertBillAmounts } from '../src/services/currency/ExchangeRateService';
import { calculateParticipantShare } from '../src/utils/settlementIntegrity';
import { BillSession } from '../src/types/bill';

let passed = 0;
let failed = 0;

function assertEq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    console.error(`FAIL: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    failed += 1;
  } else {
    console.log(`PASS: ${label}`);
    passed += 1;
  }
}

function assertClose(actual: number, expected: number, label: string, eps = 0.005): void {
  if (Math.abs(actual - expected) > eps) {
    console.error(`FAIL: ${label} — expected ${expected}, got ${actual}`);
    failed += 1;
  } else {
    console.log(`PASS: ${label}`);
    passed += 1;
  }
}

console.log('=== Currency Detection & Normalization ===');
assertEq(normalizeCurrencyCode('₺'), 'TRY', 'normalize ₺ -> TRY');
assertEq(normalizeCurrencyCode('TL'), 'TRY', 'normalize TL -> TRY');
assertEq(normalizeCurrencyCode('€'), 'EUR', 'normalize € -> EUR');
assertEq(normalizeCurrencyCode('$'), 'USD', 'normalize $ -> USD');
assertEq(normalizeCurrencyCode('£'), 'GBP', 'normalize £ -> GBP');
assertEq(normalizeCurrencyCode('CHF'), 'CHF', 'normalize CHF -> CHF');
assertEq(normalizeCurrencyCode('zł'), 'PLN', 'normalize zł -> PLN');
assertEq(normalizeCurrencyCode('TRY (₺)'), 'TRY', 'normalize label TRY (₺) -> TRY');

assertEq(detectCurrencyFromText('KEBAPCI AHMET\n1x Iskender 350,00 ₺\nTOPKDV 31,82'), 'TRY', '₺ symbol -> TRY');
assertEq(detectCurrencyFromText('KAHVE DUNYASI\nLatte 120.00 TL\nTOPLAM 120.00'), 'TRY', 'TL code -> TRY');
assertEq(detectCurrencyFromText('RESTAURANT ISTANBUL\nKDV %10 45,00\nGENEL TOPLAM 495,00'), 'TRY', 'KDV cue -> TRY');
assertEq(detectCurrencyFromText('TRATTORIA DA ENZO\nP.IVA 12345678901\nCoperto 6,00\nIVA 10% 4,50'), 'EUR', 'P.IVA/IVA/Coperto -> EUR');
assertEq(detectCurrencyFromText('BISTRO PARIS\nPizza 14,50 €\nTotal 14,50 €'), 'EUR', '€ symbol -> EUR');
assertEq(detectCurrencyFromText('JOES DINER\nBurger $18.50\nTotal $18.50'), 'USD', '$ symbol -> USD');
assertEq(detectCurrencyFromText('PUB LONDON\nFish & Chips £16.00\nTotal £16.00'), 'GBP', '£ symbol -> GBP');
assertEq(detectCurrencyFromText('CAFE ZURICH\nCH-8001 Zurich\nMwSt 8.1%\nTotal 24.00'), 'CHF', 'Swiss MwSt -> CHF');
assertEq(detectCurrencyFromText('GASTHOF MUNCHEN\nSchnitzel 18,90\nMwSt 19% 3,02'), 'EUR', 'German MwSt -> EUR');
assertEq(detectCurrencyFromText('PIEROGARNIA KRAKOW\nPierogi 32,00 zł\nNIP 1234567890'), 'PLN', 'Polish zł/NIP -> PLN');

const turkishParsed = ReceiptParser.parse([
  'NUSR-ET ISTANBUL',
  '2x Ayran 180,00 TL',
  '1x Adana Kebap 420,00 TL',
  'KDV 10% 54,55',
  'TOPLAM 600,00 TL',
]);
assertEq(turkishParsed.currency, 'TRY', 'ReceiptParser detects TRY on Turkish receipt');

console.log('\n=== FX Conversion Math & Rounding Consistency ===');
const sampleScannedBill: BillSession = {
  id: 'bill_fx_1',
  title: 'Istanbul Dinner',
  restaurantName: 'Karakoy Lokantasi',
  createdAt: '2026-12-21T20:00:00.000Z',
  currency: 'TRY',
  status: 'itemizing',
  organizerId: 'org_1',
  isManual: false,
  splitMode: 'by_item',
  participants: [
    { id: 'org_1', name: 'Efe', isOrganizer: true, status: 'pending' },
    { id: 'p_2', name: 'Marco', isOrganizer: false, status: 'pending' },
    { id: 'p_3', name: 'Sara', isOrganizer: false, status: 'pending' },
  ],
  items: [
    {
      id: 'i1',
      name: 'Meze Plate',
      rawText: '2x Meze Plate ₺600.00',
      quantity: 2,
      unitPrice: 300,
      totalPrice: 600,
      vatRate: 10,
      isCoperto: false,
      assignedParticipantIds: ['org_1', 'p_2'],
    },
    {
      id: 'i2',
      name: 'Kuver',
      rawText: '3x Kuver ₺150.00',
      quantity: 3,
      unitPrice: 50,
      totalPrice: 150,
      vatRate: 10,
      isCoperto: true,
      assignedParticipantIds: [],
    },
  ],
  copertoPerPerson: 50,
  tipPercentage: 0,
  tipCustomAmount: 100,
  taxSummary: {
    subtotal: 681.82,
    totalVat: 68.18,
    copertoTotal: 150,
    serviceCharge: 0,
    discount: 0,
    grandTotal: 750,
  },
};

const converted = convertBillAmounts(sampleScannedBill, 'EUR', 0.027, '2026-12-21T20:05:00.000Z');
assertEq(converted.currency, 'EUR', 'converted currency set to EUR');
assertEq(converted.originalCurrency, 'TRY', 'originalCurrency preserved as TRY');
assertEq(converted.exchangeRate, 0.027, 'exchangeRate preserved');
assertEq(converted.convertedAt, '2026-12-21T20:05:00.000Z', 'convertedAt preserved');
assertClose(converted.items[0].unitPrice, 8.1, 'item 0 unitPrice converted (300 * 0.027)');
assertClose(converted.items[0].totalPrice, 16.2, 'item 0 totalPrice consistent (unit * qty)');
assertClose(converted.items[1].unitPrice, 1.35, 'coperto unitPrice converted (50 * 0.027)');
assertClose(converted.items[1].totalPrice, 4.05, 'coperto totalPrice consistent (1.35 * 3)');
assertClose(converted.taxSummary.copertoTotal, 4.05, 'taxSummary.copertoTotal matches coperto item');
assertClose(converted.taxSummary.grandTotal, 20.25, 'taxSummary.grandTotal matches sum of items');
assertClose(converted.tipCustomAmount || 0, 2.7, 'tipCustomAmount converted (100 * 0.027)');
assertClose(converted.copertoPerPerson, 1.35, 'copertoPerPerson recalculated cleanly');

console.log('\n=== Scanned Receipt Parity: Tip & Even Split ===');
const scannedEvenBill: BillSession = {
  ...sampleScannedBill,
  currency: 'EUR',
  isManual: false, // Scanned/gallery receipt!
  splitMode: 'even',
  tipPercentage: 10,
  tipCustomAmount: undefined,
  manualTotalAmount: undefined,
  taxSummary: {
    ...sampleScannedBill.taxSummary,
    grandTotal: 100,
    copertoTotal: 0,
  },
  includedParticipantIds: ['org_1', 'p_2', 'p_3'],
};

const orgEven = calculateParticipantShare(scannedEvenBill, 'org_1');
const p2Even = calculateParticipantShare(scannedEvenBill, 'p_2');
const p3Even = calculateParticipantShare(scannedEvenBill, 'p_3');
assertClose(orgEven.itemsShare, 33.34, 'scanned even split cent-exact share 1');
assertClose(p2Even.itemsShare, 33.33, 'scanned even split cent-exact share 2');
assertClose(p3Even.itemsShare, 33.33, 'scanned even split cent-exact share 3');
assertClose(orgEven.itemsShare + p2Even.itemsShare + p3Even.itemsShare, 100, 'scanned even split sums exactly to grandTotal');
assertClose(orgEven.tipShare, 3.33, '10% tip applied cleanly to organizer share in scanned even split');
assertClose(orgEven.totalDue, 36.67, 'organizer totalDue includes tip');

const scannedCustomTipBill: BillSession = {
  ...scannedEvenBill,
  tipPercentage: 0,
  tipCustomAmount: 7.5,
};
const orgCustomTip = calculateParticipantShare(scannedCustomTipBill, 'org_1');
assertClose(orgCustomTip.tipShare, 7.5, 'flat custom tip applied cleanly on scanned receipt');
assertClose(orgCustomTip.totalDue, 40.84, 'organizer totalDue includes flat custom tip');

if (failed > 0) {
  console.error(`\nFAILED: ${failed} failed, ${passed} passed.`);
  process.exit(1);
}
console.log(`\nALL ${passed} TESTS PASSED!`);
