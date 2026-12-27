import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BillSession } from '../src/types/bill';

process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://storage.invalid';
const files = new Map<string, string>();
class SyntheticDirectory {
  uri: string;
  constructor(...parts: string[]) { this.uri = parts.join('/'); }
  get exists() { return true; }
  create() {}
  delete() { for (const uri of files.keys()) if (uri.startsWith(this.uri + '/')) files.delete(uri); }
}
class SyntheticFile {
  uri: string;
  constructor(dir: SyntheticDirectory, name: string) { this.uri = dir.uri + '/' + name; }
  get exists() { return files.has(this.uri); }
  async write(value: string) { files.set(this.uri, value); }
  async base64() { return files.get(this.uri); }
  delete() { files.delete(this.uri); }
}
let sessionId: string | null;
const session = () => sessionId ? { user: { id: sessionId } } : null;
let upload: (key: string, options: { upsert: boolean }) => Promise<any>;
const storage = {
  auth: { getSession: async () => ({ data: { session: session() } }) },
  storage: { from: (bucket: string) => ({
    upload: (key: string, _bytes: Uint8Array, options: { upsert: boolean }) => upload(key, options),
    getPublicUrl: (key: string) => ({ data: {
      publicUrl: 'https://storage.invalid/storage/v1/object/public/' + bucket + '/' + key,
    } }),
  }) },
};
const original = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name.startsWith('https://esm.sh/')) return { createClient: () => db.client() };
  if (name.endsWith('/supabaseClient')) return { getSupabaseClient: () => null, supabase: storage };
  if (name.endsWith('/AuthService') && (args[0] as any)?.filename?.endsWith('ReceiptImageUploadService.ts')) return { AuthService: { ensureActiveSupabaseSession: async () => ({ session: session() }) } };
  if (name === 'expo-file-system') return { Directory: SyntheticDirectory, File: SyntheticFile, Paths: { document: 'file:///synthetic' } };
  if (name === 'react-native') return { Platform: { OS: 'android' }, AppState: {}, NativeModules: {} };
  if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return original.call(this, name, ...args);
};
const dir = mkdtempSync(path.join(tmpdir(), 'quota-phase4-'));
const disk = require('../src/services/storage/persistentStorage');
disk.configureNodeTestStorageDir(dir, require('node:fs'), path);
const { useBillStore: store } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');
const { BillSyncServiceImpl } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const { calculateBillAllocation } = require('../src/utils/settlementIntegrity') as typeof import('../src/utils/settlementIntegrity');
const host = 'host_1', alice = 'guest_a', bob = 'guest_b', id = 'bill_shared';
let db: ReturnType<typeof backend>;
let handle!: (r: Request) => Promise<Response>;
(globalThis as any).Deno = { env: { get: () => 'synthetic' }, serve: (fn: typeof handle) => { handle = fn; } };
require('../supabase/functions/guest-bill-sync/index.ts');
function fixture(): BillSession {
  return {
    id, organizerId: host, currency: 'EUR', restaurantName: 'Test', title: 'Lunch',
    createdAt: '2026-01-01', status: 'collecting', splitMode: 'by_item', tipPercentage: 0, copertoPerPerson: 0,
    participants: [host, alice, bob].map((key,i) => ({
      id: key, name: i === 0 ? 'Host' : 'Same name', userId: key, isOrganizer: !i,
      splitId: 'split_' + key, status: 'pending', email: key + '@example.invalid',
    })),
    items: [27.9,10.9,6,3].map((amount,i) => ({
      id: 'item_' + i, name: 'Dish', rawText: 'Dish', isCoperto: false, vatRate: 0,
      totalPrice: amount, quantity: i === 2 ? 2 : 1, unitPrice: i === 2 ? 3 : amount,
      assignedParticipantIds: i < 2 ? [[host,alice][i]] : [],
    })),
    taxSummary: { grandTotal: 47.8, subtotal: 47.8, totalVat: 0, discount: 0, copertoTotal: 0, serviceCharge: 0 },
  };
}

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  return { release, wait };
}
async function invoke(user: string | null, body: object) {
  const response = await handle(new Request('https://fixture.invalid', {
    method: 'POST', headers: user ? { authorization: 'Bearer ' + user } : {}, body: JSON.stringify(body),
  }));
  return { status: response.status, data: await response.json() };
}

