import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BillSession } from '../src/types/bill';

const original = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name.endsWith('/supabaseClient')) return { getSupabaseClient: () => null };
  if (name === 'react-native') return { Platform: { OS: 'android' }, AppState: {}, NativeModules: {} };
  if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return original.call(this, name, ...args);
};
const dir = mkdtempSync(path.join(tmpdir(), 'quota-phase2-'));
const disk = require('../src/services/storage/persistentStorage');
disk.configureNodeTestStorageDir(dir, require('node:fs'), path);
const { useBillStore: store } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');
const { useAuthStore: auth } = require('../src/store/useAuthStore') as typeof import('../src/store/useAuthStore');
const { BillSyncService: sync, BillSyncServiceImpl } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const state = store.getState;
const A = 'owner_A', B = 'owner_B';
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const snapshot = (bills: BillSession[] = [], deletedIds: string[] = []) => ({
  bills, deletedIds: new Set(deletedIds), groups: [], hasGroupsManifest: false, deletedGroupIds: {},
});
function account(id: string) {
  auth.setState({ user: { id } as any, isAuthenticated: true });
  disk.setActiveStorageUserId(id);
  store.setState({ ownerUserId: id });
}
function create() {
  const id = state().createBill('Offline', 'Test', { id: A, name: 'Owner', isOrganizer: true, status: 'paid' },
    { initialAmount: 30, initialParticipants: ['Guest', 'Other'] });
  return state().bills.find(b => b.id === id)!;
}
test.beforeEach(() => {
  state().resetStore();
  account(A);
});
test.afterEach(() => test.mock.restoreAll());
test.after(() => {
  (Module as any)._load = original;
  rmSync(dir, { recursive: true, force: true });
});

test('D01 missing and failed snapshots preserve owned rows without manufacturing uploads', async () => {
  const save = test.mock.method(sync, 'saveBillToCloud', async () => true);
  const local = create();
  await Promise.resolve();
  const partial = { ...local, id: 'cloud' };
  const old = deferred<any>();
  const fetch = test.mock.method(sync, 'fetchUserCloudSnapshot', async () => snapshot());
  await state().syncFromCloud();
  assert.equal(state().bills[0]?.id, local.id);
  fetch.mock.mockImplementation(async () => ({ ...snapshot(), error: 'offline' }));
  await state().syncFromCloud();
  assert.equal(state().bills.length, 1);
  fetch.mock.mockImplementationOnce(() => old.promise);
  const late = state().syncFromCloud();
  await new Promise(resolve => setImmediate(resolve));
  fetch.mock.mockImplementation(async () => snapshot([partial]));
  await state().syncFromCloud();
  old.resolve(snapshot([], [local.id]));
  await late;
  assert.equal(state().bills.length, 2);
  assert.equal(save.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => snapshot([], [local.id]));
  await state().syncFromCloud();
  assert.deepEqual(state().bills.map(b => b.id), ['cloud']);
});

test('D02 live revisions survive stale acknowledgements, deletion and account changes', async () => {
  const first = deferred<boolean>();
  const latest = deferred<boolean>();
  const save = test.mock.method(sync, 'saveBillToCloud', () => latest.promise);
  save.mock.mockImplementationOnce(() => first.promise);
  const bill = create();
  state().enqueueBillSave({ ...bill, id: 'orphan' });
  assert.deepEqual(state().pendingUpsertIds, [bill.id]);
  state().updateBillMetadata(bill.id, { title: 'second' });
  first.resolve(true);
  await Promise.resolve();
  assert.deepEqual(state().pendingUpsertIds, [bill.id]);
  await auth.getState().switchAccount();
  account(B);
  const b = { ...bill, organizerId: B };
  store.setState({ bills: [b], pendingUpsertIds: [bill.id] });
  latest.resolve(true);
  await Promise.resolve();
  assert.deepEqual(state().pendingUpsertIds, [bill.id]);
  assert.equal(state().bills[0].organizerId, B);
  state().deleteBill(b.id);
  state().upsertBill(b);
  assert.equal(state().bills.length, 0);
  assert.deepEqual(state().pendingUpsertIds, []);
});

