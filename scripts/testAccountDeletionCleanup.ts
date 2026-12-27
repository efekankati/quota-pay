import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Mock React Native & Expo modules strictly offline before importing app modules
const originalLoad = (Module as any)._load;
let mockSupabaseClient: any = null;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name.startsWith('https://esm.sh/')) {
    return { createClient: () => null };
  }
  if (name.endsWith('/supabaseClient')) {
    return { getSupabaseSessionKey: () => 'sb-local-auth-token', getSupabaseClient: () => mockSupabaseClient, supabase: mockSupabaseClient };
  }
  if (name === 'react-native') {
    return {
      Platform: { OS: 'android', select: (obj: any) => obj?.android ?? obj?.default },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      NativeModules: {},
    };
  }
  if (name.startsWith('expo-')) {
    return {
      requireOptionalNativeModule: () => null,
      expoConfig: {},
      maybeCompleteAuthSession: () => {},
      makeRedirectUri: () => 'quota://auth/callback',
    };
  }
  return originalLoad.call(this, name, ...args);
};

const diskDir = mkdtempSync(path.join(tmpdir(), 'quota-delete-acct-'));
const persistent = require('../src/services/storage/persistentStorage') as typeof import('../src/services/storage/persistentStorage');
const nodeFs = require('node:fs');
persistent.configureNodeTestStorageDir(diskDir, nodeFs, path);

const { createDeleteAccountHandler } = require('../supabase/functions/delete-account/index.ts') as typeof import('../supabase/functions/delete-account/index');
const { AuthService } = require('../src/services/auth/AuthService') as typeof import('../src/services/auth/AuthService');

const USER_WITH_PAYOUT = '11111111-1111-4111-8111-111111111111';
const USER_NO_PAYOUT = '22222222-2222-4222-8222-222222222222';
const OTHER_USER = '33333333-3333-4333-8333-333333333333';

interface FakeDbState {
  authUsers: Map<string, { token: string; expired?: boolean }>;
  tables: Record<string, Array<Record<string, any>>>;
  storage: string[];
  failTableOnce?: string;
  failStorageOnce?: boolean;
  verificationFault?: 'count' | 'list' | 'gateway';
  failRemoveBatchNumber?: number;
  removeCallCount?: number;
  keepResidualStoragePath?: string;
  residualTableOnce?: string;
}

function makeFakeDb(): FakeDbState {
  return {
    authUsers: new Map([
      [USER_WITH_PAYOUT, { token: 'jwt_payout_valid' }],
      [USER_NO_PAYOUT, { token: 'jwt_nopayout_valid' }],
      [OTHER_USER, { token: 'jwt_other_valid' }],
    ]),
    tables: {
      bills: [
        { id: 'b1', organizer_id: USER_WITH_PAYOUT, sync_id: 'bill_1' },
        { id: 'b2', organizer_id: USER_WITH_PAYOUT, sync_id: `groups_${USER_WITH_PAYOUT}` },
        { id: 'b3', organizer_id: USER_NO_PAYOUT, sync_id: 'bill_2' },
        { id: 'b4', organizer_id: OTHER_USER, sync_id: 'bill_other' },
      ],
      bill_splits: [
        { id: 's1', organizer_id: USER_WITH_PAYOUT, bill_id: 'bill_1' },
        { id: 's2', organizer_id: OTHER_USER, bill_id: 'bill_other' },
      ],
      user_payout_details: [
        {
          user_id: USER_WITH_PAYOUT,
          iban: 'DE89370400440532013000',
          iban_holder_name: 'Synthetic Tester',
          bank_name: 'Test Bank',
          revtag: '@synth',
          paypal_username: 'synthpay',
          wisetag: '@synthwise',
        },
        {
          user_id: OTHER_USER,
          iban: 'IT60X0542811101000000123456',
          iban_holder_name: 'Other User',
          bank_name: 'Other Bank',
          revtag: '@other',
          paypal_username: 'otherpay',
          wisetag: '@otherwise',
        },
      ],
      user_account_state: [
        { user_id: USER_WITH_PAYOUT, preferences: { lang: 'en' } },
        { user_id: USER_NO_PAYOUT, preferences: { lang: 'it' } },
        { user_id: OTHER_USER, preferences: { lang: 'de' } },
      ],
      user_push_tokens: [
        { user_id: USER_WITH_PAYOUT, expo_push_token: 'ExponentPushToken[u1]' },
        { user_id: OTHER_USER, expo_push_token: 'ExponentPushToken[other]' },
      ],
      quota_accounts: [
        { user_id: USER_WITH_PAYOUT, email_sha256: 'hash1' },
        { user_id: USER_NO_PAYOUT, email_sha256: 'hash2' },
        { user_id: OTHER_USER, email_sha256: 'hash_other' },
      ],
    },
    storage: [
      `${USER_WITH_PAYOUT}/avatar/1000.jpg`,
      `${USER_WITH_PAYOUT}/bill_1/2000.jpg`,
      `${OTHER_USER}/avatar/3000.jpg`,
      `${OTHER_USER}/bill_other/4000.jpg`,
    ],
  };
}

