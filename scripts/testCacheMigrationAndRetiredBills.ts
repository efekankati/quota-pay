import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BillSession } from '../src/types/bill';

// Mock React Native / Expo / Supabase strictly offline before importing app modules
const storageListeners: Array<(e: { key: string | null }) => void> = [];
const mockSessionStore = new Map<string, string>();
const mockLocalStore = new Map<string, string>();

const originalWindow = (globalThis as any).window;
const mockWindow = {
  location: { protocol: 'https:', hostname: 'quotapay.me', href: 'https://quotapay.me/home', search: '' },
  sessionStorage: {
    get length() { return mockSessionStore.size; },
    key: (i: number) => Array.from(mockSessionStore.keys())[i] ?? null,
    getItem: (k: string) => mockSessionStore.get(k) ?? null,
    setItem: (k: string, v: string) => { mockSessionStore.set(k, v); },
    removeItem: (k: string) => { mockSessionStore.delete(k); },
    clear: () => { mockSessionStore.clear(); },
  },
  localStorage: {
    get length() { return mockLocalStore.size; },
    key: (i: number) => Array.from(mockLocalStore.keys())[i] ?? null,
    getItem: (k: string) => mockLocalStore.get(k) ?? null,
    setItem: (k: string, v: string) => { mockLocalStore.set(k, v); },
    removeItem: (k: string) => { mockLocalStore.delete(k); },
    clear: () => { mockLocalStore.clear(); },
  },
  addEventListener: (type: string, cb: (e: { key: string | null }) => void) => {
    if (type === 'storage') storageListeners.push(cb);
  },
  removeEventListener: () => {},
};
(globalThis as any).window = mockWindow;
(globalThis as any).document = { cookie: '' };

let mockSupabase: any = null;
const originalLoad = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name.endsWith('/supabaseClient')) return { getSupabaseClient: () => mockSupabase };
  if (name === 'react-native') {
    return {
      Platform: { OS: 'android', select: (obj: any) => obj?.android ?? obj?.default },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeModules: {},
    };
  }
  if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return originalLoad.call(this, name, ...args);
};

const diskDir = mkdtempSync(path.join(tmpdir(), 'quota-phase46-'));
const persistent = require('../src/services/storage/persistentStorage') as typeof import('../src/services/storage/persistentStorage');
const nodeFs = require('node:fs');
persistent.configureNodeTestStorageDir(diskDir, nodeFs, path);

const {
  isAuthoritativeRetirementError,
  isMissingRetirementRpcError,
  parseRetiredBillCheckResponse,
  RETIREMENT_CAPABILITY_ID,
} = require('../src/services/sync/retiredBillContract') as typeof import('../src/services/sync/retiredBillContract');
const {
  CACHE_MIGRATION_BASE_KEY,
  cleanupRetiredManualDraft,
  getCacheMigrationStorageKey,
  loadCacheMigrationState,
  markCacheMigrationCompleted,
  markCacheMigrationInProgress,
  recordDeferredRetirementId,
  saveCacheMigrationState,
} = require('../src/services/storage/cacheMigration') as typeof import('../src/services/storage/cacheMigration');
const {
  clearManualBillDraft,
  loadManualBillDraft,
  saveManualBillDraft,
} = require('../src/services/storage/manualBillDraft') as typeof import('../src/services/storage/manualBillDraft');
const { clearGuestBillStorage, guestSession } = require('../src/services/storage/guestSession') as typeof import('../src/services/storage/guestSession');
const { DeepLinkService } = require('../src/services/deepLink/DeepLinkService') as typeof import('../src/services/deepLink/DeepLinkService');
const { resolveViewer, invitationRoute } = require('../src/services/sync/billViewer') as typeof import('../src/services/sync/billViewer');
const { BillSyncServiceImpl } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const { useBillStore } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');
const { useAuthStore } = require('../src/store/useAuthStore') as typeof import('../src/store/useAuthStore');
const { useLanguageStore } = require('../src/store/useLanguageStore') as typeof import('../src/store/useLanguageStore');
const { useThemeStore } = require('../src/store/useThemeStore') as typeof import('../src/store/useThemeStore');
const { useNotificationStore } = require('../src/store/useNotificationStore') as typeof import('../src/store/useNotificationStore');

const A = 'owner_A';
const B = 'owner_B';
const GEN = 'phase45_reset_v1';

function setAccount(uid: string | null) {
  useAuthStore.setState({
    user: uid ? ({ id: uid, email: `${uid}@test.invalid`, fullName: uid } as any) : null,
    isAuthenticated: Boolean(uid),
  });
  persistent.setActiveStorageUserId(uid);
  useBillStore.setState({ ownerUserId: uid });
}

function makeBill(id: string, organizerId = A, overrides: Partial<BillSession> = {}): BillSession {
  return {
    id,
    title: `Bill ${id}`,
    restaurantName: `Venue ${id}`,
    createdAt: '2026-12-01T12:00:00.000Z',
    currency: 'EUR',
    organizerId,
    status: 'collecting',
    splitMode: 'even',
    isManual: true,
    manualTotalAmount: 30,
    participants: [
      { id: organizerId, name: 'Owner', isOrganizer: true, status: 'paid', paidAmount: 15, paidCurrency: 'EUR' },
      { id: 'part_g1', name: 'Guest', isOrganizer: false, status: 'pending' },
    ],
    items: [],
    taxSummary: {
      subtotal: 30,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0,
      grandTotal: 30,
    },
    ...overrides,
  };
}

function seedAccountBills(
  uid: string,
  state: Partial<{
    bills: BillSession[];
    activeBillId: string | null;
    pendingWrites: Record<string, any>;
    pendingUpsertIds: string[];
    pendingDeleteIds: string[];
    deletedBillIds: Record<string, number>;
    retiredBillIds: Record<string, number>;
    groups: any[];
    deletedGroupIds: Record<string, number>;
  }>
) {
  const key = persistent.getUserScopedStorageKey('quota_bills_v2', uid);
  persistent.setPersistentItemSync(
    key,
    JSON.stringify({
      version: 2,
      state: {
        ownerUserId: uid,
        bills: state.bills || [],
        activeBillId: state.activeBillId ?? null,
        pendingWrites: state.pendingWrites || {},
        pendingUpsertIds: state.pendingUpsertIds || [],
        pendingDeleteIds: state.pendingDeleteIds || [],
        deletedBillIds: state.deletedBillIds || {},
        retiredBillIds: state.retiredBillIds || {},
        groups: state.groups || [],
        deletedGroupIds: state.deletedGroupIds || {},
        pendingGroupSync: false,
      },
    })
  );
}

interface MockCloudConfig {
  sessionUserId?: string | null;
  sessionError?: any;
  retiredIds?: Set<string>;
  rpcError?: any;
  rpcData?: any;
  cloudRows?: Array<{ title: string; created_at: string; deleted_at: string | null; organizer_id?: string; id?: string }>;
  selectError?: any;
  insertError?: any;
  updateError?: any;
  fnResponse?: (body: any) => Promise<{ data: any; error: any }>;
  onRpc?: (ids: string[]) => Promise<void> | void;
  onInsert?: (row: any) => void;
  onUpdate?: (patch: any) => void;
  onFetch?: () => Promise<void> | void;
}

