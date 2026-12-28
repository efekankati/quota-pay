import assert from 'node:assert/strict';
import { market, dining, groceryGross, groceryQty, foodGross, foodQty } from './fixtures/ocr/owner';
import { ReceiptParser } from '../src/services/ocr/ReceiptParser';
import { calculateBillAllocation as allocate } from '../src/utils/settlementIntegrity';
const Module = require('module'),
  load = Module._load;
Module._load = function (id: string, ...args: unknown[]) {
  if (id === 'react-native') return { Platform: { OS: 'android' } };
  if (id === 'expo-constants' || id === '../../config/env') return {};
  return load.call(this, id, ...args);
};
const { GeminiReceiptService: service } = require('../src/services/ai/GeminiReceiptService');
Module._load = load;
const cents = (v: number) => Math.round(v * 100);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const g = ReceiptParser.parse(market),
  r = ReceiptParser.parse(dining);
const gross = g.items.map((i) => cents(i.originalPrice ?? i.totalPrice));
const food = r.items.filter((i) => !i.isCoperto);
for (const [receipt, expected, qty] of [
  [g, groceryGross, groceryQty],
  [r, [2400, ...foodGross], [8, ...foodQty]],
] as const) {
  const correct = expected.filter(
    (v, i) => cents(receipt.items[i]?.originalPrice ?? receipt.items[i]?.totalPrice) === v
  ).length;
  console.log(receipt.merchantName, {
    rows: receipt.items.length,
    total: receipt.total,
    correct,
    qty: qty.filter((v, i) => receipt.items[i]?.quantity === v).length,
    cover: receipt.copertoTotal,
    bill: receipt.billDiscounts?.map((d) => [d.label, d.amount]),
    promos: receipt.items.filter((i) => i.discountAmount).map((i) => [i.name, i.discountAmount]),
    issues: receipt.reconciliation?.issues,
  });
}
const row = (name: string, price: number, quantity = 1) => ({
  name,
  quantity,
  unitPrice: price,
  totalPrice: Math.round(price * quantity * 1000) / 1000,
  isCoperto: false,
});
const packet = row('PATATINE CLASSICHE 150G', 1.95);
const label = 'SCONTO 2X PATATINE';
// Simulated pre-netted response consistent with the owner observation. No model call.
const uneven = {
  restaurantName: 'Market',
  currency: 'EUR',
  total: 3.3,
  items: [
    packet,
    {
      ...packet,
      unitPrice: 1.35,
      totalPrice: 1.35,
      originalPrice: 1.95,
      discountAmount: 0.6,
      discountLabel: label,
    },
  ],
};
const normalized = service.normalizeReceiptResult(uneven);
const packets = service.toLineItems(normalized);
const people = (ids: string[]) =>
  ids.map((id) => ({ id, name: id, isOrganizer: id === 'A', status: 'pending' }));
function bill(items: any[], ids = ['A', 'B', 'C'], total = 3.3, discounts: any[] = []): any {
  return {
    id: 'test',
    currency: 'EUR',
    organizerId: 'A',
    items,
    participants: people(ids),
    splitMode: 'by_item',
    tipPercentage: 0,
    billDiscounts: discounts,
    taxSummary: { grandTotal: total, discount: 0, copertoTotal: 0, totalVat: 0, serviceCharge: 0 },
  };
}
function split(rows: any[], claims: string[][]) {
  const result = allocate(bill(rows.map((i, k) => ({ ...i, assignedParticipantIds: claims[k] }))));
  return [
    ...['A', 'B', 'C'].map((id) => result.byParticipantId[id].totalDueMinor),
    result.unallocatedPreTipMinor,
  ];
}
const scenarios: [string[][], number[]][] = [
  [
    [['A'], ['B']],
    [165, 165, 0, 0],
  ],
  [
    [['A'], ['A']],
    [330, 0, 0, 0],
  ],
  [
    [['A'], []],
    [165, 0, 0, 165],
  ],
  [
    [
      ['A', 'B'],
      ['A', 'B'],
    ],
    [165, 165, 0, 0],
  ],
  [
    [['A', 'B'], ['C']],
    [83, 82, 165, 0],
  ],
];
console.log(
  'net',
  packets.map((i: any) => i.totalPrice),
  'A-E',
  scenarios.map(([claims]) => split(packets, claims))
);