function makeAdminClient(db: FakeDbState) {
  return {
    auth: {
      getUser: async (jwt: string) => {
        for (const [id, info] of db.authUsers.entries()) {
          if (info.token === jwt) {
            if (info.expired) {
              return { data: { user: null }, error: { message: 'JWT expired' } };
            }
            return { data: { user: { id } }, error: null };
          }
        }
        return { data: { user: null }, error: { message: 'Invalid JWT' } };
      },
      admin: {
        deleteUser: async (id: string) => {
          db.authUsers.delete(id);
          return { error: null };
        },
      },
    },
    storage: {
      from: (_bucket: string) => ({
        list: async (prefix: string, options?: { limit?: number; offset?: number }) => {
          if (db.verificationFault === 'list') return { data: null, error: null };
          if (db.verificationFault === 'gateway') return { data: null, error: { status: 404, message: 'Route not found' } };
          if (db.failStorageOnce) {
            db.failStorageOnce = false;
            return { data: null, error: { message: 'Simulated storage failure' } };
          }
          const clean = prefix.replace(/\/+$/, '');
          const seenFolders = new Set<string>();
          const results: Array<{ name: string; id: string | null }> = [];
          for (const obj of db.storage) {
            if (!obj.startsWith(`${clean}/`)) continue;
            const rest = obj.slice(clean.length + 1);
            const slash = rest.indexOf('/');
            if (slash === -1) {
              results.push({ name: rest, id: `obj_${obj}` });
            } else {
              const folder = rest.slice(0, slash);
              if (!seenFolders.has(folder)) {
                seenFolders.add(folder);
                results.push({ name: folder, id: null });
              }
            }
          }
          results.sort((a, b) => a.name.localeCompare(b.name));
          const offset = options?.offset ?? 0;
          const limit = options?.limit ?? 100;
          return { data: results.slice(offset, offset + limit), error: null };
        },
        remove: async (paths: string[]) => {
          db.removeCallCount = (db.removeCallCount ?? 0) + 1;
          if (db.failRemoveBatchNumber && db.removeCallCount === db.failRemoveBatchNumber) {
            db.failRemoveBatchNumber = undefined;
            return { error: { message: 'Simulated partial storage batch failure' } };
          }
          const removeSet = new Set(paths);
          db.storage = db.storage.filter((p) => p === db.keepResidualStoragePath || !removeSet.has(p));
          return { error: null };
        },
      }),
    },
    from: (table: string) => {
      let mode: 'select' | 'delete' = 'select';
      let headCount = false;
      const filters: Array<[string, any]> = [];
      const q: any = {
        select: (_cols: string, opts?: { head?: boolean; count?: string }) => {
          mode = 'select';
          headCount = Boolean(opts?.head && opts?.count === 'exact');
          return q;
        },
        delete: () => {
          mode = 'delete';
          return q;
        },
        eq: (col: string, val: any) => {
          filters.push([col, val]);
          return q;
        },
        then: (resolve: any, reject: any) => {
          try {
            const rows = db.tables[table] || [];
            const matches = (r: Record<string, any>) => filters.every(([c, v]) => r[c] === v);
            if (mode === 'delete') {
              if (db.failTableOnce === table) {
                db.failTableOnce = undefined;
                return resolve({ error: { message: `Simulated failure deleting ${table}` } });
              }
              if (db.residualTableOnce === table) {
                db.residualTableOnce = undefined;
                return resolve({ error: null });
              }
              db.tables[table] = rows.filter((r) => !matches(r));
              return resolve({ error: null });
            }
            const matched = rows.filter(matches);
            return resolve({
              data: headCount ? null : matched,
              count: db.verificationFault === 'count' ? null : headCount ? matched.length : undefined,
              error: null,
            });
          } catch (err) {
            return reject(err);
          }
        },
      };
      return q;
    },
  };
}

