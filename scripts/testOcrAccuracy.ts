import assert from 'node:assert/strict';
import { ReceiptParser } from '../src/services/ocr/ReceiptParser';
const Module = require('module');
const load = Module._load;
Module._load = function (id: string, ...args: unknown[]) {
  if (id === 'react-native') return { Platform: { OS: 'android' } };
  if (id === 'expo-constants' || id === '../../config/env') return {};
  return load.call(this, id, ...args);
};
const { GeminiReceiptService: service } = require('../src/services/ai/GeminiReceiptService');
Module._load = load;

// Independently labelled lines: merchant, currency, body, final line, net rows,
// printed total, bill discount and cover. No application parsing in the oracle.
type Row = [string, number, number, number];
type Case = [string, string, string, string, Row[], number, number?, number?];
const one = (name: string, price: number): Row => [name, 1, price, price];
const cases: Case[] = [
  [
    'Osteria Luna',
    'EUR',
    '2 COPERTI x 3,00 = 6,00|Pasta 12,00',
    'TOTALE 18,00',
    [['COPERTI', 2, 3, 6], one('Pasta', 12)],
    18,
    0,
    6,
  ],
  [
    'Bar Blu',
    'EUR',
    '3 SPRITZ APEROL|8,00 x 3|24,00',
    'TOTALE EURO 24,00',
    [['SPRITZ APEROL', 3, 8, 24]],
    24,
  ],
  [
    'Trattoria Uno',
    'EUR',
    'Cena 78,80',
    'TOTALE 78,80|CONTANTI 100,00|RESTO 21,20',
    [one('Cena', 78.8)],
    78.8,
  ],
  ['Pizzeria Alba', 'EUR', '2 BIRRA 5,00 10,00', 'TOTALE COMPLESSIVO 10,00', [['BIRRA', 2, 5, 10]], 10],
  [
    'Osteria Due',
    'EUR',
    'PANE E COPERTO 3,00|Pizza 9,00',
    'TOTALE DOCUMENTO 12,00',
    [one('PANE E COPERTO', 3), one('Pizza', 9)],
    12,
    0,
    3,
  ],
  [
    'Bar Neve',
    'EUR',
    'Caffe 1,20|Caffe 1,20',
    'IMPORTO TOTALE 2,40|PAGATO 2,40',
    [one('Caffe', 1.2), one('Caffe', 1.2)],
    2.4,
  ],
  [
    'Ristorante Nove',
    'EUR',
    'Tavolo 12|Menu fisso 30,00',
    'DA PAGARE 30,00|BANCOMAT 30,00',
    [one('Menu fisso', 30)],
    30,
  ],
  ['Osteria Mare', 'EUR', 'Polpo 19,00|SERVIZIO INCLUSO 2,00', 'TOTALE 19,00', [one('Polpo', 19)], 19],
  [
    'Pizzeria Oro',
    'EUR',
    'Pizza 8,00|Extra olive 1,00',
    'TOTALE 9,00|CARTA 9,00',
    [one('Pizza', 8), one('Extra olive', 1)],
    9,
  ],
  [
    'Bar Rosso',
    'EUR',
    'Acqua 2,00|SERVIZIO NON INCLUSO',
    'TOTALE 2,00|NON RISCOSSO 2,00',
    [one('Acqua', 2)],
    2,
  ],
  ['Trattoria Sale', 'EUR', 'P. IVA 12345678901|Lasagne 14,00', 'T0TALE 14,00', [one('Lasagne', 14)], 14],
  [
    'Osteria Ponte',
    'EUR',
    'Documento commerciale|2 Coperto 4,00|Risotto 18,00',
    'Totale 22,00',
    [['Coperto', 2, 2, 4], one('Risotto', 18)],
    22,
    0,
    4,
  ],
  ['Bar Verde', 'EUR', 'Gelato x2 6,00', 'TOTALE 6,00', [['Gelato', 2, 3, 6]], 6],
  [
    'Ristorante Ulivo',
    'EUR',
    'Vino 20,00|SERVIZIO 2,00',
    'TOTALE 22,00',
    [one('Vino', 20), one('SERVIZIO', 2)],
    22,
    0,
    2,
  ],
  [
    'Pizzeria Sole',
    'EUR',
    'Pizza €12,50|Omaggio 0,00',
    'TOTALE 12,50 €',
    [one('Pizza', 12.5), one('Omaggio', 0)],
    12.5,
  ],
  // Groceries
  ['Market Bio', 'EUR', 'Pears 0.750 kg x 12.00/kg = 9.00', 'TOTAL 9.00', [one('Pears', 9)], 9],
  [
    'Supermercato Nord',
    'EUR',
    'Pane 1,50|Latte 2,20',
    'TOTALE 3,70',
    [one('Pane', 1.5), one('Latte', 2.2)],
    3.7,
  ],
  ['Corner Market', 'USD', 'Eggs 2 x 3.50 = 7.00', 'TOTAL $7.00', [['Eggs', 2, 3.5, 7]], 7],
  [
    'Supermarkt Ost',
    'EUR',
    'Wasser 1,00|Pfand 0,25',
    'SUMME 1,25',
    [one('Wasser', 1), one('Pfand', 0.25)],
    1.25,
  ],
  ['Mercado Uno', 'EUR', 'Pan 1,00|Pan 1,00', 'TOTAL 2,00', [one('Pan', 1), one('Pan', 1)], 2],
  ['Market Sud', 'TRY', 'Peynir ₺1.250,00', 'TOPLAM 1.250,00', [one('Peynir', 1250)], 1250],
  ['Fresh Market', 'GBP', 'Tea bundle £4.20', 'TOTAL 4.20', [one('Tea bundle', 4.2)], 4.2],
  ['Bio Marche', 'CHF', "Fromage 1'234.56", 'TOTAL 1234.56', [one('Fromage', 1234.56)], 1234.56],
  ['City Market', 'JPY', 'Rice 1,250', 'TOTAL 1250', [one('Rice', 1250)], 1250],
  ['Green Market', 'KRW', 'Kimchi ₩8,000', 'TOTAL 8000', [one('Kimchi', 8000)], 8000],
  // International dining
  ['Cafe Paris', 'EUR', 'Cafe 2,00', 'MONTANT TOTAL 2,00|TVA 10% 0,18', [one('Cafe', 2)], 2],
  ['Restaurant West', 'EUR', 'Suppe 8,50', 'GESAMT BETRAG 8,50', [one('Suppe', 8.5)], 8.5],
  ['Restaurante Dos', 'EUR', 'Paella 21,00', 'TOTAL 21,00|EFECTIVO 30,00', [one('Paella', 21)], 21],
  ['Bistro Hill', 'GBP', 'Soup 3 @ 8.00 = 24.00', 'TOTAL 24.00', [['Soup', 3, 8, 24]], 24],
  ['Cafe Bosfor', 'TRY', 'Kahve 110,00', 'GENEL TOPLAM 110,00|NAKIT 150,00', [one('Kahve', 110)], 110],
  ['Diner Bay', 'USD', 'Burger $12.30', 'GRAND TOTAL 12.30|CASH 20.00', [one('Burger', 12.3)], 12.3],
  ['Cafe Sand', 'KWD', 'Tea 1.125', 'TOTAL 1.125', [one('Tea', 1.125)], 1.125],
  ['Restaurant Palm', 'BHD', 'Fish 12,345', 'TOTAL 12,345', [one('Fish', 12.345)], 12.345],
  ['Cafe Alps', 'CHF', 'Fondue 32.00', 'TOTAL 32.00', [one('Fondue', 32)], 32],
  ['Sushi House', 'JPY', '2 Maki 800', 'TOTAL 800', [['Maki', 2, 400, 800]], 800],
  // Bill and product reductions
  [
    'Osteria Festa',
    'EUR',
    'Cena 507,00|SUBTOTALE 507,00|SCONTO 10,00',
    'TOTALE 497,00',
    [one('Cena', 507)],
    497,
    10,
  ],
  ['Mercato Tre', 'EUR', 'Olio 8,90|SCONTO OLIO -1,50', 'TOTALE 7,40', [one('Olio', 7.4)], 7.4],
  ['Cafe Quattro', 'EUR', 'Menu 10,00|ABBUONO 1,00', 'TOTALE 9,00', [one('Menu', 10)], 9, 1],
  [
    'Store North',
    'USD',
    'Shirt 30.00|SUBTOTAL 30.00|DISCOUNT 10% -3.00',
    'TOTAL 27.00',
    [one('Shirt', 30)],
    27,
    3,
  ],
  [
    'Market South',
    'GBP',
    'Bread 5.00|Coupon -1.00|Discount -0.50',
    'TOTAL 3.50',
    [one('Bread', 5)],
    3.5,
    1.5,
  ],
  ['Marche Bleu', 'EUR', 'Vin 10,00|Remise 20% -2,00', 'TOTAL 8,00', [one('Vin', 8)], 8],
  ['Markt West', 'EUR', 'Brot 6,00|Rabatt -1,00', 'SUMME 5,00', [one('Brot', 6)], 5, 1],
  [
    'Bar Lago',
    'EUR',
    'Aperitivo 15,00|SCONTO CARTA FIDELITY -2,00|HAI RISPARMIATO 2,00',
    'TOTALE 13,00',
    [one('Aperitivo', 15)],
    13,
    2,
  ],
  [
    'Supermercato Sole',
    'EUR',
    'Patatine 2,00|Patatine 2,00|SCONTO 2X PATATINE -0,60',
    'TOTALE 3,40',
    [one('Patatine', 1.7), one('Patatine', 1.7)],
    3.4,
  ],
  ['Market Azul', 'EUR', 'Queso 4,00|Descuento -0,50', 'TOTAL 3,50', [one('Queso', 4)], 3.5, 0.5],
  [
    'Bar Centro',
    'EUR',
    'Pranzo 11,00|IMPONIBILE 10,00|IVA 10% 1,00',
    'TOTALE 11,00',
    [one('Pranzo', 11)],
    11,
  ],
  ['Cafe Lime', 'USD', 'Tea 10.00|SALES TAX 0.80', 'TOTAL 10.80', [one('Tea', 10)], 10.8],
  ['Market Hill', 'EUR', 'Books 10,00|IVA 0% 0,00|IVA 4% 0,38', 'TOTAL 10,00', [one('Books', 10)], 10],
  ['Cafe Snow', 'CHF', 'Mocha 4.98|Rounding +0.02', 'TOTAL 5.00', [one('Mocha', 4.98)], 5],
  ['Restaurant Bay', 'GBP', 'Steak 25.00|Service included 3.00', 'TOTAL 25.00', [one('Steak', 25)], 25],
];

