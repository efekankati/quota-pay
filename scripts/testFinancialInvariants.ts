import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { BillSession, LineItem, Participant } from '../src/types/bill';

// Mock React Native / Expo / Supabase modules so tests run strictly offline in Node
const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...args: unknown[]) {
  if (request.endsWith('/supabaseClient')) return { getSupabaseClient: () => null };
  if (request === '@stripe/stripe-js') return { loadStripe: () => null };
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android' },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeModules: {},
      Linking: { openURL: async () => {}, canOpenURL: async () => false },
      Share: { share: async () => ({ action: 'sharedAction' }), sharedAction: 'sharedAction', dismissedAction: 'dismissedAction' },
    };
  }
  if (request === 'expo-clipboard') return { setStringAsync: async () => true };
  if (request === 'expo-print') return { printAsync: async () => {} };
  if (request === 'expo-linking') return { openURL: async () => {}, canOpenURL: async () => false, createURL: (p: string) => `quotapay://${p}` };
  if (request === 'expo-web-browser') return { maybeCompleteAuthSession: () => ({ type: 'dismiss' }) };
  if (request.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return originalLoad.call(this, request, ...args);
};

const tmpStorageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-phase3-'));
const persistentStorage = require('../src/services/storage/persistentStorage');
persistentStorage.configureNodeTestStorageDir(tmpStorageDir, fs, path);

const {
  MAX_SAFE_MINOR_UNITS,
  toScaledMinorUnits,
  formatRawDecimal,
  parseMonetaryInput,
  formatCurrency,
} = require('../src/utils/formatCurrency') as typeof import('../src/utils/formatCurrency');

const {
  calculateBillAllocation,
  calculateParticipantShare,
  applySettlementInvalidation,
  isEqualSplitModeLocked,
  getAffectedSettledParticipants,
  isParticipantSettledInCurrency,
} = require('../src/utils/settlementIntegrity') as typeof import('../src/utils/settlementIntegrity');

const { P2PPaymentService, toMinorUnits, toDecimalUnits } = require('../src/services/payment/P2PPaymentService') as typeof import('../src/services/payment/P2PPaymentService');
const { convertBillAmounts } = require('../src/services/currency/ExchangeRateService') as typeof import('../src/services/currency/ExchangeRateService');
const { simplifyGroupDebts, formatGroupDebtSummaryText } = require('../src/utils/debtSimplifier') as typeof import('../src/utils/debtSimplifier');
const { buildBillPrintableHtml } = require('../src/utils/exportBillSummary') as typeof import('../src/utils/exportBillSummary');
const { ShareService } = require('../src/services/share/ShareService') as typeof import('../src/services/share/ShareService');
const { NudgeService } = require('../src/services/notification/NudgeService') as typeof import('../src/services/notification/NudgeService');
const { BillSyncService, BillSyncServiceImpl } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const { useBillStore } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');
const { useAuthStore } = require('../src/store/useAuthStore') as typeof import('../src/store/useAuthStore');

test.after(() => {
  (Module as any)._load = originalLoad;
  try {
    fs.rmSync(tmpStorageDir, { recursive: true, force: true });
  } catch {}
});

test.beforeEach(() => {
  useAuthStore.setState({ user: { id: 'host_1', fullName: 'Host' } as any, isAuthenticated: true });
  persistentStorage.setActiveStorageUserId('host_1');
  useBillStore.getState().resetStore();
  useBillStore.setState({ ownerUserId: 'host_1' });
});

// ---------------------------------------------------------------------------
// Independent BigInt Minor-Unit Oracle (NEVER calls production allocation)
// ---------------------------------------------------------------------------
function oracleDecimals(currency: string): number {
  const c = currency.toUpperCase();
  if (['JPY', 'KRW', 'VND', 'CLP', 'ISK'].includes(c)) return 0;
  if (['BHD', 'KWD', 'OMR', 'JOD', 'TND'].includes(c)) return 3;
  return 2;
}

function oracleToMinor(amount: number, currency: string): bigint {
  const dec = oracleDecimals(currency);
  const scale = 10 ** dec;
  return BigInt(Math.round(amount * scale));
}

function oracleSplitEven(total: bigint, orderedIds: string[]): Map<string, bigint> {
  const result = new Map<string, bigint>();
  if (orderedIds.length === 0) return result;
  const n = BigInt(orderedIds.length);
  const base = total / n;
  const rem = Number(total % n);
  orderedIds.forEach((id, idx) => {
    result.set(id, base + (idx < rem ? 1n : 0n));
  });
  return result;
}

function oracleAllocateProportional(total: bigint, weights: Array<{ id: string; weight: bigint }>): Map<string, bigint> {
  const result = new Map<string, bigint>();
  const positive = weights.filter((w) => w.weight > 0n);
  if (positive.length === 0 || total === 0n) {
    weights.forEach((w) => result.set(w.id, 0n));
    return result;
  }
  const weightSum = positive.reduce((s, w) => s + w.weight, 0n);
  const entries = positive.map((w) => {
    const num = total * w.weight;
    const floorVal = num / weightSum;
    const remainder = num % weightSum;
    return { id: w.id, floorVal, remainder };
  });
  const distributed = entries.reduce((s, e) => s + e.floorVal, 0n);
  let left = Number(total - distributed);
  entries.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  for (let i = 0; i < entries.length && left > 0; i++, left--) {
    entries[i].floorVal += 1n;
  }
  weights.forEach((w) => result.set(w.id, 0n));
  entries.forEach((e) => result.set(e.id, e.floorVal));
  return result;
}

