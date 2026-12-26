// Standalone, offline regressions for F17.
import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import type { BillSession } from '../src/types/bill';
import type { ConversionQuote } from '../src/services/currency/ConversionSelection';

const originalFetch = globalThis.fetch;
const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...args: unknown[]) {
  if (request.endsWith('/supabaseClient')) return { getSupabaseClient: () => null };
  if (request === 'react-native') return {
    Platform: { OS: 'android' },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    NativeModules: {},
  };
  if (request === 'expo-web-browser') return { maybeCompleteAuthSession: () => ({ type: 'dismiss' }) };
  if (request.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return originalLoad.call(this, request, ...args);
};
process.env.EXPO_PUBLIC_SUPABASE_URL = 'offline_test_mode';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = '';
process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';
const offlineFetch = async (): Promise<never> => { throw new Error('Unexpected network request'); };
globalThis.fetch = offlineFetch;
test.after(() => {
  (Module as any)._load = originalLoad;
  globalThis.fetch = originalFetch;
});

const { useBillStore: bills } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');
const { useAuthStore: auth } = require('../src/store/useAuthStore') as typeof import('../src/store/useAuthStore');
const { ConversionSelection } = require('../src/services/currency/ConversionSelection') as typeof import('../src/services/currency/ConversionSelection');
const { clearExchangeRateCache, fetchExchangeRate } = require('../src/services/currency/ExchangeRateService') as typeof import('../src/services/currency/ExchangeRateService');
const { adaptUserProfileToCurrentSchema } = require('../src/services/auth/AuthService') as typeof import('../src/services/auth/AuthService');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const host = adaptUserProfileToCurrentSchema({ id: 'host-1', fullName: 'Host One' });
const queued: BillSession[] = [];

function create(currency = 'EUR', total = 30) {
  const id = bills.getState().createBill('Test', 'Test', {
    id: host.id, name: host.fullName, isOrganizer: true, status: 'pending',
  }, { currency, initialParticipants: ['Guest', 'Other'], initialAmount: total });
  return bills.getState().bills.find((bill) => bill.id === id)!;
}

test.beforeEach(() => {
  globalThis.fetch = offlineFetch;
  queued.length = 0;
  clearExchangeRateCache();
  auth.setState({ user: host, session: null, isAuthenticated: true, isLoading: false });
  bills.setState({ bills: [], ownerUserId: host.id, enqueueBillSave: async (bill) => { queued.push(bill); return true; } });
});

function mockRates() {
  const requests: ReturnType<typeof deferred<Response>>[] = [];
  globalThis.fetch = () => {
    const next = deferred<Response>();
    requests.push(next);
    // Deliberately ignore cancellation to exercise stale response handling.
    return next.promise;
  };
  return {
    respond(index: number, body: object) {
      requests[index].resolve(new Response(JSON.stringify(body)));
    },
    fail(index: number) {
      requests[index].reject(new Error('offline'));
    },
  };
}

test('F17 late USD cannot reprice TRY and the store rejects a changed source', async () => {
  const api = mockRates();
  const bill = create('EUR', 24);
  const picker = new ConversionSelection();
  const history: ConversionQuote[] = [];
  const publish = (quote: ConversionQuote) => history.push(quote);
  const usd = picker.select('EUR', 'USD', publish);
  const old = history[0];
  assert.equal(picker.rateFor(old, 'EUR', '1.1'), null);
  picker.clear();
  const lira = picker.select('EUR', 'TRY', publish);
  api.respond(1, { base: 'EUR', quote: 'TRY', rate: 36 });
  await lira;
  api.respond(0, { base: 'EUR', quote: 'USD', rate: 1.1 });
  await usd;
  assert.deepEqual(history.map((q) => [q.to, q.status]), [
    ['USD', 'loading'], ['TRY', 'loading'], ['TRY', 'ready'],
  ]);
  assert.equal(picker.rateFor(old, 'EUR', '1.1'), null);
  const quote = history[2];
  const rate = picker.rateFor(quote, 'EUR', null);
  assert.equal(rate, 36);
  assert.equal(picker.rateFor(quote, 'GBP', null), null);
  assert.equal(picker.rateFor({ ...quote, to: 'GBP' }, 'EUR', null), null);
  assert.equal(picker.rateFor({ ...quote, to: 'GBP' }, 'EUR', '5'), null);
  assert.ok(quote.status === 'ready');
  assert.equal(picker.rateFor({ ...quote, result: { ...quote.result, to: 'GBP' } }, 'EUR', null), null);
  assert.equal(bills.getState().convertBillCurrency(bill.id, quote.to, rate!, quote.from), true);
  assert.equal(bills.getState().bills[0].currency, 'TRY');
  assert.equal(bills.getState().bills[0].taxSummary.grandTotal, 864);
  queued.length = 0;
  assert.equal(bills.getState().convertBillCurrency(bill.id, 'USD', 1.1, 'EUR'), false);
  assert.equal(queued.length, 0);
});

test('F17 rapid A-B-A ignores stale failure, stale loading completion and same-pair cache writes', async () => {
  const api = mockRates();
  const picker = new ConversionSelection();
  const history: ConversionQuote[] = [];
  const publish = (quote: ConversionQuote) => history.push(quote);
  const old = picker.select('EUR', 'USD', publish);
  const second = picker.select('EUR', 'GBP', publish);
  const last = picker.select('EUR', 'USD', publish);
  api.fail(1);
  await second;
  assert.equal(history.length, 3);
  assert.equal(history[2].status, 'loading');
  api.respond(2, { base: 'EUR', quote: 'USD', rate: 1.2 });
  await last;
  api.respond(0, { base: 'EUR', quote: 'USD', rate: 1.1 });
  await old;
  assert.equal(history.length, 4);
  assert.equal(picker.rateFor(history[3], 'EUR', null), 1.2);
  assert.equal((await fetchExchangeRate('EUR', 'USD')).rate, 1.2);
});

test('F17 failed or inconsistent retrieval requires a new, complete manual rate', async () => {
  const api = mockRates();
  const picker = new ConversionSelection();
  const history: ConversionQuote[] = [];
  const publish = (quote: ConversionQuote) => history.push(quote);
  const failed = picker.select('EUR', 'TRY', publish);
  api.fail(0);
  await failed;
  assert.equal(history[1].status, 'failed');
  for (const invalid of [null, '', '0', '-1', '3abc', '1,2.4', 'NaN', 'Infinity']) {
    assert.equal(picker.rateFor(history[1], 'EUR', invalid), null);
  }
  assert.equal(picker.rateFor(history[1], 'EUR', '36,25'), 36.25);
  for (const [index, response] of [
    { base: 'USD', quote: 'TRY', rate: 36 },
    { base: 'EUR', quote: 'GBP', rate: 1.5 },
    { base: 'EUR', quote: 'TRY', rate: 0 },
  ].entries()) {
    const retry = picker.select('EUR', 'TRY', publish);
    api.respond(index + 1, response);
    await retry;
    const latest = history[history.length - 1];
    assert.equal(latest.status, 'failed');
    assert.equal(picker.rateFor(latest, 'EUR', null), null);
  }
  assert.equal(picker.rateFor(history[1], 'EUR', '36,25'), null);
});

test('F17 closing the picker or navigating away invalidates a pending quote', async () => {
  const api = mockRates();
  const picker = new ConversionSelection();
  const history: ConversionQuote[] = [];
  const pending = picker.select('EUR', 'JPY', (quote) => history.push(quote));
  picker.clear();
  api.respond(0, { base: 'EUR', quote: 'JPY', rate: 150 });
  await pending;
  assert.equal(history.length, 1);
  assert.equal(history[0].signal.aborted, true);
  assert.equal(picker.rateFor(history[0], 'EUR', '150'), null);
});

test('F17 independent same-pair requests cannot replace a newer cached quote', async () => {
  const api = mockRates();
  const older = fetchExchangeRate('EUR', 'GBP');
  const newer = fetchExchangeRate('EUR', 'GBP');
  api.respond(1, { base: 'EUR', quote: 'GBP', rate: 0.9 });
  assert.equal((await newer).rate, 0.9);
  api.respond(0, { base: 'EUR', quote: 'GBP', rate: 0.8 });
  await older;
  const cached = await fetchExchangeRate('EUR', 'GBP');
  assert.equal(cached.source, 'cache');
  assert.equal(cached.rate, 0.9);
});

test('F17 clearing a resolved selection invalidates manual edits and pending cache hits', async () => {
  const api = mockRates();
  const picker = new ConversionSelection();
  const history: ConversionQuote[] = [];
  const publish = (quote: ConversionQuote) => history.push(quote);
  const first = picker.select('EUR', 'USD', publish);
  api.respond(0, { base: 'EUR', quote: 'USD', rate: 1.1 });
  await first;
  assert.equal(picker.rateFor(history[1], 'EUR', '1.2'), 1.2);
  const cached = picker.select('EUR', 'USD', publish);
  picker.clear();
  await cached;
  assert.deepEqual(history.map((quote) => quote.status), ['loading', 'ready', 'loading']);
  assert.equal(picker.rateFor(history[1], 'EUR', '1.2'), null);
});