// Separately keyed expected display names in print order.
const groceryNames =
  'LATTE INTERO 1L|PANE INTEGRALE 400G|ACQUA NATURALE 1.5L|PASTA RIGATONI 500G|PASSATA POMODORO 700G|PARMIGIANO REGG. 250G|PROSCIUTTO CRUDO 100G|MOZZARELLA BUFALA 250G|LATTE INTERO 1L|UOVA FRESCHE M 6PZ|OLIO EXTRA VERGINE 1L|BANANE CHIQUITA|MELE GOLDEN|POMODORINI DATTERINI|RUCOLA LAVATA 100G|PETTO DI POLLO 500G|SALMONE AFFUMICATO 150G|PASTA RIGATONI 500G|PESTO ALLA GENOVESE|YOGURT GRECO 0% 500G|YOGURT GRECO 0% 500G|BISCOTTI FROLLINI 700G|CAFFE MACINATO MOKA 250G|ACQUA NATURALE 1.5L|BIRRA PERONI 33CL|PROSECCO DOC 750ML|PATATINE CLASSICHE 150G|PATATINE CLASSICHE 150G|LATTE INTERO 1L|BANANE CHIQUITA|BIRRA PERONI 33CL|DETERSIVO PIATTI 750ML|CARTA CUCINA 4 ROTOLI|SACCHETTO BIO SPESA'.split(
    '|'
  );
const diningNames =
  'COPERTO|ACQUA NATURALE 0.75L|ACQUA FRIZZANTE 0.75L|SPRITZ APEROL|NEGRONI CLASSICO|BIRRA ARTIGIANALE IPA|BRUSCHETTA POMODORO|TAGLIERE SALUMI FORMAGGI|BURRATA E ACCIUGHE|FRITTO MISTO CALAMARI|SPRITZ APEROL|ACQUA FRIZZANTE 0.75L|PIZZA MARGHERITA|PIZZA DIAVOLA|TAGLIATELLE AL RAGU|RISOTTO ALLA MILANESE|CARBONARA TRADIZIONALE|TAGLIATELLE AL RAGU|PIZZA MARGHERITA|COTOLETTA ALLA MILANESE|TAGLIATA DI MANZO|PATATE AL FORNO|INSALATA MISTA|CHIANTI CLASSICO BOTT.|SPRITZ APEROL|ACQUA FRIZZANTE 0.75L|TIRAMISU DELLA CASA|PANNA COTTA FRUTTI BOSCO|CANNOLO SICILIANO|TIRAMISU DELLA CASA|CAFFE ESPRESSO|AMARO MONTENEGRO|LIMONCELLO ARTIGIANALE|CAFFE ESPRESSO'.split(
    '|'
  );
for (const [receipt, names] of [
  [g, groceryNames],
  [r, diningNames],
] as const) {
  console.log(
    'Clean row names',
    names.filter((n, i) => receipt.items[i]?.name.toLocaleUpperCase('it') === n).length,
    '/',
    names.length
  );
}
const loyaltyBill = bill(
  [
    { ...row('Bread', 5), id: 'first', assignedParticipantIds: ['A'] },
    { ...row('Wine', 15), id: 'second', assignedParticipantIds: ['B'] },
  ],
  ['A', 'B', 'C'],
  17.5,
  g.billDiscounts
);
console.log(
  'loyalty',
  Object.values(allocate(loyaltyBill).byParticipantId).map((i) => i.discountMinor)
);
const table = { ...bill(r.items, 'ABCDEFGH'.split(''), 497, r.billDiscounts), splitMode: 'even' };
console.log(
  'even',
  Object.values(allocate(table).byParticipantId).map((p) => p.totalDueMinor)
);
assert.deepEqual(
  g.items.map((i) => i.name),
  groceryNames
);
assert.deepEqual(
  r.items.map((i) => i.name),
  diningNames
);
assert.deepEqual(
  packets.map((i: any) => cents(i.totalPrice)),
  [165, 165]
);
for (const [claims, expected] of scenarios) assert.deepEqual(split(packets, claims), expected);