function makeHandler(db: FakeDbState, extra: { storageListPageSize?: number; storageMaxDepth?: number } = {}) {
  return createDeleteAccountHandler({
    createClientFn: () => makeAdminClient(db),
    getEnv: (k) =>
      k === 'SUPABASE_URL' ? 'http://127.0.0.1:54321' : k === 'SUPABASE_SERVICE_ROLE_KEY' ? 'test_service_key' : undefined,
    ...extra,
  });
}

async function callDelete(handler: (req: Request) => Promise<Response>, authHeader?: string, method = 'POST') {
  const headers: Record<string, string> = {};
  if (authHeader !== undefined) headers.Authorization = authHeader;
  const res = await handler(new Request('http://127.0.0.1:54321/functions/v1/delete-account', { method, headers }));
  return { status: res.status, body: await res.json() };
}

test.after(() => {
  (Module as any)._load = originalLoad;
  try { rmSync(diskDir, { recursive: true, force: true }); } catch {}
});

test('1: deletes account with IBAN, payment handles, bills, splits, push tokens, state, quota_accounts & storage while preserving unrelated users', async () => {
  const db = makeFakeDb();
  const handler = makeHandler(db);
  const res = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(res.status, 200);
  assert.equal(res.body.deleted, true);
  assert.equal(res.body.removedObjects, 2);

  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), false);
  for (const [table, col] of [
    ['bills', 'organizer_id'],
    ['bill_splits', 'organizer_id'],
    ['user_payout_details', 'user_id'],
    ['user_account_state', 'user_id'],
    ['user_push_tokens', 'user_id'],
    ['quota_accounts', 'user_id'],
  ]) {
    assert.equal(db.tables[table].filter((r) => r[col] === USER_WITH_PAYOUT).length, 0);
  }
  assert.equal(db.storage.some((p) => p.startsWith(`${USER_WITH_PAYOUT}/`)), false);

  // Unrelated account is completely untouched across every table and storage bucket
  assert.equal(db.authUsers.has(OTHER_USER), true);
  assert.equal(db.tables.bills.filter((r) => r.organizer_id === OTHER_USER).length, 1);
  assert.equal(db.tables.bill_splits.filter((r) => r.organizer_id === OTHER_USER).length, 1);
  assert.equal(db.tables.user_payout_details.filter((r) => r.user_id === OTHER_USER).length, 1);
  assert.equal(db.tables.user_account_state.filter((r) => r.user_id === OTHER_USER).length, 1);
  assert.equal(db.tables.user_push_tokens.filter((r) => r.user_id === OTHER_USER).length, 1);
  assert.equal(db.tables.quota_accounts.filter((r) => r.user_id === OTHER_USER).length, 1);
  assert.deepEqual(db.storage, [`${OTHER_USER}/avatar/3000.jpg`, `${OTHER_USER}/bill_other/4000.jpg`]);
});

test('2: deletes account without payout information cleanly', async () => {
  const db = makeFakeDb();
  const handler = makeHandler(db);
  const res = await callDelete(handler, 'Bearer jwt_nopayout_valid');
  assert.equal(res.status, 200);
  assert.equal(res.body.deleted, true);
  assert.equal(res.body.removedObjects, 0);
  assert.equal(db.authUsers.has(USER_NO_PAYOUT), false);
  assert.equal(db.tables.bills.filter((r) => r.organizer_id === USER_NO_PAYOUT).length, 0);
  assert.equal(db.tables.user_account_state.filter((r) => r.user_id === USER_NO_PAYOUT).length, 0);
  assert.equal(db.tables.quota_accounts.filter((r) => r.user_id === USER_NO_PAYOUT).length, 0);
});