function makeSupabase(cfg: MockCloudConfig = {}) {
  const uid = cfg.sessionUserId === undefined ? A : cfg.sessionUserId;
  return {
    auth: {
      getSession: async () =>
        cfg.sessionError
          ? { data: { session: null }, error: cfg.sessionError }
          : {
              data: {
                session: uid ? { user: { id: uid, email: `${uid}@test.invalid` } } : null,
              },
              error: null,
            },
    },
    rpc: async (name: string, args: any) => {
      if (name !== 'check_retired_bills') return { data: null, error: { code: 'PGRST202', message: 'not found' } };
      await cfg.onRpc?.(args?.p_sync_ids || []);
      if (cfg.rpcError) return { data: null, error: cfg.rpcError };
      if (cfg.rpcData !== undefined) return { data: cfg.rpcData, error: null };
      const requested: string[] = args?.p_sync_ids || [];
      const retired = cfg.retiredIds ? requested.filter((id) => cfg.retiredIds!.has(id)) : [];
      return {
        data: { capability: RETIREMENT_CAPABILITY_ID, generation: GEN, retired_ids: retired },
        error: null,
      };
    },
    functions: {
      invoke: async (_fn: string, { body }: any) => {
        if (cfg.fnResponse) return cfg.fnResponse(body);
        return { data: { bill: null, unavailable: true }, error: null };
      },
    },
    from: (_table: string) => {
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: any;
      const filters: Array<[string, any]> = [];
      const q: any = {
        select: () => q,
        eq: (k: string, v: any) => { filters.push([k, v]); return q; },
        in: () => q,
        is: () => q,
        order: () => q,
        range: async () => {
          await cfg.onFetch?.();
          if (cfg.selectError) return { data: null, error: cfg.selectError };
          return { data: cfg.cloudRows || [], error: null };
        },
        limit: () => q,
        insert: (row: any) => { op = 'insert'; payload = row; return q; },
        update: (patch: any) => { op = 'update'; payload = patch; return q; },
        delete: () => { op = 'delete'; return q; },
        upsert: async () => ({ error: null }),
        then: async (resolve: any, reject: any) => {
          try {
            if (op === 'select') {
              if (cfg.selectError) return resolve({ data: null, error: cfg.selectError });
              const syncFilter = filters.find(([k]) => k === 'sync_id')?.[1];
              const rows = (cfg.cloudRows || []).filter((r) => {
                if (!syncFilter) return true;
                try { return JSON.parse(r.title)?.q_id === syncFilter; } catch { return false; }
              });
              return resolve({ data: rows, error: null });
            }
            if (op === 'insert') {
              cfg.onInsert?.(payload);
              if (cfg.insertError) return resolve({ data: null, error: cfg.insertError });
              return resolve({ data: [{ id: 'phys_new_1' }], error: null });
            }
            if (op === 'update') {
              cfg.onUpdate?.(payload);
              if (cfg.updateError) return resolve({ data: null, error: cfg.updateError });
              return resolve({ data: [{ id: 'phys_upd_1' }], error: null });
            }
            return resolve({ data: [], error: null });
          } catch (e) {
            return reject(e);
          }
        },
      };
      return q;
    },
  };
}

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

test.beforeEach(() => {
  mockSupabase = null;
  mockSessionStore.clear();
  mockLocalStore.clear();
  useBillStore.getState().resetStore();
  persistent.clearMemoryStorageCacheForTests();
  persistent.removePersistentItemSync(persistent.getUserScopedStorageKey('quota_bills_v2', A));
  persistent.removePersistentItemSync(persistent.getUserScopedStorageKey('quota_bills_v2', B));
  persistent.removePersistentItemSync(getCacheMigrationStorageKey(A));
  persistent.removePersistentItemSync(getCacheMigrationStorageKey(B));
  clearManualBillDraft(A);
  clearManualBillDraft(B);
  setAccount(A);
});

test.after(() => {
  (Module as any)._load = originalLoad;
  (globalThis as any).window = originalWindow;
  try { rmSync(diskDir, { recursive: true, force: true }); } catch {}
});

test('1-4: fresh install, historical cached bills, duplicate records, and legitimate new offline bill', async () => {
  // 1. Fresh install
  mockSupabase = makeSupabase({ retiredIds: new Set() });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(useBillStore.getState().bills, []);
  assert.equal(loadCacheMigrationState(A).status, 'completed');
  assert.equal(loadCacheMigrationState(A).generation, GEN);

  // 2-4. Existing install with historical + duplicate + legitimate offline bill
  const old1 = makeBill('bill_old_1');
  const old1Dup = makeBill('bill_old_1');
  const fresh = makeBill('bill_fresh_new');
  seedAccountBills(A, {
    bills: [old1, old1Dup, fresh],
    pendingWrites: { bill_old_1: { create: true, revision: 1 }, bill_fresh_new: { create: true, revision: 1 } },
    pendingUpsertIds: ['bill_old_1', 'bill_fresh_new'],
  });
  const insertedIds: string[] = [];
  mockSupabase = makeSupabase({
    retiredIds: new Set(['bill_old_1']),
    onInsert: (row) => insertedIds.push(JSON.parse(row.title).q_id),
  });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_fresh_new']);
  assert.ok(insertedIds.includes('bill_fresh_new'));
  assert.equal(insertedIds.includes('bill_old_1'), false);
});

test('5-12: authoritative QP045 vs non-retirement errors (DB fail, network, auth, empty, partial, RLS, CAS)', () => {
  assert.equal(isAuthoritativeRetirementError({ code: 'QP045' }), true);
  assert.equal(isAuthoritativeRetirementError({ error: { code: 'QP045' } }), true);
  assert.equal(isAuthoritativeRetirementError({ code: '42501', message: 'RLS denied' }), false);
  assert.equal(isAuthoritativeRetirementError({ code: 'PGRST301', message: 'JWT expired' }), false);
  assert.equal(isAuthoritativeRetirementError({ code: '23514', message: 'check failed' }), false);
  assert.equal(isAuthoritativeRetirementError({ status: 404, message: 'Not Found' }), false);
  assert.equal(isAuthoritativeRetirementError({ status: 409, message: 'CAS conflict' }), false);
  assert.equal(isAuthoritativeRetirementError(new Error('Network request failed')), false);
  assert.equal(isAuthoritativeRetirementError(null), false);
  assert.equal(isMissingRetirementRpcError({ code: 'PGRST202' }), true);
  assert.equal(isMissingRetirementRpcError({ code: '42883' }), true);
  assert.equal(isMissingRetirementRpcError({ code: '500', message: 'boom' }), false);
});