function backend() {
  const row = { id: 1, organizer_id: host, title: JSON.stringify({ q_id: id, bill: fixture() }), deleted_at: null as string | null };
  const shared = {
    online: true, denial: 0, calls: 0, channels: new Set<any>(),
    beforeSplit: undefined as (() => Promise<void>) | undefined,
    row, writes: 0, missing: false, conflicts: 0, failChildren: false,
    splits: new Map<string,any>(), beforeCAS: undefined as (() => Promise<void>) | undefined,
    read(): BillSession { return JSON.parse(row.title).bill; },
    set(bill: BillSession) { row.title = JSON.stringify({ q_id: id, bill }); },
    client(user?: string | null): any {
      return {
        channel: () => {
          const channel = {
            on(type: string, _: unknown, handler: any) { if (type === 'postgres_changes') this.event = handler; return this; },
            subscribe() { shared.channels.add(this); return this; },
            event: (_: any) => {},
          };
          return channel;
        },
        removeChannel: (ch: any) => shared.channels.delete(ch),
        auth: {
          getUser: async (uid: string) => ({ data: { user: { id: uid } } }),
          getSession: async () => ({ data: { session: user ? { user: { id: user } } : null } }),
        },
        functions: { invoke: async (_: string, opts: any) => {
          shared.calls++;
          if (!shared.online) throw new Error('simulated disconnect');
          if (shared.denial) return { error: { context: { status: shared.denial } } };
          const r = await invoke(user ?? null, opts.body);
          return r.status === 200 ? { data: r.data } : { error: { context: { status: r.status } } };
        } },
        from(table: string) {
          const filters: Record<string,any> = {};
          let deleting = false;
          let patch: any;
          const q: any = {
            eq: (k: string, v: any) => {
              filters[k] = v;
              if (deleting && table === 'bill_splits' && k === 'participant_id') shared.splits.delete(v);
              return q;
            },
            is: () => q, order: () => q, filter: () => q, ilike: () => q,
            range: async () => ({ data: user === host && !shared.missing ? [{ ...row }] : [] }),
            limit: () => table === 'bill_splits' ? {
              maybeSingle: async () => ({ data: { bill_id: id, participant_id: filters.id.slice(6) } }),
            } : Promise.resolve({ data: shared.missing || (user && user !== host) ? [] : [{ ...row }] }),
            insert: (value: any) => ({ select: () => ({ limit: async () => {
              assert.ok(shared.missing);
              shared.missing = false;
              row.title = value.title;
              shared.writes++;
              return { data: [{ id: row.id }] };
            } }) }),
            update: (value: any) => { patch = value; return q; },
            select: () => !patch ? q : (async () => {
              const hook = shared.beforeCAS;
              shared.beforeCAS = undefined;
              await hook?.();
              if (shared.conflicts > 0) {
                shared.conflicts--;
                shared.set({ ...shared.read(), notes: 'conflict' + shared.conflicts });
              }
              if (filters.title !== row.title || shared.missing || row.deleted_at) return { data: [] };
              row.title = patch.title;
              shared.writes++;
              return { data: [{ id: row.id }] };
            })(),
            upsert: async (rows: any[]) => {
              const before = shared.beforeSplit;
              shared.beforeSplit = undefined;
              await before?.();
              if (shared.failChildren) return { error: { message: 'offline' } };
              if (table === 'bill_splits') for (const r of rows) shared.splits.set(r.participant_id, r);
              return { error: null };
            },
            delete: () => { deleting = true; return q; },
            in: async (_: string, ids: string[]) => { for (const key of ids) shared.splits.delete(key); return {}; },
          };
          return q;
        },
      };
    },
  };
  return shared;
}
test.beforeEach(() => {
  db = backend();
  sessionId = host;
  files.clear();
  upload = async () => ({ error: null });
});
test.afterEach(() => test.mock.restoreAll());
test.after(() => {
  delete (globalThis as any).Deno;
  (Module as any)._load = original;
  rmSync(dir, { recursive: true, force: true });
});

const fetchBody = { action: 'fetch_bill', billId: id };
const write = (bill: BillSession, actor = alice) => ({ action: 'claim_or_update', billId: id, actorParticipantId: actor, bill });
test('G01: shared links and split IDs disclose no other seat payment or credentials', async () => {
  const bill = fixture();
  Object.assign(bill.participants[2], { paid: true, status: 'paid', paidAmount: 123.45,
    paymentMethod: 'cash', previousPaidAt: 'private', seatKeyHash: 'secret-digest' });
  db.set(bill);
  for (const user of [null, alice]) {
    for (const body of [fetchBody, { action: 'fetch_bill_by_split', splitId: 'split_' + bob }]) {
      const r = await invoke(user, body);
      assert.equal(r.status, 200);
      const other = r.data.bill.participants[2];
      assert.deepEqual(Object.keys(other).sort(), ['id','isOrganizer','name','status']);
      assert.equal(other.status, 'pending');
      assert.equal(r.data.bill.viewer.participantId, user ?? undefined);
      assert.notEqual(r.data.participantId, bob);
    }
  }
  assert.equal((await invoke(host, fetchBody)).data.bill.participants[2].paidAmount, 123.45);
  assert.equal((await invoke(alice, write(bill, bob))).status, 403);
  assert.equal((await invoke(null, write(bill))).status, 403);
  assert.equal((await invoke(host, write(bill, host))).status, 403);
  const tampered = fixture();
  tampered.participants[1].status = 'paid';
  assert.equal((await invoke(alice, write(tampered))).status, 422);
});

const { resolveViewer, invitationRoute } = require('../src/services/sync/billViewer') as typeof import('../src/services/sync/billViewer');
const { monitorInvitation } = require('../src/services/sync/invitationMonitor') as typeof import('../src/services/sync/invitationMonitor');

// Each simulated process gets a fresh Zustand store, module epochs and service.
// Only the transport and the per-account durable storage survive reload.
function device(account: string | null) {
  const service = new BillSyncServiceImpl(() => db.client(account));
  const moduleId = require.resolve('../src/store/useBillStore');
  delete require.cache[moduleId];
  const load = (Module as any)._load;
  (Module as any)._load = function (name: string, ...args: unknown[]) {
    if (name.endsWith('/useAuthStore')) return { useAuthStore: { getState: () => ({
      user: account ? { id: account } : null, isAuthenticated: !!account,
    }) } };
    const value = load.call(this, name, ...args);
    return name.endsWith('/BillSyncService') ? { ...value, BillSyncService: service } : value;
  };
  let local: typeof store;
  try { local = require(moduleId).useBillStore; } finally { (Module as any)._load = load; }
  const state = local.getState;
  const bill = () => state().bills.find(b => b.id === id)!;
  const read = async () => {
    const result = await service.readInvitation(id, account);
    assert.equal(result.kind, 'live');
    return result.bill;
  };
  const open = async () => {
    local.setState({ ownerUserId: account });
    assert.ok(await state().rejoinBill(id, { verifiedBill: await read() }));
  };
  const poll = async () => {
    const result = await service.readInvitation(id, account);
    if (result.kind === 'live') {
      if (account === host) state().upsertBill(result.bill);
      else state().receiveInvitation(result.bill);
    } else if (result.kind !== 'retry') state().retireInvitation(id);
    return result.kind;
  };
  const save = (draft: BillSession) => {
    local.setState({ bills: [draft] });
    return state().enqueueBillSave(draft, account === host ? undefined : draft.viewer?.participantId);
  };
  const report = () => state().markParticipantPendingConfirmation(id, alice, 'cash', 10.9);
  return { account, service, local, state, bill, read, open, poll, save, report };
}
type Device = ReturnType<typeof device>;
async function clients() {
  const list = [device(host), device(alice), device(bob)];
  await Promise.all(list.map(d => d.open()));
  return list;
}
function claim(client: Device, units: number, index = 2) {
  const patch = structuredClone(client.bill());
  const item = patch.items[index];
  const key = patch.viewer!.participantId!;
  item.assignedParticipantIds = item.assignedParticipantIds.filter(a => a !== key);
  if (units) item.assignedParticipantIds.push(key);
  if (item.quantity > 1) {
    item.claimedQuantities ||= {};
    if (units) item.claimedQuantities[key] = units;
    else delete item.claimedQuantities[key];
  }
  return patch;
}
function pauseCAS() {
  const entered = barrier(), resume = barrier();
  db.beforeCAS = async () => { entered.release(); await resume.wait; };
  return { entered: entered.wait, release: resume.release };
}
const amount = (bill: BillSession, p: string) => calculateBillAllocation(bill).byParticipantId[p].totalDue;