test('3: repeated deletion request after auth deletion is safely rejected with 401 and affects nothing', async () => {
  const db = makeFakeDb();
  const handler = makeHandler(db);
  const first = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(first.status, 200);
  const second = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(second.status, 401);
  assert.equal(db.tables.user_payout_details.filter((r) => r.user_id === OTHER_USER).length, 1);
});

test('4: partial cleanup failure preserves auth.users for idempotent retry (delete error, storage error & residual row verification)', async () => {
  // 4a. Payout delete fails -> Auth user preserved -> retry succeeds
  const db1 = makeFakeDb();
  db1.failTableOnce = 'user_payout_details';
  const h1 = makeHandler(db1);
  const fail1 = await callDelete(h1, 'Bearer jwt_payout_valid');
  assert.equal(fail1.status, 500);
  assert.equal(db1.authUsers.has(USER_WITH_PAYOUT), true);
  assert.equal(db1.tables.user_payout_details.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 1);
  const retry1 = await callDelete(h1, 'Bearer jwt_payout_valid');
  assert.equal(retry1.status, 200);
  assert.equal(db1.authUsers.has(USER_WITH_PAYOUT), false);
  assert.equal(db1.tables.user_payout_details.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 0);

  // 4b. Storage cleanup fails -> Auth user preserved -> retry succeeds
  const db2 = makeFakeDb();
  db2.failStorageOnce = true;
  const h2 = makeHandler(db2);
  const fail2 = await callDelete(h2, 'Bearer jwt_payout_valid');
  assert.equal(fail2.status, 500);
  assert.equal(db2.authUsers.has(USER_WITH_PAYOUT), true);
  const retry2 = await callDelete(h2, 'Bearer jwt_payout_valid');
  assert.equal(retry2.status, 200);
  assert.equal(db2.authUsers.has(USER_WITH_PAYOUT), false);

  // 4c. Residual row remains after delete call -> post-delete count check blocks Auth deletion
  const db3 = makeFakeDb();
  db3.residualTableOnce = 'user_payout_details';
  const h3 = makeHandler(db3);
  const fail3 = await callDelete(h3, 'Bearer jwt_payout_valid');
  assert.equal(fail3.status, 500);
  assert.match(String(fail3.body.error), /user_payout_details/);
  assert.equal(db3.authUsers.has(USER_WITH_PAYOUT), true);
  const retry3 = await callDelete(h3, 'Bearer jwt_payout_valid');
  assert.equal(retry3.status, 200);
  assert.equal(db3.authUsers.has(USER_WITH_PAYOUT), false);
});

test('5-7: rejects unauthorized, missing, empty, invalid, expired tokens and disallowed methods', async () => {
  const db = makeFakeDb();
  db.authUsers.get(USER_WITH_PAYOUT)!.expired = true;
  const handler = makeHandler(db);
  assert.equal((await callDelete(handler, undefined)).status, 401);
  assert.equal((await callDelete(handler, 'Bearer ')).status, 401);
  assert.equal((await callDelete(handler, 'Bearer invalid_jwt')).status, 401);
  assert.equal((await callDelete(handler, 'Bearer jwt_payout_valid')).status, 401);
  assert.equal((await callDelete(handler, 'Bearer jwt_other_valid', 'GET')).status, 405);
  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), true);
  assert.equal(db.tables.user_payout_details.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 1);
});