test('D02 disk restart keeps latest snapshot and actor, prunes orphans and rejects foreign records', async () => {
  test.mock.method(sync, 'saveBillToCloud', async () => false);
  const bill = create();
  const actor = bill.participants[1].id;
  const guest = { ...bill, organizerId: B, participants: bill.participants.map(p =>
    p.id === actor ? { ...p, userId: A } : { ...p, id: p.id === A ? B : p.id }) };
  guest.includedParticipantIds = guest.participants.map(p => p.id);
  store.setState({ bills: [guest], pendingWrites: {}, pendingUpsertIds: [] });
  state().markParticipantPendingConfirmation(bill.id, actor, 'wise', 10);
  store.setState({ pendingUpsertIds: [bill.id, 'missing', 'foreign'], bills: [
    ...state().bills, { ...guest, id: 'foreign', participants: [] },
  ] });
  state().resetStore();
  disk.clearMemoryStorageCacheForTests();
  const retry = test.mock.method(sync, 'saveBillToCloud', async () => false);
  await state().hydrateForUser(A);
  assert.deepEqual(state().pendingUpsertIds, [bill.id]);
  assert.equal(retry.mock.calls[0].arguments[1], actor);
  assert.equal(state().bills[0].participants[1].paymentMethodUsed, 'wise');
  assert.equal(state().bills.length, 1);
});

test('J02 per caller results and loop cleanup across success, failure and exception', async () => {
  const bill = create();
  for (const results of [[true, false, true], [false, true, false]]) {
    const service = new BillSyncServiceImpl(() => null);
    const gate = deferred<boolean>();
    const seen: string[] = [];
    test.mock.method(service as any, 'performSaveBillToCloud', async (_b: any, actor: string) => {
      seen.push(actor);
      if (seen.length === 1) return gate.promise;
      if (!results[seen.length - 1]) throw new Error('offline');
      return true;
    });
    const calls = ['one','two','three'].map(id => service.saveBillToCloud(bill, id));
    gate.resolve(results[0]);
    assert.deepEqual(await Promise.all(calls), results);
    assert.deepEqual(seen, ['one','two','three']);
    assert.equal(service.hasPendingLocalSave(bill.id), false);
  }
});

test('S02 failed parent, exhausted CAS and child errors never signal success, retry repairs children', async () => {
  const bill = create();
  bill.items = [{ id: 'item', name: 'Test', quantity: 1, totalPrice: 30, assignedParticipantIds: [] } as any];
  bill.removedParticipantIds = { removed: new Date().toISOString() };
  for (const failure of ['parent','conflict','bill_splits','receipt_parent','cleanup','throw']) {
    if (failure === 'receipt_parent') bill.items[0].name = 'Edited item';
    let blocked = true;
    const writes: string[] = [];
    let revision = 0;
    const service = new BillSyncServiceImpl(() => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: A } } } }) },
      from(table: string) {
        const error = { message: 'denied' };
        const query: any = {
          eq: () => query, ilike: () => query, order: () => query, select: () => query,
          limit: async () => ({ data: [{ id: 1, organizer_id: A, title: JSON.stringify({ q_id: bill.id, bill, revision: revision++ }) }] }),
          update: (patch: any) => {
            assert.deepEqual(JSON.parse(patch.title).bill.items, bill.items);
            const update = { eq: () => update, select: async () => ({
              error: blocked && ['parent','receipt_parent'].includes(failure) ? error : null,
              data: blocked && failure === 'conflict' ? [] : [{ id: 1 }],
            }) };
            return update;
          },
          delete: () => query,
          in: async () => { writes.push('cleanup'); return { error: blocked && failure === 'cleanup' ? error : null }; },
          upsert: async () => {
            writes.push(table);
            if (blocked && failure === 'throw') throw new Error('offline');
            return { error: blocked && failure === table ? error : null };
          },
        };
        return query;
      },
    } as any));
    assert.equal(await service.saveBillToCloud(bill), false, failure);
    assert.equal(service.getLastSyncedAt(), null);
    assert.ok(service.getLastSyncError());
    if (['parent','receipt_parent','conflict'].includes(failure)) assert.deepEqual(writes, []);
    blocked = false;
    assert.equal(await service.saveBillToCloud(bill), true);
    assert.ok(service.getLastSyncedAt());
    assert.ok(writes.every(table => ['bill_splits','cleanup'].includes(table)));
    assert.deepEqual(writes.slice(-2), ['bill_splits','cleanup']);
  }
});