test('5, 6-12: runtime sync handles QP045 on create/update and preserves bills on all non-retirement failures', async () => {
  // 5a. QP045 on insert AFTER 07 activation triggers onRetired and removes bill cleanly
  let retiredId = '';
  let deferredId = '';
  let rejectedStatus = 0;
  mockSupabase = makeSupabase({ insertError: { code: 'QP045', message: 'Retired test bill' } });
  const svc = new BillSyncServiceImpl(() => mockSupabase);
  const ok = await svc.saveBillToCloud(makeBill('bill_old_qp'), undefined, {
    create: true,
    onRetired: (id) => { retiredId = id; },
    onRetirementDeferred: (id) => { deferredId = id; },
    onRejected: (s) => { rejectedStatus = s; },
  });
  assert.equal(ok, false);
  assert.equal(retiredId, 'bill_old_qp');
  assert.equal(deferredId, '');
  assert.equal(rejectedStatus, 404);

  // 5b. QP045 on update AFTER 07 activation triggers onRetired
  retiredId = '';
  deferredId = '';
  mockSupabase = makeSupabase({
    cloudRows: [{ id: 'p1', organizer_id: A, deleted_at: null, created_at: '2026-01-01', title: JSON.stringify({ q_id: 'bill_old_upd', bill: makeBill('bill_old_upd', A, { syncRevision: 1 }) }) }],
    updateError: { code: 'QP045', message: 'Retired test bill' },
  });
  await svc.saveBillToCloud(makeBill('bill_old_upd', A, { syncRevision: 1, title: 'Edited' }), undefined, {
    create: false,
    onRetired: (id) => { retiredId = id; },
    onRetirementDeferred: (id) => { deferredId = id; },
  });
  assert.equal(retiredId, 'bill_old_upd');
  assert.equal(deferredId, '');

  // 5c. QP045 BEFORE 07 activation (phase45_inactive) MUST defer non-destructively (never call onRetired or onRejected(404))
  retiredId = '';
  deferredId = '';
  rejectedStatus = 0;
  mockSupabase = makeSupabase({
    insertError: { code: 'QP045', message: 'Retired test bill' },
    rpcData: { capability: 'phase45_inactive', active: false, generation: GEN, retired_ids: [] },
  });
  await svc.saveBillToCloud(makeBill('bill_pre07_qp'), undefined, {
    create: true,
    onRetired: (id) => { retiredId = id; },
    onRetirementDeferred: (id) => { deferredId = id; },
    onRejected: (s) => { rejectedStatus = s; },
  });
  assert.equal(retiredId, '', 'QP045 before 07 must NOT trigger irreversible retirement');
  assert.equal(rejectedStatus, 0, 'QP045 before 07 must NOT trigger 404 removal');
  assert.equal(deferredId, 'bill_pre07_qp');

  // 6, 7, 8, 9, 10, 11, 12: none may delete local bill or mark migration completed
  const keepBill = makeBill('bill_keep_safe');
  for (const cfg of [
    { rpcError: { code: '500', message: 'internal error' } }, // 6. generic DB
    { rpcError: new Error('network timeout') }, // 7. network failure
    { sessionError: { message: 'JWT expired' } }, // 8. auth expiry
    { rpcError: { code: '42501', message: 'RLS' } }, // 11. RLS
    { rpcError: { code: '409', message: 'CAS conflict' } }, // 12. CAS
    { rpcData: { capability: 'wrong', generation: GEN, retired_ids: ['bill_keep_safe'] } }, // 39. invalid capability
  ]) {
    persistent.removePersistentItemSync(getCacheMigrationStorageKey(A));
    seedAccountBills(A, { bills: [keepBill] });
    mockSupabase = makeSupabase(cfg);
    await useBillStore.getState().hydrateForUser(A);
    assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_keep_safe'), true);
    assert.equal(loadCacheMigrationState(A).status, 'idle');
  }

  // 9 & 10. Empty and partial cloud snapshots never purge local bills
  seedAccountBills(A, { bills: [keepBill, makeBill('bill_other_local')] });
  mockSupabase = makeSupabase({ retiredIds: new Set(), cloudRows: [] });
  await useBillStore.getState().hydrateForUser(A);
  assert.equal(useBillStore.getState().bills.length, 2);

  mockSupabase = makeSupabase({
    retiredIds: new Set(),
    cloudRows: [{ created_at: '2026-12-01', deleted_at: null, title: JSON.stringify({ q_id: 'bill_keep_safe', bill: keepBill }) }],
  });
  await useBillStore.getState().syncFromCloud();
  assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_other_local'), true);
});

test('13-16, 38: pending upload, pending delete, mixed pending ops, activeBillId clearing & retry loop stop', async () => {
  const retiredUp = makeBill('bill_ret_up');
  const retiredDel = makeBill('bill_ret_del');
  const retiredStaleUpd = makeBill('bill_ret_upd');
  const validUp = makeBill('bill_valid_up');
  seedAccountBills(A, {
    bills: [retiredUp, retiredStaleUpd, validUp],
    activeBillId: 'bill_ret_up',
    pendingWrites: {
      bill_ret_up: { create: true, revision: 1 },
      bill_ret_upd: { create: false, revision: 2 },
      bill_valid_up: { create: true, revision: 1 },
    },
    pendingUpsertIds: ['bill_ret_up', 'bill_ret_upd', 'bill_valid_up'],
    pendingDeleteIds: ['bill_ret_del'],
  });
  const inserted: string[] = [];
  mockSupabase = makeSupabase({
    retiredIds: new Set(['bill_ret_up', 'bill_ret_del', 'bill_ret_upd']),
    onInsert: (row) => inserted.push(JSON.parse(row.title).q_id),
  });
  await useBillStore.getState().hydrateForUser(A);
  const st = useBillStore.getState();
  assert.deepEqual(st.bills.map((b) => b.id), ['bill_valid_up']);
  assert.equal(st.activeBillId, null, 'retired activeBillId must become null, never bills[0]');
  assert.deepEqual(st.pendingDeleteIds, []);
  assert.deepEqual(st.pendingUpsertIds, []);
  assert.deepEqual(inserted, ['bill_valid_up']);
  assert.ok(st.retiredBillIds['bill_ret_up']);
  assert.ok(st.retiredBillIds['bill_ret_del']);
  assert.ok(st.retiredBillIds['bill_ret_upd']);
  // 38. Subsequent retry for retired pending update is a no-op
  assert.equal(await st.retryBill('bill_ret_upd'), false);
});