test('G01: cold start, split, refresh, back, account and cross-bill navigation never select a hinted seat', async () => {
  const [h,a,b] = await clients();
  const scope = { account: alice, sequence: 4, id };
  for (const stale of [null, { ...scope, account: bob }, { ...scope, sequence: 3 }, { ...scope, id: 'bill_other' }]) {
    const viewer = resolveViewer(h.bill(), stale, scope);
    assert.deepEqual(viewer, { role: 'unresolved' });
    assert.equal(invitationRoute(viewer, h.bill(), host), null);
  }
  assert.equal(amount(h.bill(), host), 27.9);
  const own = { ...scope, account: host };
  assert.equal(invitationRoute(resolveViewer(h.bill(), own, own), h.bill(), alice), 'summary');
  const split = await a.service.fetchBillBySplitId('split_' + bob);
  assert.equal(split.participantId, alice);
  for (const bill of [a.bill(), split.bill!, await a.read()]) {
    const viewer = resolveViewer(bill, scope, scope);
    assert.deepEqual(viewer, { role: 'guest', participantId: alice, share: 10.9, due: 10.9 });
    assert.equal(invitationRoute(viewer, bill, alice), 'payment');
    for (const hint of [host, bob, 'user_me', undefined]) assert.equal(invitationRoute(viewer, bill, hint), 'guest_claim');
  }
  assert.equal(resolveViewer(b.bill(), scope, scope).role, 'unavailable');
  assert.equal(resolveViewer(h.bill(), scope, scope).role, 'unavailable');
  const anon = { ...scope, account: null };
  const unbound = await device(null).read();
  assert.equal(invitationRoute(resolveViewer(unbound, anon, anon), unbound, alice), 'guest_claim');
  a.state().confirmParticipantPaid(id, bob);
  a.state().toggleItemAssignment(id, 'item_1', bob);
  assert.equal(await a.state().markParticipantPendingConfirmation(id, host, 'cash', 27.9), false);
  assert.equal(db.writes, 0);
  assert.equal(a.bill().participants[2].status, 'pending');
  assert.deepEqual(a.bill().items[1].assignedParticipantIds, [alice]);
  for (const user of [null, bob, host]) {
    assert.equal((await invoke(user, { action: 'mark_split_paid', billId: id, participantId: alice,
      splitId: 'split_' + alice, paidAmount: 10.9, paymentMethod: 'cash' })).status, 403);
  }
});

test('S02.1: overlapping unit claims, duplicate delivery, concurrent unclaim and intentional sharing', async () => {
  const [h,a,b] = await clients();
  const paused = pauseCAS();
  const first = a.save(claim(a, 1));
  await paused.entered;
  const duplicate = claim(b, 1);
  assert.ok(await b.save(duplicate));
  paused.release();
  assert.ok(await first);
  assert.ok(await b.service.saveBillToCloud(duplicate, bob));
  assert.equal(db.writes, 2);
  for (const d of [a,b,h]) {
    await d.poll();
    assert.deepEqual(d.bill().items[2].claimedQuantities, { [alice]: 1, [bob]: 1 });
  }
  const unclaim = pauseCAS();
  const removing = b.save(claim(b, 0));
  await unclaim.entered;
  assert.ok(await a.save(claim(a, 1, 3)));
  unclaim.release();
  assert.ok(await removing);
  assert.ok(await b.save(claim(b, 1, 3)));
  assert.equal((await invoke(bob, write(duplicate, bob))).status, 422);
  for (const d of [a,b,h]) {
    await d.poll();
    assert.deepEqual(d.bill().items[2].claimedQuantities, { [alice]: 1 });
    assert.equal(amount(d.bill(), alice), 15.4);
    assert.equal(amount(d.bill(), bob), 1.5);
    assert.deepEqual(d.state().pendingUpsertIds, []);
  }
});

test('S02.1: last unit loses with explicit conflict, authoritative rollback and no retry', async () => {
  const [h,a,b] = await clients();
  const paused = pauseCAS();
  const losing = b.save(claim(b, 2));
  await paused.entered;
  assert.ok(await a.save(claim(a, 1)));
  paused.release();
  assert.equal(await losing, false);
  assert.ok(b.state().syncConflicts[id]);
  assert.deepEqual(b.state().pendingWrites, {});
  await h.poll();
  for (const value of [db.read(), h.bill(), a.bill(), b.bill()]) {
    assert.deepEqual(value.items[2].claimedQuantities, { [alice]: 1 });
  }
});

test('S02.2: host CAS rebase retains concurrent claims, joins and deletes, rejects stale structure', async () => {
  const [h,a,b] = await clients();
  const edit = structuredClone(h.bill());
  edit.items.pop();
  edit.items[0].unitPrice = edit.items[0].totalPrice = 26.9;
  edit.receiptCategory = 'restaurant';
  edit.discountTotal = 1;
  const stale = claim(b, 1, 3);
  const paused = pauseCAS();
  const pending = h.save(edit);
  await paused.entered;
  assert.ok(await a.save(claim(a, 1)));
  const extra = await device('guest_c').read();
  extra.participants.push({ id: 'part_new', name: 'New', status: 'pending', isOrganizer: false });
  assert.equal((await invoke('guest_c', write(extra, 'part_new'))).status, 200);
  paused.release();
  assert.ok(await pending);
  assert.equal(await b.save(stale), false);
  for (const d of [h,a,b]) {
    await d.poll();
    assert.equal(d.bill().items.length, 3);
    assert.equal(d.bill().items[0].unitPrice, 26.9);
    assert.equal(d.bill().discountTotal, 1);
    assert.equal(d.bill().receiptCategory, 'restaurant');
    assert.equal(d.bill().participants.length, 4);
    assert.deepEqual(d.bill().items[2].claimedQuantities, { [alice]: 1 });
  }
  assert.ok(await h.save({ ...h.bill(), splitMode: 'even' }));
  await a.poll();
  assert.equal(await a.save(claim(a, 0)), false);
  assert.equal(db.read().splitMode, 'even');
  assert.deepEqual(db.read().items[2].claimedQuantities, { [alice]: 1 });
});