test('D01 pagination reads beyond 100, recognizes DB tombstones and revoked access', async () => {
  const local = create();
  const offsets: number[] = [];
  const service = new BillSyncServiceImpl(() => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: A } } } }) },
    from() {
      const q = { select: () => q, eq: () => q, order: () => q, range: async (start: number) => {
        offsets.push(start);
        const row = (bill: BillSession) => ({ title: JSON.stringify({ q_id: bill.id, bill }) });
        return { data: start === 0 ? Array(100).fill(row(local)) : [
          row({ ...local, id: 'later' }), { ...row(local), deleted_at: 'yesterday' },
          row({ ...local, id: 'revoked', organizerId: B, participants: [] }),
        ] };
      }};
      return q;
    },
  } as any));
  const result = await service.fetchUserCloudSnapshot(A);
  assert.deepEqual(offsets, [0, 100]);
  assert.deepEqual(result.bills.map(b => b.id), ['later']);
  assert.ok(result.deletedIds.has(local.id));
  assert.ok(result.revokedIds?.has('revoked'));
});

test('D01/D02 proven offline creation rebinds after restart, ambiguous aliases never upload', async () => {
  test.mock.method(sync, 'saveBillToCloud', async () => false);
  const bill = create();
  const legacy = { ...bill, organizerId: 'user_me', participants: [{ ...bill.participants[0], id: 'user_me' }] };
  store.setState({ bills: [legacy, { ...legacy, id: 'ambiguous' }] });
  state().resetStore();
  disk.clearMemoryStorageCacheForTests();
  const retry = test.mock.method(sync, 'saveBillToCloud', async () => false);
  await state().hydrateForUser(A);
  assert.equal(state().bills[0].organizerId, A);
  assert.equal(retry.mock.callCount(), 1);
  assert.equal(retry.mock.calls[0].arguments[0]?.id, bill.id);
  assert.equal(retry.mock.calls[0].arguments[2]?.create, true);
  test.mock.method(sync, 'fetchUserCloudSnapshot', async () => snapshot([], [bill.id]));
  await state().syncFromCloud();
  assert.equal(retry.mock.callCount(), 1);
  assert.deepEqual(state().pendingUpsertIds, []);
});

test('J01/J03 exact invitation never falls back to another bill, stale cache or URL snapshot', async () => {
  const other = create();
  state().setActiveBill('missing');
  assert.equal(state().getActiveBill(), null);
  const target = { ...other, id: 'target' };
  const lookup = test.mock.method(sync, 'fetchBillFromCloud', async () => null as BillSession | null);
  for (const result of [null, other, { ...target, deletedAt: 'deleted' },
    { ...target, expiresAt: '2000-01-01' }, { ...target, organizerId: B, participants: [] }]) {
    lookup.mock.mockImplementation(async () => result);
    assert.equal(await state().rejoinBill('target', { host: true, fallbackBill: target } as any), null);
  }
  assert.deepEqual(state().bills.map(b => b.id), [other.id]);
  const gate = deferred<BillSession>();
  lookup.mock.mockImplementationOnce(() => gate.promise);
  const delayed = state().rejoinBill(target.id);
  lookup.mock.mockImplementation(async () => other);
  assert.equal((await state().rejoinBill(other.id))?.id, other.id);
  gate.resolve(target);
  assert.equal(await delayed, null);
  assert.equal(state().activeBillId, other.id);
  assert.equal(state().bills.length, 1);
});