test('17-21: guest pending report, retired/valid/stale invitations, refresh after reset (no organizer leak)', async () => {
  const retiredId = 'bill_guest_ret';
  const liveId = 'bill_guest_live';
  guestSession.set(`quota_guest_seat_${retiredId}`, 'part_g1');
  guestSession.set(`quota_seat_${retiredId}_part_g1`, 'a'.repeat(64));
  guestSession.set(`quota_guest_report_${retiredId}`, JSON.stringify({ actor: 'part_g1', amount: 15 }));
  guestSession.set(`quota_tab_guest_${retiredId}`, JSON.stringify({ participantId: 'part_g1', screen: 'summary' }));
  // Unrelated live guest keys MUST survive
  guestSession.set(`quota_guest_seat_${liveId}`, 'part_g2');
  guestSession.set(`quota_seat_${liveId}_part_g2`, 'b'.repeat(64));

  useBillStore.setState({ bills: [makeBill(retiredId, B)] });
  useBillStore.getState().retireInvitation(retiredId);
  assert.equal(guestSession.get(`quota_guest_seat_${retiredId}`), null);
  assert.equal(guestSession.get(`quota_seat_${retiredId}_part_g1`), null);
  assert.equal(guestSession.get(`quota_guest_report_${retiredId}`), null);
  assert.equal(DeepLinkService.getGuestTabSession(retiredId).participantId, null);
  assert.equal(guestSession.get(`quota_guest_seat_${liveId}`), 'part_g2');

  // 19. Valid guest invitation resolves cleanly
  const liveBill = makeBill(liveId, B, { viewer: { role: 'guest', account: A, participantId: 'part_g1' } });
  const scope = { id: liveId, account: A, sequence: 1 };
  const validViewer = resolveViewer(liveBill, scope, scope);
  assert.equal(validViewer.role, 'guest');
  assert.equal(invitationRoute(validViewer, liveBill), 'guest_claim');

  // 20-21. Stale/missing/retired guest refresh never exposes organizer share
  const missingViewer = resolveViewer(null, scope, scope);
  assert.equal(missingViewer.role, 'unavailable');
  const expiredBill = makeBill(liveId, B, { expiresAt: '2020-01-01T00:00:00.000Z' } as any);
  assert.equal(resolveViewer(expiredBill, scope, scope).role, 'expired');
  // Clear guest bill helper directly verifies no global wipe
  clearGuestBillStorage('bill_nonexistent');
  assert.equal(guestSession.get(`quota_seat_${liveId}_part_g2`), 'b'.repeat(64));
});

test('22-23, 35, 39, 40: offline launch, delayed reconnect, old backend missing RPC, missed maintenance window', async () => {
  const oldBill = makeBill('bill_old_offline');
  seedAccountBills(A, { bills: [oldBill] });

  // 22. Offline launch before reset preserves local bills & leaves migration idle
  mockSupabase = makeSupabase({ rpcError: new Error('offline') });
  await useBillStore.getState().hydrateForUser(A);
  assert.equal(useBillStore.getState().bills.length, 1);
  assert.equal(loadCacheMigrationState(A).status, 'idle');

  // 35. New client connected to old backend (PGRST202 missing RPC) keeps cleanup inactive
  mockSupabase = makeSupabase({ rpcError: { code: 'PGRST202', message: 'Could not find the function public.check_retired_bills' } });
  await useBillStore.getState().syncFromCloud();
  assert.equal(useBillStore.getState().bills.length, 1);
  assert.equal(loadCacheMigrationState(A).status, 'idle');

  // 23 & 40. Device reconnects later after maintenance window -> prunes confirmed retired ID
  mockSupabase = makeSupabase({ retiredIds: new Set(['bill_old_offline']) });
  await useBillStore.getState().syncFromCloud();
  assert.equal(useBillStore.getState().bills.length, 0);
  assert.equal(loadCacheMigrationState(A).status, 'completed');
  assert.deepEqual(loadCacheMigrationState(A).retiredBillIds, ['bill_old_offline']);
});

test('24-26: account switch and logout during migration abort cleanly without cross-account leakage', async () => {
  seedAccountBills(A, { bills: [makeBill('bill_a_old')] });
  seedAccountBills(B, { bills: [makeBill('bill_b_keep', B)] });
  const gate = deferred();
  mockSupabase = makeSupabase({
    sessionUserId: A,
    retiredIds: new Set(['bill_a_old']),
    onRpc: async () => { await gate.promise; },
  });
  const hydrationA = useBillStore.getState().hydrateForUser(A);
  // 24. Switch to account B mid-flight (auth switches user; hydrateForUser switches store namespace)
  useAuthStore.setState({
    user: { id: B, email: `${B}@test.invalid`, fullName: B } as any,
    isAuthenticated: true,
  });
  mockSupabase = makeSupabase({ sessionUserId: B, retiredIds: new Set() });
  await useBillStore.getState().hydrateForUser(B);
  gate.resolve();
  await hydrationA;
  // 24b. Verify retired A bill is NOT leaked into B, and A's delayed RPC cannot pollute B
  assert.equal(useBillStore.getState().ownerUserId, B);
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_b_keep']);
  assert.equal(loadCacheMigrationState(B).retiredBillIds.length, 0);

  // 25. Logout during migration
  const gate2 = deferred();
  mockSupabase = makeSupabase({
    sessionUserId: B,
    retiredIds: new Set(['bill_b_keep']),
    onRpc: async () => { await gate2.promise; },
  });
  const syncB = useBillStore.getState().syncFromCloud();
  useBillStore.getState().resetStore();
  setAccount(null);
  gate2.resolve();
  await syncB;
  assert.equal(useBillStore.getState().ownerUserId, null);
  assert.deepEqual(useBillStore.getState().bills, []);
});

test('27: multiple browser tabs converge via storage retirement state without resurrection', () => {
  useBillStore.setState({ ownerUserId: A, bills: [makeBill('bill_tab_ret'), makeBill('bill_tab_keep')] });
  markCacheMigrationCompleted(A, GEN, ['bill_tab_ret']);
  const migrationKey = getCacheMigrationStorageKey(A);
  for (const listener of storageListeners) {
    listener({ key: migrationKey });
  }
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_tab_keep']);
  assert.ok(useBillStore.getState().retiredBillIds['bill_tab_ret']);
});

test('28-30: interrupted migration before/after persistence and repeated execution idempotency', async () => {
  // 28. Corrupt/unverified storage save does not mark completed
  assert.equal(saveCacheMigrationState(A, {
    version: 1, ownerUserId: B, generation: GEN, status: 'completed',
    retiredBillIds: [], lastCheckedAt: Date.now(), completedAt: Date.now(),
  }), false);

  // 29. Partial persistence (in_progress written before crash) completes cleanly on retry
  markCacheMigrationInProgress(A, GEN, ['bill_partial_ret']);
  seedAccountBills(A, { bills: [makeBill('bill_partial_ret'), makeBill('bill_keep_after')] });
  mockSupabase = makeSupabase({ retiredIds: new Set(['bill_partial_ret']) });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_keep_after']);
  assert.equal(loadCacheMigrationState(A).status, 'completed');

  // 30. Repeated migration execution causes zero additional loss
  await useBillStore.getState().syncFromCloud();
  await useBillStore.getState().syncFromCloud();
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_keep_after']);
});