test('client AuthService.deleteAccount fails closed when session is expired and cleans only deleted user local scoped keys on success', async () => {
  const billsKeyA = persistent.getUserScopedStorageKey('quota_bills_v2', USER_WITH_PAYOUT);
  const migKeyA = persistent.getUserScopedStorageKey('quota_cache_migration_v1', USER_WITH_PAYOUT);
  const draftKeyA = persistent.getUserScopedStorageKey('quota_manual_bill_draft_v1', USER_WITH_PAYOUT);
  const notifKeyA = persistent.getUserScopedStorageKey('quota_notifications_v1_storage', USER_WITH_PAYOUT);
  const billsKeyB = persistent.getUserScopedStorageKey('quota_bills_v2', OTHER_USER);
  persistent.setPersistentItemSync(billsKeyA, '{"a":1}');
  persistent.setPersistentItemSync(migKeyA, '{"m":1}');
  persistent.setPersistentItemSync(draftKeyA, '{"d":1}');
  persistent.setPersistentItemSync(notifKeyA, '{"n":1}');
  persistent.setPersistentItemSync(billsKeyB, '{"b":2}');

  // Missing/expired Supabase session must fail closed (never silently wipe local state or report success)
  mockSupabaseClient = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      refreshSession: async () => ({ data: { session: null }, error: { message: 'expired' } }),
      signOut: async () => ({ error: null }),
    },
    functions: { invoke: async () => { throw new Error('Should not invoke without token'); } },
  };
  const failed = await AuthService.deleteAccount({ id: USER_WITH_PAYOUT, email: 'u1@test.invalid' } as any);
  assert.equal(failed.success, false);
  assert.equal(persistent.getPersistentItemSync(billsKeyA), '{"a":1}');

  // Valid session succeeds and clears ONLY deleted user's scoped keys
  mockSupabaseClient = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'valid_tok', user: { id: USER_WITH_PAYOUT } } },
        error: null,
      }),
      signOut: async () => ({ error: null }),
    },
    functions: {
      invoke: async (name: string) => {
        assert.equal(name, 'delete-account');
        return { data: { deleted: true }, error: null };
      },
    },
  };
  const ok = await AuthService.deleteAccount({ id: USER_WITH_PAYOUT, email: 'u1@test.invalid' } as any);
  assert.equal(ok.success, true);
  assert.equal(persistent.getPersistentItemSync(billsKeyA), null);
  assert.equal(persistent.getPersistentItemSync(migKeyA), null);
  assert.equal(persistent.getPersistentItemSync(draftKeyA), null);
  assert.equal(persistent.getPersistentItemSync(notifKeyA), null);
  assert.equal(persistent.getPersistentItemSync(billsKeyB), '{"b":2}');
});

test('8: paginates >1 page of Storage objects and nested folders (depth 5), keeping unrelated user files untouched', async () => {
  const db = makeFakeDb();
  const paginatedObjects = Array.from(
    { length: 243 },
    (_, i) => `${USER_WITH_PAYOUT}/bills/img_${String(i).padStart(3, '0')}.jpg`
  );
  const deepObjects = [
    `${USER_WITH_PAYOUT}/bills/2026/12/bill_99/crop/scan.jpg`,
    `${USER_WITH_PAYOUT}/bills/2026/12/bill_99/thumb/preview.webp`,
  ];
  const otherDeep = `${OTHER_USER}/bills/2026/12/bill_other/crop/keep.jpg`;
  db.storage = [...paginatedObjects, ...deepObjects, otherDeep, `${OTHER_USER}/avatar/keep.jpg`];

  const handler = makeHandler(db, { storageListPageSize: 50, storageMaxDepth: 5 });
  const res = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(res.status, 200);
  assert.equal(res.body.deleted, true);
  assert.equal(res.body.removedObjects, 245);
  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), false);
  assert.equal(db.storage.some((p) => p.startsWith(`${USER_WITH_PAYOUT}/`)), false);
  assert.deepEqual(db.storage.sort(), [otherDeep, `${OTHER_USER}/avatar/keep.jpg`].sort());
});