test('J03 lookup rejects mismatched server identity and expired split', async () => {
  const bill = create();
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: A } } } }) },
    from() {
      const q = { select: () => q, ilike: () => q, eq: () => q, order: () => q,
        limit: async () => ({ data: [{ title: JSON.stringify({ bill }) }] }) };
      return q;
    },
    functions: { invoke: async () => ({ data: { bill: { ...bill, expiresAt: '2000-01-01' }, participantId: A } }) },
  };
  const remote = new BillSyncServiceImpl(() => client as any);
  assert.equal(await remote.fetchBillFromCloud('missing'), null);
  assert.equal((await remote.fetchBillBySplitId('split_bad')).bill, null);
});

test('D03 handler rejects foreign writes, reauthorizes conflicts, repairs lost acknowledgements', async () => {
  const bill = create();
  const seat = bill.participants[1];
  seat.userId = B;
  const other = bill.participants[2];
  other.userId = 'other_user';
  const originalTitle = JSON.stringify({ q_id: bill.id, bill });
  const row = { id: 1, title: originalTitle, organizer_id: A };
  let writes = 0, conflicts = 0, failSplit = false, changeOwner = false, unchanged = false;
  const splits = new Map<string, any>();
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: B } } }) },
    from(table: string) {
      let patch: any;
      const q: any = {
        eq: () => q, is: () => q, filter: () => q, order: () => q, limit: async () => ({ data: [{ ...row }] }),
        update: (value: any) => { patch = value; return q; },
        select: () => {
          if (!patch) return q;
          if (table !== 'bills') throw Error('Unexpected update');
          if (conflicts > 0) {
            conflicts--;
            const next = JSON.parse(row.title);
            if (changeOwner) next.bill.participants[1].userId = 'someone_else';
            if (!unchanged) next.bill.notes = 'Concurrent update ' + conflicts;
            row.title = JSON.stringify(next);
            return { data: [] };
          }
          writes++;
          row.title = patch.title;
          return { data: [{ id: row.id }] };
        },
        upsert: async (rows: any[]) => {
          if (failSplit) return { error: { message: 'offline' } };
          for (const r of rows) splits.set(r.participant_id, r);
          return { error: null };
        },
      };
      return q;
    },
  };
  const loader = (Module as any)._load;
  let handler!: (req: Request) => Promise<Response>;
  try {
    (Module as any)._load = function (name: string, ...args: unknown[]) {
      if (name.startsWith('https://esm.sh/')) return { createClient: () => db };
      return loader.call(this, name, ...args);
    };
    (globalThis as any).Deno = { env: { get: () => 'synthetic' }, serve: (fn: any) => { handler = fn; } };
    require('../supabase/functions/guest-bill-sync/index.ts');
    const invoke = async (body: any, signed = true) => handler(new Request('https://local.invalid', {
      method: 'POST', headers: signed ? { authorization: 'Bearer fixture' } : {}, body: JSON.stringify(body),
    }));
    const report = { action: 'claim_or_update', billId: bill.id, actorParticipantId: seat.id,
      bill: { ...bill, status: 'settled', organizerId: B, participants: [
        { ...seat, status: 'pending_confirmation', paidAmount: 10, paymentMethodUsed: 'wise', paidAt: '2026-01-01T00:00:00Z' },
        { ...other, status: 'paid', paid: true, paidAmount: 900, name: 'Tampered' },
      ] } };
    assert.equal((await invoke({ ...report, actorParticipantId: other.id })).status, 403);
    assert.equal((await invoke({ action: 'mark_split_paid', billId: bill.id, participantId: other.id,
      splitId: other.splitId, paidAmount: 10, paymentMethod: 'cash' })).status, 403);
    assert.equal(row.title, originalTitle);
    const stale = structuredClone(report);
    stale.bill.participants[0].paidAmount = 999;
    assert.equal((await invoke(stale)).status, 422);
    conflicts = 2;
    unchanged = true;
    assert.equal((await invoke(report)).status, 500);
    assert.equal(conflicts, 1, 'No retries without a changed revision');
    unchanged = false;
    conflicts = 1;
    changeOwner = true;
    assert.equal((await invoke(report)).status, 403);
    row.title = originalTitle;
    changeOwner = false;
    conflicts = 5;
    assert.equal((await invoke(report)).status, 409);
    assert.equal(writes, 0);
    conflicts = 1;
    failSplit = true;
    assert.equal((await invoke(report)).status, 500);
    failSplit = false;
    assert.equal((await invoke(report)).status, 200);
    assert.equal((await invoke(report)).status, 200);
    assert.equal(writes, 1, 'Retry after lost response or projection failure does not resubmit');
    const saved = JSON.parse(row.title).bill;
    assert.equal(saved.notes, 'Concurrent update 0');
    assert.equal(saved.organizerId, A);
    assert.equal(saved.status, 'collecting');
    assert.deepEqual(saved.participants[2], JSON.parse(JSON.stringify(other)));
    assert.equal(saved.participants[1].status, 'pending_confirmation');
    assert.equal(saved.participants[1].paid, false);
    assert.equal(saved.participants[1].paymentMethodUsed, 'wise');
    assert.equal(saved.participants[1].paidAmount, 10);
    assert.equal(splits.get(seat.id).status, 'unpaid');
    assert.equal(splits.get(seat.id).paid_at, null);
    assert.equal(splits.get(seat.id).owed_amount, 10);
    const legacy = { action: 'mark_split_paid', billId: bill.id, participantId: seat.id,
      splitId: seat.splitId, paidAmount: 10, paymentMethod: 'wise' };
    assert.equal((await invoke({ ...legacy, splitId: other.splitId })).status, 403);
    assert.equal((await invoke(legacy)).status, 200);
    assert.equal(writes, 1);
    const confirmed = structuredClone(saved);
    confirmed.participants[1].status = 'paid';
    confirmed.participants[1].paid = true;
    row.title = JSON.stringify({ q_id: bill.id, bill: confirmed });
    assert.equal((await invoke(legacy)).status, 422);
    assert.equal(writes, 1);

    // Drive the service and handler together with a real anonymous seat proof.
    const unclaimed = structuredClone(bill);
    delete unclaimed.participants[1].userId;
    row.title = JSON.stringify({ q_id: bill.id, bill: unclaimed });
    const remote = new BillSyncServiceImpl(() => ({
      auth: { getSession: async () => ({ data: { session: null } }) },
      functions: { invoke: async (_name: string, { body }: any) => {
        const response = await invoke(body, false);
        return { data: await response.json(), error: response.ok ? null : { context: response } };
      } },
    } as any));
    assert.equal(await remote.saveBillToCloud(unclaimed, seat.id), true);
    const claimed = JSON.parse(row.title).bill;
    assert.ok(claimed.participants[1].seatKeyHash);
    assert.equal((await invoke({ ...legacy, seatKey: '0'.repeat(64) }, false)).status, 403);
    assert.equal((await invoke(legacy)).status, 403);
    assert.equal(await remote.markSplitPaidInCloud(bill.id, seat.id, seat.splitId!, 10, 'cash'), true);
    assert.equal(JSON.parse(row.title).bill.participants[1].status, 'pending_confirmation');
    assert.equal(splits.get(seat.id).status, 'unpaid');
  } finally {
    (Module as any)._load = loader;
    delete (globalThis as any).Deno;
  }
});