test('31-34: preserves unrelated drafts, null-ID drafts, saved groups, auth, language, theme & notification preferences', async () => {
  const retiredSet = new Set(['bill_ret_draft']);
  // 31. Unrelated manual draft preserved
  saveManualBillDraft({
    billId: 'bill_other_valid', title: 'Valid Draft', currency: 'EUR', splitMode: 'even',
    manualAmountInput: '50', items: [], copertoEnabled: false, copertoPerPersonInput: '',
    tipPercentage: 0, participants: [], includedParticipantIds: [],
  }, A);
  assert.equal(cleanupRetiredManualDraft(A, retiredSet), false);
  assert.equal(loadManualBillDraft('bill_other_valid', A)?.title, 'Valid Draft');

  // 32. Null-ID manual draft preserved
  saveManualBillDraft({
    billId: null, title: 'Brand New Draft', currency: 'EUR', splitMode: 'even',
    manualAmountInput: '25', items: [], copertoEnabled: false, copertoPerPersonInput: '',
    tipPercentage: 0, participants: [], includedParticipantIds: [],
  }, A);
  assert.equal(cleanupRetiredManualDraft(A, retiredSet), false);
  assert.equal(loadManualBillDraft(null, A)?.title, 'Brand New Draft');

  // Retired draft IS cleared
  saveManualBillDraft({
    billId: 'bill_ret_draft', title: 'Old Draft', currency: 'EUR', splitMode: 'even',
    manualAmountInput: '10', items: [], copertoEnabled: false, copertoPerPersonInput: '',
    tipPercentage: 0, participants: [], includedParticipantIds: [],
  }, A);
  assert.equal(cleanupRetiredManualDraft(A, retiredSet), true);
  assert.equal(loadManualBillDraft(undefined, A), null);

  // 33-34. Groups, group tombstones, auth token, language, theme & notification state untouched
  persistent.setPersistentItemSync('quota_auth_v3_storage', '{"token":"keep"}');
  useLanguageStore.getState().setLanguage('it');
  const themeBefore = useThemeStore.getState().mode;
  useNotificationStore.setState({ ownerUserId: A, readIds: ['n1'] });
  seedAccountBills(A, {
    bills: [makeBill('bill_ret_grp')],
    groups: [{ id: 'grp_1', name: 'Rome Trip', createdAt: '2026-12-01' }],
    deletedGroupIds: { grp_old: 12345 },
  });
  mockSupabase = makeSupabase({ retiredIds: new Set(['bill_ret_grp']) });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(useBillStore.getState().groups.map((g) => g.id), ['grp_1']);
  assert.equal(useBillStore.getState().deletedGroupIds['grp_old'], 12345);
  assert.equal(persistent.getPersistentItemSync('quota_auth_v3_storage'), '{"token":"keep"}');
  assert.equal(useLanguageStore.getState().language, 'it');
  assert.equal(useThemeStore.getState().mode, themeBefore);
  assert.deepEqual(useNotificationStore.getState().readIds, ['n1']);
});

test('36-37: legitimate new bill on migrated backend & stale in-flight operation cannot resurrect retired bill', async () => {
  const retired = makeBill('bill_ret_race');
  seedAccountBills(A, { bills: [retired] });
  mockSupabase = makeSupabase({ retiredIds: new Set(['bill_ret_race']) });
  await useBillStore.getState().hydrateForUser(A);
  assert.equal(useBillStore.getState().bills.length, 0);

  // 37. Stale cloud/realtime upsert arriving after retirement is ignored
  useBillStore.getState().upsertBill(retired);
  assert.equal(useBillStore.getState().bills.length, 0);
  const rejoined = await useBillStore.getState().rejoinBill('bill_ret_race', { verifiedBill: retired });
  assert.equal(rejoined, null);

  // 36. Legitimate new bill creates and persists cleanly
  const newId = useBillStore.getState().createBill(
    'Post-Reset Lunch',
    'Osteria Nuova',
    { id: A, name: 'Owner', isOrganizer: true, status: 'paid' },
    { initialAmount: 40, initialParticipants: ['Alice'], currency: 'EUR' }
  );
  assert.ok(useBillStore.getState().bills.some((b) => b.id === newId));
  void CACHE_MIGRATION_BASE_KEY;
});

test('parseRetiredBillCheckResponse rejects malformed/spoofed payloads and intersects strictly with requested IDs', () => {
  const parsed = parseRetiredBillCheckResponse(
    { capability: RETIREMENT_CAPABILITY_ID, active: true, generation: GEN, retired_ids: ['bill_a', 'bill_spoofed'] },
    ['bill_a', 'bill_b']
  );
  assert.deepEqual(parsed, { capabilityAvailable: true, generation: GEN, retiredIds: ['bill_a'] });
  assert.deepEqual(
    parseRetiredBillCheckResponse(
      { capability: 'phase45_inactive', active: false, generation: GEN, retired_ids: ['bill_a'] },
      ['bill_a']
    ),
    { capabilityAvailable: false, reason: 'cleanup_not_activated' }
  );
  assert.deepEqual(
    parseRetiredBillCheckResponse(
      { capability: RETIREMENT_CAPABILITY_ID, active: false, generation: GEN, retired_ids: ['bill_a'] },
      ['bill_a']
    ),
    { capabilityAvailable: false, reason: 'cleanup_not_activated' }
  );
  assert.equal(parseRetiredBillCheckResponse(null, ['bill_a']).capabilityAvailable, false);
  assert.equal(parseRetiredBillCheckResponse({ capability: 'old', generation: GEN, retired_ids: [] }, []).capabilityAvailable, false);
  assert.equal(parseRetiredBillCheckResponse({ capability: RETIREMENT_CAPABILITY_ID, generation: '', retired_ids: [] }, []).capabilityAvailable, false);
  assert.equal(parseRetiredBillCheckResponse({ capability: RETIREMENT_CAPABILITY_ID, generation: GEN, retired_ids: ['bad id!'] }, ['bill_a']).capabilityAvailable, false);
});

test('server-controlled inactive gate, >200 candidate batching, partial batch failure & delayed post-logout sync', async () => {
  // 1. Server gate inactive -> local cache untouched & migration stays idle
  seedAccountBills(A, { bills: [makeBill('bill_gate_keep')] });
  mockSupabase = makeSupabase({
    rpcData: { capability: 'phase45_inactive', active: false, generation: GEN, retired_ids: [] },
  });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(useBillStore.getState().bills.map((b) => b.id), ['bill_gate_keep']);
  assert.equal(loadCacheMigrationState(A).status, 'idle');

  // 2. >200 candidate identifiers chunk into batches of 200 and retire only exact matches
  const manyBills = Array.from({ length: 450 }, (_, i) => makeBill(`bill_many_${String(i).padStart(4, '0')}`));
  const batchSizes: number[] = [];
  seedAccountBills(A, { bills: manyBills });
  mockSupabase = makeSupabase({
    retiredIds: new Set(['bill_many_0005', 'bill_many_0205', 'bill_many_0449']),
    onRpc: (ids) => { batchSizes.push(ids.length); },
  });
  await useBillStore.getState().hydrateForUser(A);
  assert.deepEqual(batchSizes, [200, 200, 50]);
  assert.equal(useBillStore.getState().bills.length, 447);
  assert.equal(loadCacheMigrationState(A).status, 'completed');
  assert.deepEqual(loadCacheMigrationState(A).retiredBillIds, ['bill_many_0005', 'bill_many_0205', 'bill_many_0449']);

  // 3. Partial batch failure (batch 1 succeeds, batch 2 fails) fails closed without deleting anything or marking completed
  persistent.removePersistentItemSync(getCacheMigrationStorageKey(A));
  seedAccountBills(A, { bills: manyBills });
  let callIndex = 0;
  mockSupabase = {
    ...makeSupabase({ retiredIds: new Set(['bill_many_0005', 'bill_many_0205']) }),
    rpc: async (_name: string, args: any) => {
      callIndex++;
      if (callIndex === 2) {
        return { data: null, error: { code: '500', message: 'simulated batch failure' } };
      }
      const reqIds: string[] = args?.p_sync_ids || [];
      return {
        data: {
          capability: RETIREMENT_CAPABILITY_ID,
          active: true,
          generation: GEN,
          retired_ids: reqIds.filter((id) => id === 'bill_many_0005' || id === 'bill_many_0205'),
        },
        error: null,
      };
    },
  };
  await useBillStore.getState().hydrateForUser(A);
  assert.equal(useBillStore.getState().bills.length, 450);
  assert.equal(loadCacheMigrationState(A).status, 'idle');

  // 4. Retry succeeds cleanly
  mockSupabase = makeSupabase({ retiredIds: new Set(['bill_many_0005', 'bill_many_0205']) });
  await useBillStore.getState().syncFromCloud();
  assert.equal(useBillStore.getState().bills.length, 448);
  assert.equal(loadCacheMigrationState(A).status, 'completed');

  // 5. Delayed applyAuthoritativeRetirement / storage event after logout is a no-op
  // Simulate auth clearing user BEFORE bill store finishes resetting ownerUserId
  useBillStore.setState({ ownerUserId: A, bills: [makeBill('bill_after_logout')] });
  useAuthStore.setState({ user: null, isAuthenticated: false });
  assert.equal(useBillStore.getState().applyAuthoritativeRetirement(['bill_after_logout']), false);
  assert.equal(useBillStore.getState().bills.length, 1);
  for (const listener of storageListeners) {
    listener({ key: getCacheMigrationStorageKey(A) });
  }
  assert.equal(useBillStore.getState().bills.length, 1);
});