test('S02.3: leave, duplicate leave and a new membership cannot resurrect a removed seat', async () => {
  const [h,a] = await clients();
  assert.ok(await a.save(claim(a, 1)));
  const stale = a.bill();
  await a.state().leaveTable(id, alice);
  assert.ok(db.read().removedParticipantIds?.[alice]);
  assert.equal(a.bill(), undefined);
  const old = { ...stale, updatedAt: '2099-12-31T23:59:59Z' };
  assert.equal((await invoke(alice, write(old))).status, 403);
  const left = await a.read();
  assert.equal(left.viewer?.role, 'unbound');
  const leaving = { ...left, removedParticipantIds: { [alice]: '2099-01-01' } };
  assert.equal((await invoke(bob, write(leaving))).status, 403);
  assert.equal((await invoke(null, write(leaving))).status, 403);
  assert.equal((await invoke(alice, write(leaving))).status, 200);
  assert.equal((await invoke(alice, fetchBody)).data.bill.retiredSeats, undefined);
  const key = 'part_fresh';
  left.participants.push({ id: key, name: 'Same name', status: 'pending', isOrganizer: false });
  assert.equal((await invoke(alice, write(left, key))).status, 200);
  await a.open();
  const fresh = a.bill().participants.find(p => p.id === key)!;
  assert.ok(fresh.membershipId);
  assert.equal(fresh.paidAmount, undefined);
  assert.equal(amount(a.bill(), key), 0);
  assert.equal((await invoke(alice, write(old))).status, 403);
  const forged = structuredClone(a.bill());
  forged.participants.find(p => p.id === key)!.membershipId = 'older-membership';
  assert.equal((await invoke(alice, write(forged, key))).status, 403);
  await h.poll();
  for (const bill of [db.read(), a.bill(), h.bill()]) {
    assert.equal(bill.participants.filter(p => p.id === key).length, 1);
    assert.ok(!bill.participants.some(p => p.id === alice));
    assert.deepEqual(bill.items[2].claimedQuantities, {});
  }
  assert.equal(db.splits.has(alice), false);
});

test('S02.4: signed-in offline intent survives reload, sign-out isolates the queue and duplicate flush is one write', async () => {
  const [h,a] = await clients();
  db.online = false;
  assert.equal(await a.report(), false);
  assert.equal(a.state().pendingWrites[id].actor, alice);
  assert.equal(db.read().participants[1].status, 'pending');
  await a.state().hydrateForUser(null);
  assert.equal(await a.state().retryBill(id), false);
  const other = device('other_account');
  await other.state().hydrateForUser(other.account);
  assert.deepEqual(other.state().pendingWrites, {});
  const reload = device(alice);
  await reload.state().hydrateForUser(alice);
  assert.equal(reload.state().pendingWrites[id].actor, alice);
  assert.equal(reload.bill().participants[1].status, 'pending_confirmation');
  db.online = true;
  const before = db.calls;
  const flush = () => reload.state().retryBill(id);
  assert.deepEqual(await Promise.all([flush(), flush()]), [true,true]);
  assert.equal(db.calls, before + 1);
  assert.equal(db.writes, 1);
  await h.poll();
  assert.deepEqual(reload.state().pendingWrites, {});
  for (const bill of [db.read(), h.bill(), reload.bill()]) assert.equal(bill.participants[1].status, 'pending_confirmation');
  assert.equal(db.splits.get(alice).status, 'unpaid');
});

test('S02.4: anonymous open slot requires proof on reload and changed liability invalidates the report', async () => {
  const base = fixture();
  const slot = 'part_slot';
  base.participants[1] = { id: slot, name: 'Guest', isOrganizer: false, status: 'pending' };
  base.items[1].assignedParticipantIds = [slot];
  db.set(base);
  const tab = device(null);
  const invitation = await tab.read();
  assert.ok(invitation.participants[1].openSeat);
  assert.ok(await tab.service.saveBillToCloud(invitation, slot, { account: null }));
  await tab.open();
  assert.equal(tab.bill().viewer?.participantId, slot);
  assert.ok(!tab.bill().participants[1].seatKeyHash);
  assert.equal((await invoke(null, fetchBody)).data.bill.viewer.role, 'unbound');
  assert.equal((await invoke(null, { ...write(tab.bill(), slot), seatKey: '0'.repeat(64) })).status, 403);
  db.online = false;
  assert.equal(await tab.state().markParticipantPendingConfirmation(id, slot, 'cash', 10.9), false);
  db.online = true;
  const next = db.read();
  next.items[1].totalPrice = next.items[1].unitPrice = 11;
  next.taxSummary.subtotal = next.taxSummary.grandTotal = 47.9;
  next.hostRevision = next.syncRevision = 5;
  db.set(next);
  const reload = device(null);
  await reload.open();
  assert.equal(reload.bill().viewer?.participantId, slot);
  assert.equal(amount(reload.bill(), slot), 11);
  assert.deepEqual(reload.state().pendingWrites, {});
  assert.ok(reload.state().syncConflicts[id]);
  assert.equal(db.read().participants[1].status, 'pending');
});