test('9: partial Storage batch failure and residual Storage object block Auth deletion until idempotent retry succeeds', async () => {
  // 9a. Batch 1 removes 100 objects, batch 2 fails -> Auth user & relational rows preserved -> retry deletes remaining 145
  const db = makeFakeDb();
  db.storage = [
    ...Array.from({ length: 245 }, (_, i) => `${USER_WITH_PAYOUT}/receipts/r_${String(i).padStart(3, '0')}.jpg`),
    `${OTHER_USER}/receipts/keep.jpg`,
  ];
  db.failRemoveBatchNumber = 2;
  const handler = makeHandler(db, { storageListPageSize: 60 });
  const first = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(first.status, 500);
  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), true);
  assert.equal(db.storage.filter((p) => p.startsWith(`${USER_WITH_PAYOUT}/`)).length, 145);
  assert.equal(db.tables.bills.filter((r) => r.organizer_id === USER_WITH_PAYOUT).length, 2);

  const retry = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(retry.status, 200);
  assert.equal(retry.body.removedObjects, 145);
  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), false);
  assert.deepEqual(db.storage, [`${OTHER_USER}/receipts/keep.jpg`]);

  // 9b. Storage remove silently leaves a residual object -> post-delete Storage check blocks Auth deletion
  const dbRes = makeFakeDb();
  dbRes.keepResidualStoragePath = `${USER_WITH_PAYOUT}/avatar/1000.jpg`;
  const hRes = makeHandler(dbRes);
  const blocked = await callDelete(hRes, 'Bearer jwt_payout_valid');
  assert.equal(blocked.status, 500);
  assert.match(String(blocked.body.error), /Incomplete storage cleanup/);
  assert.equal(dbRes.authUsers.has(USER_WITH_PAYOUT), true);

  dbRes.keepResidualStoragePath = undefined;
  const done = await callDelete(hRes, 'Bearer jwt_payout_valid');
  assert.equal(done.status, 200);
  assert.equal(dbRes.authUsers.has(USER_WITH_PAYOUT), false);
  assert.equal(dbRes.storage.some((p) => p.startsWith(`${USER_WITH_PAYOUT}/`)), false);
});

test('10: pending payment consistency when deleting organizer vs deleting guest with pending_confirmation report', async () => {
  // Organizer OTHER_USER has an active bill with a pending_confirmation report from guest USER_WITH_PAYOUT.
  // Relational split remains status: 'unpaid' while canonical JSON holds pending_confirmation.
  const db = makeFakeDb();
  db.tables.bills.push({
    id: 'b_shared',
    organizer_id: OTHER_USER,
    sync_id: 'bill_shared_pending',
    status: 'pending',
    title: JSON.stringify({
      q_id: 'bill_shared_pending',
      bill: {
        id: 'bill_shared_pending',
        organizerId: OTHER_USER,
        participants: [
          { id: OTHER_USER, isOrganizer: true, status: 'paid' },
          { id: USER_WITH_PAYOUT, userId: USER_WITH_PAYOUT, isOrganizer: false, status: 'pending_confirmation', paidAmount: 15 },
        ],
      },
    }),
  });
  db.tables.bill_splits.push({
    id: 's_guest_pending',
    organizer_id: OTHER_USER,
    bill_id: 'bill_shared_pending',
    participant_id: USER_WITH_PAYOUT,
    status: 'unpaid',
    owed_amount: 15,
  });

  const handler = makeHandler(db);
  const res = await callDelete(handler, 'Bearer jwt_payout_valid');
  assert.equal(res.status, 200);
  assert.equal(db.authUsers.has(USER_WITH_PAYOUT), false);
  // Deleted guest's own payout details, push tokens, state, quota_accounts & own bills are gone
  assert.equal(db.tables.user_payout_details.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 0);
  assert.equal(db.tables.user_push_tokens.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 0);
  assert.equal(db.tables.user_account_state.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 0);
  assert.equal(db.tables.quota_accounts.filter((r) => r.user_id === USER_WITH_PAYOUT).length, 0);
  // Organizer's active bill & unpaid relational split remain intact so financial conservation holds
  assert.equal(db.tables.bills.filter((r) => r.sync_id === 'bill_shared_pending').length, 1);
  assert.equal(db.tables.bill_splits.filter((r) => r.id === 's_guest_pending' && r.status === 'unpaid').length, 1);
});

for (const fault of ['list', 'gateway', 'count', 'split'] as const) {
  test('incomplete cleanup verification preserves Auth for retry - ' + fault, async () => {
    const db = makeFakeDb();
    if (fault === 'split') db.residualTableOnce = 'bill_splits';
    else db.verificationFault = fault;
    const handler = makeHandler(db);
    const auth = 'Bearer ' + db.authUsers.get(USER_WITH_PAYOUT)!.token;
    assert.equal((await callDelete(handler, auth)).status, 500);
    assert.ok(db.authUsers.has(USER_WITH_PAYOUT));
    db.verificationFault = undefined;
    assert.equal((await callDelete(handler, auth)).status, 200);
    assert.ok(db.authUsers.has(OTHER_USER));
  });
}