test('pre-07 QP045 preserves local bill/draft with zero infinite retry loop, then post-07 retires cleanly while keeping legit unsent bills', async () => {
  // 1. Seed a historical bill (with matching manual draft) and a legitimate unsent offline bill
  const userMeBill = makeBill('bill_hist_user_me', A, { title: 'Historical user_me bill' });
  const legitUnsent = makeBill('bill_unsent_legit', A, { title: 'Offline Restaurant Dinner' });
  saveManualBillDraft({
    billId: 'bill_hist_user_me', title: 'Hist Draft', currency: 'EUR', splitMode: 'even',
    manualAmountInput: '30', items: [], copertoEnabled: false, copertoPerPersonInput: '',
    tipPercentage: 0, participants: [], includedParticipantIds: [],
  }, A);
  seedAccountBills(A, {
    bills: [userMeBill, legitUnsent],
    activeBillId: 'bill_hist_user_me',
    pendingWrites: {
      bill_hist_user_me: { create: true, revision: 1, writeId: 'w_hist' },
      bill_unsent_legit: { create: true, revision: 1, writeId: 'w_legit' },
    },
    pendingUpsertIds: ['bill_hist_user_me', 'bill_unsent_legit'],
  });

  // Pre-07 state: check_retired_bills returns phase45_inactive, while guard_bill() raises QP045 on bill_hist_user_me
  const insertAttempts: string[] = [];
  mockSupabase = {
    ...makeSupabase({
      rpcData: { capability: 'phase45_inactive', active: false, generation: GEN, retired_ids: [] },
    }),
    from: () => {
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: any;
      const q: any = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        range: async () => ({ data: [], error: null }),
        insert: (row: any) => { op = 'insert'; payload = row; return q; },
        update: (patch: any) => { op = 'update'; payload = patch; return q; },
        delete: () => { op = 'delete'; return q; },
        upsert: async () => ({ error: null }),
        then: async (resolve: any) => {
          if (op === 'select') return resolve({ data: [], error: null });
          if (op === 'insert') {
            const qid = JSON.parse(payload.title).q_id;
            insertAttempts.push(qid);
            if (qid === 'bill_hist_user_me') {
              return resolve({ data: null, error: { code: 'QP045', message: 'Retired test bill' } });
            }
            return resolve({ data: [{ id: `phys_${qid}` }], error: null });
          }
          return resolve({ data: [{ id: 'ok' }], error: null });
        },
      };
      return q;
    },
  };

  await useBillStore.getState().hydrateForUser(A);
  // Pre-07 invariants:
  // - Historical bill and its manual draft are NOT irreversibly deleted before 07
  // - activeBillId is preserved
  // - pendingWrites for bill_hist_user_me is dequeued with syncConflicts[id] = true (zero infinite retry loop)
  // - Legitimate unsent bill uploaded cleanly and remains preserved
  // - Migration status remains 'idle'
  assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_hist_user_me'), true);
  assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_unsent_legit'), true);
  assert.equal(useBillStore.getState().activeBillId, 'bill_hist_user_me');
  assert.equal(loadManualBillDraft('bill_hist_user_me', A)?.title, 'Hist Draft');
  assert.equal(Boolean(useBillStore.getState().pendingWrites['bill_hist_user_me']), false);
  assert.equal(useBillStore.getState().syncConflicts['bill_hist_user_me'], true);
  assert.equal(Boolean(useBillStore.getState().retiredBillIds['bill_hist_user_me']), false);
  assert.equal(loadCacheMigrationState(A).status, 'idle');
  assert.deepEqual(loadCacheMigrationState(A).deferredRetirementIds, ['bill_hist_user_me']);
  assert.equal(insertAttempts.filter((id) => id === 'bill_hist_user_me').length, 1);

  // Calling syncFromCloud() again while still pre-07 triggers ZERO retries for bill_hist_user_me
  await useBillStore.getState().syncFromCloud();
  assert.equal(insertAttempts.filter((id) => id === 'bill_hist_user_me').length, 1);

  // 2. Post-07 activation: check_retired_bills returns active (`phase45_v1`),
  //    but intentionally does NOT include unattributed `bill_hist_user_me` in retired_ids.
  //    syncFromCloud() retains deferredRetirementIds during its single active retry,
  //    guard_bill() returns QP045, and bill_hist_user_me + draft retire cleanly!
  mockSupabase = {
    ...makeSupabase({ retiredIds: new Set() }),
    from: () => {
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: any;
      const q: any = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        range: async () => ({ data: [], error: null }),
        insert: (row: any) => { op = 'insert'; payload = row; return q; },
        update: (patch: any) => { op = 'update'; payload = patch; return q; },
        delete: () => { op = 'delete'; return q; },
        upsert: async () => ({ error: null }),
        then: async (resolve: any) => {
          if (op === 'select') return resolve({ data: [], error: null });
          if (op === 'insert') {
            const qid = JSON.parse(payload.title).q_id;
            insertAttempts.push(qid);
            if (qid === 'bill_hist_user_me') {
              return resolve({ data: null, error: { code: 'QP045', message: 'Retired test bill' } });
            }
            return resolve({ data: [{ id: `phys_${qid}` }], error: null });
          }
          return resolve({ data: [{ id: 'ok' }], error: null });
        },
      };
      return q;
    },
  };

  await useBillStore.getState().syncFromCloud();
  assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_hist_user_me'), false);
  assert.equal(useBillStore.getState().bills.some((b) => b.id === 'bill_unsent_legit'), true);
  assert.equal(useBillStore.getState().activeBillId, null);
  assert.equal(loadManualBillDraft('bill_hist_user_me', A), null);
  assert.ok(useBillStore.getState().retiredBillIds['bill_hist_user_me']);
  assert.equal(loadCacheMigrationState(A).status, 'completed');
  assert.deepEqual(loadCacheMigrationState(A).deferredRetirementIds ?? [], []);
  assert.equal(insertAttempts.filter((id) => id === 'bill_hist_user_me').length, 2);
});