test('S02.5: parent commit and child failure, host confirmation, repair and late duplicate report', async () => {
  const [h,a,b] = await clients();
  db.failChildren = true;
  assert.equal(await a.report(), false);
  assert.equal(db.read().participants[1].status, 'pending_confirmation');
  const pending = a.bill();
  assert.ok(a.state().pendingWrites[id]);
  db.failChildren = false;
  assert.ok(await a.state().retryBill(id));
  assert.equal(db.writes, 1);
  await h.poll();
  db.failChildren = true;
  h.state().confirmParticipantPaid(id, alice);
  await h.service.waitForPendingSaves();
  assert.equal(db.read().participants[1].status, 'paid');
  assert.equal(db.splits.get(alice).status, 'unpaid');
  assert.ok(h.state().pendingWrites[id]);
  db.failChildren = false;
  assert.ok(await h.state().retryBill(id));
  assert.equal(db.splits.get(alice).status, 'paid');
  h.state().confirmParticipantPaid(id, alice);
  await h.service.waitForPendingSaves();
  assert.equal((await invoke(alice, write(pending))).status, 422);
  assert.equal(db.writes, 2);
  await Promise.all([a.poll(), b.poll()]);
  a.state().upsertBill(pending);
  assert.equal(b.bill().participants[1].paidAmount, undefined);
  for (const d of [h,a]) {
    assert.deepEqual(d.state().pendingWrites, {});
    assert.equal(d.bill().participants[1].status, 'paid');
    assert.equal(calculateBillAllocation(d.bill()).byParticipantId[alice].remainingDue, 0);
  }
});

test('S02.6: incomplete read preserves data, hard/soft delete and expiry retire work even after missed events', async () => {
  for (const mode of ['hard', 'soft', 'expired']) {
    db = backend();
    const [,a,b] = await clients();
    db.online = false;
    assert.equal(await a.report(), false);
    assert.equal(await a.poll(), 'retry');
    db.online = true;
    const originalTitle = db.row.title;
    db.row.title = JSON.stringify({ q_id: id, bill: { id } });
    assert.equal(await a.poll(), 'retry');
    assert.ok(a.state().pendingWrites[id]);
    db.row.title = originalTitle;
    const stale = a.bill();
    if (mode === 'hard') db.missing = true;
    if (mode === 'soft') db.row.deleted_at = '2026-01-01';
    if (mode === 'expired') db.set(Object.assign(db.read(), { expiresAt: '2020-01-01' }));
    for (const d of [a,b]) {
      assert.equal(await d.poll(), mode === 'expired' ? 'expired' : 'unavailable');
      d.state().upsertBill(stale);
      assert.equal(d.bill(), undefined);
      assert.deepEqual(d.state().pendingWrites, {});
      assert.equal(d.state().activeBillId, null);
      assert.equal(await d.state().retryBill(id), false);
    }
    assert.equal(await a.service.saveBillToCloud(stale, alice), false);
    assert.equal(db.writes, 0);
  }
});

test('S02.7: Android host, two web guests, reordered realtime, polling and interrupted resume', async () => {
  const [h,a,b] = await clients();
  let reads = 0;
  const paused = barrier(), entered = barrier(), changed = barrier();
  const monitor = monitorInvitation({
    read: async () => {
      const result = await a.service.readInvitation(id, alice);
      if (++reads === 1) { entered.release(); await paused.wait; }
      return result;
    },
    accept: result => {
      if (result.kind === 'live') a.state().receiveInvitation(result.bill);
      if (reads === 3) changed.release();
    },
    pending: () => a.state().pendingWrites[id], flush: () => a.state().retryBill(id),
    subscribe: notify => a.service.subscribeToBillUpdates(event => { if (event.id === id) notify(); }),
  });
  const unsubscribe = a.service.subscribeToBillUpdates(() => {});
  assert.equal(db.channels.size, 1);
  unsubscribe();
  const early = monitor.refresh();
  await entered.wait;
  const stale = { ...db.row };
  assert.ok(await b.save(claim(b, 1)));
  await monitor.refresh(true);
  paused.release();
  await early;
  assert.equal(a.bill().items[2].claimedQuantities?.[bob], 1);
  assert.ok(await h.save({ ...h.bill(), title: 'Edited' }));
  const channel = [...db.channels][0];
  for (const row of [db.row, stale, stale]) channel.event({ eventType: 'UPDATE', new: row });
  await changed.wait;
  assert.equal(a.bill().title, 'Edited');
  db.online = false;
  await monitor.refresh(true);
  assert.equal(a.bill().title, 'Edited');
  assert.ok(await h.save({ ...h.bill(), items: [], title: 'Missed event' }));
  db.online = true;
  await monitor.refresh();
  await b.poll();
  for (const d of [h,a,b]) {
    assert.equal(d.bill().title, 'Missed event');
    assert.deepEqual(d.bill().items, []);
  }
  monitor.stop();
  monitor.stop();
  assert.equal(db.channels.size, 0);
  const count = reads;
  channel.event({ eventType: 'UPDATE', new: stale });
  await monitor.refresh(true);
  assert.equal(reads, count);
});

test('S02.7: exhausted 409, transient errors, bounded retries, permission denial and sync status', async () => {
  const [,a] = await clients();
  const statuses: (string | null)[] = [];
  const off = a.service.subscribeToSyncStatus(s => statuses.push(s.lastSyncError));
  db.conflicts = 3;
  assert.equal(await a.save(claim(a, 1)), false);
  assert.equal(db.conflicts, 0);
  assert.equal(db.writes, 0);
  assert.ok(statuses.at(-1));
  assert.ok(a.state().pendingWrites[id]);
  const live = await a.read();
  const monitor = monitorInvitation({
    read: async () => ({ kind: 'live', bill: live }),
    accept: () => a.state().receiveInvitation(live),
    subscribe: () => () => {},
    pending: () => a.state().pendingWrites[id], flush: () => a.state().retryBill(id),
  });
  db.denial = 500;
  const calls = db.calls;
  for (let i = 0; i < 8; i++) await monitor.refresh();
  assert.equal(db.calls, calls + 3);
  assert.ok(statuses.every(Boolean));
  db.denial = 0;
  await monitor.refresh(true);
  assert.equal(statuses.at(-1), null);
  assert.equal(db.writes, 1);
  assert.deepEqual(a.state().pendingWrites, {});
  db.denial = 403;
  assert.equal(await a.save(claim(a, 0)), false);
  assert.ok(statuses.at(-1));
  assert.deepEqual(a.state().pendingWrites, {});
  assert.equal(await a.state().retryBill(id), false);
  assert.equal(a.bill(), undefined);
  assert.equal(db.read().items[2].claimedQuantities?.[alice], 1);
  monitor.stop();
  off();
});