assert.deepEqual(gross, groceryGross);
assert.deepEqual(
  g.items.map((i) => i.quantity),
  groceryQty
);
assert.equal(sum(gross), 9997);
assert.equal(g.subtotal, 99.97);
assert.equal(g.receiptCategory, 'grocery');
assert.equal(r.receiptCategory, 'restaurant');
for (const receipt of [g, r]) {
  assert.equal(receipt.currency, 'EUR');
  assert.deepEqual(receipt.reconciliation?.issues, []);
  assert.equal(receipt.reconciliation?.differenceMinor, 0);
  assert.equal(receipt.billDiscounts?.length, 1);
}
assert.equal(g.total, 95.37);
assert.equal(g.discountTotal, 2.5);
assert.equal(g.billDiscounts![0].sharing, 'equal');
assert.equal(g.reconciliation!.itemsMinor, 9787);
assert.deepEqual(
  g.items.filter((i) => i.discountAmount).map((i) => [i.originalPrice, i.discountAmount, i.totalPrice]),
  [
    [8.9, 1.5, 7.4],
    [1.95, 0.3, 1.65],
    [1.95, 0.3, 1.65],
  ]
);
assert.deepEqual(
  g.items.map((i) => i.vatRate),
  [
    4, 4, 22, 4, 4, 4, 10, 4, 4, 10, 4, 4, 4, 4, 4, 10, 10, 4, 10, 10, 10, 10, 22, 22, 22, 22, 10, 10, 4, 4,
    22, 22, 22, 22,
  ]
);
for (const [prefix, expected] of Object.entries({
  'LATTE INTERO': [1, 1, 1],
  'PASTA RIGATONI': [1, 1],
  'YOGURT GRECO 0%': [1, 1],
  'PATATINE CLASSICHE': [1, 1],
  'ACQUA NATURALE': [2, 6],
  'BIRRA PERONI': [3, 1],
  'BANANE CHIQUITA': [1, 1],
  'CARTA CUCINA 4 ROTOLI': [1],
  'UOVA FRESCHE M 6PZ': [1],
  'SACCHETTO BIO SPESA': [2],
}))
  assert.deepEqual(
    g.items.filter((i) => i.name.startsWith(prefix)).map((i) => i.quantity),
    expected,
    prefix
  );
assert.deepEqual(
  g.items.filter((i) => i.rawLine.includes('kg')).map((i) => i.totalPrice),
  [1.87, 2.88, 1.32]
);
assert.deepEqual(
  [
    r.tableNumber,
    r.guestCount,
    r.copertoCount,
    r.copertoTotal,
    r.subtotal,
    r.discountTotal,
    r.total,
    r.vatAmount,
  ],
  [14, 8, 8, 24, 507, 10, 497, 45.18]
);
assert.equal(r.items[0].unitPrice, 3);
assert.deepEqual(
  food.map((i) => cents(i.totalPrice)),
  foodGross
);
assert.deepEqual(
  food.map((i) => i.quantity),
  foodQty
);
assert.equal(sum(foodGross), 48300);
assert.equal(sum(foodQty), 52);
for (const [prefix, expected] of Object.entries({
  'SPRITZ APEROL': [6, 4800],
  'ACQUA FRIZZANTE': [5, 1750],
  'PIZZA MARGHERITA': [3, 3150],
  'TAGLIATELLE AL RAGU': [2, 3000],
  TIRAMISU: [3, 2100],
  'CAFFE ESPRESSO': [5, 1250],
})) {
  const rows = food.filter((i) => i.name.startsWith(prefix));
  assert.deepEqual(
    [sum(rows.map((i) => i.quantity)), sum(rows.map((i) => cents(i.totalPrice)))],
    expected,
    prefix
  );
}

assert.deepEqual(
  Object.values(allocate(table).byParticipantId).map((p) => p.totalDueMinor),
  [6213, 6213, 6213, 6213, 6212, 6212, 6212, 6212]
);
const toReceipt = (items: any[], total: number, currency = 'EUR') =>
  service.normalizeReceiptResult({ restaurantName: 'Market', currency, items, total });