const product = { name: 'Soup', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false };
const uncertain = [
  [{ total: undefined }, 'missing_total'],
  [{ items: [null] }, 'invalid_item'],
  [{ items: [{ ...product, quantity: 0 }] }, 'ambiguous_quantity'],
  [{ items: [{ ...product, totalPrice: NaN }] }, 'invalid_amount'],
  [{ currency: '' }, 'ambiguous_currency'],
  [{ total: 7 }, 'unexplained_difference'],
  [{ total: 12 }, 'unexplained_difference'],
  [{ items: [{ ...product, quantity: 2 }] }, 'line_total_mismatch'],
  [{ items: [product, { ...product, name: 'Refund', totalPrice: -2 }], total: 8 }, 'negative_adjustment'],
  [{ items: [product, product] }, 'duplicate_candidate'],
] as const;

const seed = 5012026;
let state = seed;
function pick<T>(values: T[]) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return values[Math.floor((state / 2 ** 32) * values.length)];
}
let failures = 0;
function score(label: string, data: Case[]) {
  const scores: Record<string, number> = {};
  let extras = 0,
    surplus = 0;
  for (const [merchant, currency, body, end, rows, total, discount = 0, cover = 0] of data) {
    const input = [merchant, currency, ...body.split('|'), ...end.split('|')];
    const r: any = ReceiptParser.parse(input);
    const fields = ['name', 'quantity', 'unitPrice', 'totalPrice'].map((key) =>
      r.items.map((i: any) => (key === 'name' ? i.name.toLocaleLowerCase('en') : i[key]))
    );
    const expected = {
      merchant,
      currency,
      count: rows.length,
      names: rows.map((i) => i[0].toLocaleLowerCase('en')),
      quantity: rows.map((i) => i[1]),
      unit: rows.map((i) => i[2]),
      line: rows.map((i) => i[3]),
      discount,
      cover,
      total,
      exact: true,
      clear: true,
    };
    const actual = {
      merchant: r.merchantName,
      currency: r.currency,
      count: r.items.length,
      names: fields[0],
      quantity: fields[1],
      unit: fields[2],
      line: fields[3],
      discount: r.discountTotal ?? 0,
      cover: r.copertoTotal,
      total: r.reconciliation ? r.reconciliation.printedTotal : r.total,
      exact: r.reconciliation
        ? r.reconciliation.differenceMinor === 0
        : Math.round(
            (r.items.reduce((s: number, i: any) => s + i.totalPrice, 0) - (r.discountTotal || 0)) * 1000
          ) === Math.round(total * 1000),
      clear: !r.reconciliation?.issues.length,
    };
    surplus += Math.max(0, r.items.length - rows.length);
    const remaining = expected.names.slice();
    for (const n of actual.names) {
      const idx = remaining.indexOf(n);
      if (idx < 0) extras++;
      else remaining.splice(idx, 1);
    }
    for (const k of Object.keys(expected) as (keyof typeof expected)[]) {
      if (JSON.stringify(expected[k]) === JSON.stringify(actual[k])) scores[k] = (scores[k] || 0) + 1;
      else scores[k] ??= 0;
    }
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      console.error(JSON.stringify({ seed, input, expected, actual, issues: r.reconciliation?.issues }));
      failures++;
    }
  }
  console.log(
    label,
    data.length,
    JSON.stringify(scores),
    'surplus',
    surplus,
    'unmatched rows',
    extras,
    'of',
    data.reduce((s, row) => s + row[4].length, 0),
    'expected'
  );
}
score('labelled', cases);
const generated: Case[] = [];
for (let i = 0; i < 1000; i++) {
  const group = pick(['.', ',', ' ', "'", '']);
  const dec = group === '.' ? ',' : group === ',' ? '.' : pick([',', '.']);
  const price = '1' + group + '234' + dec + '56';
  const space = pick([' ', '  ', '\t']);
  const item = pick(['2 Pasta', 'Pasta x2', '2 x Pasta']);
  const amount = pick(['€' + price, price + ' €', price]);
  generated.push([
    'Bistro Verde',
    'EUR',
    pick(['TAVOLO 32', 'CODICE FISCALE 123456789', 'PAGAMENTO CARTA']) +
      '|' +
      item +
      pick([space, '|']) +
      amount +
      '|SUBTOTALE ' +
      price +
      '|' +
      pick(['SCONTO -', 'Discount ', 'Rabatt -']) +
      '1' +
      dec +
      '00',
    pick(['TOTALE', 'T0TALE', 'TOTAL']) + space + '1233' + dec + '56|IVA 10% 112,14|RESTO 2,00',
    [['Pasta', 2, 617.28, 1234.56]],
    1233.56,
    1,
  ]);
}
score('seeded', generated);
let converted = 0;
for (const [merchant, currency, , , rows, total, discount = 0, cover = 0] of cases) {
  const input = {
    restaurantName: merchant,
    currency,
    total,
    additionalTax: merchant === 'Cafe Lime' ? 0.8 : 0,
    rounding: merchant === 'Cafe Snow' ? 0.02 : 0,
    items: rows.map(([name, quantity, unitPrice, totalPrice]) => ({
      name,
      quantity,
      unitPrice,
      totalPrice,
      vatRate: 0,
    })),
    billDiscounts: discount ? [{ label: 'Coupon', amount: discount }] : [],
    copertoTotal: cover,
  };
  const result = service.normalizeReceiptResult(input);
  const items = service.toLineItems(result);
  if (
    !result.reconciliation?.issues.length &&
    items.length === rows.length &&
    items.every((x: any, i: number) => x.vatRate === 0 && x.totalPrice === rows[i][3]) &&
    result.total === total &&
    result.copertoTotal === cover
  )
    converted++;
  else {
    failures++;
    console.error(JSON.stringify({ input, items, issues: result.reconciliation?.issues }));
  }
}
console.log('net rows with zero VAT', converted, '/', cases.length);
let safe = 0;
for (const [patch, issue] of uncertain) {
  const input = { restaurantName: 'Cafe', currency: 'EUR', items: [product], total: 10, ...patch };
  try {
    const actual = service.normalizeReceiptResult(input);
    if (actual.reconciliation?.issues.includes(issue) && !actual.discountTotal) {
      safe++;
      continue;
    }
    console.error({ input, issue, actual });
  } catch (error) {
    console.error({ input, issue, error });
  }
  failures++;
}
console.log('review', safe, '/', uncertain.length, 'seed', seed, 'failures', failures);
assert.equal(failures, 0);