test('S02.7: old acknowledgement cannot clear a newer intent or restore a retired bill', async () => {
  const [,a] = await clients();
  const pause = pauseCAS();
  const old = a.save(claim(a, 1));
  await pause.entered;
  const latest = a.save(claim(a, 0));
  pause.release();
  assert.equal(await old, false);
  assert.ok(await latest);
  assert.deepEqual(a.bill().items[2].claimedQuantities, {});
  assert.deepEqual(db.read().items[2].claimedQuantities, {});
  assert.deepEqual(a.state().pendingWrites, {});
  const delayed = pauseCAS();
  const saving = a.save(claim(a, 1));
  await delayed.entered;
  db.missing = true;
  await a.poll();
  delayed.release();
  assert.equal(await saving, false);
  assert.equal(a.bill(), undefined);
  assert.deepEqual(a.state().pendingWrites, {});
});

test('G01 / S02.4: two anonymous tabs, verified refresh, offline report and one accepted retry', async () => {
  const tabs = [new Map<string,string>(), new Map<string,string>()];
  const browser = globalThis as any;
  const switchTab = (tab: number) => {
    const data = tabs[tab];
    browser.document = {};
    browser.window = { location: { pathname: '/join/' + id, search: '' }, sessionStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    } };
  };
  const shared = fixture();
  for (const index of [1,2]) {
    const key = 'part_slot_' + index;
    shared.participants[index] = { id: key, name: 'Same name', isOrganizer: false, status: 'pending' };
    if (index === 1) shared.items[1].assignedParticipantIds = [key];
  }
  db.set(shared);
  try {
    for (const tab of [0,1]) {
      switchTab(tab);
      const client = device(null);
      const open = await client.read();
      assert.equal(open.viewer?.role, 'unbound');
      assert.ok(await client.service.saveBillToCloud(open, 'part_slot_' + (tab + 1), { account: null }));
    }
    switchTab(0);
    const a = device(null);
    await a.open();
    assert.equal(a.bill().viewer?.participantId, 'part_slot_1');
    db.online = false;
    assert.equal(await a.state().markParticipantPendingConfirmation(id, 'part_slot_1', 'cash', 10.9), false);
    db.online = true;
    switchTab(1);
    const b = device(null);
    await b.open();
    assert.deepEqual(b.state().pendingWrites, {});
    assert.equal(b.bill().viewer?.participantId, 'part_slot_2');
    switchTab(0);
    const reload = device(null);
    await reload.open();
    await reload.service.waitForPendingSaves();
    assert.equal(db.writes, 3);
    assert.deepEqual(reload.state().pendingWrites, {});
    assert.equal(reload.bill().participants[1].status, 'pending_confirmation');
    switchTab(1);
    await b.poll();
    assert.equal(b.bill().participants[1].status, 'pending');
    assert.equal(b.bill().participants[1].paidAmount, undefined);
  } finally {
    delete browser.window;
    delete browser.document;
  }
});

test('S02.5: delayed guest child write repairs a newer host confirmation before acknowledgement', async () => {
  const [h,a] = await clients();
  const arrived = barrier(), resume = barrier();
  db.beforeSplit = async () => { arrived.release(); await resume.wait; };
  const reporting = a.report();
  await arrived.wait;
  await h.poll();
  h.state().confirmParticipantPaid(id, alice);
  await h.service.waitForPendingSaves();
  assert.equal(db.splits.get(alice).status, 'paid');
  resume.release();
  assert.ok(await reporting);
  assert.equal(db.splits.get(alice).status, 'paid');
  assert.equal(a.bill().participants[1].status, 'paid');
  assert.deepEqual(a.state().pendingWrites, {});
});

test('G01 / S02.2: stale same-account host edits cannot reset a later host decision or private fields', async () => {
  const [h,a] = await clients();
  const otherHost = device(host);
  await otherHost.open();
  const forged = claim(a, 1);
  forged.title = 'Replaced';
  forged.items[1].unitPrice = 0;
  forged.items[0].assignedParticipantIds = [];
  forged.participants[2].status = 'paid';
  forged.participants[2].paidAmount = 100;
  const r = await invoke(alice, write(forged));
  assert.equal(r.status, 200);
  assert.equal(r.data.bill.participants[2].paidAmount, undefined);
  assert.equal(db.read().title, 'Lunch');
  assert.equal(db.read().participants[2].status, 'pending');
  assert.equal(db.read().items[1].unitPrice, 10.9);
  assert.deepEqual(db.read().items[0].assignedParticipantIds, [host]);
  assert.ok(await h.save({ ...h.bill(), title: 'New restaurant' }));
  assert.equal(await otherHost.save({ ...otherHost.bill(), title: 'Stale restaurant' }), false);
  assert.equal(otherHost.bill().title, 'New restaurant');
  assert.equal(db.read().title, 'New restaurant');
  assert.ok(otherHost.state().syncConflicts[id]);
  assert.deepEqual(otherHost.state().pendingWrites, {});
});

const localPhoto = 'file:///data/user/0/me.quotapay.app/cache/ImageManipulator/synthetic.jpg';
const remotePhoto = 'https://storage.invalid/storage/v1/object/public/receipt-images/host_1/bill_shared/test%20receipt.jpg?x=a%2Bb&token=a.b.c';

for (const uri of [localPhoto, 'content://media/1', 'blob:test', 'data:image/jpeg;base64,AQID',
  'ph://123', 'assets-library://asset/123', '/tmp/test.jpg', 'https://other.invalid/photo.jpg',
  remotePhoto.replace('receipt-images', 'other'), remotePhoto.replace('storage.invalid', 'storage.invalid@other.invalid')]) {
  test('receipt: canonical host write excludes ' + uri, async () => {
    const h = device(host);
    await h.open();
    h.state().updateBillMetadata(id, { receiptImageUrl: uri });
    await h.service.waitForPendingSaves();
    assert.equal(db.writes, 1);
    assert.equal(db.read().receiptImageUrl, undefined);
  });
}