const promo = (label: string, discount = 0.6) => row(label, -discount);
const reductions = (items: any[], total: number, expected: number[], currency = 'EUR') => {
  const result = toReceipt(items, total, currency);
  assert.deepEqual(result.reconciliation.issues, [], JSON.stringify(items));
  assert.deepEqual(
    result.items.map((i: any) => i.discountAmount ?? 0),
    expected
  );
  assert.equal(result.discountTotal, 0);
  assert.equal(result.total, total);
  assert.deepEqual(
    JSON.parse(JSON.stringify(service.normalizeReceiptResult(result))),
    JSON.parse(JSON.stringify(result))
  );
  return service.toLineItems(result);
};
reductions([packet, packet, promo(label)], 3.3, [0.3, 0.3]);
reductions([packet, packet, promo(label, 0.61)], 3.29, [0.31, 0.3]);
reductions([packet, packet, packet, promo(label)], 5.25, [0, 0.3, 0.3]); // F, nearest pair
const { parseReceiptResponse } = require('../server/src/geminiProxy');
const decoded = parseReceiptResponse(JSON.stringify({ ...uneven, items: [packet, packet, promo(label)] }));
const roundTrip = service.normalizeReceiptResult(decoded);
assert.deepEqual(
  roundTrip.items.map((i: any) => cents(i.totalPrice)),
  [165, 165]
);
assert.deepEqual(split(service.toLineItems(roundTrip), [['A'], ['B']]), [165, 165, 0, 0]);
const attachedFirst = service.normalizeReceiptResult({ ...uneven, items: [uneven.items[1], packet] });
assert.deepEqual(
  attachedFirst.items.map((i: any) => cents(i.totalPrice)),
  [165, 165]
);
assert.deepEqual(service.normalizeReceiptResult(normalized), normalized);
const combined = service.normalizeReceiptResult({
  ...uneven,
  items: [packet, packet, promo(label)],
  billDiscounts: [{ label: 'SCONTO CARTA FIDELITY', amount: 2.5 }],
  total: 0.8,
});
assert.deepEqual(combined.reconciliation.issues, []);
assert.equal(combined.billDiscounts[0].sharing, 'equal');
assert.equal(combined.discountTotal, 2.5);
assert.deepEqual(
  combined.items.map((i: any) => i.totalPrice),
  [1.65, 1.65]
);
const beer = row('BIRRA', 2);
reductions([beer, beer, beer, promo('SCONTO 3X BIRRA', 1)], 5, [0.34, 0.33, 0.33]);
reductions([row('BIRRA', 2, 2), beer, promo('SCONTO 3X BIRRA', 1)], 5, [0.67, 0.33]);
const pair = reductions([row('BIRRA', 2, 2), promo('SCONTO 2X BIRRA')], 3.4, [0.6]);
const partial = allocate(
  bill([{ ...pair[0], assignedParticipantIds: ['A'], claimedQuantities: { A: 1 } }], ['A', 'B'], 3.4)
);
assert.deepEqual([partial.byParticipantId.A.totalDueMinor, partial.unallocatedPreTipMinor], [170, 170]);
const subset = reductions([row('BIRRA', 2, 3), promo('SCONTO 2X BIRRA')], 5.4, [0.6, 0]);
assert.deepEqual(
  subset.map((i: any) => [i.quantity, i.totalPrice]),
  [
    [2, 3.4],
    [1, 2],
  ]
);
reductions([packet, beer, packet, promo(label)], 5.3, [0.3, 0, 0.3]);
reductions([packet, packet, promo(label), beer, beer, promo('SCONTO 2X BIRRA')], 6.7, [0.3, 0.3, 0.3, 0.3]);
reductions([row('Tea', 200), row('Tea', 200), promo('DISCOUNT 2X TEA', 61)], 339, [31, 30], 'JPY');
reductions([row('Tea', 2), row('Tea', 2), promo('DISCOUNT 2X TEA', 0.061)], 3.939, [0.031, 0.03], 'KWD');
reductions([packet, packet, promo(label, 0)], 3.9, [0, 0]);
reductions([packet, packet, promo(label, 3.9)], 0, [1.95, 1.95]);
for (const offer of [
  'PROMO 2 PEZZI',
  'SCONTO SU 2 ARTICOLI',
  'BUY 2 SAVE',
  'RABATT 2 STÜCK',
  'REMISE 2 PIECES',
  'DESCUENTO 2 UNIDADES',
  'INDIRIM 2 ADET',
])
  reductions([packet, packet, promo(offer)], 3.3, [0.3, 0.3]);