test('D03 offline anonymous report survives disk restart and only resumes on the verified link', async () => {
  const bill = create();
  const actor = bill.participants[1].id;
  await auth.getState().logout();
  store.setState({ bills: [bill] });
  const queued = test.mock.method(sync, 'saveBillToCloud', async () => false);
  assert.equal(await state().markParticipantPendingConfirmation(bill.id, actor, 'paypal', 10), false);
  assert.equal(state().bills[0].participants[1].status, 'pending_confirmation');
  state().resetStore();
  disk.clearMemoryStorageCacheForTests();
  const lookup = test.mock.method(sync, 'fetchBillFromCloud', async () => null as BillSession | null);
  assert.equal(await state().rejoinBill(bill.id), null);
  assert.equal(queued.mock.callCount(), 1);
  lookup.mock.mockImplementation(async () => bill);
  await state().rejoinBill(bill.id);
  assert.equal(queued.mock.callCount(), 2);
  assert.equal(queued.mock.calls[1].arguments[1], actor);
  assert.equal(state().bills[0].participants[1].paymentMethodUsed, 'paypal');
});

test('D02/J02 reset cancels queued writes and notifications across accounts', async () => {
  const bill = create();
  const gate = deferred<boolean>();
  const started = deferred<void>();
  const service = new BillSyncServiceImpl(() => null);
  const seen: string[] = [];
  test.mock.method(service as any, 'performSaveBillToCloud', async (_b: any, actor: string) => {
    seen.push(actor);
    started.resolve();
    return gate.promise;
  });
  const first = service.saveBillToCloud(bill, 'old');
  const next = service.saveBillToCloud(bill, 'queued');
  await started.promise;
  service.resetSyncState();
  gate.resolve(true);
  assert.deepEqual(await Promise.all([first, next]), [false, false]);
  assert.deepEqual(seen, ['old']);
  assert.equal(service.getLastSyncedAt(), null);
  assert.equal(service.hasPendingLocalSave(bill.id), false);
});