for (const fault of ['missing client', 'missing identity', 'missing acknowledgement']) {
  test('client keeps local data on ' + fault, async () => {
    const key = persistent.getUserScopedStorageKey('quota_bills_v2', USER_WITH_PAYOUT);
    persistent.setPersistentItemSync(key, 'local');
    let invoked = false;
    const session = { access_token: 'synthetic', user: fault === 'missing identity' ? undefined : { id: USER_WITH_PAYOUT } };
    mockSupabaseClient = fault === 'missing client' ? null : {
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        refreshSession: async () => ({ data: { session: null }, error: null }),
        signOut: async () => ({ error: null }),
      },
      functions: { invoke: async () => { invoked = true; return { data: null, error: null }; } },
    };
    const result = await AuthService.deleteAccount({ id: USER_WITH_PAYOUT } as any);
    assert.equal(invoked, fault === 'missing acknowledgement');
    assert.equal(result.success, false);
    assert.equal(persistent.getPersistentItemSync(key), 'local');
  });
}

const { useAuthStore, AUTH_STORAGE_KEY } = require('../src/store/useAuthStore') as typeof import('../src/store/useAuthStore');
const { useBillStore } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');

function signal() {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  return { waiting, release };
}

for (const scenario of ['switch', 'new login', 'other tab', 'same user', 'same user tab', 'logout', 'stale failure', 'tab failure', 'newer error failure', 'failure', 'success']) {
  test('delayed account deletion - ' + scenario, async () => {
    const entered = signal();
    const response = signal();
    const failing = scenario.includes('failure');
    let active: { user: { id: string }; access_token: string } | null = null;
    const signOuts: string[] = [];
    let authorized = false;
    const key = (uid: string) => persistent.getUserScopedStorageKey('quota_bills_v2', uid);
    function login(id: string, marker: string) {
      const user = { id, email: marker + '@test.invalid' } as any;
      active = { user, access_token: marker };
      persistent.setPersistentItemSync('sb-local-auth-token', JSON.stringify(active));
      const session = AuthService.createSession(user, 'email', marker);
      AuthService.persistSessionCookieBackup(session);
      useAuthStore.setState({ user, session, isAuthenticated: true, isLoading: true, error: 'newer state' });
      persistent.setActiveStorageUserId(id);
      useBillStore.setState({ ownerUserId: id, activeBillId: marker });
    }
    mockSupabaseClient = {
      auth: {
        getSession: async () => ({ data: { session: active }, error: null }),
        signOut: async () => { persistent.removePersistentItemSync('sb-local-auth-token'); signOuts.push(active?.user.id ?? 'none'); active = null; return { error: null }; },
      },
      functions: { invoke: async (name: string, options: any) => {
        authorized = name === 'delete-account' && options.headers.Authorization === 'Bearer original';
        entered.release();
        await response.waiting;
        return failing ? { error: { message: 'deletion failed' } } : { data: { deleted: true } };
      } },
    };
    login(USER_WITH_PAYOUT, 'original');
    const deletion = useAuthStore.getState().deleteAccount();
    await entered.waiting;
    if (scenario === 'switch') await useAuthStore.getState().switchAccount();
    if (scenario === 'logout') await useAuthStore.getState().logout();
    if (scenario === 'same user') login(USER_WITH_PAYOUT, 'replacement');
    if (['switch', 'new login', 'stale failure'].includes(scenario)) login(OTHER_USER, 'replacement');
    if (scenario === 'newer error failure') useAuthStore.setState({ isLoading: true, error: 'newer request' });
    if (scenario === 'same user tab') {
      persistent.setPersistentItemSync('sb-local-auth-token',
        JSON.stringify({ user: { id: USER_WITH_PAYOUT }, access_token: 'replacement' }));
      persistent.setPersistentItemSync(key(USER_WITH_PAYOUT), 'fresh session data');
    }
    if (scenario === 'tab failure') {
      persistent.setPersistentItemSync('sb-local-auth-token',
        JSON.stringify({ user: { id: OTHER_USER }, access_token: 'replacement' }));
    }
    if (scenario === 'other tab') {
      active = { user: { id: OTHER_USER }, access_token: 'replacement' };
      persistent.setPersistentItemSync('sb-local-auth-token', JSON.stringify(active));
      persistent.setPersistentItemSync(AUTH_STORAGE_KEY, JSON.stringify({ state: { user: active.user } }));
      persistent.setPersistentItemSync('quota_session_v3_cookie', JSON.stringify({ user: active.user, token: 'replacement' }));
    }
    const before = useAuthStore.getState();
    const auth = persistent.getPersistentItemSync(AUTH_STORAGE_KEY);
    const cookie = persistent.getPersistentItemSync('quota_session_v3_cookie');
    const otherBills = persistent.getPersistentItemSync(key(OTHER_USER));
    const storedSession = persistent.getPersistentItemSync('sb-local-auth-token');
    const previousCalls = signOuts.length;
    response.release();
    const result = await deletion;
    assert.equal(authorized, true);
    assert.equal(result.success, !failing);
    const after = useAuthStore.getState();
    if (scenario === 'failure') {
      assert.equal(after.error, 'deletion failed');
      assert.equal(after.isLoading, false);
      assert.equal(after.user?.id, USER_WITH_PAYOUT);
      assert.ok(persistent.getPersistentItemSync(key(USER_WITH_PAYOUT)));
    } else if (scenario === 'success') {
      assert.equal(after.isAuthenticated, false);
      assert.equal(persistent.getPersistentItemSync('sb-local-auth-token'), null);
      assert.equal(useBillStore.getState().ownerUserId, null);
      assert.equal(persistent.getPersistentItemSync('quota_session_v3_cookie'), null);
    } else {
      assert.equal(signOuts.length, previousCalls);
      assert.equal(persistent.getPersistentItemSync('sb-local-auth-token') === storedSession, true);
      assert.equal(after.session === before.session, true);
      assert.equal(after.isLoading, before.isLoading);
      assert.equal(after.error, before.error);
      assert.equal(persistent.getPersistentItemSync(AUTH_STORAGE_KEY) === auth, true);
      assert.equal(persistent.getPersistentItemSync('quota_session_v3_cookie') === cookie, true);
      assert.equal(persistent.getPersistentItemSync(key(OTHER_USER)) === otherBills, true);
      if (scenario === 'same user tab') assert.equal(persistent.getPersistentItemSync(key(USER_WITH_PAYOUT)), 'fresh session data');
      if (scenario === 'same user') assert.ok(persistent.getPersistentItemSync(key(USER_WITH_PAYOUT)));
      if (scenario === 'switch' || scenario === 'new login') assert.equal(useBillStore.getState().ownerUserId, OTHER_USER);
    }
    if (!failing && !scenario.startsWith('same user')) assert.equal(persistent.getPersistentItemSync(key(USER_WITH_PAYOUT)), null);
  });
}