test('receipt: historical Android URI is absent for guest, later remote photo arrives unchanged', async () => {
  db.set({ ...fixture(), receiptImageUrl: localPhoto });
  const guest = device(null);
  await guest.open();
  assert.equal(guest.bill().receiptImageUrl, undefined);
  assert.equal(guest.bill().items.length, 4);
  const h = device(host);
  await h.open();
  h.state().updateBillMetadata(id, { receiptImageUrl: remotePhoto });
  await h.service.waitForPendingSaves();
  assert.equal(db.read().receiptImageUrl, remotePhoto);
  await guest.poll();
  assert.equal(guest.bill().receiptImageUrl, remotePhoto);
});

const photo = { receiptImageUrl: localPhoto, receiptImageWidth: 450, receiptImageHeight: 900, receiptImageAspectRatio: 0.5 };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function drain(h: Device) {
  await tick();
  await h.service.waitForPendingSaves();
  await tick();
}
async function pausedPhoto() {
  const h = device(host);
  await h.open();
  const gate = barrier();
  let calls = 0;
  upload = async () => { calls++; await gate.wait; return {}; };
  h.state().updateBillMetadata(id, photo, '/9j/AA==');
  await drain(h);
  assert.equal(calls, 1);
  assert.equal(db.read().receiptImageUrl, undefined);
  assert.ok(files.has(h.bill().receiptImageUrl!));
  return { h, gate };
}

test('receipt: delayed success after ack, navigation and edit retains claims, totals and settlement history', async () => {
  const initial = fixture();
  initial.participants[0].previousPaidAt = '2026-01-02';
  db.set(initial);
  const { h, gate } = await pausedPhoto();
  h.state().setActiveBill(null);
  h.state().updateBillMetadata(id, { title: 'Edited' });
  await drain(h);
  const guest = device(alice);
  await guest.open();
  assert.ok(await guest.save(claim(guest, 1)));
  const before = db.read();
  gate.release();
  await drain(h);
  const after = db.read();
  assert.match(after.receiptImageUrl!, /receipt-images\/host_1\/bill_shared\/bill_/);
  assert.equal(after.receiptImageAspectRatio, 0.5);
  assert.equal(after.receiptImageWidth, 450);
  assert.equal(after.receiptImageHeight, 900);
  assert.equal(after.title, 'Edited');
  assert.deepEqual(after.items, before.items);
  assert.deepEqual(after.participants, before.participants);
  assert.deepEqual(calculateBillAllocation(after), calculateBillAllocation(before));
  assert.equal(files.size, 0);
  h.state().upsertBill(before);
  assert.equal(h.bill().receiptImageUrl, after.receiptImageUrl);
});

test('receipt: completion during CAS survives the earlier acknowledgement exactly once', async () => {
  const h = device(host);
  await h.open();
  const cas = pauseCAS();
  h.state().updateBillMetadata(id, photo, '/9j/AA==');
  await cas.entered;
  await tick();
  const url = h.state().pendingWrites[id].uploadedReceipt;
  assert.ok(url);
  cas.release();
  await drain(h);
  assert.equal(db.writes, 2);
  assert.equal(db.read().receiptImageUrl, url);
  assert.equal(h.bill().receiptImageUrl, url);
  assert.deepEqual(h.state().pendingWrites, {});
});

test('receipt: failed Storage, cooldown, restart and retry reuse one scoped key', async () => {
  const h = device(host);
  await h.open();
  const keys: string[] = [];
  upload = async key => { keys.push(key); return { error: { message: 'offline' } }; };
  h.state().updateBillMetadata(id, photo, '/9j/AA==');
  await drain(h);
  const uri = h.bill().receiptImageUrl!;
  assert.ok(files.has(uri));
  await h.state().syncFromCloud();
  await drain(h);
  assert.equal(keys.length, 1);
  upload = async key => { keys.push(key); return {}; };
  const reload = device(host);
  test.mock.method(Date, 'now', () => new Date().getTime() + 120000);
  await reload.state().hydrateForUser(host);
  await drain(reload);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.ok(db.read().receiptImageUrl);
  assert.equal(files.size, 0);
});

for (const outcome of ['match', 'different', 'unavailable', 'denied']) {
  test('receipt: insert-only retry verifies lost acknowledgement, ' + outcome, async () => {
    const { ReceiptImageUploadService } = require('../src/services/sync/ReceiptImageUploadService');
    let upsert: boolean | undefined;
    upload = async (_, options) => {
      upsert = options.upsert;
      return { error: { statusCode: outcome === 'denied' ? '403' : '409' } };
    };
    const reads = test.mock.method(globalThis, 'fetch', async () =>
      new Response(Uint8Array.of(255, 216, 255, outcome === 'different' ? 1 : 0), {
        status: outcome === 'unavailable' ? 404 : 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }));
    const result = await ReceiptImageUploadService.uploadReceiptImage({
      ownerId: host, billId: id, imageId: 'staged', base64: '/9j/AA==', current: () => true, retry: true,
    });
    assert.equal(upsert, false);
    assert.equal(reads.mock.callCount(), outcome === 'denied' ? 0 : 1);
    assert.equal(Boolean(result), outcome === 'match');
    if (outcome !== 'denied') assert.equal(reads.mock.calls[0].arguments[0],
      'https://storage.invalid/storage/v1/object/public/receipt-images/host_1/bill_shared/staged.jpg');
  });
}

test('receipt: metadata failure keeps preview and durable remote URL, restart repairs without reupload', async () => {
  const { h, gate } = await pausedPhoto();
  db.failChildren = true;
  gate.release();
  await drain(h);
  assert.ok(files.has(h.bill().receiptImageUrl!));
  const remote = h.state().pendingWrites[id].uploadedReceipt;
  assert.ok(remote);
  let repeats = 0;
  upload = async () => { repeats++; return {}; };
  db.failChildren = false;
  const reload = device(host);
  await reload.state().hydrateForUser(host);
  await drain(reload);
  assert.equal(reload.bill().receiptImageUrl, remote);
  assert.equal(repeats, 0);
  assert.equal(db.writes, 2);
});