test('D01/D02 revocation and realtime deletion outrank cached bills and pending saves', async () => {
  const local = create();
  const id = local.id;
  state().upsertBill({ id, deletedAt: new Date().toISOString() } as any);
  state().upsertBill(local);
  assert.deepEqual(state().pendingUpsertIds, []);
  assert.equal(state().bills.length, 0);
  assert.ok(state().deletedBillIds[id]);
  const guest = { ...local, id: 'guest_bill', organizerId: B,
    participants: [{ ...local.participants[1], userId: A }] };
  state().upsertBill(guest);
  state().upsertBill({ ...guest, participants: [] });
  assert.equal(state().bills.length, 0);
});

test('D03 unauthorized or stale reports do not leave a phantom payment in the outbox', async () => {
  const bill = create();
  const seat = bill.participants[1];
  const guest = { ...bill, organizerId: B, participants: bill.participants.map(p =>
    p === seat ? { ...p, userId: A } : p) };
  store.setState({ bills: [guest], pendingWrites: {}, pendingUpsertIds: [] });
  const save = test.mock.method(sync, 'saveBillToCloud', async (...args: Parameters<typeof sync.saveBillToCloud>) => {
    args[2]?.onRejected?.(422);
    return false;
  });
  test.mock.method(sync, 'fetchBillFromCloud', async () => guest);
  assert.equal(await state().markParticipantPendingConfirmation(bill.id, seat.id, 'cash', 700), false);
  assert.equal(save.mock.callCount(), 0);
  assert.equal(await state().markParticipantPendingConfirmation(bill.id, seat.id, 'cash', 10), false);
  assert.equal(save.mock.callCount(), 1);
  assert.deepEqual(state().pendingUpsertIds, []);
  assert.equal(state().bills[0].participants[1].status, 'pending');
  state().confirmParticipantPaid(bill.id, seat.id, 10);
  assert.equal(state().bills[0].participants[1].status, 'pending');
});
