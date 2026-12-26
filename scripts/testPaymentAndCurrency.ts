// Standalone, offline regressions for P01, P02 and P03.
import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import type { BillSession } from '../src/types/bill';
import type { UserProfile } from '../src/types/user';
import type { PayoutDetailsRecord } from '../src/services/sync/PayoutSyncService';
import { formatCurrency } from '../src/utils/formatCurrency';
import { resolvePayoutOrganizer } from '../supabase/functions/get-payout-details/organizer';

const links: string[] = [];
const clipboard: string[] = [];
let client: unknown = null;
let copyDelay: Promise<void> | undefined;
let canCopy = true;
const originalFetch = globalThis.fetch;
const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...args: unknown[]) {
  if (request.endsWith('/supabaseClient')) return { getSupabaseClient: () => client };
  if (request === '@stripe/stripe-js') return { loadStripe: () => assert.fail('Unexpected provider call') };
  if (request === 'react-native') return {
    Platform: { OS: 'android' },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    NativeModules: {},
    Linking: { openURL: async (url: string) => { links.push(url); } },
  };
  if (request === 'expo-clipboard') return {
    setStringAsync: async (text: string) => {
      await copyDelay;
      if (canCopy) clipboard.push(text);
      return canCopy;
    },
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
const { BillSyncService: sync } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const { PayoutSyncService: payout } = require('../src/services/sync/PayoutSyncService') as typeof import('../src/services/sync/PayoutSyncService');
const { DeepLinkService } = require('../src/services/deepLink/DeepLinkService') as typeof import('../src/services/deepLink/DeepLinkService');
const { SatispayService } = require('../src/services/payment/SatispayService') as typeof import('../src/services/payment/SatispayService');
const { StripeService } = require('../src/services/payment/StripeService') as typeof import('../src/services/payment/StripeService');
const { SepaPayoutService } = require('../src/services/payment/SepaPayoutService') as typeof import('../src/services/payment/SepaPayoutService');
const { resolveCheckout } = require('../src/services/payment/checkout') as typeof import('../src/services/payment/checkout');
const { P2PPaymentService: pay, sepaInstructions } = require('../src/services/payment/P2PPaymentService') as typeof import('../src/services/payment/P2PPaymentService');
const { AuthService, adaptUserProfileToCurrentSchema, reconcileAccountProfileMerge } = require('../src/services/auth/AuthService') as typeof import('../src/services/auth/AuthService');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Synthetic accounts with a zero bank code. No request leaves this process.
const hostIban = 'DE09000000000000000001';
const payerIban = 'DE79000000000000000002';
const host = adaptUserProfileToCurrentSchema({ id: 'host-1', fullName: 'Host One' });
const payer = adaptUserProfileToCurrentSchema({
  id: 'payer', fullName: 'Guest', email: 'guest@example.invalid',
  bankAccount: { iban: payerIban, accountHolder: 'Guest', bankName: 'Guest Bank', isSepaInstantSupported: false },
  paymentHandles: { revolutTag: 'payer', paypalUsername: 'payer', wiseTag: 'payer' },
});
const ownerBank = { organizerIban: hostIban, organizerBankName: 'Test Bank', organizerAccountHolder: 'Host One' };
const queued: BillSession[] = [];

function signIn(user: UserProfile | null) {
  auth.setState({ user, session: null, isAuthenticated: !!user, isLoading: false });
  bills.setState({ ownerUserId: user?.id ?? null });
}

function create(currency = 'EUR', total = 30) {
  const id = bills.getState().createBill('Test', 'Test', {
    id: host.id, name: host.fullName, isOrganizer: true, status: 'pending',
  }, { currency, initialParticipants: ['Guest', 'Other'], initialAmount: total });
  return bills.getState().bills.find((bill) => bill.id === id)!;
}

test.beforeEach(() => {
  globalThis.fetch = offlineFetch;
  canCopy = true;
  queued.length = links.length = clipboard.length = 0;
  client = copyDelay = undefined;
  sync.resetSyncState();
  bills.setState({ bills: [], enqueueBillSave: async (bill) => { queued.push(bill); return true; } });
  signIn(host);
});

test('P01 empty host and a payer with bank details never manufacture a destination', () => {
  const bill = create('TRY');
  const id = bill.participants[1].id;
  assert.equal(bills.getState().getBillShareBreakdown(bill.id, id).totalDue, 10);
  assert.equal(bill.organizerIban, undefined);
  assert.equal(bill.organizerBankName, undefined);
  assert.equal(bill.organizerAccountHolder, undefined);
  signIn(payer);
  for (const result of [undefined, null, {}]) {
    const current = resolveCheckout(bill, id, 10, true, result);
    assert.ok(current.notice);
    assert.equal(current.transfer, null);
    assert.equal(current.handles, undefined);
    assert.equal(current.available('sepa'), false);
  }
  assert.equal(create().organizerIban, undefined, 'A different current user is not the creating organizer');
  bills.getState().setActiveBill('missing');
  const missing = bills.getState().getActiveBill();
  assert.equal(missing?.organizerIban, undefined);
  assert.equal(missing?.organizerPaypalUsername, undefined);
  assert.equal(missing, null);
  assert.equal(resolveCheckout(undefined, id, 10, false, null).transfer, null);
});

test('P01 no mixing an older snapshot, missing beneficiary or a mismatched host with a fresh row', () => {
  const bill = { ...create(), ...ownerBank, organizerRevolutTag: 'previous' };
  const id = bill.participants[1].id;
  const current = resolveCheckout(bill, id, 10, true, { paypalUsername: 'current' });
  assert.equal(current.handles?.paypalUsername, 'current');
  assert.equal(current.handles?.revolutTag, undefined);
  assert.equal(current.transfer, null);
  assert.equal(resolveCheckout(bill, id, 10, true, { iban: hostIban }).transfer, null);
  assert.equal(resolveCheckout(bill, id, 10, true, null).transfer, null);
  assert.equal(resolveCheckout(bill, 'absent', 10, false, null).transfer, null);
  assert.equal(resolveCheckout({ ...bill, organizerId: 'user_me' }, id, 10, false, null).transfer, null);
  assert.equal(resolveCheckout({ ...bill, organizerId: payer.id }, id, 10, false, null).transfer, null);
  assert.equal(resolveCheckout({ ...bill, participants: bill.participants.slice(1) }, id, 10, false, null).transfer, null);
  bill.participants[0].userId = 'different-host';
  assert.equal(resolveCheckout(bill, id, 10, false, null).transfer, null);
});

test('P01 explicit holder and payout methods follow the actual creator, never the active guest', () => {
  const owner = {
    ...host, paymentHandles: { revolutTag: 'hostOne' },
    bankAccount: {
      iban: hostIban, accountHolder: 'Old Label', ibanHolderName: 'Host Account',
      bankName: 'Local Bank', isSepaInstantSupported: false,
    },
  };
  signIn(owner);
  const bill = create();
  assert.equal(bill.organizerAccountHolder, 'Host Account');
  assert.equal(bill.organizerRevolutTag, 'hostOne');
  const guestId = bill.participants[1].id;
  const signedIn = resolveCheckout(bill, guestId, 10, true, { iban: hostIban, ibanHolderName: 'Host Account' });
  assert.equal(signedIn.transfer?.iban, hostIban);
  assert.equal(signedIn.transfer?.beneficiaryName, 'Host Account');
  assert.equal(signedIn.available('revolut'), false);
  assert.equal(resolveCheckout(bill, guestId, 10, false, null).available('revolut'), true);
  auth.setState({ isAuthenticated: false });
  assert.equal(create().organizerIban, undefined);
});

test('P01 a compact bill preserves a real host account and strips the historical sample', () => {
  const source = { ...create(), ...ownerBank };
  for (const iban of [hostIban, 'IT60 X054 2811 1010 0000 0123 456', 'not-an-iban']) {
    const bill = DeepLinkService.decodeBillData(DeepLinkService.encodeBillData({ ...source, organizerIban: iban }));
    assert.ok(bill);
    const current = resolveCheckout(bill, bill.participants[1].id, 10, false, null);
    assert.equal(current.transfer?.iban, iban === hostIban ? hostIban : undefined);
    assert.equal(bill.organizerIban, current.transfer?.iban);
  }
});

test('P01/P02 a link cannot relabel a different bill’s payout or invent the source currency', () => {
  const bill = { ...create(), ...ownerBank };
  const snapshot = DeepLinkService.encodeBillData(bill);
  const parsed = DeepLinkService.parseBillUrl('https://example.invalid/?bill=bill_other&d=' + snapshot);
  assert.equal(parsed.billId, 'bill_other');
  assert.equal(parsed.billData, null);
  const compact = { v: 2, oid: host.id, ib: hostIban, ah: host.fullName, p: [['Host', 1], ['Other', 0]] };
  for (const partial of [{ ...compact, id: 'existing' }, { ...compact, cur: 'EUR' }]) {
    const restored = DeepLinkService.decodeBillData(JSON.stringify(partial));
    assert.equal(restored?.organizerIban, undefined);
  }
});

test('P01 a compact share and its matching cloud bill agree on one organizer', () => {
  const cloud = { ...create(), ...ownerBank };
  const compact = DeepLinkService.decodeBillData(DeepLinkService.encodeBillData(cloud));
  assert.ok(compact);
  assert.equal(compact.id, cloud.id);
  assert.equal(compact.participants[0].id, 'user_me');
  const merged = sync.mergeBillSessions(compact, cloud);
  const guestId = compact.participants[1].id;
  assert.equal(resolveCheckout(merged, guestId, 10, false, null).transfer?.iban, hostIban);
  const conflict = { ...merged, participants: [...merged.participants, {
    ...cloud.participants[0], id: 'unrelated-org',
  }] };
  assert.equal(resolveCheckout(conflict, guestId, 10, false, null).transfer, null);
});

test('P01 switch bills, resolve the second first, then ignore delayed success and failure', async () => {
  const old = deferred<PayoutDetailsRecord | null>();
  const fresh = deferred<PayoutDetailsRecord | null>();
  const late = deferred<PayoutDetailsRecord | null>();
  const calls = new Map([['A', old], ['B', fresh], ['C', late]]);
  const fetch = payout.fetchOrganizerPayoutDetailsForBill;
  payout.fetchOrganizerPayoutDetailsForBill = (id) => calls.get(id)!.promise;
  try {
    const seen: (PayoutDetailsRecord | null)[] = [];
    const publish = (record: PayoutDetailsRecord | null) => seen.push(record);
    const disposeA = payout.requestOrganizerPayout('A', 'host-1', payer.id, publish);
    disposeA();
    const disposeB = payout.requestOrganizerPayout('B', 'host-2', payer.id, publish);
    fresh.resolve({ paypalUsername: 'secondHost' });
    await fresh.promise;
    old.resolve({ paypalUsername: 'firstHost' });
    await old.promise;
    disposeB();
    const disposeC = payout.requestOrganizerPayout('C', 'host-3', payer.id, publish);
    disposeC();
    late.reject(new Error('late'));
    await late.promise.catch(() => {});
    assert.deepEqual(seen, [{ paypalUsername: 'secondHost' }]);
  } finally {
    payout.fetchOrganizerPayoutDetailsForBill = fetch;
  }
});

test('P01 guest and signed-in lookups are scoped to one bill and expected organizer', async () => {
  const requested: unknown[] = [];
  client = {
    auth: { getSession: async () => ({ data: { session: { user: payer } } }) },
    functions: {
      invoke: async (name: string, args: { body: unknown }) => {
        assert.equal(name, 'get-payout-details');
        requested.push(args.body);
        return { data: { payout: { iban: hostIban, iban_holder_name: host.fullName } } };
      },
    },
  };
  assert.equal(await payout.fetchOrganizerPayoutDetailsForBill('bill_A', host.id, 'old-user'), null);
  assert.equal(await payout.fetchOrganizerPayoutDetailsForBill('bill_A', 'user_me'), null);
  const current = await payout.fetchOrganizerPayoutDetailsForBill('bill_B', host.id, payer.id);
  assert.equal(current?.iban, hostIban);
  const guest = await payout.fetchOrganizerPayoutDetailsForBill('bill_C', host.id);
  assert.equal(guest?.ibanHolderName, host.fullName);
  assert.deepEqual(requested, [
    { billId: 'bill_B', expectedOrganizerId: host.id },
    { billId: 'bill_C', expectedOrganizerId: host.id },
  ]);
});

test('P01 an absent guest payout cannot revive an earlier bill snapshot', async () => {
  const snapshot = { ...create(), ...ownerBank };
  const id = snapshot.participants[1].id;
  signIn(null);
  client = { functions: { invoke: async () => ({ data: { payout: null, iban: payerIban } }) } };
  const lookup = await payout.fetchOrganizerPayoutDetailsForBill(snapshot.id, host.id);
  assert.equal(lookup, null);
  assert.equal(resolveCheckout(snapshot, id, 10, true, lookup).transfer, null);
});

test('P01 an inconsistent cloud owner, bill or client expectation has no destination', () => {
  const bill = { id: 'bill_A', organizerId: host.id };
  assert.equal(resolvePayoutOrganizer(bill.id, bill, null), host.id);
  assert.equal(resolvePayoutOrganizer(bill.id, bill, host.id, host.id), host.id);
  assert.equal(resolvePayoutOrganizer(bill.id, bill, payer.id, host.id), null);
  assert.equal(resolvePayoutOrganizer('bill_B', bill, host.id, host.id), null);
  assert.equal(resolvePayoutOrganizer(bill.id, bill, host.id, payer.id), null);
  assert.equal(resolvePayoutOrganizer(bill.id, { ...bill, organizerId: 'user_me' }, null), null);
  assert.equal(resolvePayoutOrganizer(bill.id, { id: bill.id }, payer.id), null);
});

test('P03 a profile edit updates and queues only changed, owned bills', () => {
  const owned = create();
  const joined = {
    ...owned, id: 'joined', organizerId: 'host-2', organizerEmail: host.email,
    ...ownerBank, organizerPaypalUsername: 'secondHost',
    participants: [
      { ...owned.participants[0], id: 'host-2' },
      { ...owned.participants[1], userId: host.id },
    ],
  };
  const unknown = { ...owned, id: 'legacy', organizerId: 'user_me' };
  const deletedFields = { ...owned, id: 'cleared', ...ownerBank, organizerPaypalUsername: 'old' };
  bills.setState({ bills: [owned, joined, unknown, deletedFields] });
  queued.length = 0;
  const update = () => bills.getState().syncOrganizerBankDetails(
    hostIban, 'Test Bank', 'Host One', { paypalUsername: 'new' }
  );
  update();
  const state = bills.getState().bills;
  assert.equal(state[1], joined);
  assert.equal(state[1].organizerPaypalUsername, 'secondHost');
  assert.equal(state[2], unknown);
  assert.equal(state[0].organizerIban, hostIban);
  assert.equal(state[0].organizerPaypalUsername, 'new');
  update();
  assert.deepEqual(queued.map((b) => b.id), [owned.id, 'cleared']);
  bills.getState().syncOrganizerBankDetails('', '', '', {});
  const cleared = bills.getState().bills[3];
  assert.equal(cleared.organizerIban, undefined);
  assert.equal(cleared.organizerPaypalUsername, undefined);
  const merged = sync.mergeBillSessions(deletedFields, cleared);
  assert.equal(merged.organizerIban, undefined);
  assert.equal(merged.organizerPaypalUsername, undefined);
  assert.equal(bills.getState().bills[1], joined);
  queued.length = 0;
  bills.setState({ ownerUserId: 'other' });
  update();
  signIn(null);
  update();
  assert.equal(queued.length, 0);
});

test('P03 a delayed bill from a device with a fast clock cannot restore a removed recipient', () => {
  const previous = {
    ...create(), ...ownerBank, organizerPayoutUpdatedAt: new Date(Date.now() + 60_000).toISOString(),
  };
  bills.setState({ bills: [previous] });
  bills.getState().syncOrganizerBankDetails('', '', '', {});
  const cleared = bills.getState().bills[0];
  assert.equal(sync.mergeBillSessions(previous, cleared).organizerIban, undefined);
  assert.equal(sync.mergeBillSessions(cleared, previous).organizerIban, undefined);
});

test('P03 guest claims and joined bill saves exclude payout details, even without an actor', async () => {
  const stored = { ...create(), ...ownerBank, organizerWiseTag: 'hostWise' };
  stored.participants[1].userId = payer.id;
  const local = {
    ...stored, organizerIban: payerIban, organizerAccountHolder: payer.fullName,
    organizerWiseTag: 'guestWise', organizerPayoutUpdatedAt: '2099-01-01T00:00:00.000Z',
  };
  const claims: BillSession[] = [];
  signIn(payer);
  const notifications: BillSession[] = [];
  const unsubscribe = sync.subscribeToBillUpdates((bill) => notifications.push(bill));
  client = {
    auth: { getSession: async () => ({ data: { session: { user: payer } } }) },
    functions: {
      invoke: async (name: string, { body }: { body: { action: string; billId: string; bill: BillSession } }) => {
        assert.equal(name, 'guest-bill-sync');
        assert.equal(body.action, 'claim_or_update');
        assert.equal(body.billId, stored.id);
        claims.push(JSON.parse(JSON.stringify(body.bill)));
        return { data: { ok: true, bill: stored } };
      },
    },
    from: () => assert.fail('Joined bill must not write an organizer row'),
  };
  try {
    assert.equal(await sync.saveBillToCloud(local, local.participants[1].id), true);
    assert.equal(await sync.saveBillToCloud(local), true);
    assert.equal(await sync.saveBillToCloud({ ...local, organizerEmail: payer.email } as BillSession), true);
  } finally {
    unsubscribe();
  }
  assert.equal(claims.length, 3);
  assert.equal(notifications.length, 3);
  for (const claim of claims) {
    assert.equal(claim.organizerIban, undefined);
    assert.equal(claim.organizerWiseTag, undefined);
    assert.equal(claim.organizerAccountHolder, undefined);
    assert.equal(claim.organizerPayoutUpdatedAt, undefined);
  }
  for (const bill of notifications) {
    assert.equal(bill.organizerIban, hostIban);
    assert.equal(bill.organizerWiseTag, 'hostWise');
    assert.equal(bill.organizerPayoutUpdatedAt, stored.organizerPayoutUpdatedAt);
  }
  const merged = sync.mergeBillSessions(stored, local, local.participants[1].id);
  assert.equal(merged.organizerIban, hostIban);
  assert.equal(merged.organizerWiseTag, 'hostWise');
});

test('P03 a missing or mismatched guest response never republishes a local destination', async () => {
  const bill = { ...create(), ...ownerBank };
  const actor = bill.participants[1].id;
  const notifications: BillSession[] = [];
  signIn(payer);
  const unsubscribe = sync.subscribeToBillUpdates((update) => notifications.push(update));
  try {
    for (const response of [undefined, { ...bill, id: 'other' }, { ...bill, organizerId: payer.id }]) {
      client = {
        auth: { getSession: async () => ({ data: { session: { user: payer } } }) },
        functions: { invoke: async () => ({ data: { ok: true, bill: response } }) },
      };
      assert.equal(await sync.saveBillToCloud(bill, actor), false);
      assert.equal(sync.applyPendingLocalActor(bill), bill);
    }
    assert.deepEqual(notifications, []);
  } finally {
    unsubscribe();
  }
});

test('P03 only the organizer can write the payout to its matching bill row and splits', async () => {
  const stored = { ...create(), ...ownerBank, organizerWiseTag: 'oldWise' };
  const local = {
    ...stored, organizerWiseTag: 'hostWise', organizerPayoutUpdatedAt: '2099-01-01T00:00:00.000Z',
  };
  const writes: { organizer_id: string; title: string }[] = [];
  const splits: { organizer_id: string }[] = [];
  const row = { id: 1, organizer_id: host.id, title: JSON.stringify({ q_id: stored.id, bill: stored }) };
  client = {
    auth: { getSession: async () => ({ data: { session: { user: host } } }) },
    from: (table: string) => {
      if (table === 'bill_splits') return {
        upsert: async (items: typeof splits) => { splits.push(...items); return { error: null }; },
      };
      assert.equal(table, 'bills');
      const query = {
        eq: () => query, ilike: () => query, order: () => query,
        limit: async () => ({ data: [row] }),
        select: () => query,
        update: (payload: typeof writes[number]) => {
          writes.push(payload);
          const update = { eq: () => update, select: async () => ({ data: [{ id: row.id }] }) };
          return update;
        },
      };
      return query;
    },
  };
  assert.equal(await sync.saveBillToCloud(local), true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].organizer_id, host.id);
  const saved = JSON.parse(writes[0].title).bill;
  assert.equal(saved.organizerIban, hostIban);
  assert.equal(saved.organizerWiseTag, 'hostWise');
  assert.equal(saved.organizerAccountHolder, host.fullName);
  assert.equal(splits.length, stored.participants.length);
  assert.ok(splits.every((s) => s.organizer_id === host.id));
  row.organizer_id = payer.id;
  assert.equal(await sync.saveBillToCloud(local), false);
  assert.equal(writes.length, 1);
});

test('P01/P03 clearing a payout row never restores local bank data or old profile handles', () => {
  const emptyRow = payout.normalizeRow({ iban: null, revtag: null, paypal_username: null, wisetag: null });
  assert.ok(emptyRow);
  signIn(payer);
  auth.getState().applyRemotePayoutDetails(emptyRow);
  assert.equal(auth.getState().user?.bankAccount, undefined);
  assert.equal(auth.getState().user?.paymentHandles, undefined);
  const refreshed = reconcileAccountProfileMerge({
    canonicalUserId: payer.id,
    existingProfile: payer,
    incomingMeta: { iban: payerIban },
    remotePayout: { revtag: 'retained' },
  });
  assert.equal(refreshed.bankAccount, undefined);
  assert.deepEqual(refreshed.paymentHandles, { revolutTag: 'retained' });
  const newBank = reconcileAccountProfileMerge({
    canonicalUserId: payer.id, existingProfile: payer,
    incomingMeta: { iban: hostIban, profile_updated_at: '2026-03-10T01:00:00Z' },
  });
  assert.equal(newBank.bankAccount?.iban, hostIban);
  assert.equal(newBank.bankAccount?.accountHolder, '');
  assert.equal(newBank.bankAccount?.bankName, '');
  const removed = reconcileAccountProfileMerge({
    canonicalUserId: payer.id, existingProfile: payer,
    incomingMeta: { iban: null, revolut_tag: null, profile_updated_at: '2026-03-10T01:00:00Z' },
  });
  assert.equal(removed.bankAccount, undefined);
  assert.equal(removed.paymentHandles?.revolutTag, undefined);
  assert.equal(removed.paymentHandles?.paypalUsername, 'payer');
});

test('P01 a missing remote beneficiary clears an older accountHolder-only profile', () => {
  signIn({ ...host, bankAccount: {
    iban: hostIban, bankName: 'Test Bank', accountHolder: 'Old name', isSepaInstantSupported: true,
  } });
  auth.getState().applyRemotePayoutDetails({ iban: hostIban, bankName: 'Test Bank' });
  assert.equal(create().organizerAccountHolder, undefined);
});

test('P03 a rejected payout write cannot publish profile details until a successful retry', async (t) => {
  const meta = t.mock.fn(async () => ({ error: null }));
  client = { auth: { updateUser: meta, getSession: async () => ({ data: { session: { user: host } } }) } };
  t.mock.method(AuthService, 'ensureActiveSupabaseSession', async () => ({ session: { user: host } }));
  t.mock.method(AuthService, 'fetchEncryptedAccountFromDatabase', async () => ({ passwordHash: 'fixture' }));
  t.mock.method(AuthService, 'buildEncryptedRecord', () => ({}));
  t.mock.method(AuthService, 'saveEncryptedAccountToDatabase', async () => true);
  t.mock.method(AuthService, 'persistSessionCookieBackup', () => {});
  const save = t.mock.method(payout, 'upsertOwnPayoutDetails', async () => false);
  const saved = await auth.getState().updatePayoutMethods(undefined, { paypalUsername: 'failedEdit' });
  assert.equal(save.mock.callCount(), 1);
  assert.equal(saved, false);
  assert.equal(meta.mock.callCount(), 0);
  assert.equal(auth.getState().user?.paymentHandles, undefined);
  assert.equal(auth.getState().isLoading, false);
  save.mock.mockImplementation(async () => true);
  const retried = await auth.getState().updatePayoutMethods(undefined, { paypalUsername: 'goodEdit' });
  assert.equal(retried, true);
  assert.equal(save.mock.callCount(), 2);
  assert.equal(meta.mock.callCount(), 1);
  assert.equal(auth.getState().user?.paymentHandles?.paypalUsername, 'goodEdit');
  assert.equal(create().organizerPaypalUsername, 'goodEdit');
});

test('P03 account switch during profile save discards the old result', async (t) => {
  const pending = deferred<{ success: boolean; user: UserProfile }>();
  t.mock.method(AuthService, 'updateUserProfile', () => pending.promise);
  const result = auth.getState().updatePayoutMethods(undefined, { revolutTag: 'oldOwner' });
  signIn(payer);
  pending.resolve({ success: true, user: { ...host, paymentHandles: { revolutTag: 'oldOwner' } } });
  assert.equal(await result, false);
  assert.equal(auth.getState().user, payer);
});

for (const [currency, displayed, decimal, minor] of [
  ['EUR', '€1,234.56', '1234.56', '123456'],
  ['TRY', '₺1,234.56', '1234.56', '123456'],
  ['USD', '$1,234.56', '1234.56', '123456'],
  ['GBP', '£1,234.56', '1234.56', '123456'],
  ['JPY', '¥1,234.00', '1234', '1234'],
]) {
  test('P02 ' + currency + ' instructions match the exact due amount and supported methods', async () => {
    const bill = { ...create(currency, Number(decimal) * 3), ...ownerBank };
    const id = bill.participants[1].id;
    const due = bills.getState().getBillShareBreakdown(bill.id, id).totalDue;
    const checkout = resolveCheckout(bill, id, due, false, undefined);
    assert.equal(formatCurrency(due, checkout.currency), displayed);
    const params = { currency, amount: due, iban: hostIban, beneficiaryName: host.fullName, reference: 'Dinner' };
    const payload = pay.buildSepaEpcQrPayload(params);
    const matrix = pay.buildSepaEpcQrMatrix(params);
    if (currency === 'EUR') {
      assert.equal(checkout.transfer?.clipboard, host.fullName + '\n' + hostIban + '\nEUR 1234.56');
      assert.deepEqual(payload?.split('\n').slice(5, 8), [host.fullName, hostIban, 'EUR1234.56']);
      assert.ok(matrix.length > 0);
      assert.equal(checkout.available('sepa'), true);
      bills.getState().markParticipantPendingConfirmation(bill.id, id, 'sepa', due);
      const reported = bills.getState().bills[0].participants[1];
      assert.equal(reported.paidAmount, 1234.56);
      assert.equal(reported.paymentMethodUsed, 'sepa');
    } else {
      assert.equal(checkout.available('sepa'), false);
      assert.equal(checkout.notice, 'sepaEuroOnly');
      const link = DeepLinkService.decodeBillData(DeepLinkService.encodeBillData(bill));
      assert.ok(link);
      assert.equal(link.organizerIban, undefined);
      assert.equal(resolveCheckout(link, link.participants[1].id, due, false, null).notice, 'sepaEuroOnly');
      assert.equal(checkout.transfer, null);
      assert.equal(sepaInstructions(params), null);
      assert.equal(payload, null);
      assert.deepEqual(matrix, []);
    }
    const current = resolveCheckout(bill, id, due, true, {
      revtag: 'host', paypalUsername: 'host', wiseTag: 'https://wise.com/pay/business/host',
    });
    assert.ok(current.available('paypal') && current.available('revolut') && current.available('wise'));
    await pay.openPayPal(current.handles!.paypalUsername!, due, currency);
    await pay.openRevolut(current.handles!.revolutTag!, due, 'Dinner', undefined, currency);
    await pay.openWise(current.handles!.wiseTag!, due, 'Dinner', undefined, currency);
    assert.equal(links[0], 'https://paypal.me/host/' + decimal + currency);
    assert.equal(new URL(links[1]).searchParams.get('amount'), minor);
    assert.equal(new URL(links[1]).searchParams.get('currency'), currency);
    assert.equal(new URL(links[2]).searchParams.get('amount'), decimal);
    assert.equal(new URL(links[2]).searchParams.get('currency'), currency);
    assert.deepEqual(clipboard, [decimal]);
  });
}

test('P02 a saved Wise amount cannot take precedence over checkout', () => {
  const saved = 'https://wise.com/pay/business/demo?amount=10&currency=USD&source=fixture#note';
  const built = pay.buildWiseUrl(saved, 20, 'Dinner', 'EUR');
  assert.ok(built);
  const url = new URL(built.url);
  assert.deepEqual(url.searchParams.getAll('amount'), ['20.00']);
  assert.deepEqual(url.searchParams.getAll('currency'), ['EUR']);
  assert.equal(url.searchParams.get('source'), 'fixture');
  assert.equal(url.hash, '#note');
});

test('P01/P02 Satispay cannot substitute a business or assume EUR for another currency', () => {
  const request = { amountInCents: 1000, currency: 'EUR' as const, description: 'Test', recipientBusinessId: 'host' };
  assert.throws(() => SatispayService.buildDeepLink({ ...request, recipientBusinessId: '' }));
  assert.throws(() => SatispayService.buildDeepLink({ ...request, amountInCents: 1.5 }));
  assert.throws(() => SatispayService.buildDeepLink({ ...request, currency: 'TRY' as 'EUR' }));
  assert.match(SatispayService.buildDeepLink(request), /amount=1000&recipient=host/);
});

test('P02 no fallback or rounding for malformed transfers and fractional yen', () => {
  const params = { currency: 'EUR', amount: 10, iban: hostIban, beneficiaryName: host.fullName };
  for (const changes of [
    { iban: '' }, { beneficiaryName: '  ' }, { currency: '' }, { currency: undefined },
    { iban: 'IT60X0542811101000000123456' }, { amount: 0 }, { amount: NaN }, { amount: 10.001 },
  ]) {
    assert.equal(pay.buildSepaEpcQrPayload({ ...params, ...changes } as typeof params), null);
  }
  const bill = { ...create('JPY'), ...ownerBank, organizerRevolutTag: 'host' };
  const current = resolveCheckout(bill, bill.participants[1].id, 3.33, false, null);
  assert.equal(current.notice, 'paymentAmountUnavailable');
  assert.equal(current.available('revolut'), false);
});

test('P01/P02 checkout requires a current bill, currency and exactly payable share for every method', () => {
  const bill = { ...create(), ...ownerBank, organizerPaypalUsername: 'host' };
  const participant = bill.participants[1].id;
  for (const [source, amount] of [
    [{ ...bill, id: '' }, 10], [{ ...bill, currency: '' }, 10],
    [{ ...bill, currency: 'JPY' }, 3.33], [bill, 0], [bill, 10.001],
  ] as const) {
    const checkout = resolveCheckout(source, participant, amount, false, undefined);
    assert.ok(checkout.notice);
    assert.equal(checkout.transfer, null);
    assert.equal(checkout.handles, undefined);
    assert.equal(checkout.available('paypal'), false);
    assert.equal(checkout.available('sepa'), false);
  }
});

test('P02 EUR-only wallet and payout boundaries reject incompatible instructions', async () => {
  const config = StripeService.getApplePayConfig('Test', 10);
  const result = await StripeService.presentPaymentSheet('fixture', { ...config, currencyCode: 'USD' });
  assert.equal(result.success, false);
  await assert.rejects(StripeService.createPaymentIntent({
    billId: 'bill_A', participantId: 'guest', amountInCents: 1000, currency: 'JPY' as 'EUR',
    idempotencyKey: 'fixture', statementDescriptor: 'TEST',
  }));
  const testIban = 'IT51X0000000000000000000001';
  assert.ok(SepaPayoutService.validateItalianIban(testIban));
  await assert.rejects(SepaPayoutService.executeInstantPayout('host', 'IT60X0542811101000000123456', 1000, 'EUR'));
  await assert.rejects(SepaPayoutService.executeInstantPayout('host', testIban, 1000, 'TRY'));
});

test('P02 a failed copy cannot tell the payer to paste a stale amount', async () => {
  clipboard.push('999.00');
  canCopy = false;
  let copied = 0;
  const notify = () => { copied += 1; };
  assert.equal(await pay.openWise('host', 10, 'Dinner', notify, 'GBP'), false);
  assert.equal(links.length, 0);
  assert.equal(await pay.openRevolut('host', 10, 'Dinner', notify, 'GBP'), true);
  assert.match(links[0], /amount=1000&currency=GBP/);
  assert.equal(copied, 0);
  assert.deepEqual(clipboard, ['999.00']);
});

test('P01 abort a delayed clipboard handoff before opening the previous recipient', async () => {
  const gate = deferred<void>();
  copyDelay = gate.promise;
  const controller = new AbortController();
  const old = pay.openWise('oldRecipient', 10, 'Dinner', undefined, 'TRY', controller.signal);
  controller.abort();
  gate.resolve();
  assert.equal(await old, false);
  assert.equal(links.length, 0);
});