// Disk-backed restart and fault injection tests exercise the real Zustand outbox and sync service.
const backlog = () => loadCacheMigrationState(A).deferredRetirementIds ?? [];
const inactiveGate = { capability: 'phase45_inactive', active: false, generation: GEN, retired_ids: [] };
const retirementError = { code: 'QP045' };
const sync = () => useBillStore.getState().syncFromCloud();

async function restart() {
  useBillStore.getState().resetStore();
  persistent.clearMemoryStorageCacheForTests();
  await useBillStore.getState().hydrateForUser(A);
}

for (const transition of [markCacheMigrationInProgress, markCacheMigrationCompleted]) {
  test(transition.name + ' retains unresolved IDs across cold start and generation changes', () => {
    recordDeferredRetirementId(A, 'held_one');
    assert.ok(transition(A, GEN, ['retired_one']));
    persistent.clearMemoryStorageCacheForTests();
    assert.deepEqual(backlog(), ['held_one']);
    assert.ok(transition(A, 'next_generation'));
    assert.deepEqual(backlog(), ['held_one']);
  });
}

function installDiskFault(transform: (text: string) => string) {
  persistent.configureNodeTestStorageDir(diskDir, {
    ...nodeFs,
    writeFileSync(file: string, value: string, enc: string) {
      nodeFs.writeFileSync(file, file.includes(CACHE_MIGRATION_BASE_KEY) ? transform(value) : value, enc);
    },
  }, path);
}

test('migration readback compares durable identity, status, timestamps and both ID sets', () => {
  const state = {
    version: 1, ownerUserId: A, status: 'completed' as const, generation: GEN,
    retiredBillIds: ['old_one', 'old_two'], deferredRetirementIds: ['held_one', 'held_two'],
    lastCheckedAt: 12, completedAt: 11,
  };
  try {
    for (const change of [
      { retiredBillIds: ['old_one', 'stale'] }, { deferredRetirementIds: ['held_one', 'stale'] },
      { version: 2 }, { ownerUserId: B }, { generation: 'stale' }, { status: 'idle' },
      { completedAt: 10 }, { lastCheckedAt: 11 }, { lastCheckedAt: 'bad' }, { completedAt: undefined },
      { deferredRetirementIds: ['held_one'] },
    ]) {
      installDiskFault(() => JSON.stringify({ ...state, ...change }));
      assert.equal(saveCacheMigrationState(A, state), false, Object.keys(change)[0]);
    }
    installDiskFault(() => '{');
    assert.equal(saveCacheMigrationState(A, state), false);
    installDiskFault(() => JSON.stringify({ ...state, deferredRetirementIds: ['held_two', 'held_one'] }));
    assert.equal(saveCacheMigrationState(A, state), true);
  } finally {
    persistent.configureNodeTestStorageDir(diskDir, nodeFs, path);
  }
});

test('QP045 with unavailable migration storage retains durable revision, bill and draft without spinning', async () => {
  seedAccountBills(A, { bills: [makeBill('held_disk')], pendingUpsertIds: ['held_disk'],
    pendingWrites: { held_disk: { create: true, revision: 27, writeId: 'original_disk' } } });
  saveDraftFor('held_disk');
  let inserts = 0;
  mockSupabase = makeSupabase({ rpcData: inactiveGate, insertError: retirementError, onInsert: () => inserts++ });
  try {
    installDiskFault(() => { throw new Error('disk full'); });
    await restart();
    assert.equal(useBillStore.getState().pendingWrites.held_disk?.revision, 27);
    await restart();
    assert.equal(inserts, 1);
    assert.equal(loadManualBillDraft('held_disk', A)?.title, 'held draft');
    assert.equal(useBillStore.getState().bills[0]?.id, 'held_disk');
  } finally {
    persistent.configureNodeTestStorageDir(diskDir, nodeFs, path);
  }
  mockSupabase = makeSupabase({ insertError: retirementError });
  await restart();
  assert.ok(useBillStore.getState().retiredBillIds.held_disk);
});

function saveDraftFor(id: string) {
  saveManualBillDraft({
    billId: id, title: 'held draft', currency: 'EUR', splitMode: 'even',
    manualAmountInput: '30', items: [], copertoEnabled: false, copertoPerPersonInput: '',
    tipPercentage: 0, participants: [], includedParticipantIds: [],
  }, A);
}

test('interruption before first retry and midway keeps the unprocessed suffix across restart', async () => {
  for (const id of ['held_first', 'held_last']) recordDeferredRetirementId(A, id);
  seedAccountBills(A, { bills: [makeBill('held_first'), makeBill('held_last')] });
  const snapshots: string[][] = [];
  mockSupabase = makeSupabase({
    insertError: retirementError,
    onInsert: () => {
      persistent.clearMemoryStorageCacheForTests();
      snapshots.push(backlog());
      if (snapshots.length === 2) useBillStore.getState().resetStore();
    },
  });
  await restart();
  assert.deepEqual(snapshots, [['held_first', 'held_last'], ['held_last']]);
  assert.deepEqual(backlog(), ['held_last']);
  mockSupabase = makeSupabase({ insertError: retirementError });
  await restart();
  assert.deepEqual(backlog(), []);
  assert.deepEqual(Object.keys(useBillStore.getState().retiredBillIds).sort(), ['held_first', 'held_last']);
});

test('network loss holds one attempt per sync, auth expiry holds recovery, newer revision wins', async () => {
  recordDeferredRetirementId(A, 'held_network');
  seedAccountBills(A, { bills: [makeBill('held_network')] });
  let attempts = 0;
  mockSupabase = makeSupabase({ insertError: { code: 'offline' }, onInsert: () => attempts++ });
  await restart();
  assert.equal(attempts, 1);
  assert.deepEqual(backlog(), ['held_network']);
  const newer = { create: true, revision: 984, writeId: 'newer' };
  useBillStore.setState({ pendingWrites: { held_network: newer }, pendingUpsertIds: ['held_network'] });
  mockSupabase = makeSupabase({ sessionUserId: null });
  await restart();
  assert.deepEqual(backlog(), ['held_network']);
  assert.deepEqual(useBillStore.getState().pendingWrites.held_network, newer);
  mockSupabase = makeSupabase({ rpcData: inactiveGate, onInsert: () => attempts++ });
  await sync();
  assert.equal(attempts, 1);
  mockSupabase = makeSupabase({ onInsert: () => {
    attempts++;
    assert.equal(useBillStore.getState().pendingWrites.held_network.writeId, 'newer');
  } });
  await sync();
  await sync();
  assert.equal(attempts, 2);
  assert.deepEqual(backlog(), []);
  assert.equal(useBillStore.getState().bills[0].id, 'held_network');
});