test('Supabase SDK uses A for deletion and reads the replacement session after completion', async () => {
  const { createClient } = require('@supabase/supabase-js');
  const storageKey = 'sb-local-auth-token';
  const save = (uid: string) => persistent.setPersistentItemSync(storageKey, JSON.stringify({
    access_token: 'synthetic-' + uid, refresh_token: 'offline', expires_at: 4102444800, user: { id: uid },
  }));
  save(USER_WITH_PAYOUT);
  let requests = 0;
  let authorized = false;
  mockSupabaseClient = createClient('http://127.0.0.1:54421', 'offline', {
    auth: { storageKey, storage: persistent.supabaseAuthStorage, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url: string, init: RequestInit) => {
        requests++;
        authorized = String(url).endsWith('/functions/v1/delete-account') &&
          new Headers(init.headers).get('authorization') === 'Bearer synthetic-' + USER_WITH_PAYOUT;
        save(OTHER_USER);
        return Response.json({ deleted: true });
      },
    },
  });
  const result = await AuthService.deleteAccount({ id: USER_WITH_PAYOUT } as any);
  assert.equal(authorized, true);
  assert.equal(requests, 1);
  assert.equal(result.success, true);
  assert.equal(result.superseded, true);
  assert.equal((await mockSupabaseClient.auth.getSession()).data.session?.user.id, OTHER_USER);
  await mockSupabaseClient.auth.dispose();
});
