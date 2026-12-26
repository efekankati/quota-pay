import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import Module from 'node:module';
import type { BillSession } from '../src/types/bill';

// No URL, credentials or network transport. npm ci --prefix scripts/database
const { PGlite } = createRequire(path.resolve('scripts/database/package.json'))('@electric-sql/pglite');
const folder = 'supabase/phase45';
const sql = (n: number) =>
  readFileSync(
    path.join(
      folder,
      readdirSync(folder).find((f) => f.startsWith('0' + n + '_'))!,
    ),
    'utf8',
  );
const host = '11111111-1111-4111-8111-111111111111';
const guest = '22222222-2222-4222-8222-222222222222';
const stranger = '33333333-3333-4333-8333-333333333333';
let db: InstanceType<typeof PGlite>;
async function rows(query: string, values: any[] = []) {
  return (await db.query(query, values)).rows;
}
async function count(table: string) {
  return (await rows('select count(*) as n from ' + table))[0].n;
}
async function abort(script: string, reason: RegExp) {
  try {
    await assert.rejects(db.exec(script), reason);
  } finally {
    await db.exec('rollback');
  }
}
async function initialize() {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create table auth.identities(user_id uuid references auth.users);
    insert into auth.users values ('${host}','owner@test.invalid'), ('${guest}','guest@test.invalid'), ('${stranger}','other@test.invalid');
    insert into auth.identities select id from auth.users;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to anon,authenticated,service_role;
    create table public.user_payout_details(user_id text primary key,iban text,iban_holder_name text,bank_name text,
      revtag text,paypal_username text,wisetag text);
    insert into public.user_payout_details values ('${host}','TEST123');
    grant select on public.user_payout_details to service_role;
    create table public.quota_accounts(user_id text primary key, encrypted_profile text);
    insert into public.quota_accounts values ('${host}','protected');
    create table public.user_account_state(user_id text primary key,preferences jsonb);
    insert into public.user_account_state values ('${host}','{"theme":"dark"}');
    create schema storage; create table storage.objects(name text); insert into storage.objects values ('avatar');
    create function public.get_organizer_payout_details(text) returns text language sql as $$select 'legacy'$$;
    create publication supabase_realtime for table public.user_account_state, public.user_payout_details;
  `);
}
async function legacy() {
  await db.exec(`
    create table bills(id uuid primary key default gen_random_uuid(), title text not null, total_amount numeric(12,2),
      status text check(status in ('pending','completed')), currency text, organizer_id text, organizer_email text,
      created_at timestamptz not null default now(),updated_at timestamptz default now(), deleted_at timestamptz);
    create table bill_splits(id uuid primary key default gen_random_uuid(), bill_id uuid not null references bills on delete cascade,
      guest_name text not null, amount numeric not null, status text default 'unpaid' check(status in ('paid','unpaid')),
      paid_at timestamptz, payment_method text, organizer_id text);
    alter table bills enable row level security; alter table bill_splits enable row level security;
    ${['bills', 'bill_splits']
      .map((t) =>
        ['select', 'insert', 'update', 'delete']
          .map(
            (op) =>
              'create policy legacy_' +
              op +
              ' on ' +
              t +
              ' for ' +
              op +
              (op === 'insert' ? ' with check(true);' : ' using(true);'),
          )
          .join(''),
      )
      .join('')}
    insert into bills(title,total_amount,status,currency,organizer_id)
    select jsonb_build_object('q_id','bill_old_'||i,'bill',jsonb_build_object('id','bill_old_'||i,
      'participants','[]'::jsonb,'items','[]'::jsonb))::text,1,'pending','EUR',
      case when i<=113 then 'user_me' when i<=129 then gen_random_uuid()::text
           when i<=132 then 'user_'||i else '${host}' end from generate_series(1,186) i;
    insert into bill_splits(bill_id,guest_name,amount) select id,'Test',1 from bills;
    insert into bills(title,total_amount,status,currency,organizer_id) values
      ('{"type":"quota_groups","userId":"${host}","q_id":"groups_${host}","groups":[{"id":"keep"}]}',0,'completed','EUR','${host}');
  `);
  const result = await db.exec(sql(1));
  const snapshot = result.find((r: any) => r.rows[0]?.snapshot_sha256)?.rows[0].snapshot_sha256;
  assert.match(snapshot, /^[a-f0-9]{64}$/);
  const approved = sql(2)
    .replace('REPLACE_WITH_REVIEWED_SHA256', snapshot)
    .replace('boolean := false', 'boolean := true');
  await abort(sql(2), /approval required/);
  await db.exec('update bills set total_amount=2 where total_amount=1');
  await abort(approved, /Snapshot changed/);
  await db.exec(
    'update bills set total_amount=1 where total_amount=2; create view unexpected as select * from bills',
  );
  await abort(approved, /dependency/);
  await db.exec(`drop view unexpected; create function unexpected() returns trigger language plpgsql as $$begin return old; end$$;
    create trigger unexpected before delete on bills for each row execute function unexpected()`);
  await abort(approved, /dependency/);
  await db.exec(
    'drop trigger unexpected on bills; create table unrelated(id uuid references bills on delete cascade)',
  );
  await abort(approved, /dependency/);
  await db.exec("drop table unrelated; insert into bills(title) values ('new')");
  await abort(approved, /inventory/);
  assert.equal(await count('bills'), 188);
  await db.exec("delete from bills where title='new'");
  assert.equal(await count('bill_splits'), 186);
  await db.exec(approved);
  assert.equal(await count('bills'), 1);
  assert.equal(await count('bill_splits'), 0);
  assert.equal(await count('quota_phase45.retired'), 186);
  assert.equal(JSON.parse((await rows('select title from bills'))[0].title).groups[0].id, 'keep');
  assert.equal(await count('auth.users'), 3);
  assert.equal(await count('auth.identities'), 3);
  assert.equal((await rows('select * from quota_accounts'))[0].encrypted_profile, 'protected');
  assert.equal((await rows('select * from user_account_state'))[0].preferences.theme, 'dark');
  assert.equal((await rows('select * from storage.objects'))[0].name, 'avatar');
  assert.equal((await rows('select * from user_payout_details'))[0].iban, 'TEST123');
  console.log(
    'Legacy snapshot, drift, fail-closed dependencies, protected group and account preservation passed',
  );
}

// Execute the production query chains as parameterized SQL, including their
// filters, conflict target, returning clauses and PostgreSQL errors.
async function role(name: string, uid = '') {
  await db.exec('reset role');
  await rows("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  await db.exec('set role ' + name);
}
const quoted = (name: string) => {
  assert.match(name, /^[a-z_]+$/);
  return '"' + name + '"';
};
let lastError: any;
function client(uid?: string) {
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: uid, email: 'guest@test.invalid' } } } }),
      getUser: async (id: string) => ({
        data: { user: [guest, host, stranger].includes(id) ? { id } : null },
      }),
    },
    from(table: string) {
      let op = 'select',
        cols = '*',
        limit = '',
        order = '',
        conflict = '';
      let payload: any;
      const params: any[] = [],
        where: string[] = [];
      const value = (x: unknown) => '$' + params.push(x);
      const q = {
        eq(k: string, v: any) {
          where.push(quoted(k) + '=' + value(v));
          return q;
        },
        in(k: string, v: any[]) {
          where.push(quoted(k) + ' in (' + v.map(value).join(',') + ')');
          return q;
        },
        is(k: string, v: any) {
          assert.equal(v, null);
          where.push(quoted(k) + ' is null');
          return q;
        },
        order(k: string) {
          order = ' order by ' + quoted(k) + ' desc';
          return q;
        },
        limit(n: number) {
          limit = ' limit ' + n;
          return q;
        },
        update(x: any) {
          op = 'update';
          payload = x;
          return q;
        },
        insert(x: any) {
          op = 'insert';
          payload = [x];
          return q;
        },
        upsert(x: any, opts: any) {
          op = 'insert';
          payload = x;
          conflict = opts.onConflict;
          return q;
        },
        delete() {
          op = 'delete';
          return q;
        },
        select(x: string) {
          cols = x;
          return q;
        },
        async maybeSingle() {
          const r = await run();
          return { ...r, data: r.data?.[0] };
        },
        then(ok: any, fail: any) {
          return run().then(ok, fail);
        },
      };
      async function run() {
        await role(uid ? 'authenticated' : 'service_role', uid);
        const t = quoted(table);
        let query = 'select ' + cols + ' from ' + t;
        if (op === 'update')
          query =
            'update ' +
            t +
            ' set ' +
            Object.keys(payload)
              .map((k) => quoted(k) + '=' + value(payload[k]))
              .join(',');
        if (op === 'delete') query = 'delete from ' + t;
        if (op === 'insert') {
          const keys = Object.keys(payload[0]);
          query =
            'insert into ' +
            t +
            ' (' +
            keys.map(quoted).join(',') +
            ') values ' +
            payload.map((x: any) => '(' + keys.map((k) => value(x[k])).join(',') + ')').join(',');
          if (conflict)
            query +=
              ' on conflict (' +
              quoted(conflict) +
              ') do update set ' +
              keys.map((k) => quoted(k) + '=excluded.' + quoted(k)).join(',');
        }
        if (where.length) query += ' where ' + where.join(' and ');
        query += op === 'select' ? order + limit : ' returning ' + cols;
        try {
          return { data: await rows(query, params), error: null };
        } catch (error) {
          lastError = error;
          return { data: null, error };
        } finally {
          await db.exec('reset role');
        }
      }
      return q;
    },
  };
}

const original = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name.startsWith('https://esm.sh/')) return { createClient: () => client() };
  if (name.endsWith('/supabaseClient')) return { getSupabaseClient: () => null };
  if (name === 'react-native') return { Platform: { OS: 'android' }, AppState: {}, NativeModules: {} };
  if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return original.call(this, name, ...args);
};
const { BillSyncServiceImpl } = require('../src/services/sync/BillSyncService');
const { calculateBillAllocation } = require('../src/utils/settlementIntegrity');
const { generateBillId } = require('../src/utils/billId');
type Handler = (req: Request) => Promise<Response>;
let handler: Handler;
(globalThis as any).Deno = {
  env: { get: () => 'synthetic' },
  serve: (fn: Handler) => {
    handler = fn;
  },
};
require('../supabase/functions/guest-bill-sync/index.ts');
const sync = handler!;
require('../supabase/functions/get-payout-details/index.ts');
const payout = handler!;
(Module as any)._load = original;
async function invoke(fn: Handler, body: object, uid?: string) {
  const res = await fn(
    new Request('https://fixture.invalid', {
      method: 'POST',
      headers: uid ? { authorization: 'Bearer ' + uid } : {},
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, ...(await res.json()) };
}

function fixture(id = generateBillId()): BillSession {
  return {
    id,
    organizerId: host,
    currency: 'EUR',
    title: 'Lunch',
    restaurantName: 'Test',
    createdAt: '2026-01-01',
    status: 'collecting',
    splitMode: 'by_item',
    tipPercentage: 0,
    copertoPerPerson: 0,
    participants: [host, 'part_alice', 'part_open'].map((key, i) => ({
      id: key,
      name: 'Diner ' + i,
      isOrganizer: !i,
      status: 'pending',
      userId: [host, guest, undefined][i],
    })),
    items: [12, 5, 3].map((amount, i) => ({
      id: 'item_' + i,
      name: 'Dish',
      rawText: 'Dish',
      isCoperto: false,
      vatRate: 0,
      quantity: 1,
      unitPrice: amount,
      totalPrice: amount,
      assignedParticipantIds: i === 1 ? [] : [host],
      ...(i === 0 ? { originalPrice: 14, discountAmount: 2 } : {}),
    })),
    taxSummary: { grandTotal: 20, subtotal: 20, totalVat: 0, discount: 0, copertoTotal: 0, serviceCharge: 0 },
  };
}
async function loadBill(id: string) {
  const [b] = await rows('select * from bills where sync_id=$1', [id]);
  return JSON.parse(b.title).bill;
}
async function verifyAmounts(id: string) {
  const bill = await loadBill(id);
  const a = calculateBillAllocation(bill);
  assert.equal(
    Number((await rows('select total_amount from bills where sync_id=$1', [id]))[0].total_amount),
    a.payableTotal,
  );
  const splits = await rows('select * from bill_splits where bill_id=$1', [id]);
  assert.equal(splits.length, bill.participants.length);
  for (const s of splits) assert.equal(Number(s.owed_amount), a.byParticipantId[s.participant_id].totalDue);
}
async function privacy(id: string) {
  const q = ' where sync_id=$1';
  const [split] = await rows("select * from bill_splits where bill_id=$1 and participant_id='part_alice'", [
    id,
  ]);
  assert.ok(split);
  for (const uid of [guest, stranger, '']) {
    await role(uid ? 'authenticated' : 'anon', uid);
    for (const stmt of [
      'select * from bills' + q,
      'update bills set organizer_id=auth.uid()::text' + q,
      'delete from bills' + q,
      'select * from bill_splits where bill_id=$1',
      "update bill_splits set status='paid' where bill_id=$1",
      'delete from bill_splits where bill_id=$1',
    ]) {
      if (uid)
        assert.deepEqual(await rows(stmt.startsWith('select') ? stmt : stmt + ' returning id', [id]), []);
      else await assert.rejects(rows(stmt, [id]), /permission denied/);
    }
    await assert.rejects(rows("select public.get_organizer_payout_details('bill')"), /permission denied/);
    await assert.rejects(rows('select * from quota_phase45.retired'), /permission denied/);
    const forged = fixture();
    await assert.rejects(
      rows(
        "insert into bills(title,organizer_id,status,total_amount,currency) values($1,$2,'pending',1,'EUR')",
        [JSON.stringify({ q_id: forged.id, bill: forged }), host],
      ),
      /row-level security|permission denied/,
    );
    await assert.rejects(
      rows(
        'insert into bill_splits(id,bill_id,participant_id,participant_name,organizer_id,owed_amount) values($1,$2,$3,$4,$5,1)',
        [split.id, id, split.participant_id, split.participant_name, uid || host],
      ),
      /row-level security|permission denied|no rows/,
    );
    await db.exec('reset role');
    assert.equal((await loadBill(id)).organizerId, host);
    assert.equal((await rows('select status from bill_splits where id=$1', [split.id]))[0].status, 'unpaid');
  }
  await role('authenticated', host);
  await assert.rejects(rows('update bills set organizer_id=$2' + q, [id, stranger]), /Immutable/);
  await assert.rejects(
    rows("update bill_splits set status='pending_confirmation' where id=$1", [split.id]),
    /check constraint/,
  );
  await assert.rejects(
    rows('update bill_splits set paid_at=now() where id=$1', [split.id]),
    /check constraint/,
  );
  await assert.rejects(rows("update bill_splits set status='paid' where id=$1", [split.id]), /Unconfirmed/);
  await assert.rejects(
    rows('update bill_splits set organizer_id=$2 where id=$1', [split.id, stranger]),
    /Immutable/,
  );
  await db.exec('reset role');
}

async function exercise(upgraded: boolean) {
  const service = new BillSyncServiceImpl(() => client(host));
  const save = (bill: BillSession, create = false, writeId = generateBillId()) =>
    service.saveBillToCloud(bill, undefined, { create, writeId });
  if (upgraded) {
    let rejected = 0;
    assert.equal(
      await service.saveBillToCloud(fixture('bill_old_1'), undefined, {
        create: true,
        onRejected: (code: number) => {
          rejected = code;
        },
      }),
      false,
    );
    assert.equal(lastError.code, 'QP045');
    assert.equal(rejected, 404);
    assert.equal(await count("bills where sync_id='bill_old_1'"), 0);
  }
  const manual = {
    ...fixture(),
    isManual: true,
    manualTotalAmount: 10.01,
    splitMode: 'even' as const,
    items: [],
  };
  assert.equal(await save(manual, true), true);
  await verifyAmounts(manual.id);
  const external = (await rows('select id,row_id from bill_splits where bill_id=$1', [manual.id]))[0];
  assert.notEqual(external.id, external.row_id);
  await role('service_role');
  await assert.rejects(
    rows('update bill_splits set bill_id=$1 where id=$2', ['bill_another', external.id]),
    /Immutable/,
  );
  await db.exec('reset role');
  const precise = fixture();
  precise.currency = 'KWD';
  precise.items[1].totalPrice = precise.items[1].unitPrice = 5.123;
  precise.items[1].assignedParticipantIds = ['part_alice'];
  precise.taxSummary.grandTotal = precise.taxSummary.subtotal = 20.123;
  assert.equal(await save(precise, true), true);
  await verifyAmounts(precise.id);
  assert.equal(
    Number(
      (
        await rows("select owed_amount from bill_splits where bill_id=$1 and participant_id='part_alice'", [
          precise.id,
        ])
      )[0].owed_amount,
    ),
    5.123,
  );
  await role('authenticated', host);
  await rows('delete from bills where sync_id=$1', [precise.id]);
  await db.exec('reset role');
  const receipt = fixture(),
    id = receipt.id;
  // Real DB constraint failure after parent commit. Repair must reuse hostWriteId.
  await db.exec("alter table bill_splits add constraint interrupted check(bill_id<>'" + id + "')");
  const write = generateBillId();
  assert.equal(await save(receipt, true, write), false);
  assert.equal(lastError.code, '23514');
  assert.equal(await count("bill_splits where bill_id='" + id + "'"), 0);
  const committed = await loadBill(id);
  assert.deepEqual(committed.items, receipt.items);
  await db.exec('alter table bill_splits drop constraint interrupted');
  assert.equal(await save(receipt, true, write), true);
  assert.equal(await save(receipt, true, write), true);
  assert.equal((await loadBill(id)).syncRevision, committed.syncRevision);
  await verifyAmounts(id);
  committed.items[0].name = 'Updated';
  committed.items.pop();
  committed.taxSummary.grandTotal = committed.taxSummary.subtotal = 17;
  assert.equal(await save(committed), true);
  assert.deepEqual((await loadBill(id)).items, committed.items);
  await verifyAmounts(id);
  const fetch = { action: 'fetch_bill', billId: id };
  const claim = { action: 'claim_or_update', billId: id, actorParticipantId: 'part_alice' };
  const view = (await invoke(sync, fetch, guest)).bill;
  view.items[1].assignedParticipantIds = ['part_alice'];
  view.organizerIban = 'FORGED';
  assert.equal((await invoke(sync, { ...claim, bill: view }, guest)).status, 200);
  assert.equal((await loadBill(id)).organizerIban, undefined);
  assert.deepEqual((await loadBill(id)).items[1].assignedParticipantIds, ['part_alice']);
  const due = calculateBillAllocation(await loadBill(id)).byParticipantId.part_alice.totalDue;
  assert.equal(due, 5);
  const report = (await invoke(sync, fetch, guest)).bill;
  Object.assign(report.participants[1], {
    status: 'pending_confirmation',
    paidAmount: due,
    paymentMethod: 'cash',
  });
  assert.equal((await invoke(sync, { ...claim, bill: report }, stranger)).status, 403);
  assert.equal((await invoke(sync, { ...claim, bill: report }, guest)).status, 200);
  assert.equal((await loadBill(id)).participants[1].status, 'pending_confirmation');
  const readSplit = async () =>
    (
      await rows("select status,paid_at from bill_splits where bill_id=$1 and participant_id='part_alice'", [
        id,
      ])
    )[0];
  assert.deepEqual(await readSplit(), { status: 'unpaid', paid_at: null });
  await privacy(id);
  report.participants[1].status = 'paid';
  assert.equal((await invoke(sync, { ...claim, bill: report }, guest)).status, 422);
  const next = await loadBill(id);
  Object.assign(next.participants[1], { status: 'paid', paid: true, paidAt: new Date().toISOString() });
  assert.equal(await save(next), true);
  assert.equal((await readSplit()).status, 'paid');
  assert.ok((await readSplit()).paid_at);
  await role('service_role');
  await assert.rejects(
    rows(
      "update bill_splits set status='unpaid',paid_at=null,payment_method=null where bill_id=$1 and participant_id='part_alice'",
      [id],
    ),
    /Stale/,
  );
  await db.exec('reset role');
  await verifyAmounts(id);
  assert.equal((await invoke(payout, fetch, stranger)).payout, null);
  assert.equal((await invoke(payout, fetch)).payout, null);
  assert.equal((await invoke(payout, fetch, guest)).payout.iban, 'TEST123');
  const seatKey = 'ab'.repeat(32);
  const open = (await invoke(sync, fetch)).bill;
  assert.equal(open.participants[1].paidAmount, undefined);
  assert.equal(
    (await invoke(sync, { ...claim, bill: open, actorParticipantId: 'part_open', claimSeat: true, seatKey }))
      .status,
    200,
  );
  assert.equal((await invoke(payout, { ...fetch, seatKey })).payout.iban, 'TEST123');
  assert.equal((await invoke(payout, { ...fetch, seatKey: 'cd'.repeat(32) })).payout, null);
  assert.equal(await service.deleteBillInCloud(id, host), true);
  assert.equal((await invoke(sync, fetch)).bill, null);
  assert.equal((await invoke(payout, fetch, guest)).payout, null);
  assert.equal((await service.restoreDeletedBillInCloud(id, host)).id, id);
  await verifyAmounts(id);
  const verification = await db.exec(sql(5));
  for (const result of verification.slice(
    verification.findIndex((r: any) => r.rows[0]?.retired !== undefined),
    -1,
  )) {
    if (result.rows[0]?.retired !== undefined) assert.equal(result.rows[0].resurrected, 0);
    else assert.deepEqual(result.rows, []);
  }
  const rollback = sql(6).replace('boolean := false', 'boolean := true');
  await abort(sql(6), /approval required/);
  await abort(rollback, /New financial data/);
  await role('authenticated', host);
  assert.equal((await rows('delete from bill_splits where bill_id=$1 returning id', [manual.id])).length, 3);
  assert.equal(
    (await rows('delete from bills where sync_id in ($1,$2) returning id', [manual.id, id])).length,
    2,
  );
  assert.equal(await count('bill_splits'), 0);
  await db.exec('reset role');
  await db.exec(rollback);
  assert.equal(
    (
      await rows(
        "select udt_name from information_schema.columns where table_name='bill_splits' and column_name='id'",
      )
    )[0].udt_name,
    'uuid',
  );
  console.log(
    (upgraded ? 'Upgraded' : 'Clean') +
      ' schema, production sync, Edge, RLS, allocations, retries and guarded rollback passed',
  );
}

async function main() {
  for (const upgraded of [true, false]) {
    await initialize();
    try {
      if (upgraded) await legacy();
      await db.exec(sql(3));
      await db.exec(sql(4));
      await exercise(upgraded);
    } finally {
      await db.close();
    }
  }
}
main().catch((e) => {
  console.error(e.message, e.where, e.stack?.slice(0, 800), lastError?.message);
  process.exitCode = 1;
});