test('receipt: signed URL stays byte-identical through host and anonymous reads', async () => {
  const h = device(host);
  await h.open();
  const url = remotePhoto.replace('/public/', '/sign/') + '&signature=' + 'x'.repeat(2100);
  h.state().updateBillMetadata(id, { receiptImageUrl: url });
  await drain(h);
  assert.equal(db.read().receiptImageUrl, url);
  assert.equal((await device(null).read()).receiptImageUrl, url);
});

test('receipt: offline creation without a session survives restart and creates before uploading', async () => {
  db.missing = true;
  sessionId = null;
  const h = device(host);
  h.local.setState({ ownerUserId: host });
  let calls = 0;
  upload = async () => { calls++; return {}; };
  test.mock.method(h.service, 'saveBillToCloud', async () => false);
  const created = h.state().createBill('Offline', 'Test', fixture().participants[0], { initialAmount: 12 });
  h.state().updateBillMetadata(created, photo, '/9j/AA==');
  await drain(h);
  assert.equal(calls, 0);
  assert.ok(h.state().pendingWrites[created].create);
  assert.ok(files.has(h.state().bills[0].receiptImageUrl!));
  const raw = disk.getPersistentItemSync(disk.getUserScopedStorageKey('quota_bills_v2', host));
  assert.ok(raw && !raw.includes('/9j/AA=='));
  sessionId = host;
  const reload = device(host);
  test.mock.method(Date, 'now', () => new Date().getTime() + 120000);
  await reload.state().hydrateForUser(host);
  await drain(reload);
  assert.equal(db.read().id, created);
  assert.equal(calls, 1);
  assert.equal(db.writes, 2);
  assert.ok(db.read().receiptImageUrl?.includes('/' + created + '/'));
  assert.deepEqual(reload.state().pendingWrites, {});
});

test('receipt: historical cache paths are preview-only and never read for automatic upload', async () => {
  const h = device(host);
  await h.open();
  h.state().updateBillMetadata(id, photo);
  await drain(h);
  const reload = device(host);
  let calls = 0;
  upload = async () => { calls++; return {}; };
  await reload.state().hydrateForUser(host);
  await drain(reload);
  assert.equal(reload.bill().receiptImageUrl, localPhoto);
  assert.equal(calls, 0);
  assert.equal(db.read().receiptImageUrl, undefined);
});

test('receipt: failed image can remount on reopen or source change, guest control uses validated URL', () => {
  const modal = readFileSync(path.resolve('src/components/scanner/ReceiptPhotoViewerModal.tsx'), 'utf8');
  assert.match(modal, /if \(visible\) setHasError\(false\);\s*}, \[visible, resolvedUrl\]\);/);
  const guest = readFileSync(path.resolve('src/screens/GuestClaimScreen.tsx'), 'utf8');
  assert.ok(guest.includes('Boolean(photoUrl)') && guest.includes('imageUrl={photoUrl}'));
});

test('receipt: a second picker result using the same cache URI wins before staging completes', async () => {
  const h = device(host);
  await h.open();
  const gate = barrier();
  let calls = 0;
  upload = async () => { calls++; await gate.wait; return {}; };
  h.state().updateBillMetadata(id, photo, '/9j/AA==');
  h.state().updateBillMetadata(id, photo, '/9j/BA==');
  await drain(h);
  assert.equal(calls, 1);
  assert.equal(files.get(h.bill().receiptImageUrl!), '/9j/BA==');
  gate.release();
  await drain(h);
  assert.ok(db.read().receiptImageUrl);
  assert.equal(files.size, 0);
});

test('receipt: base64-only native fallback saves a durable preview without inline bill data', async () => {
  const h = device(host);
  await h.open();
  sessionId = null;
  h.state().updateBillMetadata(id, { ...photo, receiptImageUrl: undefined }, '/9j/AA==');
  await drain(h);
  assert.ok(files.has(h.bill().receiptImageUrl!));
  assert.equal(db.read().receiptImageUrl, undefined);
  assert.ok(!JSON.stringify(h.bill()).includes('/9j/AA=='));
});

test('receipt: scoped file cleanup never deletes a different account copy', async () => {
  const { h, gate } = await pausedPhoto();
  const uri = h.bill().receiptImageUrl!;
  const other = uri.replace('/host_1/', '/guest_b/');
  files.set(other, 'other');
  const { discardAccountReceipts, pendingReceiptId } = require('../src/services/storage/receiptFiles');
  assert.equal(pendingReceiptId(host, id, other), undefined);
  assert.equal(pendingReceiptId(host, 'different', uri), undefined);
  await h.state().hydrateForUser(null);
  assert.ok(files.has(uri));
  discardAccountReceipts(host);
  assert.deepEqual([...files.keys()], [other]);
  gate.release();
  await drain(h);
});

for (const event of ['expired', 'account', 'logout', 'delete', 'replace', 'newer host', 'retire']) {
  test('receipt: late Storage success after ' + event, async () => {
    const { h, gate } = await pausedPhoto();
    switch (event) {
      case 'expired': sessionId = null; break;
      case 'account': h.local.setState({ ownerUserId: bob }); break;
      case 'logout': await h.state().hydrateForUser(null); break;
      case 'delete':
        test.mock.method(h.service, 'deleteBillInCloud', async () => true);
        h.state().deleteBill(id);
        break;
      case 'replace': h.state().updateBillMetadata(id, { receiptImageUrl: remotePhoto }); break;
      case 'newer host': h.state().upsertBill({ ...db.read(), syncRevision: 10, hostRevision: 10, receiptImageUrl: remotePhoto }); break;
      case 'retire': h.state().applyAuthoritativeRetirement([id]); break;
    }
    await drain(h);
    const writes = db.writes;
    gate.release();
    await drain(h);
    assert.equal(db.writes, writes);
    assert.equal(h.state().pendingWrites[id], undefined);
    if (['delete', 'logout', 'retire'].includes(event)) assert.equal(h.bill(), undefined);
    else if (['newer host', 'replace'].includes(event)) assert.equal(h.bill().receiptImageUrl, remotePhoto);
    else assert.ok(files.has(h.bill().receiptImageUrl!));
  });
}