test('draft-only, missing, and guest with no pending intent wait for principal confirmation', async () => {
  const guest = makeBill('held_guest', B);
  guest.participants[1].userId = A;
  seedAccountBills(A, { bills: [guest] });
  saveDraftFor('held_draft');
  const ids = ['held_draft', 'held_guest', 'held_missing'];
  for (const id of ids) recordDeferredRetirementId(A, id);
  let inserts = 0;
  mockSupabase = makeSupabase({ onInsert: () => inserts++ });
  await restart();
  await sync();
  assert.deepEqual(backlog(), ids);
  assert.equal(loadManualBillDraft('held_draft', A)?.title, 'held draft');
  assert.equal(inserts, 0);
  mockSupabase = makeSupabase({ retiredIds: new Set(ids) });
  await restart();
  assert.deepEqual(backlog(), []);
  assert.equal(loadManualBillDraft('held_draft', A), null);
});

for (const action of ['logout', 'switch', 'supersede']) {
  test(action + ' during recovery preserves the backlog and concurrent additions', async () => {
    recordDeferredRetirementId(A, 'held_one');
    recordDeferredRetirementId(B, 'other_owner');
    useBillStore.setState({ bills: [makeBill('held_one')] });
    const waiting = deferred();
    const release = deferred();
    let calls = 0;
    mockSupabase = makeSupabase({
      onRpc: async () => {
        if (++calls === 2) { waiting.resolve(); await release.promise; }
      },
      insertError: retirementError,
    });
    const first = sync();
    await waiting.promise;
    recordDeferredRetirementId(A, 'held_added');
    mockSupabase = makeSupabase({ rpcData: inactiveGate });
    let second: Promise<void> | undefined;
    if (action === 'supersede') second = sync();
    else useAuthStore.setState({ user: action === 'switch' ? { id: B } as any : null });
    release.resolve();
    await Promise.all([first, second]);
    assert.deepEqual(backlog(), ['held_added', 'held_one']);
    assert.deepEqual(loadCacheMigrationState(B).deferredRetirementIds, ['other_owner']);
    assert.equal(useBillStore.getState().bills[0]?.id, 'held_one');
  });
}

test('unavailable invitation cannot tombstone an unsent local organizer bill', async () => {
  const id = 'bill_local_unsent';
  seedAccountBills(A, { bills: [makeBill(id)], pendingUpsertIds: [id],
    pendingWrites: { [id]: { create: true, revision: 14 } } });
  mockSupabase = makeSupabase({ selectError: { code: 'offline' } });
  await restart();
  const result = await new BillSyncServiceImpl().readInvitation(id, A);
  assert.equal(result.kind, 'unavailable');
  useBillStore.getState().retireInvitation(id);
  assert.equal(useBillStore.getState().bills[0]?.id, id);
  assert.equal(useBillStore.getState().pendingWrites[id]?.revision, 14);
  assert.equal(useBillStore.getState().deletedBillIds[id], undefined);
});

test('retiring a guest session preserves a different bill sharing its prefix', () => {
  guestSession.set('quota_guest_seat_bill_shared_live', 'part_g2');
  guestSession.set('quota_seat_bill_shared_live_part_g2', 'synthetic');
  clearGuestBillStorage('bill_shared');
  assert.equal(guestSession.get('quota_seat_bill_shared_live_part_g2'), 'synthetic');
});

test('cold start restores a torn migration primary from its durable shadow', () => {
  recordDeferredRetirementId(A, 'held_torn');
  nodeFs.writeFileSync(path.join(diskDir, getCacheMigrationStorageKey(A) + '.json'), '{');
  persistent.clearMemoryStorageCacheForTests();
  assert.deepEqual(backlog(), ['held_torn']);
  assert.ok(markCacheMigrationCompleted(A, GEN));
  assert.deepEqual(backlog(), ['held_torn']);
});

test('a changing activation gate holds the bill until a later active check', async () => {
  let attempts = 0;
  recordDeferredRetirementId(A, 'held_gate');
  seedAccountBills(A, { bills: [makeBill('held_gate')] });
  const cfg: MockCloudConfig = {
    insertError: retirementError,
    onInsert: () => { attempts++; cfg.rpcData = inactiveGate; },
  };
  mockSupabase = makeSupabase(cfg);
  await restart();
  await sync();
  assert.equal(attempts, 1);
  assert.deepEqual(backlog(), ['held_gate']);
  assert.equal(useBillStore.getState().bills[0]?.id, 'held_gate');
  mockSupabase = makeSupabase({ insertError: retirementError });
  await sync();
  assert.deepEqual(backlog(), []);
});

test('deferred guest write keeps its verified actor and contents through rejection', async () => {
  const id = 'held_guest_write';
  const guest = makeBill(id, B, { viewer: { role: 'guest', account: A, participantId: 'part_g1' } });
  guest.participants[1].userId = A;
  const write = { actor: 'part_g1', revision: 28, writeId: 'guest_revision' };
  recordDeferredRetirementId(A, id);
  seedAccountBills(A, { bills: [guest], pendingWrites: { [id]: write }, pendingUpsertIds: [id] });
  const actors: string[] = [];
  mockSupabase = makeSupabase({ fnResponse: async body => {
    actors.push(body.actorParticipantId);
    return { data: null, error: { context: { status: 403 } } };
  } });
  await restart();
  assert.deepEqual(actors, ['part_g1']);
  assert.deepEqual(backlog(), [id]);
  assert.deepEqual(useBillStore.getState().pendingWrites[id], write);
  assert.equal(useBillStore.getState().bills[0]?.organizerId, B);
});

test('an actual user_me alias requires an account-bound create before recovery', async () => {
  const bill = makeBill('held_alias', 'user_me');
  seedAccountBills(A, { bills: [bill], pendingUpsertIds: [bill.id],
    pendingWrites: { [bill.id]: { create: true, revision: 3 } } });
  mockSupabase = makeSupabase({ rpcData: inactiveGate, insertError: retirementError });
  await restart();
  assert.deepEqual(backlog(), [bill.id]);
  assert.equal(useBillStore.getState().bills[0].organizerId, A);
  mockSupabase = makeSupabase({ insertError: retirementError });
  await restart();
  assert.deepEqual(backlog(), []);
  assert.ok(useBillStore.getState().retiredBillIds[bill.id]);
});

test('restart between confirmed retirement and backlog removal completes that ID only', async () => {
  recordDeferredRetirementId(A, 'held_done');
  recordDeferredRetirementId(A, 'held_pending');
  markCacheMigrationCompleted(A, GEN, ['held_done']);
  seedAccountBills(A, { bills: [makeBill('held_done')] });
  mockSupabase = makeSupabase();
  await restart();
  assert.deepEqual(backlog(), ['held_pending']);
  assert.ok(useBillStore.getState().retiredBillIds.held_done);
});

test('concurrent deferral survives an older successful recovery and completion', async () => {
  recordDeferredRetirementId(A, 'held_prior');
  seedAccountBills(A, { bills: [makeBill('held_prior')] });
  mockSupabase = makeSupabase({ onInsert: () => { recordDeferredRetirementId(A, 'held_later'); } });
  await restart();
  assert.deepEqual(backlog(), ['held_later']);
  assert.equal(loadCacheMigrationState(A).status, 'completed');
});