function oracleOrderParticipants(participants: Participant[], organizerId: string): Participant[] {
  return [...participants].sort((a, b) => {
    const aOrg = Boolean(a.isOrganizer) || a.id === 'user_me' || a.id === organizerId;
    const bOrg = Boolean(b.isOrganizer) || b.id === 'user_me' || b.id === organizerId;
    if (aOrg !== bOrg) return aOrg ? -1 : 1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

// Generated lines already contain the net total. Use a separate open bucket
// (sorted last), then allocate service, cover charges, and finally discounts.
function oracleItemized(bill: BillSession) {
  const ids = oracleOrderParticipants(bill.participants, bill.organizerId).map(p => p.id);
  const open = '~';
  const all = [...ids, open];
  const items = new Map(all.map(id => [id, 0n]));
  const active = new Set<string>();
  const money = (value: number) => oracleToMinor(value, bill.currency);
  let covers = 0, coverTotal = 0n;
  for (const line of bill.items) {
    if (line.isCoperto) {
      covers += line.quantity;
      coverTotal += money(line.totalPrice);
      continue;
    }
    const weights = line.assignedParticipantIds.map(id => {
      active.add(id);
      return { id, weight: BigInt(line.claimedQuantities?.[id] ?? 1) };
    });
    const left = line.claimedQuantities
      ? line.quantity - Object.values(line.claimedQuantities).reduce((a,b) => a+b, 0)
      : Number(!weights.length);
    if (left) weights.push({ id: open, weight: BigInt(left) });
    for (const [id, amount] of oracleAllocateProportional(money(line.totalPrice), weights)) {
      items.set(id, items.get(id)! + amount);
    }
  }
  const weights = (m: Map<string, bigint>) => all.map(id => ({ id, weight: m.get(id)! }));
  const sum = (m: Map<string, bigint>) => [...m.values()].reduce((a,b) => a+b, 0n);
  const service = money(bill.taxSummary.serviceCharge);
  const fees = oracleAllocateProportional(service, weights(items));
  const seats = ids.filter(id => active.has(id));
  seats.forEach((id, index) => {
    const n = BigInt(Math.max(covers, ids.length));
    fees.set(id, fees.get(id)! + coverTotal / n + BigInt(BigInt(index) < coverTotal % n));
  });
  fees.set(open, fees.get(open)! + coverTotal + service - sum(fees));
  const discount = money(bill.taxSummary.discount);
  const excess = discount > sum(items) ? discount - sum(items) : 0n;
  const itemDiscount = oracleAllocateProportional(discount - excess, weights(items));
  const feeDiscount = oracleAllocateProportional(excess, weights(fees));
  return new Map(all.map(id => [id, items.get(id)! + fees.get(id)! - itemDiscount.get(id)! - feeDiscount.get(id)!]));
}

// Deterministic Mulberry32 PRNG
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function makeBill(overrides: Partial<BillSession> = {}): BillSession {
  const currency = overrides.currency || 'EUR';
  return {
    id: overrides.id || 'bill_test_1',
    title: overrides.title || 'Test Dinner',
    restaurantName: overrides.restaurantName || 'Trattoria Test',
    createdAt: overrides.createdAt || '2026-12-20T20:00:00.000Z',
    currency,
    organizerId: overrides.organizerId || 'host_1',
    status: overrides.status || 'itemizing',
    tipPercentage: 0, copertoPerPerson: 0,
    splitMode: overrides.splitMode || 'by_item',
    participants: overrides.participants || [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
      { id: 'p_b', name: 'Bob', isOrganizer: false, status: 'pending' },
    ],
    items: overrides.items || [],
    taxSummary: overrides.taxSummary || {
      subtotal: 0,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0,
      grandTotal: 0,
    },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Focused Regression Fixtures (F01 - F18)
// ---------------------------------------------------------------------------

test('F01: strict locale-aware monetary parser', () => {
  assert.equal(parseMonetaryInput('1.234,56', { currency: 'EUR' }), 1234.56);
  assert.equal(parseMonetaryInput('1,234.56', { currency: 'EUR' }), 1234.56);
  assert.equal(parseMonetaryInput('42,5', { currency: 'EUR' }), 42.5);
  assert.equal(parseMonetaryInput('42.50', { currency: 'EUR' }), 42.5);
  assert.equal(parseMonetaryInput('1,000', { currency: 'JPY' }), 1000);
  assert.equal(parseMonetaryInput('1.000', { currency: 'JPY' }), 1000);
  assert.equal(parseMonetaryInput('1.234', { currency: 'KWD' }), 1.234);
  assert.equal(parseMonetaryInput('1.234', { currency: 'EUR' }), null, 'ambiguous 3-digit frac on 2-dec currency must be rejected');
  assert.equal(parseMonetaryInput('1,234', { currency: 'EUR' }), null, 'ambiguous 3-digit frac on 2-dec currency must be rejected');
  assert.equal(parseMonetaryInput('12.345', { currency: 'EUR' }), null, 'sub-minor digits must be rejected');
  assert.equal(parseMonetaryInput('10.5', { currency: 'JPY' }), null, 'decimals on JPY must be rejected');
  assert.equal(parseMonetaryInput('-5', { currency: 'EUR', allowZero: true }), null);
  assert.equal(parseMonetaryInput('0', { currency: 'EUR', allowZero: false }), null);
  assert.equal(parseMonetaryInput('0', { currency: 'EUR', allowZero: true }), 0);
  assert.equal(parseMonetaryInput('1e22', { currency: 'EUR' }), null);
  assert.equal(parseMonetaryInput('abc', { currency: 'EUR' }), null);
});

test('F02: ItemizerScreen has no local-only proportional fee divergence toggle', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/screens/ItemizerScreen.tsx'), 'utf8');
  assert.equal(src.includes('isProportionalFees'), false);
  assert.equal(src.includes('itemizer-proportional-fees-toggle'), false);
});

test('F03: multiple coperto rows are pooled together without double-counting or dropping rows', () => {
  const bill = makeBill({
    receiptCategory: 'restaurant',
    items: [
      { id: 'i1', name: 'Pasta', rawText: 'Pasta', quantity: 1, unitPrice: 12, totalPrice: 12, vatRate: 10, isCoperto: false, assignedParticipantIds: ['host_1'] },
      { id: 'i2', name: 'Pizza', rawText: 'Pizza', quantity: 1, unitPrice: 12, totalPrice: 12, vatRate: 10, isCoperto: false, assignedParticipantIds: ['p_a'] },
      { id: 'c1', name: 'Coperto A', rawText: 'Coperto A', quantity: 1, unitPrice: 2, totalPrice: 2, vatRate: 10, isCoperto: true, assignedParticipantIds: [] },
      { id: 'c2', name: 'Coperto B', rawText: 'Coperto B', quantity: 1, unitPrice: 4, totalPrice: 4, vatRate: 10, isCoperto: true, assignedParticipantIds: [] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 27.27, totalVat: 2.73, copertoTotal: 6, serviceCharge: 0, discount: 0, grandTotal: 30 },
  });
  const alloc = calculateBillAllocation(bill);
  assert.equal(alloc.copertoTotalMinor, 600);
  assert.equal(alloc.byParticipantId['host_1'].copertoMinor, 300);
  assert.equal(alloc.byParticipantId['p_a'].copertoMinor, 300);
  assert.equal(alloc.byParticipantId['host_1'].totalDueMinor + alloc.byParticipantId['p_a'].totalDueMinor, 3000);
  assert.equal(alloc.unallocatedPreTipMinor, 0);
});

test('F04: legacy $12 item with $7 printed total reconciles discount once and survives adding a participant', () => {
  const bill = makeBill({
    currency: 'USD',
    items: [
      { id: 'i1', name: 'Burger', rawText: 'Burger', quantity: 1, unitPrice: 12, totalPrice: 12, vatRate: 0, isCoperto: false, assignedParticipantIds: ['host_1', 'p_a'] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 7, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 7 },
  });
  const a1 = calculateBillAllocation(bill);
  assert.equal(a1.byParticipantId['host_1'].totalDueMinor + a1.byParticipantId['p_a'].totalDueMinor, 700);
  assert.equal(a1.effectiveDiscountMinor, 500);

  // Adding an unassigned participant must not inflate payable above $7
  const withBob = makeBill({
    ...bill,
    participants: [...bill.participants, { id: 'p_b', name: 'Bob', isOrganizer: false, status: 'pending' }],
  });
  const a2 = calculateBillAllocation(withBob);
  assert.equal(a2.byParticipantId['host_1'].totalDueMinor + a2.byParticipantId['p_a'].totalDueMinor + a2.byParticipantId['p_b'].totalDueMinor, 700);
  assert.equal(a2.byParticipantId['p_b'].totalDueMinor, 0);

  // Tier A line-level discount must NOT be double-discounted
  const tierA = makeBill({
    currency: 'EUR',
    items: [
      {
        id: 'i1',
        name: 'Wine',
        rawText: 'Wine',
        quantity: 1,
        unitPrice: 10,
        totalPrice: 10,
        originalPrice: 12,
        originalUnitPrice: 12,
        discountAmount: 2,
        vatRate: 0,
        isCoperto: false,
        assignedParticipantIds: ['host_1'],
      },
    ],
    participants: [{ id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' }],
    taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
  });
  const a3 = calculateBillAllocation(tierA);
  assert.equal(a3.byParticipantId['host_1'].totalDueMinor, 1000);
});

test('F05 & F07: exact currency precision and non-divisible allocations', () => {
  // JPY 10 / 3 -> 4 + 3 + 3
  const jpyBill = makeBill({
    currency: 'JPY',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 10,
    taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
  });
  const jpyAlloc = calculateBillAllocation(jpyBill);
  assert.equal(jpyAlloc.byParticipantId['host_1'].totalDue, 4);
  assert.equal(jpyAlloc.byParticipantId['p_a'].totalDue, 3);
  assert.equal(jpyAlloc.byParticipantId['p_b'].totalDue, 3);

  // EUR 10 / 3 -> 3.34 + 3.33 + 3.33
  const eurBill = makeBill({
    currency: 'EUR',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 10,
    taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
  });
  const eurAlloc = calculateBillAllocation(eurBill);
  assert.equal(eurAlloc.byParticipantId['host_1'].totalDueMinor, 334);
  assert.equal(eurAlloc.byParticipantId['p_a'].totalDueMinor, 333);
  assert.equal(eurAlloc.byParticipantId['p_b'].totalDueMinor, 333);

  // EUR 0.01 / 3 -> 0.01 + 0 + 0
  const centBill = makeBill({
    currency: 'EUR',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 0.01,
    taxSummary: { subtotal: 0.01, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 0.01 },
  });
  const centAlloc = calculateBillAllocation(centBill);
  assert.equal(centAlloc.byParticipantId['host_1'].totalDueMinor, 1);
  assert.equal(centAlloc.byParticipantId['p_a'].totalDueMinor, 0);
  assert.equal(centAlloc.byParticipantId['p_b'].totalDueMinor, 0);

  // KWD 1.000 / 3 -> 0.334 + 0.333 + 0.333
  const kwdBill = makeBill({
    currency: 'KWD',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 1.0,
    taxSummary: { subtotal: 1.0, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 1.0 },
  });
  const kwdAlloc = calculateBillAllocation(kwdBill);
  assert.equal(kwdAlloc.byParticipantId['host_1'].totalDueMinor, 334);
  assert.equal(kwdAlloc.byParticipantId['p_a'].totalDueMinor, 333);
  assert.equal(kwdAlloc.byParticipantId['p_b'].totalDueMinor, 333);

  // F05: 3-unit item at €10.00 total, 1 claimed, 2 unclaimed -> explicit remainder
  const partialBill = makeBill({
    currency: 'EUR',
    items: [
      {
        id: 'beers',
        name: 'Beers',
        rawText: 'Beers',
        quantity: 3,
        unitPrice: 3.33,
        totalPrice: 10.0,
        vatRate: 0,
        isCoperto: false,
        assignedParticipantIds: ['p_a'],
        claimedQuantities: { p_a: 1 },
      },
    ],
    taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
  });
  const partialAlloc = calculateBillAllocation(partialBill);
  assert.equal(
    partialAlloc.byParticipantId['p_a'].totalDueMinor + partialAlloc.unallocatedPreTipMinor,
    1000
  );
  assert.ok(partialAlloc.unallocatedPreTipMinor > 0);
});

test('F06: participant array permutation invariance', () => {
  const baseParticipants: Participant[] = [
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
    { id: 'p_zeta', name: 'Zeta', isOrganizer: false, status: 'pending' },
    { id: 'p_alpha', name: 'Alpha', isOrganizer: false, status: 'pending' },
    { id: 'p_mid', name: 'Mid', isOrganizer: false, status: 'pending' },
  ];
  const baseBill = makeBill({
    currency: 'EUR',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 10,
    participants: baseParticipants,
    taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
  });
  const permutedBill = makeBill({
    ...baseBill,
    participants: [baseParticipants[1], baseParticipants[3], baseParticipants[0], baseParticipants[2]],
  });
  const a1 = calculateBillAllocation(baseBill);
  const a2 = calculateBillAllocation(permutedBill);
  for (const p of baseParticipants) {
    assert.equal(a1.byParticipantId[p.id].totalDueMinor, a2.byParticipantId[p.id].totalDueMinor);
  }
});

test('F08: P2PPaymentService rejects invalid amounts, sub-minor fractions, and unsupported currencies', () => {
  for (const badAmount of [0, -1, NaN, Infinity, -Infinity, 1e22]) {
    assert.throws(() => toMinorUnits(badAmount, 'EUR'), RangeError);
    assert.throws(() => toDecimalUnits(badAmount, 'EUR'), RangeError);
    assert.equal(P2PPaymentService.buildPayPalMeUrl('alice', badAmount, 'EUR'), null);
    assert.equal(P2PPaymentService.buildRevolutMeUrl('alice', badAmount, 'Test', 'EUR'), null);
    assert.equal(P2PPaymentService.buildWiseUrl('alice', badAmount, 'Test', 'EUR'), null);
  }
  assert.throws(() => toMinorUnits(0.001, 'EUR'), RangeError);
  assert.throws(() => toMinorUnits(0.5, 'JPY'), RangeError);
  assert.throws(() => toMinorUnits(10, 'ZZZ'), RangeError);
  assert.equal(P2PPaymentService.buildPayPalMeUrl('alice', 10, 'ZZZ'), null);
  assert.equal(P2PPaymentService.buildRevolutMeUrl('alice', 10, 'Test', 'ZZZ'), null);
  assert.equal(P2PPaymentService.buildWiseUrl('alice', 10, 'Test', 'ZZZ'), null);

  assert.equal(toMinorUnits(1234, 'JPY'), '1234');
  assert.equal(toDecimalUnits(1234, 'JPY'), '1234');
  assert.equal(toMinorUnits(1.234, 'KWD'), '1234');
  assert.equal(toDecimalUnits(1.234, 'KWD'), '1.234');
  assert.equal(toMinorUnits(12.34, 'EUR'), '1234');
  assert.equal(toDecimalUnits(12.34, 'EUR'), '12.34');
});

test('F09: ExchangeRateService converts line items total-first and preserves historical paidAmount + paidCurrency', () => {
  const bill = makeBill({
    currency: 'EUR',
    items: [
      { id: 'i1', name: 'Candies', rawText: 'Candies', quantity: 3, unitPrice: 0.01, totalPrice: 0.03, vatRate: 0, isCoperto: false, assignedParticipantIds: ['host_1'] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid', paidAmount: 0.03, paidCurrency: 'EUR', autoCovered: true },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'paid', paidAmount: 10, paidCurrency: 'EUR', paymentMethodUsed: 'revolut' },
    ],
    taxSummary: { subtotal: 0.03, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 0.03 },
  });
  const converted = convertBillAmounts(bill, 'USD', 1.5);
  assert.equal(converted.items[0].totalPrice, 0.05);
  const alice = converted.participants.find((p) => p.id === 'p_a')!;
  assert.equal(alice.paidAmount, 10);
  assert.equal(alice.paidCurrency, 'EUR');
});

test('F10: tax-inclusive VAT extraction uses G - G/(1+r), not G*r', () => {
  const bill = makeBill({
    currency: 'EUR',
    items: [
      { id: 'i1', name: 'Meal', rawText: 'Meal', quantity: 1, unitPrice: 110, totalPrice: 110, vatRate: 10, isCoperto: false, assignedParticipantIds: ['host_1'] },
    ],
    participants: [{ id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' }],
    taxSummary: { subtotal: 100, totalVat: 10, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 110 },
  });
  const alloc = calculateBillAllocation(bill);
  assert.equal(alloc.byParticipantId['host_1'].vatMinor, 1000, '10% inclusive VAT on 110 must be 10.00, not 11.00');
});

test('F11: manual regeneration invalidates changed payments and preserves original history across repeated edits', () => {
  const store = useBillStore.getState();
  const billId = store.createBill(
    'Shared Dinner',
    'Shared Dinner',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
    { initialAmount: 30, initialParticipants: ['Alice', 'Bob'], currency: 'EUR' }
  );
  const created = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const alice = created.participants.find((p) => p.name === 'Alice')!;
  const bob = created.participants.find((p) => p.name === 'Bob')!;

  useBillStore.getState().markParticipantPaid(billId, alice.id, 'revolut', 10);
  const paidAlice = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.id === alice.id)!;
  assert.equal(paidAlice.status, 'paid');
  assert.equal(paidAlice.paidAmount, 10);
  assert.equal(paidAlice.paidCurrency, 'EUR');

  // First regeneration: €30 -> €45 (€15 each)
  useBillStore.getState().regenerateManualBill(billId, { manualTotalAmount: 45 });
  const afterFirst = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const alice1 = afterFirst.participants.find((p) => p.id === alice.id)!;
  const host1 = afterFirst.participants.find((p) => p.id === 'host_1')!;
  assert.equal(alice1.status, 'pending');
  assert.equal(alice1.needsAdjustment, true);
  assert.equal(alice1.previouslyPaidAmount, 10);
  assert.equal(alice1.previouslyPaidCurrency, 'EUR');
  assert.equal(alice1.previousPaymentMethod, 'revolut');
  assert.equal(alice1.previousPaymentStatus, 'paid');
  assert.equal(host1.autoCovered, true);
  assert.equal(host1.paidAmount, 15, 'auto-covered organizer must track recalculated share');

  // Second regeneration: €45 -> €60 (€20 each) must retain ORIGINAL €10 payment history
  useBillStore.getState().regenerateManualBill(billId, { manualTotalAmount: 60 });
  const afterSecond = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const alice2 = afterSecond.participants.find((p) => p.id === alice.id)!;
  assert.equal(alice2.needsAdjustment, true);
  assert.equal(alice2.previouslyPaidAmount, 10);
  assert.equal(alice2.previouslyPaidCurrency, 'EUR');
  assert.equal(alice2.previousPaymentMethod, 'revolut');
  assert.equal(afterSecond.participants.find((p) => p.id === bob.id)!.status, 'pending');
});

test('F12: currency relabel and FX conversion always invalidate old-currency settlements', () => {
  const store = useBillStore.getState();
  const billId = store.createBill(
    'Trip Bill',
    'Trip Bill',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
    { initialAmount: 20, initialParticipants: ['Alice'], currency: 'EUR' }
  );
  const aliceId = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.name === 'Alice')!.id;
  useBillStore.getState().markParticipantPaid(billId, aliceId, 'wise', 10);

  // Relabel EUR -> USD (same numeric 10, different currency!)
  useBillStore.getState().setBillCurrency(billId, 'USD');
  const afterRelabel = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const aliceRelabeled = afterRelabel.participants.find((p) => p.id === aliceId)!;
  assert.equal(aliceRelabeled.status, 'pending');
  assert.equal(aliceRelabeled.needsAdjustment, true);
  assert.equal(aliceRelabeled.previouslyPaidAmount, 10);
  assert.equal(aliceRelabeled.previouslyPaidCurrency, 'EUR');
  assert.equal(isParticipantSettledInCurrency(aliceRelabeled, 'USD'), false);

  // Pay in USD, then FX convert USD -> EUR at rate 1.0 (same numeric value)
  useBillStore.getState().markParticipantPaid(billId, aliceId, 'revolut', 10);
  const convertedOk = useBillStore.getState().convertBillCurrency(billId, 'EUR', 1.0, 'USD');
  assert.equal(convertedOk, true);
  const afterFx = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const aliceFx = afterFx.participants.find((p) => p.id === aliceId)!;
  assert.equal(aliceFx.status, 'pending');
  assert.equal(aliceFx.needsAdjustment, true);
  assert.equal(aliceFx.previouslyPaidCurrency, 'USD');
});

test('F13 & F15: currency-separated balances, group debt simplification, and homonym safety', () => {
  const store = useBillStore.getState();
  store.createBill(
    'EUR Dinner',
    'EUR Dinner',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
    { initialAmount: 100, initialParticipants: ['Alice'], currency: 'EUR' }
  );
  store.createBill(
    'TRY Coffee',
    'TRY Coffee',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
    { initialAmount: 200, initialParticipants: ['Alice'], currency: 'TRY' }
  );
  // Organizer coverage is excluded from collected guest payments. Add a paid
  // guest bill in each currency to check both metrics independently.
  for (const original of useBillStore.getState().bills) {
    const id = store.createBill('Paid', 'Paid', original.participants[0], {
      initialAmount: original.manualTotalAmount, initialParticipants: ['Bob'], currency: original.currency,
    });
    const guest = useBillStore.getState().bills.find(b => b.id === id)!.participants[1];
    store.markParticipantPaid(id, guest.id, 'cash', original.currency === 'EUR' ? 50 : 100);
  }
  const balances = useBillStore.getState().getTotalBalances();
  assert.equal(balances.byCurrency.EUR.totalVolumeMinor, 20000);
  assert.equal(balances.byCurrency.TRY.totalVolumeMinor, 40000);
  assert.equal(balances.byCurrency.EUR.toCollect, 50);
  assert.equal(balances.byCurrency.EUR.settled, 50);
  assert.equal(balances.byCurrency.TRY.toCollect, 100);
  assert.equal(balances.byCurrency.TRY.settled, 100);

  // F15: homonym seats in same bill must NOT collapse
  const homonymBill = makeBill({
    currency: 'EUR',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 90,
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
      { id: 'seat_1', name: 'Alex', isOrganizer: false, status: 'pending' },
      { id: 'seat_2', name: 'Alex', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 90, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 90 },
  });
  const debt = simplifyGroupDebts([homonymBill]);
  assert.equal(debt.transfers.length, 2, 'two distinct Alex seats must produce 2 separate transfers');
  assert.equal(debt.transfers[0].amount, 30);
  assert.equal(debt.transfers[1].amount, 30);

  const summaryText = formatGroupDebtSummaryText('Trip', simplifyGroupDebts(useBillStore.getState().bills), 2, 'en');
  assert.ok(summaryText.includes('EUR'));
  assert.ok(summaryText.includes('TRY'));
});

test('F14: formatted share, nudge, and HTML export outputs respect non-EUR currencies', () => {
  const bill = makeBill({
    currency: 'JPY',
    tipPercentage: 10,
    items: [
      { id: 'i1', name: 'Ramen', rawText: 'Ramen', quantity: 1, unitPrice: 1000, totalPrice: 1000, vatRate: 0, isCoperto: false, assignedParticipantIds: ['host_1'] },
      { id: 'i2', name: 'Gyoza', rawText: 'Gyoza', quantity: 1, unitPrice: 500, totalPrice: 500, vatRate: 0, isCoperto: false, assignedParticipantIds: ['p_a'] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid', paidAmount: 1100, paidCurrency: 'JPY' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending', needsAdjustment: true, previouslyPaidAmount: 400, previouslyPaidCurrency: 'JPY' },
    ],
    taxSummary: { subtotal: 1500, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 1500 },
  });
  const shareText = ShareService.formatBillChatSummary(bill, 'https://me.quotapay.app/b/test', 'en');
  assert.equal(shareText.includes('€'), false);
  assert.ok(shareText.includes('¥'));

  const nudgeText = NudgeService.generateMessageText(
    { participantName: 'Alice', amountDue: 500, currency: 'JPY', restaurantName: 'Ramen Bar', billId: bill.id, participantId: 'p_a' },
    'en'
  );
  assert.equal(nudgeText.includes('€'), false);
  assert.ok(nudgeText.includes('¥'));

  const html = buildBillPrintableHtml(bill, { language: 'en' });
  assert.equal(html.includes('€'), false);
  assert.ok(html.includes('¥1,000'));
  assert.ok(html.includes('¥500'));
  assert.ok(html.includes('¥100'));
  assert.ok(html.includes('Needs adjustment'));
});

test('F16: exact settlement check has no 5-cent grace tolerance', () => {
  for (let deficit = 0; deficit <= 6; deficit++) {
    const paid = (1000 - deficit) / 100;
    const bill = makeBill({
      currency: 'EUR',
      splitMode: 'even',
      isManual: true,
      manualTotalAmount: 10,
      participants: [
        { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid', paidAmount: paid, paidCurrency: 'EUR' },
      ],
      taxSummary: { subtotal: 10, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 10 },
    });
    const alloc = calculateBillAllocation(bill);
    assert.equal(alloc.isFullySettled, deficit === 0, `deficit=${deficit} cents`);
  }
});

test('F18: organizer-only tipping uses eligible organizer net pre-tip share', () => {
  // €200 bill, €25 host share, 10% tip -> €2.50 host tip, €0 guest tip
  const bigBill = makeBill({
    currency: 'EUR',
    tipPercentage: 10,
    items: [
      { id: 'i1', name: 'Host dish', rawText: 'Host dish', quantity: 1, unitPrice: 25, totalPrice: 25, vatRate: 0, isCoperto: false, assignedParticipantIds: ['host_1'] },
      { id: 'i2', name: 'Guest dish', rawText: 'Guest dish', quantity: 1, unitPrice: 175, totalPrice: 175, vatRate: 0, isCoperto: false, assignedParticipantIds: ['p_a'] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 200, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 200 },
  });
  const bigAlloc = calculateBillAllocation(bigBill);
  assert.equal(bigAlloc.byParticipantId['host_1'].tipMinor, 250);
  assert.equal(bigAlloc.byParticipantId['p_a'].tipMinor, 0);
  assert.equal(bigAlloc.payableTotalMinor, 20250);

  // €24 bill, €14 host share, €10 guest/unassigned, 10% tip -> €15.40 host, €10.00 remaining, €25.40 payable
  const smallBill = makeBill({
    currency: 'EUR',
    tipPercentage: 10,
    items: [
      { id: 'i1', name: 'Host dish', rawText: 'Host dish', quantity: 1, unitPrice: 14, totalPrice: 14, vatRate: 0, isCoperto: false, assignedParticipantIds: ['host_1'] },
      { id: 'i2', name: 'Open dish', rawText: 'Open dish', quantity: 1, unitPrice: 10, totalPrice: 10, vatRate: 0, isCoperto: false, assignedParticipantIds: [] },
    ],
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 24, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 24 },
  });
  const smallAlloc = calculateBillAllocation(smallBill);
  assert.equal(smallAlloc.byParticipantId['host_1'].totalDue, 15.4);
  assert.equal(smallAlloc.unallocatedPreTip, 10);
  assert.equal(smallAlloc.payableTotal, 25.4);
});

test('Idempotency & sync metadata preservation across payment actions and mergeBillSessions', () => {
  const store = useBillStore.getState();
  const billId = store.createBill(
    'Sync Test',
    'Sync Test',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid' },
    { initialAmount: 40, initialParticipants: ['Alice'], currency: 'EUR' }
  );
  const aliceId = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.name === 'Alice')!.id;

  useBillStore.getState().markParticipantPendingConfirmation(billId, aliceId, 'revolut', 20);
  const pending1 = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.id === aliceId)!;
  assert.equal(pending1.status, 'pending_confirmation');
  assert.equal(pending1.paidCurrency, 'EUR');

  useBillStore.getState().confirmParticipantPaid(billId, aliceId);
  const paid1 = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.id === aliceId)!;
  const firstPaidAt = paid1.paidAt;
  useBillStore.getState().confirmParticipantPaid(billId, aliceId);
  const paid2 = useBillStore.getState().bills.find((b) => b.id === billId)!.participants.find((p) => p.id === aliceId)!;
  assert.equal(paid2.paidAt, firstPaidAt, 'confirmParticipantPaid must be idempotent');

  const local = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const modified = applySettlementInvalidation(local, { ...local, currency: 'GBP' });
  const merged = BillSyncService.mergeBillSessions(local, modified.bill);
  const mergedAlice = merged.participants.find((p) => p.id === aliceId)!;
  assert.equal(mergedAlice.previouslyPaidCurrency, 'EUR');
  assert.equal(mergedAlice.previousPaymentStatus, 'paid');
  assert.equal(mergedAlice.previousPaidAt, firstPaidAt);
});

function fakeCloud(bill: BillSession) {
  const row = { id: 1, title: JSON.stringify({ q_id: bill.id, bill }), organizer_id: bill.organizerId };
  const db = {
    writes: 0,
    parentTotal: 0,
    rows: {} as Record<string, any[]>,
    snapshot: (): BillSession => JSON.parse(row.title).bill,
    auth: {
      getUser: async () => ({ data: { user: { id: 'guest_a' } } }),
      getSession: async () => ({ data: { session: { user: { id: 'host_1' } } } }),
    },
    from(table: string) {
      let patch: typeof row | undefined;
      const q: any = {
        eq: () => q, is: () => q, ilike: () => q, filter: () => q, order: () => q,
        limit: async () => ({ data: [{ ...row }] }),
        update: (value: typeof row) => { patch = value; return q; },
        select: () => {
          if (!patch) return q;
          assert.equal(table, 'bills');
          db.writes++;
          row.title = patch.title;
          db.parentTotal = (patch as typeof row & { total_amount: number }).total_amount;
          return { data: [{ id: row.id }] };
        },
        upsert: async (rows: any[]) => {
          db.rows[table] = JSON.parse(JSON.stringify(rows));
          return { error: null };
        },
      };
      return q;
    },
  };
  return db;
}

test('guest-bill-sync Edge Function stamps paidCurrency and computes canonical dues', async () => {
  const bill = makeBill({
    id: 'bill_edge_1',
    currency: 'JPY',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 1000,
    participants: [
      { id: 'host_1', name: 'Host', isOrganizer: true, status: 'paid', paidAmount: 500, paidCurrency: 'JPY', autoCovered: true },
      { id: 'p_a', name: 'Alice', isOrganizer: false, status: 'pending' },
    ],
    taxSummary: { subtotal: 1000, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 1000 },
  });
  const guest = bill.participants[1];
  guest.id = 'guest_a';
  guest.splitId = 'split_guest_a';
  const db = fakeCloud(bill);
  const loader = (Module as any)._load;
  let handler!: (req: Request) => Promise<Response>;
  try {
    (Module as any)._load = function (name: string, ...args: unknown[]) {
      if (name.startsWith('https://esm.sh/')) return { createClient: () => db };
      return loader.call(this, name, ...args);
    };
    (globalThis as any).Deno = { env: { get: () => 'synthetic' }, serve: (fn: typeof handler) => { handler = fn; } };
    require('../supabase/functions/guest-bill-sync/index.ts');
    const report = () => handler(new Request('https://local.invalid', {
      method: 'POST', headers: { authorization: 'Bearer fixture' },
      body: JSON.stringify({ action: 'mark_split_paid', billId: bill.id, participantId: guest.id,
        splitId: guest.splitId, paidAmount: 500, paymentMethod: 'revolut' }),
    }));
    assert.equal((await report()).status, 200);
    assert.equal((await report()).status, 200);
    assert.equal(db.writes, 1);
  } finally {
    (Module as any)._load = loader;
    delete (globalThis as any).Deno;
  }
  const savedBill = db.snapshot();
  const savedSplits = db.rows.bill_splits;
  assert.equal(savedSplits[0].owed_amount, 500);
  const reported = savedBill.participants.find((p: Participant) => p.id === guest.id)!;
  assert.equal(reported.status, 'pending_confirmation');
  assert.equal(reported.paidAmount, 500);
  assert.equal(reported.paidCurrency, 'JPY');
  assert.equal(savedSplits[0].status, 'unpaid', 'Phase 2 contract: pending report stays unpaid in bill_splits');
});

function meal(total: number, ids: string[], extra: Partial<LineItem> = {}): LineItem {
  return { id: 'meal', name: 'Meal', rawText: 'Meal', quantity: 1, unitPrice: total, totalPrice: total,
    vatRate: 10, isCoperto: false, assignedParticipantIds: ids, ...extra };
}

test('F04/F05: net line, two discount tiers, open quantities, fees, zero basis and caps', () => {
  const net = meal(7, ['host_1'], { unitPrice: 12, originalPrice: 12, discountAmount: 5 });
  assert.equal(calculateBillAllocation(makeBill({ items: [net] })).receiptTotalMinor, 700);
  const line = meal(10, ['p_a', 'host_1'], { quantity: 3, unitPrice: 5, originalPrice: 15,
    discountAmount: 5, claimedQuantities: { host_1: 1, p_a: 1 } });
  const bill = makeBill({ items: [line], tipPercentage: 10, discountTotal: 1,
    taxSummary: { subtotal: 8.2, totalVat: .82, grandTotal: 9.02, copertoTotal: 0, serviceCharge: .02, discount: 1 } });
  const a = calculateBillAllocation(bill);
  assert.deepEqual([a.byParticipantId.host_1.itemsMinor, a.byParticipantId.p_a.itemsMinor,
    a.byParticipantId.host_1.discountMinor, a.byParticipantId.p_a.discountMinor,
    a.byParticipantId.host_1.netPreTipMinor, a.byParticipantId.p_a.netPreTipMinor,
    a.unallocatedPreTipMinor, a.totalTipMinor, a.payableTotalMinor], [334,333,34,33,301,301,300,30,932]);
  line.claimedQuantities!.p_a = 2;
  const full = calculateBillAllocation(bill);
  assert.equal(full.byParticipantId.p_a.itemsMinor, 667);
  assert.equal(full.unallocatedPreTipMinor, 0);
  const cover = meal(5, ['p_a'], { isCoperto: true });
  assert.equal(calculateBillAllocation(makeBill({ items: [cover] })).unallocatedPreTipMinor, 500);
  assert.equal(calculateBillAllocation(makeBill({ items: [cover], receiptCategory: 'grocery' })).byParticipantId.p_a.itemsMinor, 500);
  const empty = calculateBillAllocation(makeBill({ items: [net], participants: [] }));
  assert.equal(empty.unallocatedPreTipMinor, 700);
  const capped = calculateBillAllocation({ ...bill, discountTotal: 100 });
  assert.equal(capped.effectiveDiscountMinor, 1002);
  assert.equal(capped.payableTotalMinor, 0);
  const zero = calculateBillAllocation(makeBill({ items: [meal(0, ['host_1'], { unitPrice: 5 })], tipCustomAmount: 4 }));
  assert.equal(zero.payableTotalMinor, 0);
});

test('F07: display, exact raw inputs, bounds, provider URLs and source precision before FX', () => {
  assert.equal(formatCurrency(1234.567, 'KWD').includes('1,234.567'), true);
  assert.equal(formatRawDecimal(1234.567, 3), '1234.567');
  assert.equal(toScaledMinorUnits(1.005, 'EUR'), 101);
  assert.equal(toScaledMinorUnits(-1.005, 'EUR'), -101);
  assert.equal(toScaledMinorUnits(0.4999999999, 'JPY'), 0);
  assert.equal(convertBillAmounts(makeBill({ items: [meal(1, ['host_1'])] }), 'JPY', 0.4999999999).items[0].totalPrice, 0);
  assert.throws(() => toScaledMinorUnits(MAX_SAFE_MINOR_UNITS + 1, 'JPY'), RangeError);
  assert.equal(parseMonetaryInput('9000000000001', { currency: 'JPY' }), null);
  const rev = new URL(P2PPaymentService.buildRevolutMeUrl('alice', 1234, 'Test', 'JPY')!);
  assert.equal(rev.searchParams.get('amount'), '1234');
  assert.equal(rev.searchParams.get('currency'), 'JPY');
  const wise = new URL(P2PPaymentService.buildWiseUrl('https://wise.com/pay/test', 1234.56, 'Test', 'USD')!.url);
  assert.equal(wise.searchParams.get('amount'), '1234.56');
  assert.equal(P2PPaymentService.buildPayPalMeUrl('alice', 1234.56, 'USD'), 'https://paypal.me/alice/1234.56USD');
  const jpy = makeBill({ currency: 'JPY', items: [meal(10.49, ['host_1'])] });
  const fx = convertBillAmounts(jpy, 'USD', 1.234567);
  assert.equal(fx.exchangeRate, 1.234567);
  assert.equal(fx.items[0].totalPrice, 12.35);
  const kwd = convertBillAmounts(makeBill({ currency: 'KWD', items: [meal(1.235, ['host_1'])] }), 'JPY', 100);
  assert.equal(kwd.items[0].totalPrice, 124);
});

test('F11/F12: split locks, pending reports, no-op regeneration, removal and zero liability', async () => {
  const store = useBillStore.getState();
  const id = store.createBill('Meal', 'Meal', makeBill().participants[0],
    { currency: 'EUR', initialAmount: 30, initialParticipants: ['Ann', 'Ben'] });
  const read = () => useBillStore.getState().bills.find(b => b.id === id)!;
  const [host, ann, ben] = read().participants;
  assert.equal(isEqualSplitModeLocked(read()), true);
  store.markParticipantPaid(id, ann.id, 'cash', 10);
  await store.markParticipantPendingConfirmation(id, ben.id, 'wise', 10);
  const before = structuredClone(read());
  store.regenerateManualBill(id, { title: 'Edited', manualTotalAmount: 30 });
  assert.equal(read().participants[1].paidAt, before.participants[1].paidAt);
  assert.equal(read().participants[2].status, 'pending_confirmation');
  assert.deepEqual(getAffectedSettledParticipants(before, { ...before, participants: [host, ben] })
    .map(p => [p.id, p.newTotalDue]), [[ann.id, 0], [ben.id, 15]]);
  store.setSplitMode(id, 'by_item');
  assert.equal(read().participants[1].status, 'paid');
  assert.equal(isEqualSplitModeLocked(read()), false);
  store.regenerateManualBill(id, { items: [meal(30, [host.id])] });
  assert.equal(read().participants[2].previousPaymentStatus, 'pending_confirmation');
  assert.equal(read().participants[2].owedAmount, 0);
  assert.equal(read().participants[1].previouslyPaidAmount, 10);
  store.regenerateManualBill(id, { splitMode: 'even', includedParticipantIds: [] });
  assert.equal(calculateBillAllocation(read()).unallocatedPreTipMinor, 3000);
  store.regenerateManualBill(id, { participants: [host, ben] });
  assert.ok(read().removedParticipantIds?.[ann.id]);
  assert.equal(read().participants.some(p => p.id === ann.id), false);
});

test('F11: changing split modes invalidates only changed confirmed shares', () => {
  const bill = makeBill({ items: [meal(10, ['p_a']), meal(20, ['p_b'], { id: 'b' })],
    taxSummary: { subtotal: 30, grandTotal: 30, serviceCharge: 0, totalVat: 0, copertoTotal: 0, discount: 0 } });
  useBillStore.setState({ bills: [bill] });
  const store = useBillStore.getState();
  store.markParticipantPaid(bill.id, 'p_a', 'cash', 10);
  store.markParticipantPaid(bill.id, 'p_b', 'cash', 20);
  const original = useBillStore.getState().bills[0];
  store.setSplitMode(bill.id, 'even');
  const next = useBillStore.getState().bills[0];
  assert.equal(original.participants[2].status, 'paid');
  assert.equal(next.participants[1].status, 'paid');
  assert.equal(next.participants[2].previouslyPaidAmount, 20);
  assert.equal(next.participants[2].owedAmount, 10);
  assert.equal(next.participants[0].paidAmount, undefined);
  assert.equal(next.participants[0].paymentMethod, undefined);
  assert.equal(calculateBillAllocation(next).totalOutstandingMinor, 1000);
});

test('Pending reports require exact positive native units without rounding into a match', async () => {
  const bill = makeBill({ isManual: true, splitMode: 'even', manualTotalAmount: 30 });
  useBillStore.setState({ bills: [bill] });
  const store = useBillStore.getState();
  for (const bad of [10.001, Infinity, -1, 0, 1e22]) {
    assert.equal(await store.markParticipantPendingConfirmation(bill.id, 'p_a', 'cash', bad), false);
    assert.equal(useBillStore.getState().bills[0].participants[1].status, 'pending');
  }
});

test('F18: custom precedence, switching, clearing and organizer exclusion', () => {
  const store = useBillStore.getState();
  const id = store.createBill('Tips', 'Tips', makeBill().participants[0],
    { currency: 'EUR', initialAmount: 50, initialParticipants: ['Guest'] });
  const read = () => useBillStore.getState().bills.find(b => b.id === id)!;
  const tip = () => calculateBillAllocation(read()).totalTipMinor;
  store.setTip(id, 10, 4);
  assert.equal(tip(), 400);
  store.setTipPercentage(id, 10);
  assert.equal(tip(), 250);
  store.setTipCustomAmount(id, 0);
  assert.equal(tip(), 0);
  store.setTipCustomAmount(id, 3);
  assert.equal(tip(), 300);
  store.setIncludedParticipants(id, [read().participants[1].id]);
  assert.equal(tip(), 0);
});

test('Confirmed payments reduce only their own outstanding share and never mask another deficit', () => {
  const bill = makeBill({ isManual: true, splitMode: 'even', manualTotalAmount: 30 });
  bill.participants = bill.participants.map((p,i) => ({ ...p, status: 'paid', paidCurrency: 'EUR', paidAmount: [10,12,8][i] }));
  const a = calculateBillAllocation(bill);
  assert.equal(a.payableTotalMinor, 3000);
  assert.equal(a.totalOutstandingMinor, 200);
  assert.equal(a.isFullySettled, false);
  assert.equal(simplifyGroupDebts([bill]).transfers[0].amount, 2);
  bill.participants[1].paidCurrency = 'USD';
  assert.equal(calculateBillAllocation(bill).totalOutstandingMinor, 1200);
});

test('Payment retries and delayed reports produce one state transition and one write per action', async () => {
  const store = useBillStore.getState();
  const bill = makeBill({ isManual: true, splitMode: 'even', manualTotalAmount: 30 });
  bill.participants[0] = { ...bill.participants[0], autoCovered: true, status: 'paid', paidAmount: 10 };
  let saves = 0, changes = 0;
  useBillStore.setState({ bills: [bill], enqueueBillSave: async () => { saves++; return true; } });
  const unsubscribe = useBillStore.subscribe(() => changes++);
  try {
    for (let i=0; i<2; i++) store.markParticipantPaid(bill.id, 'p_a', 'cash', 10);
    for (let i=0; i<2; i++) await store.markParticipantPendingConfirmation(bill.id, 'p_b', 'wise', 10);
    for (let i=0; i<2; i++) store.confirmParticipantPaid(bill.id, 'p_b');
    assert.equal(await store.markParticipantPendingConfirmation(bill.id, 'p_b', 'wise', 10), false);
    assert.deepEqual([saves, changes], [3,3]);
    const current = useBillStore.getState().bills[0];
    assert.equal(current.participants[2].status, 'paid');
    const allocation = calculateBillAllocation(current);
    assert.equal(allocation.byParticipantId.p_a.settledMinor + allocation.byParticipantId.p_b.settledMinor, 2000);
    assert.equal(allocation.totalOutstandingMinor, 0);
    const { buildBillActivity } = require('../src/services/notification/billActivity') as typeof import('../src/services/notification/billActivity');
    const activity = buildBillActivity([current], [], key => key);
    assert.deepEqual(activity.map(n => n.id).sort(), ['paid_bill_test_1_p_a','paid_bill_test_1_p_b','settled_bill_test_1']);
  } finally {
    unsubscribe();
    useBillStore.setState({ enqueueBillSave: store.enqueueBillSave });
  }
});

test('Cloud snapshot and bill_splits persist gross shares, organizer tip and unpaid report separately', async () => {
  const bill = makeBill({ id: 'bill_cloud_test', tipPercentage: 10,
    items: [meal(25, ['host_1']), meal(175, ['p_a'], { id: 'second' })],
    taxSummary: { subtotal: 200, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: 200 } });
  bill.participants[1] = { ...bill.participants[1], status: 'pending_confirmation', paidAmount: 175, paidCurrency: 'EUR' };
  const db = fakeCloud(bill);
  const service = new BillSyncServiceImpl(() => db as any);
  assert.equal(await service.saveBillToCloud(bill), true);
  assert.equal(db.parentTotal, 202.5);
  assert.equal(db.snapshot().taxSummary.grandTotal, 200);
  assert.equal(db.snapshot().participants[1].paidAmount, 175);
  assert.deepEqual(db.rows.bill_splits.map(r => [r.participant_id, r.owed_amount, r.status]),
    [['host_1', 27.5, 'unpaid'], ['p_a', 175, 'unpaid'], ['p_b', 0, 'unpaid']]);
});

// ---------------------------------------------------------------------------
// 1,200 Deterministic Seeded Randomized Financial Invariant Scenarios
// ---------------------------------------------------------------------------
test('1,200 seeded randomized financial scenarios satisfy conservation, oracle parity, tip, and permutation invariants', () => {
  const SEED = 20261226;
  const COUNT = 1200;
  console.log(`Running ${COUNT} scenarios, base seed=${SEED}`);
  const currencies = ['EUR', 'TRY', 'USD', 'GBP', 'CHF', 'JPY', 'KWD'];

  for (let i = 0; i < COUNT; i++) {
    const scenarioSeed = SEED + i;
    const rng = createRng(scenarioSeed);
    const currency = currencies[Math.floor(rng() * currencies.length)];
    const scale = 10 ** oracleDecimals(currency);
    const major = (minor: number) => minor / scale;
    const isEven = rng() < 0.35;
    const participantCount = 1 + Math.floor(rng() * 7); // 1..7

    const participants: Participant[] = Array.from({ length: participantCount }, (_, pIdx) => ({
      id: pIdx === 0 ? 'host_1' : `p_${i}_${pIdx}`,
      name: pIdx === 0 ? 'Host' : `Guest ${pIdx}`,
      isOrganizer: pIdx === 0,
      status: 'pending',
    }));

    const tipRoll = rng();
    const tipPercentage = tipRoll < 0.4 ? 0 : tipRoll < 0.8 ? Math.floor(rng() * 25) : 0;
    const tipCustomAmount =
      tipRoll >= 0.8
        ? major(1 + Math.floor(rng() * 15 * scale))
        : undefined;

    let bill: BillSession;
    if (isEven) {
      const totalMinor = 1 + Math.floor(rng() * 500 * scale);
      const total = major(totalMinor);
      const includedCount = 1 + Math.floor(rng() * participantCount);
      const includedIds = shuffle(participants.map((p) => p.id), rng).slice(0, includedCount);
      bill = makeBill({
        id: `rand_${i}`,
        currency,
        splitMode: 'even',
        isManual: true,
        manualTotalAmount: total,
        includedParticipantIds: includedIds,
        participants,
        tipPercentage,
        tipCustomAmount,
        taxSummary: { subtotal: total, totalVat: 0, copertoTotal: 0, serviceCharge: 0, discount: 0, grandTotal: total },
      });
    } else {
      const itemCount = 1 + Math.floor(rng() * 6);
      const items: LineItem[] = [];
      let itemsSumMinor = 0;
      for (let j = 0; j < itemCount; j++) {
        const qty = 1 + Math.floor(rng() * 4);
        const isCoperto = j === itemCount - 1 && rng() < 0.25;
        const unitMinor = Math.max(1, Math.floor(rng() * 80 * scale));
        const grossLineMinor = unitMinor * qty;
        const hasLineDiscount = !isCoperto && rng() < 0.25 && grossLineMinor > 2;
        const discMinor = hasLineDiscount ? Math.floor(rng() * (grossLineMinor - 1)) : 0;
        const netLineMinor = grossLineMinor - discMinor;
        itemsSumMinor += netLineMinor;

        const useClaimedQty = !isCoperto && qty > 1 && rng() < 0.5;
        const assigned: string[] = [];
        const claimedQuantities: Record<string, number> = {};
        if (useClaimedQty) {
          let left = qty;
          for (const p of shuffle(participants, rng)) {
            if (left <= 0) break;
            if (rng() < 0.6) {
              const take = 1 + Math.floor(rng() * left);
              claimedQuantities[p.id] = take;
              assigned.push(p.id);
              left -= take;
            }
          }
        } else if (!isCoperto) {
          for (const p of participants) {
            if (rng() < 0.5) assigned.push(p.id);
          }
        }

        items.push({
          id: `item_${i}_${j}`,
          name: isCoperto ? 'Coperto' : `Item ${j}`,
          rawText: `Item ${j}`,
          quantity: qty,
          unitPrice: major(unitMinor),
          totalPrice: major(netLineMinor),
          ...(hasLineDiscount
            ? {
                originalPrice: major(grossLineMinor),
                originalUnitPrice: major(unitMinor),
                discountAmount: major(discMinor),
              }
            : {}),
          vatRate: rng() < 0.5 ? 10 : 0,
          isCoperto,
          assignedParticipantIds: assigned,
          ...(Object.keys(claimedQuantities).length > 0 ? { claimedQuantities } : {}),
        });
      }

      const billDiscountMinor = rng() < 0.3 && itemsSumMinor > 2 ? Math.floor(rng() * Math.floor(itemsSumMinor * 0.4)) : 0;
      const serviceMinor = rng() < 0.25 ? Math.floor(rng() * 15 * scale) : 0;
      const grandTotalMinor = Math.max(0, itemsSumMinor - billDiscountMinor + serviceMinor);
      const grandTotal = major(grandTotalMinor);

      bill = makeBill({
        id: `rand_${i}`,
        currency,
        splitMode: 'by_item',
        receiptCategory: 'restaurant',
        items,
        participants,
        tipPercentage,
        tipCustomAmount,
        billDiscounts: billDiscountMinor > 0 ? [{ id: 'd1', label: 'Promo', amount: major(billDiscountMinor) }] : undefined,
        taxSummary: {
          subtotal: major(Math.round(grandTotalMinor / 1.1)),
          totalVat: major(grandTotalMinor - Math.round(grandTotalMinor / 1.1)),
          copertoTotal: 0,
          serviceCharge: major(serviceMinor),
          discount: major(billDiscountMinor),
          grandTotal,
        },
      });
    }

    try {
      const alloc = calculateBillAllocation(bill);

      // 1. Exact minor-unit conservation
      let sumPreTipMinor = 0;
      let sumTotalDueMinor = 0;
      for (const p of participants) {
        const pa = alloc.byParticipantId[p.id];
        assert.ok(pa, 'missing participant allocation');
        assert.ok(pa.totalDueMinor >= 0, 'negative participant totalDueMinor');
        assert.ok(pa.netPreTipMinor >= 0, 'negative participant netPreTipMinor');
        assert.ok(pa.tipMinor >= 0, 'negative participant tipMinor');
        assert.equal(pa.totalDueMinor, pa.netPreTipMinor + pa.tipMinor);
        if (!p.isOrganizer) {
          assert.equal(pa.tipMinor, 0, 'non-organizer must never receive tip');
        }
        sumPreTipMinor += pa.netPreTipMinor;
        sumTotalDueMinor += pa.totalDueMinor;

        // calculateParticipantShare parity
        const single = calculateParticipantShare(bill, p.id);
        assert.equal(single.totalDue, pa.totalDue);
      }

      assert.equal(
        sumPreTipMinor + alloc.unallocatedPreTipMinor,
        alloc.receiptTotalMinor,
        'pre-tip conservation violated'
      );
      assert.equal(
        sumTotalDueMinor + alloc.unallocatedPreTipMinor,
        alloc.payableTotalMinor,
        'payable conservation violated'
      );

      // 2. Permutation invariance
      const permuted = { ...bill, participants: shuffle(bill.participants, rng),
        includedParticipantIds: bill.includedParticipantIds && shuffle(bill.includedParticipantIds, rng),
        items: shuffle(bill.items, rng) };
      const permAlloc = calculateBillAllocation(permuted);
      for (const p of participants) {
        assert.equal(
          permAlloc.byParticipantId[p.id].totalDueMinor,
          alloc.byParticipantId[p.id].totalDueMinor,
          `permutation changed share for ${p.id}`
        );
      }

      const included = oracleOrderParticipants(participants, bill.organizerId)
        .filter(p => bill.includedParticipantIds?.includes(p.id)).map(p => p.id);
      const receipt = oracleToMinor(bill.taxSummary.grandTotal, currency);
      const expected = isEven ? oracleSplitEven(receipt, included) : oracleItemized(bill);
      const hostBase = expected.get('host_1') ?? 0n;
      const tip = hostBase === 0n ? 0n : tipCustomAmount
        ? oracleToMinor(tipCustomAmount, currency)
        : (hostBase * BigInt(tipPercentage) + 50n) / 100n;
      assert.equal(BigInt(alloc.receiptTotalMinor), receipt);
      assert.equal(BigInt(alloc.totalTipMinor), tip);
      assert.equal(BigInt(alloc.payableTotalMinor), receipt + tip);
      assert.equal(BigInt(alloc.unallocatedPreTipMinor), expected.get('~') ?? 0n);
      for (const p of participants) {
        assert.equal(BigInt(alloc.byParticipantId[p.id].netPreTipMinor), expected.get(p.id) ?? 0n, p.id);
      }
      const paid = calculateBillAllocation({ ...bill, participants: participants.map(p => ({
        ...p, status: 'paid', paidAmount: alloc.byParticipantId[p.id].totalDue, paidCurrency: currency,
      })) });
      assert.equal(paid.payableTotalMinor, alloc.payableTotalMinor);
      assert.equal(paid.totalOutstandingMinor, alloc.unallocatedPreTipMinor);
      assert.equal(paid.totalSettledMinor, sumTotalDueMinor);
    } catch (err) {
      console.error(`FAILING SCENARIO seed=${scenarioSeed} index=${i}`);
      console.error(JSON.stringify(bill, null, 2));
      throw err;
    }
  }
});

test('5C.2 corrected evidence through scan, store, persistence, merge, allocation and HTML', () => {
  const { GeminiReceiptService: service } = require('../src/services/ai/GeminiReceiptService');
  const { createCorrectionDraft, reconcileCorrectionDraft, acceptCalculatedTotal } = require('../src/utils/scanLifecycle');
  const { recalculateBillTotalsFromItems } = require('../src/utils/settlementIntegrity');
  const store = useBillStore.getState();
  const fuel = {restaurantName:'Synthetic',currency:'TRY',total:410,vatAmount:68.34,taxPrinted:true,
    items:[{name:'MOTORİN',quantity:1,unitPrice:410,totalPrice:410,isCoperto:false,
      measurement:{value:10,unit:'L',unitPrice:41,precision:3}}]};
  for (const mode of ['unchanged','corrected','calculated','additional','zero','unknown']) {
    const input = mode==='additional' ? {...fuel,additionalTax:1,rounding:0.01,total:411.01} :
      mode==='calculated' ? {...fuel,total:0,printedTotalPresent:false} :
      mode==='corrected' ? {...fuel,total:420} :
      mode==='zero'||mode==='unknown' ? {...fuel,vatAmount:0,taxPrinted:mode==='zero'} : fuel;
    const raw = service.normalizeReceiptResult(input);
    let draft = createCorrectionDraft(raw);
    if(mode==='corrected') {
      draft.printedTotal=410;
      assert.deepEqual(reconcileCorrectionDraft(draft).warnings,['ambiguous_tax']);
      draft=require('../src/utils/scanLifecycle').reviewCorrectionIssue(draft,'ambiguous_tax');
    }
    if(mode==='calculated') draft=acceptCalculatedTotal(draft);
    const checked=reconcileCorrectionDraft(draft);
    assert.ok(checked.valid, mode+JSON.stringify(checked.reconciliation.issues));
    const r=mode==='unchanged'?raw:checked.result;
    const rows=service.toLineItems(r);
    const opts={currency:r.currency,initialItems:rows,initialAmount:r.total,grandTotal:r.total,scan:r.reconciliation};
    const id=store.createBill('Synthetic','Synthetic',{id:'host_1',name:'Host',isOrganizer:true,status:'pending'},opts);
    const current=()=>useBillStore.getState().bills.find(b=>b.id===id)!;
    store.setItems(id,rows,0,r.total,{scan:r.reconciliation});
    const tax=current().taxSummary;
    assert.equal(tax.serviceCharge,0);
    assert.equal(tax.totalSource,mode==='calculated'?'accepted_calculation':mode==='corrected'?'corrected':'printed');
    assert.equal(tax.taxPrinted,mode!=='unknown');
    assert.equal(tax.totalVat,mode==='additional'?69.34:mode==='zero'||mode==='unknown'?0:68.34);
    assert.equal(current().items[0].measurement?.value,10);
    assert.equal(calculateBillAllocation(current()).receiptTotalMinor,mode==='additional'?41101:41000);
    persistentStorage.setPersistentItemSync('phase5c2',JSON.stringify(current()),true);
    persistentStorage.clearMemoryStorageCacheForTests();
    const restored=JSON.parse(persistentStorage.getPersistentItemSync('phase5c2'));
    const merged=BillSyncService.mergeBillSessions(current(),restored);
    assert.equal(merged.taxSummary.totalVat,tax.totalVat);
    assert.equal(merged.taxSummary.totalSource,tax.totalSource);
    const claimed=rows.map((row:LineItem)=>({...row,assignedParticipantIds:['host_1']}));
    assert.equal(recalculateBillTotalsFromItems(merged,claimed).taxSummary.totalVat,tax.totalVat);
    assert.equal(recalculateBillTotalsFromItems(merged,[{...claimed[0],vatRate:4}]).taxSummary.taxPrinted,false);
    if(mode==='corrected'){
      assert.equal(tax.subtotal,341.66);
      assert.match(buildBillPrintableHtml(merged,{language:'en'}),/68[.,]34/);
      store.markParticipantPaid(id,'host_1','revolut',82);
      assert.equal(current().taxSummary.totalVat,68.34);
    }
  }
});

test('5C.2 guest serialization, stale snapshots and partial payments', () => {
  const full = makeBill({
    currency:'TRY', splitMode:'by_item',
    items:[{id:'p',name:'Tea',rawText:'Tea',quantity:10,unitPrice:41,totalPrice:410,
      isCoperto:false,assignedParticipantIds:['p_a'],claimedQuantities:{p_a:2}}],
    taxSummary:{subtotal:341.66,totalVat:68.34,taxPrinted:true,includedTax:68.34,receiptRounding:0,
      serviceCharge:0,discount:0,copertoTotal:0,grandTotal:410},
  });
  const guest=full.participants.find(p=>p.id==='p_a')!;
  Object.assign(guest,{status:'paid',paidAmount:82,paidCurrency:'TRY'});
  const partial=calculateBillAllocation(full);
  assert.equal(partial.byParticipantId.p_a.totalDueMinor,8200);
  assert.equal(partial.unallocatedPreTipMinor,32800);
  assert.equal(partial.isFullySettled,false);
  const old=JSON.parse(JSON.stringify(full));
  delete old.taxSummary.taxPrinted;
  old.taxSummary.totalVat=0;
  delete old.taxSummary.includedTax;
  assert.equal(BillSyncService.mergeBillSessions(old,full).taxSummary.totalVat,68.34);
  for(const rows of [[],null,undefined]){
    const cleared={...full,billDiscounts:rows,discountTotal:0,structuralUpdatedAt:'2026-02-01T00:00:00Z'};
    const stale={...old,structuralUpdatedAt:'2026-01-01T00:00:00Z',billDiscounts:[{label:'Coupon',amount:2}],discountTotal:2};
    const m=BillSyncService.mergeBillSessions(cleared as any,stale);
    assert.deepEqual(m.billDiscounts,[]);
    assert.equal(m.discountTotal,0);
    assert.equal(m.taxSummary.totalVat,68.34);
  }
  const {DeepLinkService}=require('../src/services/deepLink/DeepLinkService');
  const compact=DeepLinkService.decodeBillData(DeepLinkService.encodeBillData({...full,currency:'KWD',
    items:[{...full.items[0],quantity:3,unitPrice:1.111,totalPrice:3.334}],
    billDiscounts:[{id:'d',label:'Loyalty',amount:0.123,sharing:'equal'}]}));
  assert.equal(compact.items[0].totalPrice,3.334);
  assert.equal(compact.items[0].vatRate,null);
  assert.equal(compact.billDiscounts[0].sharing,'equal');
  assert.equal(compact.taxSummary.grandTotal,3.211);
});

test('5C.2 P2 sync, hydration, legacy fee preservation, negative rounding rejection, and rescan recovery', () => {
  const { GeminiReceiptService: service } = require('../src/services/ai/GeminiReceiptService');
  const { convertBillAmounts } = require('../src/services/currency/ExchangeRateService');
  const { recalculateBillTotalsFromItems } = require('../src/utils/settlementIntegrity');
  const store = useBillStore.getState();

  // 1. Historical legacy bill (no receiptRounding/totalSource/unverifiedAdjustment/taxPrinted, folded serviceCharge)
  const legacyBill = makeBill({
    id: 'legacy_fee_bill',
    currency: 'EUR',
    splitMode: 'by_item',
    items: [
      { id: 'l1', name: 'Pasta', rawText: 'Pasta', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false, assignedParticipantIds: ['p_a'] },
      { id: 'l2', name: 'Salad', rawText: 'Salad', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false, assignedParticipantIds: ['p_b'] },
    ],
    taxSummary: {
      subtotal: 23.5,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 3.5,
      discount: 0,
      grandTotal: 23.5,
    },
  });
  persistentStorage.setPersistentItemSync('phase5c2_legacy', JSON.stringify(legacyBill), true);
  persistentStorage.clearMemoryStorageCacheForTests();
  const hydratedLegacy: BillSession = JSON.parse(persistentStorage.getPersistentItemSync('phase5c2_legacy'));
  const mergedLegacy = BillSyncService.mergeBillSessions(hydratedLegacy, legacyBill);
  assert.equal(mergedLegacy.taxSummary.receiptRounding, undefined);
  assert.equal(mergedLegacy.taxSummary.totalSource, undefined);
  assert.equal(mergedLegacy.taxSummary.unverifiedAdjustment, undefined);
  const legacyAlloc = calculateBillAllocation(mergedLegacy);
  assert.equal(legacyAlloc.serviceChargeMinor, 350);
  assert.equal(legacyAlloc.receiptTotalMinor, 2350);
  // Historically folded serviceCharge goes into copertoMinor (175 each), never receiptAdjustmentMinor
  assert.equal(legacyAlloc.byParticipantId.p_a.copertoMinor, 175);
  assert.equal(legacyAlloc.byParticipantId.p_b.copertoMinor, 175);
  assert.equal(legacyAlloc.byParticipantId.p_a.receiptAdjustmentMinor ?? 0, 0);
  assert.equal(legacyAlloc.byParticipantId.p_a.totalDueMinor, 1175);
  assert.equal(legacyAlloc.byParticipantId.p_b.totalDueMinor, 1175);
  const legacyRecalc = recalculateBillTotalsFromItems(mergedLegacy, mergedLegacy.items);
  assert.equal(legacyRecalc.taxSummary.serviceCharge, 3.5);
  assert.equal(legacyRecalc.taxSummary.grandTotal, 23.5);
  assert.equal(legacyRecalc.taxSummary.receiptRounding, undefined);

  // 2. Sync preservation when an older client echoes same structural snapshot without receiptRounding/totalSource
  const modernScan = service.normalizeReceiptResult({
    restaurantName: 'Modern Bistro',
    currency: 'EUR',
    total: 21.02,
    additionalTax: 1,
    rounding: 0.02,
    vatAmount: 2,
    taxPrinted: true,
    items: [{ name: 'Dish', quantity: 1, unitPrice: 20, totalPrice: 20, isCoperto: false }],
  });
  const modernItems = service.toLineItems(modernScan);
  const modernId = store.createBill('Modern Bistro', 'Modern Bistro',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
    { currency: 'EUR', initialItems: modernItems, initialAmount: 21.02, grandTotal: 21.02, scan: modernScan.reconciliation }
  );
  const modernBill = useBillStore.getState().bills.find(b => b.id === modernId)!;
  const oldEcho = JSON.parse(JSON.stringify(modernBill));
  delete oldEcho.taxSummary.receiptRounding;
  delete oldEcho.taxSummary.totalSource;
  delete oldEcho.taxSummary.taxPrinted;
  delete oldEcho.taxSummary.additionalTax;
  delete oldEcho.taxSummary.includedTax;
  oldEcho.taxSummary.totalVat = 0;
  oldEcho.structuralUpdatedAt = modernBill.structuralUpdatedAt;
  const preserved = BillSyncService.mergeBillSessions(oldEcho, modernBill);
  assert.equal(preserved.taxSummary.receiptRounding, 0.02);
  assert.equal(preserved.taxSummary.additionalTax, 1);
  assert.equal(preserved.taxSummary.totalSource, 'printed');
  assert.equal(preserved.taxSummary.taxPrinted, true);
  assert.equal(preserved.taxSummary.totalVat, 3);

  // 3. Currency switch & FX conversion preserve optional separated tax/adjustment fields
  const fxConverted = convertBillAmounts(modernBill, 'USD', 1.1, '2026-12-28T00:00:00Z');
  assert.equal(fxConverted.taxSummary.totalSource, 'printed');
  assert.equal(fxConverted.taxSummary.receiptRounding, 0.02);
  assert.equal(fxConverted.taxSummary.additionalTax, 1.1);
  assert.equal(fxConverted.taxSummary.taxPrinted, true);
  store.setBillCurrency(modernId, 'KWD');
  const kwdBill = useBillStore.getState().bills.find(b => b.id === modernId)!;
  assert.equal(kwdBill.taxSummary.receiptRounding, 0.02);
  assert.equal(kwdBill.taxSummary.totalSource, 'printed');
  assert.equal(kwdBill.taxSummary.additionalTax, 1);
  store.setBillCurrency(modernId, 'EUR');

  // 4. Negative rounding & negative net fees rejected by Gemini normalizer and store
  const badNeg = service.normalizeReceiptResult({
    restaurantName: 'Neg',
    currency: 'EUR',
    total: 10.98,
    additionalTax: 1,
    rounding: -0.02,
    items: [{ name: 'Tea', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false }],
  });
  assert.ok(badNeg.reconciliation!.issues.includes('ambiguous_charge'));
  assert.throws(() => service.toLineItems(badNeg), /Receipt requires review/);
  assert.throws(() => store.createBill('Neg', 'Neg',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
    {
      currency: 'EUR',
      initialItems: [{ id: 'n1', name: 'Tea', rawText: 'Tea', quantity: 1, unitPrice: 10, totalPrice: 10, isCoperto: false, assignedParticipantIds: [] }],
      initialAmount: 10.98,
      grandTotal: 10.98,
      scan: { ...modernScan.reconciliation!, roundingMinor: -2, additionalTaxMinor: 100, calculatedMinor: 1098, printedTotal: 10.98, issues: [] },
    }
  ), /Receipt requires review/);
  assert.throws(() => store.setItems(modernId, modernItems, 0, 10.98, {
    scan: { ...modernScan.reconciliation!, roundingMinor: -2, additionalTaxMinor: 100, calculatedMinor: 1098, printedTotal: 10.98, issues: [] },
  }), /Receipt requires review/);

  // 5. Tax & promotion recovery via rescan (dirty bill -> clean no-tax/no-discount rescan -> fuel VAT + loyalty rescan)
  const initialRescan = service.normalizeReceiptResult({
    restaurantName: 'Market A',
    receiptDate: '2026-01-10',
    currency: 'EUR',
    total: 17.5,
    vatAmount: 1.59,
    vatBreakdown: [{ rate: 10, taxAmount: 1.59, inclusive: true }],
    taxPrinted: true,
    items: [{ name: 'Pasta', quantity: 2, unitPrice: 10, totalPrice: 20, isCoperto: false }],
    billDiscounts: [{ id: 'loy_1', label: 'SCONTO CARTA FIDELITY', amount: 2.5 }],
  });
  const rescanBillId = store.createBill('Market A', 'Market A',
    { id: 'host_1', name: 'Host', isOrganizer: true, status: 'pending' },
    {
      currency: 'EUR',
      receiptDate: initialRescan.receiptDate,
      vatBreakdown: initialRescan.vatBreakdown,
      billDiscounts: initialRescan.billDiscounts,
      discountTotal: initialRescan.discountTotal,
      initialItems: service.toLineItems(initialRescan),
      initialAmount: initialRescan.total,
      grandTotal: initialRescan.total,
      scan: initialRescan.reconciliation,
    }
  );
  // Rescan #1: clean receipt with NO tax, NO discounts, NO receiptDate
  const plainRescan = service.normalizeReceiptResult({
    restaurantName: 'Cafe B',
    currency: 'EUR',
    total: 12,
    vatAmount: 0,
    taxPrinted: false,
    items: [{ name: 'Coffee', quantity: 2, unitPrice: 6, totalPrice: 12, isCoperto: false }],
  });
  store.setItems(rescanBillId, service.toLineItems(plainRescan), 0, 12, {
    scan: plainRescan.reconciliation,
    taxPrinted: false,
  });
  const afterPlain = useBillStore.getState().bills.find(b => b.id === rescanBillId)!;
  assert.equal(afterPlain.billDiscounts, undefined);
  assert.equal(afterPlain.discountTotal, undefined);
  assert.equal(afterPlain.receiptDate, undefined);
  assert.equal(afterPlain.taxSummary.discount, 0);
  assert.equal(afterPlain.taxSummary.totalVat, 0);
  assert.equal(afterPlain.taxSummary.taxPrinted, false);
  assert.equal(afterPlain.taxSummary.includedTax, undefined);
  assert.equal(afterPlain.taxSummary.additionalTax, undefined);
  assert.equal(afterPlain.taxSummary.vatBreakdown, undefined);
  assert.equal(afterPlain.taxSummary.grandTotal, 12);

  // Rescan #2: exact VAT bands + loyalty equal sharing recovered cleanly
  const fullRescan = service.normalizeReceiptResult({
    restaurantName: 'Market C',
    receiptDate: '2026-02-20',
    currency: 'EUR',
    total: 97.5,
    vatAmount: 8.86,
    vatBreakdown: [{ rate: 10, taxAmount: 8.86, inclusive: true }],
    taxPrinted: true,
    items: [{ name: 'Olive Oil', quantity: 10, unitPrice: 10, totalPrice: 100, isCoperto: false }],
    billDiscounts: [{ id: 'loy_2', label: 'SCONTO CARTA FIDELITY', amount: 2.5 }],
  });
  store.setItems(rescanBillId, service.toLineItems(fullRescan), 0, fullRescan.total, {
    receiptDate: fullRescan.receiptDate,
    taxPrinted: fullRescan.taxPrinted,
    vatBreakdown: fullRescan.vatBreakdown,
    billDiscounts: fullRescan.billDiscounts,
    discountTotal: fullRescan.discountTotal,
    scan: fullRescan.reconciliation,
  });
  const afterFull = useBillStore.getState().bills.find(b => b.id === rescanBillId)!;
  assert.equal(afterFull.receiptDate, '2026-02-20');
  assert.equal(afterFull.taxSummary.taxPrinted, true);
  assert.equal(afterFull.taxSummary.totalVat, 8.86);
  assert.equal(afterFull.taxSummary.vatBreakdown?.[0].rate, 10);
  assert.equal(afterFull.billDiscounts?.[0].sharing, 'equal');
  assert.equal(afterFull.taxSummary.totalSource, 'printed');
  assert.equal(afterFull.taxSummary.grandTotal, 97.5);
});