const variant = row('PATATINE CLASSICHE 250G', 1.95);
reductions([packet, variant, packet, promo(label + ' 150G')], 5.25, [0.3, 0, 0.3]);
for (const inputs of [
  [variant, packet, promo(label)],
  [packet, { ...packet, totalPrice: 2, unitPrice: 2 }, promo(label)],
  [packet, promo(label)],
  [packet, packet, promo(label, 5)],
  ...['SCONTO MULTIPLO', 'MULTIBUY DISCOUNT', '2 X 1', '3 X 2', 'BUY ONE GET ONE', 'SCONTO 2X ALTRO'].map(
    (n) => [packet, packet, promo(n)]
  ),
]) {
  const result = toReceipt(inputs, 3.3);
  assert(result.reconciliation.issues.includes('ambiguous_discount'), JSON.stringify(inputs));
  assert(result.reconciliation.unresolvedPromotions.length);
  assert.equal(result.discountTotal, 0);
  assert(result.items.every((i: any) => i.totalPrice >= 0));
}
for (const input of [
  market.flatMap((l) => (l.startsWith('SCONTO 2X') ? ['SCONTO 2X', 'PATATINE 10% -0,60'] : [l])),
  market.map((l) => l.replaceAll(',', '.')),
  market.map((l) => l.replaceAll(' ', '  ')),
  market.map((l) => l.replace('SCONTO', 'SCONT0')),
  market.flatMap((l) => (l.startsWith('TOTALE SCONTI') ? [l, l] : [l])),
]) {
  const parsed = ReceiptParser.parse(input);
  assert.deepEqual(
    parsed.items.map((i) => i.totalPrice),
    g.items.map((i) => i.totalPrice)
  );
  assert.deepEqual(parsed.reconciliation?.issues, []);
}
const recap = service.normalizeReceiptResult({
  restaurantName: 'Restaurant',
  currency: 'EUR',
  items: [row('Meal', 507)],
  billDiscounts: [
    { label: 'SCONTO GRUPPO', amount: 10 },
    { label: 'SCONTO', amount: 10 },
  ],
  total: 497,
});
assert.deepEqual(recap.reconciliation.issues, []);
assert.equal(recap.discountTotal, 10);
const degraded = ReceiptParser.parse(market.map((l) => l.replace('SCONTO 2X PATATINE', 'SCONTO 2X PATATIN')));
assert(degraded.reconciliation?.issues.includes('ambiguous_discount'));

assert.deepEqual(
  Object.values(allocate(loyaltyBill).byParticipantId).map((i) => i.discountMinor),
  [125, 125, 0]
);
const rehydrated = JSON.parse(JSON.stringify(packets));
assert.deepEqual(split(rehydrated, [['B'], ['A']]), [165, 165, 0, 0]);
assert.deepEqual(
  split(rehydrated, [
    ['A', 'B'],
    ['A', 'B'],
  ]),
  [165, 165, 0, 0]
);
const assigned = rehydrated.map((i: any, k: number) => ({ ...i, assignedParticipantIds: [k ? 'B' : 'A'] }));
const settled = bill(assigned, ['A', 'B']);
Object.assign(settled.participants[1], { paid: true, status: 'paid', paidAmount: 1.65, paidCurrency: 'EUR' });
const { applySettlementInvalidation } = require('../src/utils/settlementIntegrity');
const joined = applySettlementInvalidation(settled, {
  ...settled,
  participants: [...settled.participants, ...people(['C'])],
}).bill;
assert.equal(joined.participants[1].paidAmount, 1.65);
const left = applySettlementInvalidation(joined, {
  ...joined,
  participants: joined.participants.slice(0, 2),
}).bill;
assert.equal(left.participants[1].paidAmount, 1.65);
const moved = applySettlementInvalidation(left, {
  ...left,
  items: assigned.map((i: any) => ({ ...i, assignedParticipantIds: ['A'] })),
}).bill;
assert.equal(moved.participants[1].previouslyPaidAmount, 1.65);
assert.equal(moved.participants[1].needsAdjustment, true);
assert.deepEqual(
  moved.items.map((i: any) => i.id),
  packets.map((i: any) => i.id)
);
console.log('Owner receipt transcriptions, attribution, A-F, rehydration and settlement checks passed');

// Phase 5C.2 active membership, caps and independent one-cent remainder.
for (const [prices, amount, expected] of [
  [[5,15],2.5,[125,125,0]],
  [[5,15,7],2.5,[84,83,83]],
  [[0.2,15],2.5,[20,230,0]],
  [[3],2.5,[250,0,0]],
  [[1,1.5],2.5,[100,150,0]],
] as const) {
  const input=bill(prices.map((price,i)=>({...row('Item',price),id:String(i),assignedParticipantIds:['ABC'[i]]})),
    ['A','B','C'],prices.reduce<number>((s,n)=>s+n,0)-amount,g.billDiscounts);
  const a=allocate(input);
  assert.deepEqual(['A','B','C'].map(id=>a.byParticipantId[id].discountMinor),expected);
  assert.ok(Object.values(a.byParticipantId).every(p=>p.totalDueMinor>=0));
}
