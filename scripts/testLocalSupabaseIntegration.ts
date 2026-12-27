import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { createClient } from '@supabase/supabase-js';
import type { BillSession } from '../src/types/bill';
import {
  assertLocalUrl,
  getPgVersion,
  provisionSyntheticUser,
  runPsql,
  signLocalJwt,
  startFunctionsServe,
  startLocalSupabase,
  stopLocalSupabase,
  type LocalSupabaseEnv,
} from './localSupabaseHarness';

const PHASE45_DIR = 'supabase/phase45';
const readPhase45 = (name: string) => readFileSync(path.join(PHASE45_DIR, name), 'utf8');

// Load production pure calculation helpers + BillSyncService without React Native runtime
const origLoad = (Module as any)._load;
(Module as any)._load = function (name: string, ...args: unknown[]) {
  if (name === 'react-native') return { Platform: { OS: 'web' }, AppState: {}, NativeModules: {} };
  if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
  return origLoad.call(this, name, ...args);
};
const { calculateBillAllocation, projectBillSplit } = require('../src/utils/settlementIntegrity') as typeof import('../src/utils/settlementIntegrity');
const { BillSyncServiceImpl } = require('../src/services/sync/BillSyncService') as typeof import('../src/services/sync/BillSyncService');
const { generateBillId } = require('../src/utils/billId') as typeof import('../src/utils/billId');
(Module as any)._load = origLoad;

function seedCleanAppSchema(env: LocalSupabaseEnv, ownerId: string, guestId: string, strangerId: string) {
  runPsql(env, readPhase45('03_schema_alignment.sql'));
  runPsql(env, readPhase45('04_rls_hardening.sql'));
  runPsql(env, readPhase45('07_activate_client_cache_cleanup.sql').replace('boolean := false', 'boolean := true'));

  runPsql(env, `
begin;
create table if not exists public.quota_accounts (
  email_sha256 text primary key,
  user_id text not null,
  password_hash text not null,
  encrypted_profile text not null,
  provider text not null default 'email',
  schema_version int not null default 3,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.quota_accounts enable row level security;
drop policy if exists qa_all on public.quota_accounts;
create policy qa_all on public.quota_accounts for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.quota_accounts to authenticated, service_role;

create table if not exists public.user_account_state (
  user_id text primary key,
  bill_groups jsonb not null default '[]'::jsonb,
  notification_state jsonb not null default '{"readIds":[]}'::jsonb,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_account_state enable row level security;
drop policy if exists uas_all on public.user_account_state;
create policy uas_all on public.user_account_state for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_account_state to authenticated, service_role;

create table if not exists public.user_payout_details (
  user_id text primary key,
  iban text,
  iban_holder_name text,
  bank_name text,
  revtag text,
  paypal_username text,
  wisetag text,
  updated_at timestamptz not null default now()
);
alter table public.user_payout_details enable row level security;
drop policy if exists upd_all on public.user_payout_details;
create policy upd_all on public.user_payout_details for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_payout_details to authenticated, service_role;

create table if not exists public.user_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  expo_push_token text not null,
  platform text not null check (platform in ('ios','android','web')),
  reminders_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, expo_push_token)
);
alter table public.user_push_tokens enable row level security;
drop policy if exists upt_all on public.user_push_tokens;
create policy upt_all on public.user_push_tokens for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_push_tokens to authenticated, service_role;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('receipt-images', 'receipt-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

drop policy if exists ri_sel on storage.objects;
create policy ri_sel on storage.objects for select to authenticated
  using (bucket_id = 'receipt-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists ri_ins on storage.objects;
create policy ri_ins on storage.objects for insert to authenticated
  with check (bucket_id = 'receipt-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists ri_upd on storage.objects;
create policy ri_upd on storage.objects for update to authenticated
  using (bucket_id = 'receipt-images' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipt-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists ri_del on storage.objects;
create policy ri_del on storage.objects for delete to authenticated
  using (bucket_id = 'receipt-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Seed retired synthetic bill ID for resurrection rejection test
insert into quota_phase45.retired(sync_id) values ('bill_retired_interop_1') on conflict do nothing;

-- Seed synthetic payout & account state
insert into public.user_payout_details(user_id, iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag) values
  ('${ownerId}', 'DE89370400440532013000', 'Organizer One', 'Synth Bank', '@orgone', 'orgonepay', '@orgonewise'),
  ('${strangerId}', 'IT60X0542811101000000123456', 'Stranger User', 'Other Bank', '@stranger', 'strangerpay', '@strangerwise')
on conflict (user_id) do nothing;

insert into public.user_push_tokens(user_id, expo_push_token, platform, reminders_enabled) values
  ('${guestId}', 'ExponentPushToken[valid_guest]', 'android', true),
  ('${guestId}', 'ExponentPushToken[unreg_guest]', 'android', true)
on conflict do nothing;

commit;
`);
}

async function startPushDouble(): Promise<{
  url: string;
  received: Array<any[]>;
  close: () => Promise<void>;
}> {
  const received: Array<any[]> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += String(chunk); });
    req.on('end', () => {
      const batch = JSON.parse(body || '[]') as any[];
      received.push(batch);
      const data = batch.map((msg) =>
        String(msg?.to || '').includes('unreg_guest')
          ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
          : { status: 'ok', id: 'ticket_synth' }
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', () => resolve()));
  const addr = server.address() as { port: number };
  return {
    url: `http://host.docker.internal:${addr.port}/push`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function callFn(
  env: LocalSupabaseEnv,
  name: string,
  opts: { method?: string; bearer?: string; body?: unknown; apikey?: string } = {}
) {
  assertLocalUrl('Edge Functions', env.functionsUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (opts.apikey !== '') {
    headers.apikey = opts.apikey || env.anonKey;
  }
  if (opts.bearer) {
    headers.Authorization = `Bearer ${opts.bearer}`;
  }
  const res = await fetch(`${env.functionsUrl}/${name}`, {
    method: opts.method || 'POST',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, text };
}

async function waitForFunctionsReady(env: LocalSupabaseEnv, stopCheck: () => string) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${env.functionsUrl}/guest-bill-sync`, { method: 'OPTIONS' });
      if (r.status === 200 || r.status === 204) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Edge functions did not become ready:\n${stopCheck()}`);
}

function makeBill(id: string, organizerId: string, currency = 'EUR', overrides: Partial<BillSession> = {}): BillSession {
  return {
    id,
    title: `Interop ${currency}`,
    restaurantName: `Venue ${currency}`,
    createdAt: new Date().toISOString(),
    currency,
    organizerId,
    status: 'collecting',
    splitMode: 'by_item',
    tipPercentage: 0,
    copertoPerPerson: 0,
    participants: [
      { id: organizerId, name: 'Organizer', isOrganizer: true, status: 'pending', userId: organizerId },
    ],
    items: [
      {
        id: 'item_shared_3',
        name: 'Shared Bottle',
        rawText: '3 Shared Bottle',
        quantity: 3,
        unitPrice: currency === 'JPY' ? 300 : 10,
        totalPrice: currency === 'JPY' ? 900 : 30,
        vatRate: 0,
        isCoperto: false,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
      {
        id: 'item_host_1',
        name: 'Host Dish',
        rawText: '1 Host Dish',
        quantity: 1,
        unitPrice: currency === 'JPY' ? 500 : 20,
        totalPrice: currency === 'JPY' ? 500 : 20,
        vatRate: 0,
        isCoperto: false,
        assignedParticipantIds: [organizerId],
      },
    ],
    taxSummary: {
      grandTotal: currency === 'JPY' ? 1400 : 50,
      subtotal: currency === 'JPY' ? 1400 : 50,
      totalVat: 0,
      discount: 0,
      copertoTotal: 0,
      serviceCharge: 0,
    },
    ...overrides,
  };
}

async function authenticatedClient(env: LocalSupabaseEnv, email: string, password: string) {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  const client = createClient(env.apiUrl, env.anonKey, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  assert.ok(data?.session?.access_token, `Missing GoTrue session for ${email}`);
  await client.realtime.setAuth(data.session.access_token);
  return client;
}

async function run() {
  const env = startLocalSupabase(process.cwd());
  const pushDouble = await startPushDouble();
  let fnServer: ReturnType<typeof startFunctionsServe> | null = null;
  let fnLogs = '';
  const report: Record<string, any> = {
    startedAt: new Date().toISOString(),
    pgVersion: getPgVersion(env),
    verifyJwtMode: 'production-equivalent (verify_jwt = true; NO --no-verify-jwt)',
    checks: {},
  };

  try {
    const owner = await provisionSyntheticUser(env, { email: 'org_int@rehearsal.invalid', password: 'SynthPass!12345' });
    const guest = await provisionSyntheticUser(env, { email: 'guest_int@rehearsal.invalid', password: 'SynthPass!12345' });
    const stranger = await provisionSyntheticUser(env, { email: 'stranger_int@rehearsal.invalid', password: 'SynthPass!12345' });
    const doomed = await provisionSyntheticUser(env, { email: 'doomed_int@rehearsal.invalid', password: 'SynthPass!12345' });

    seedCleanAppSchema(env, owner.id, guest.id, stranger.id);
    await new Promise((r) => setTimeout(r, 1500));

    // Seed storage (>100 objects across nested folders to exercise real Storage pagination)
    // + payout + bills for doomed user BEFORE delete-account test
    const doomedClient = await authenticatedClient(env, doomed.email, 'SynthPass!12345');
    const upload1 = await doomedClient.storage.from('receipt-images').upload(`${doomed.id}/avatar/1.jpg`, new Uint8Array([1, 2, 3]), { contentType: 'image/jpeg', upsert: true });
    assert.ifError(upload1.error);
    const upload2 = await doomedClient.storage.from('receipt-images').upload(`${doomed.id}/bill_del/nested/2.jpg`, new Uint8Array([4, 5, 6]), { contentType: 'image/jpeg', upsert: true });
    assert.ifError(upload2.error);
    // Insert 103 additional synthetic objects under doomed's prefix via batches so Storage pagination (>100) runs against real Supabase Storage
    const batchUploads = Array.from({ length: 103 }, (_, i) =>
      `${doomed.id}/paged/img_${String(i).padStart(3, '0')}.jpg`
    );
    for (let i = 0; i < batchUploads.length; i += 20) {
      await Promise.all(
        batchUploads.slice(i, i + 20).map(async (objPath) => {
          const r = await doomedClient.storage.from('receipt-images').upload(objPath, new Uint8Array([7]), { contentType: 'image/jpeg', upsert: true });
          assert.ifError(r.error);
        })
      );
    }
    const ownerClient = await authenticatedClient(env, owner.email, 'SynthPass!12345');
    const ownerUpload = await ownerClient.storage.from('receipt-images').upload(`${owner.id}/avatar/keep.jpg`, new Uint8Array([9, 9, 9]), { contentType: 'image/jpeg', upsert: true });
    assert.ifError(ownerUpload.error);

    runPsql(env, `
      insert into public.user_payout_details(user_id, iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag)
        values ('${doomed.id}', 'FR1420041010050500013M02606', 'Doomed Synth', 'Doom Bank', '@doom', 'doompay', '@doomwise');
      insert into public.user_account_state(user_id, preferences) values ('${doomed.id}', '{"theme":"light"}');
      insert into public.user_push_tokens(user_id, expo_push_token, platform) values ('${doomed.id}', 'ExponentPushToken[doomed]', 'android');
      insert into public.quota_accounts(email_sha256, user_id, password_hash, encrypted_profile) values ('hash_doomed', '${doomed.id}', 'pbkdf2_sha256$s$d', 'qenc_v1$doomed');
      insert into public.bills(title, total_amount, status, currency, organizer_id) values
        (jsonb_build_object('q_id','bill_doomed_1','bill',jsonb_build_object('id','bill_doomed_1','organizerId','${doomed.id}','participants','[]'::jsonb,'items','[]'::jsonb))::text, 20, 'pending', 'EUR', '${doomed.id}');
    `);

    // Start real Edge Runtime with production-equivalent verify_jwt = true
    fnServer = startFunctionsServe(env, { EXPO_PUSH_API_URL: pushDouble.url });
    fnServer.process.stdout.on('data', (d) => { fnLogs += String(d); });
    fnServer.process.stderr.on('data', (d) => { fnLogs += String(d); });
    await waitForFunctionsReady(env, () => fnLogs.slice(-3000));
    console.log('[interop] Real Edge Functions serving with verify_jwt = true');

    // Subscribe independent Realtime channels (organizer + stranger isolation check)
    const orgBillEvents: any[] = [];
    const strangerBillEvents: any[] = [];
    const orgChannel = ownerClient
      .channel('org_interop_bills')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, (p) => orgBillEvents.push(p));
    const strangerClient = await authenticatedClient(env, stranger.email, 'SynthPass!12345');
    const strangerChannel = strangerClient
      .channel('stranger_interop_bills')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, (p) => strangerBillEvents.push(p));

    await Promise.all([
      new Promise<void>((res, rej) => orgChannel.subscribe((s) => { if (s === 'SUBSCRIBED') res(); else if (s === 'CHANNEL_ERROR') rej(new Error('org RT error')); })),
      new Promise<void>((res, rej) => strangerChannel.subscribe((s) => { if (s === 'SUBSCRIBED') res(); else if (s === 'CHANNEL_ERROR') rej(new Error('stranger RT error')); })),
    ]);

    const orgSync = new BillSyncServiceImpl(() => ownerClient);

    // 1. Verify retired ID rejection (QP045)
    assert.equal(await orgSync.saveBillToCloud(makeBill('bill_retired_interop_1', owner.id), undefined, { create: true }), false);

    // 2. Organizer creates live bill (includes organizerIban so guest-bill-sync projection redaction is tested end-to-end)
    const liveBill = makeBill(generateBillId(), owner.id, 'EUR', {
      organizerIban: 'DE89370400440532013000',
    });
    assert.equal(await orgSync.saveBillToCloud(liveBill, undefined, { create: true }), true);
    report.checks.billCreated = true;

    // 3. Gateway JWT enforcement (missing & forged/expired JWT rejected with 401)
    const expiredJwt = signLocalJwt(env.jwtSecret, { sub: owner.id, role: 'authenticated', email: owner.email }, -120);
    for (const fn of ['guest-bill-sync', 'get-payout-details', 'send-payment-reminders', 'delete-account']) {
      const missingAuth = await callFn(env, fn, { body: { action: 'fetch_bill', billId: liveBill.id }, apikey: '' });
      assert.equal(missingAuth.status, 401, `${fn} must reject missing auth at gateway`);
      const badJwt = await callFn(env, fn, { bearer: expiredJwt, body: { action: 'fetch_bill', billId: liveBill.id } });
      assert.equal(badJwt.status, 401, `${fn} must reject expired JWT at gateway`);
    }
    report.checks.gatewayVerifyJwt = 'PASSED';

    // 4. Guest 1 (signed-out, anonKey + seatKey1) and Guest 2 (signed-out, anonKey + seatKey2) join independently
    const seatKey1 = 'aa'.repeat(32);
    const seatKey2 = 'bb'.repeat(32);
    const view1 = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: liveBill.id } });
    assert.equal(view1.status, 200);
    assert.equal(view1.json.bill.organizerIban, undefined, 'Unbound viewer must never see IBAN');

    const join1Payload = structuredClone(view1.json.bill);
    join1Payload.participants.push({ id: 'part_g1', name: 'Guest One', isOrganizer: false, status: 'pending' });
    join1Payload.items[0].assignedParticipantIds = ['part_g1'];
    join1Payload.items[0].claimedQuantities = { part_g1: 2 };
    const join1Res = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g1', seatKey: seatKey1, bill: join1Payload },
    });
    assert.equal(join1Res.status, 200);
    assert.equal(join1Res.json.bill.viewer.participantId, 'part_g1');
    assert.equal(join1Res.json.bill.organizerIban, 'DE89370400440532013000');

    // Wrong seatKey rejected (403)
    const wrongKey = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g1', seatKey: 'cc'.repeat(32), bill: join1Res.json.bill },
    });
    assert.equal(wrongKey.status, 403);

    // Guest 2 tries to over-claim (2 of 3 when 2 already claimed -> rejected 422), then claims remaining 1
    const view2 = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: liveBill.id } });
    const overClaim = structuredClone(view2.json.bill);
    overClaim.participants.push({ id: 'part_g2', name: 'Guest Two', isOrganizer: false, status: 'pending' });
    overClaim.items[0].assignedParticipantIds.push('part_g2');
    overClaim.items[0].claimedQuantities.part_g2 = 2;
    const overRes = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g2', seatKey: seatKey2, bill: overClaim },
    });
    assert.equal(overRes.status, 422, 'Over-claiming qty > item.quantity must fail with 422');

    overClaim.items[0].claimedQuantities.part_g2 = 1;
    const g2Join = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g2', seatKey: seatKey2, bill: overClaim },
    });
    assert.equal(g2Join.status, 200);
    assert.equal(g2Join.json.bill.viewer.participantId, 'part_g2');

    // Bound authenticated guest joins too (for reminder test!)
    const viewG3 = await callFn(env, 'guest-bill-sync', { bearer: guest.accessToken, body: { action: 'fetch_bill', billId: liveBill.id } });
    const g3Payload = structuredClone(viewG3.json.bill);
    g3Payload.participants.push({ id: 'part_g3', name: 'Auth Guest', isOrganizer: false, status: 'pending', userId: guest.id });
    const g3Join = await callFn(env, 'guest-bill-sync', {
      bearer: guest.accessToken,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g3', bill: g3Payload },
    });
    assert.equal(g3Join.status, 200);

    // 5. Guest 1 submits offline-queued payment report (pending_confirmation in JSON; SQL split stays unpaid)
    const g1Refresh = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: liveBill.id, seatKey: seatKey1 } });
    const g1Due = calculateBillAllocation(g1Refresh.json.bill).byParticipantId.part_g1.totalDue;
    assert.equal(g1Due, 20);
    const g1Report = structuredClone(g1Refresh.json.bill);
    const g1Seat = g1Report.participants.find((p: any) => p.id === 'part_g1');
    Object.assign(g1Seat, { status: 'pending_confirmation', paidAmount: g1Due, paymentMethod: 'revolut' });
    const reportRes = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g1', seatKey: seatKey1, bill: g1Report },
    });
    assert.equal(reportRes.status, 200);

    const g1SplitBefore = runPsql(env, `select status || ':' || coalesce(paid_at::text,'null') from public.bill_splits where bill_id='${liveBill.id}' and participant_id='part_g1';`, { tuplesOnly: true }).stdout.trim();
    assert.equal(g1SplitBefore, 'unpaid:null', 'Pending report MUST stay unpaid in SQL bill_splits');

    // Guest self-confirmation must be rejected (422)
    g1Seat.status = 'paid';
    const selfConfirm = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: liveBill.id, actorParticipantId: 'part_g1', seatKey: seatKey1, bill: g1Report },
    });
    assert.equal(selfConfirm.status, 422);

    // 6. Payout visibility matrix via get-payout-details
    assert.equal((await callFn(env, 'get-payout-details', { bearer: owner.accessToken, body: { billId: liveBill.id } })).json.payout.iban, 'DE89370400440532013000');
    assert.equal((await callFn(env, 'get-payout-details', { bearer: env.anonKey, body: { billId: liveBill.id, seatKey: seatKey1 } })).json.payout.iban, 'DE89370400440532013000');
    assert.equal((await callFn(env, 'get-payout-details', { bearer: guest.accessToken, body: { billId: liveBill.id } })).json.payout.iban, 'DE89370400440532013000');
    assert.equal((await callFn(env, 'get-payout-details', { bearer: env.anonKey, body: { billId: liveBill.id, seatKey: 'dd'.repeat(32) } })).json.payout, null);
    assert.equal((await callFn(env, 'get-payout-details', { bearer: stranger.accessToken, body: { billId: liveBill.id } })).json.payout, null);
    report.checks.payoutVisibility = 'PASSED';

    // 7. Organizer confirms Guest 1 payment + duplicate confirmation idempotency
    const orgRow = JSON.parse(runPsql(env, `select title from public.bills where sync_id='${liveBill.id}';`, { tuplesOnly: true }).stdout.trim()).bill as BillSession;
    const paidAtIso = new Date().toISOString();
    const orgConfirmed: BillSession = {
      ...orgRow,
      participants: orgRow.participants.map((p) =>
        p.id === 'part_g1' ? { ...p, status: 'paid', paid: true, paidAmount: g1Due, paidCurrency: 'EUR', paidAt: paidAtIso } : p
      ),
    };
    let acceptedConfirm: BillSession | undefined;
    assert.equal(
      await orgSync.saveBillToCloud(orgConfirmed, undefined, { onAccepted: (b: BillSession) => { acceptedConfirm = b; } }),
      true
    );
    const paidAt1 = runPsql(env, `select paid_at::text from public.bill_splits where bill_id='${liveBill.id}' and participant_id='part_g1';`, { tuplesOnly: true }).stdout.trim();
    assert.ok(paidAt1.length > 0);
    // Stale duplicate write with old hostRevision is rejected cleanly by CAS;
    // re-saving the accepted paid snapshot is idempotent and preserves exact paid_at.
    assert.equal(await orgSync.saveBillToCloud(orgConfirmed), false);
    assert.equal(await orgSync.saveBillToCloud(acceptedConfirm!), true);
    const paidAt2 = runPsql(env, `select paid_at::text from public.bill_splits where bill_id='${liveBill.id}' and participant_id='part_g1';`, { tuplesOnly: true }).stdout.trim();
    assert.equal(paidAt2, paidAt1, 'Duplicate confirmation must stay idempotent');

    // Give guest an owed positive share on a second bill so send-payment-reminders actually triggers
    const remindBill = makeBill(generateBillId(), owner.id, 'EUR', {
      splitMode: 'even',
      manualTotalAmount: 40,
      items: [],
      participants: [
        { id: owner.id, name: 'Organizer', isOrganizer: true, status: 'paid', paidAmount: 20, paidCurrency: 'EUR', userId: owner.id },
        { id: 'part_debtor', name: 'Debtor Guest', isOrganizer: false, status: 'pending', userId: guest.id },
      ],
    });
    assert.equal(await orgSync.saveBillToCloud(remindBill, undefined, { create: true }), true);

    // 8. send-payment-reminders authorization + local push double + DeviceNotRegistered cleanup
    assert.equal((await callFn(env, 'send-payment-reminders', { bearer: env.anonKey })).status, 403);
    assert.equal((await callFn(env, 'send-payment-reminders', { bearer: owner.accessToken })).status, 403);
    const remRes = await callFn(env, 'send-payment-reminders', { bearer: env.serviceRoleKey });
    assert.equal(remRes.status, 200, `reminders failed: ${JSON.stringify(remRes)}`);
    assert.equal(
      remRes.json.sent,
      1,
      `Expected sent=1, got ${JSON.stringify(remRes.json)}; pushReceived=${JSON.stringify(pushDouble.received)}; logs=${fnLogs.slice(-1000)}`
    );
    assert.equal(remRes.json.cleanedTokens, 1);
    assert.equal(pushDouble.received.length, 1);
    const remainingTokens = Number(runPsql(env, `select count(*) from public.user_push_tokens where user_id='${guest.id}';`, { tuplesOnly: true }).stdout.trim());
    assert.equal(remainingTokens, 1, 'DeviceNotRegistered token must be cleaned automatically');
    report.checks.reminders = { sent: remRes.json.sent, cleanedTokens: remRes.json.cleanedTokens };

    // 9. Soft delete -> Guest receives unavailable -> Explicit restore -> Guest sees live bill again
    assert.equal(await orgSync.deleteBillInCloud(liveBill.id, owner.id), true);
    const afterDel = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: liveBill.id, seatKey: seatKey1 } });
    assert.equal(afterDel.json.unavailable, true);
    assert.equal((await callFn(env, 'get-payout-details', { bearer: guest.accessToken, body: { billId: liveBill.id } })).json.payout, null);

    const restored = await orgSync.restoreDeletedBillInCloud(liveBill.id, owner.id);
    assert.equal(restored?.id, liveBill.id);
    const afterRestore = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: liveBill.id, seatKey: seatKey1 } });
    assert.equal(afterRestore.json.bill?.id, liveBill.id);

    // 10. Realtime convergence & cross-tenant isolation check (poll briefly for WAL delivery)
    const pubTables = runPsql(env, `select coalesce(string_agg(tablename, ','), '') from pg_publication_tables where pubname='supabase_realtime' and schemaname='public';`, { tuplesOnly: true }).stdout.trim();
    for (let i = 0; i < 20 && orgBillEvents.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    // Emit one extra explicit update while channel is warm if initial WAL slot was still catching up
    if (orgBillEvents.length === 0) {
      await ownerClient.from('bills').update({ updated_at: new Date().toISOString() }).eq('sync_id', remindBill.id);
      for (let i = 0; i < 20 && orgBillEvents.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    assert.ok(
      orgBillEvents.length > 0,
      `Organizer Realtime channel must receive postgres_changes updates (pubTables=${pubTables}, orgState=${orgChannel.state}, strangerState=${strangerChannel.state})`
    );
    assert.equal(strangerBillEvents.length, 0, 'Stranger Realtime channel must NEVER receive organizer bill events');
    report.checks.realtime = { organizerEvents: orgBillEvents.length, strangerEvents: strangerBillEvents.length, pubTables };

    // 11. Phase 3 financial invariants in real PostgreSQL across EUR, TRY, USD, JPY
    for (const cur of ['EUR', 'TRY', 'USD', 'JPY'] as const) {
      const fxTotal = cur === 'JPY' ? 10 : 10.00;
      const b = makeBill(generateBillId(), owner.id, cur, {
        splitMode: 'even',
        manualTotalAmount: fxTotal,
        items: [],
        participants: [
          { id: owner.id, name: 'Org', isOrganizer: true, status: 'pending', userId: owner.id },
          { id: 'part_a', name: 'A', isOrganizer: false, status: 'pending' },
          { id: 'part_b', name: 'B', isOrganizer: false, status: 'pending' },
        ],
        taxSummary: { grandTotal: fxTotal, subtotal: fxTotal, totalVat: 0, discount: 0, copertoTotal: 0, serviceCharge: 0 },
      });
      assert.equal(await orgSync.saveBillToCloud(b, undefined, { create: true }), true);
      const alloc = calculateBillAllocation(b);
      const dbTotal = Number(runPsql(env, `select total_amount from public.bills where sync_id='${b.id}';`, { tuplesOnly: true }).stdout.trim());
      const dbSplitSum = Number(runPsql(env, `select sum(owed_amount) from public.bill_splits where bill_id='${b.id}';`, { tuplesOnly: true }).stdout.trim());
      assert.equal(dbTotal, alloc.payableTotal, `${cur} bills.total_amount mismatch`);
      assert.equal(Number(dbSplitSum.toFixed(4)), Number(alloc.payableTotal.toFixed(4)), `${cur} sum(owed_amount) mismatch`);
      if (cur === 'JPY') {
        const fractional = Number(runPsql(env, `select count(*) from public.bill_splits where bill_id='${b.id}' and owed_amount <> trunc(owed_amount);`, { tuplesOnly: true }).stdout.trim());
        assert.equal(fractional, 0, 'JPY splits must never contain fractional yen');
      }
      void projectBillSplit;
    }
    report.checks.multiCurrencyInvariants = ['EUR', 'TRY', 'USD', 'JPY'];

    // 11b. Concurrent guest claims (Promise.all on separate items), organizer price edit, guest leave/rejoin & expired bill
    const concBill = makeBill(generateBillId(), owner.id, 'EUR', {
      items: [
        { id: 'item_c1', name: 'Dish C1', rawText: '1 Dish C1', quantity: 1, unitPrice: 12, totalPrice: 12, vatRate: 0, isCoperto: false, assignedParticipantIds: [] },
        { id: 'item_c2', name: 'Dish C2', rawText: '1 Dish C2', quantity: 1, unitPrice: 18, totalPrice: 18, vatRate: 0, isCoperto: false, assignedParticipantIds: [] },
      ],
      taxSummary: { grandTotal: 30, subtotal: 30, totalVat: 0, discount: 0, copertoTotal: 0, serviceCharge: 0 },
    });
    assert.equal(await orgSync.saveBillToCloud(concBill, undefined, { create: true }), true);
    const [cView1, cView2] = await Promise.all([
      callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: concBill.id } }),
      callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: concBill.id } }),
    ]);
    const cPay1 = structuredClone(cView1.json.bill);
    cPay1.participants.push({ id: 'part_cg1', name: 'Concurrent 1', isOrganizer: false, status: 'pending' });
    cPay1.items[0].assignedParticipantIds = ['part_cg1'];
    const cPay2 = structuredClone(cView2.json.bill);
    cPay2.participants.push({ id: 'part_cg2', name: 'Concurrent 2', isOrganizer: false, status: 'pending' });
    cPay2.items[1].assignedParticipantIds = ['part_cg2'];
    const cKey1 = 'ee'.repeat(32);
    const cKey2 = 'ff'.repeat(32);
    const [cRes1, cRes2] = await Promise.all([
      callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'claim_or_update', billId: concBill.id, actorParticipantId: 'part_cg1', seatKey: cKey1, bill: cPay1 } }),
      callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'claim_or_update', billId: concBill.id, actorParticipantId: 'part_cg2', seatKey: cKey2, bill: cPay2 } }),
    ]);
    assert.equal(cRes1.status, 200, `Concurrent guest 1 failed: ${JSON.stringify(cRes1)}`);
    assert.equal(cRes2.status, 200, `Concurrent guest 2 failed: ${JSON.stringify(cRes2)}`);
    const cAfter = JSON.parse(runPsql(env, `select title from public.bills where sync_id='${concBill.id}';`, { tuplesOnly: true }).stdout.trim()).bill as BillSession;
    assert.deepEqual(cAfter.items.find((i) => i.id === 'item_c1')?.assignedParticipantIds, ['part_cg1']);
    assert.deepEqual(cAfter.items.find((i) => i.id === 'item_c2')?.assignedParticipantIds, ['part_cg2']);

    // Organizer edits item price after guest claims
    const orgEdited: BillSession = {
      ...cAfter,
      items: cAfter.items.map((it) => it.id === 'item_c1' ? { ...it, unitPrice: 15, totalPrice: 15 } : it),
      taxSummary: { ...cAfter.taxSummary, grandTotal: 33, subtotal: 33 },
    };
    assert.equal(await orgSync.saveBillToCloud(orgEdited), true);
    const cAfterEdit = JSON.parse(runPsql(env, `select title from public.bills where sync_id='${concBill.id}';`, { tuplesOnly: true }).stdout.trim()).bill as BillSession;
    assert.equal(calculateBillAllocation(cAfterEdit).byParticipantId.part_cg1.totalDue, 15);

    // Guest 1 leaves table -> removedParticipantIds set & split deleted; rejoins cleanly with new seat
    const leaveView = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: concBill.id, seatKey: cKey1 } });
    const leavingSeat = leaveView.json.bill.participants.find((p: any) => p.id === 'part_cg1');
    const leavePayload = structuredClone(leaveView.json.bill);
    leavePayload.participants = leavePayload.participants.filter((p: any) => p.id !== 'part_cg1');
    leavePayload.removedParticipantIds = { part_cg1: new Date().toISOString() };
    const leaveRes = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: {
        action: 'claim_or_update',
        billId: concBill.id,
        actorParticipantId: 'part_cg1',
        seatKey: cKey1,
        membershipId: leavingSeat?.membershipId,
        claimRevision: leavingSeat?.claimRevision,
        bill: leavePayload,
      },
    });
    assert.equal(leaveRes.status, 200, `Guest leave failed: ${JSON.stringify(leaveRes)}`);
    const cg1Splits = Number(runPsql(env, `select count(*) from public.bill_splits where bill_id='${concBill.id}' and participant_id='part_cg1';`, { tuplesOnly: true }).stdout.trim());
    assert.equal(cg1Splits, 0, 'Left guest split row must be deleted');

    const rejoinView = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: concBill.id } });
    const rejoinPayload = structuredClone(rejoinView.json.bill);
    rejoinPayload.participants.push({ id: 'part_cg1_rejoin', name: 'Concurrent 1 Back', isOrganizer: false, status: 'pending' });
    const rejoinRes = await callFn(env, 'guest-bill-sync', {
      bearer: env.anonKey,
      body: { action: 'claim_or_update', billId: concBill.id, actorParticipantId: 'part_cg1_rejoin', seatKey: '12'.repeat(32), bill: rejoinPayload },
    });
    assert.equal(rejoinRes.status, 200);

    // Expired bill returns expired: true on guest-bill-sync and payout: null on get-payout-details
    const expBill = makeBill(generateBillId(), owner.id, 'EUR', { expiresAt: '2020-01-01T00:00:00.000Z' } as any);
    assert.equal(await orgSync.saveBillToCloud(expBill, undefined, { create: true }), true);
    const expFetch = await callFn(env, 'guest-bill-sync', { bearer: env.anonKey, body: { action: 'fetch_bill', billId: expBill.id } });
    assert.equal(expFetch.json.expired, true);
    assert.equal((await callFn(env, 'get-payout-details', { bearer: owner.accessToken, body: { billId: expBill.id } })).json.payout, null);

    // Cross-version checks: old client legacy split column rejected on migrated DB; new client fails closed when RPC missing
    const oldSplitErr = runPsql(env, `insert into public.bill_splits(bill_id, guest_name, amount) values ('${concBill.id}', 'Legacy', 5);`, { allowFail: true });
    assert.notEqual(oldSplitErr.status, 0, 'Legacy guest_name/amount insert must fail on canonical schema');
    const missingRpcSvc = new BillSyncServiceImpl(() => ({
      auth: { getSession: async () => ({ data: { session: { user: { id: owner.id } } }, error: null }) },
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.check_retired_bills' } }),
    }));
    const missingRpcRes = await missingRpcSvc.checkRetiredBills(owner.id, [concBill.id]);
    assert.equal(missingRpcRes.capabilityAvailable, false);
    report.checks.concurrentAndCrossVersion = 'PASSED';

    // 12. Real Edge Function delete-account end-to-end test (payout + bills + state + tokens + quota_accounts + storage + auth.users)
    assert.equal((await callFn(env, 'delete-account', { bearer: env.anonKey })).status, 401);
    const delRes = await callFn(env, 'delete-account', { bearer: doomed.accessToken });
    assert.equal(delRes.status, 200, `delete-account failed: ${JSON.stringify(delRes)}`);
    assert.equal(delRes.json.deleted, true);
    assert.equal(delRes.json.removedObjects, 105);

    const residualDoomed = JSON.parse(
      runPsql(
        env,
        `select json_build_object(
          'auth_users', (select count(*) from auth.users where id = '${doomed.id}'),
          'bills', (select count(*) from public.bills where organizer_id = '${doomed.id}'),
          'payout', (select count(*) from public.user_payout_details where user_id = '${doomed.id}'),
          'state', (select count(*) from public.user_account_state where user_id = '${doomed.id}'),
          'tokens', (select count(*) from public.user_push_tokens where user_id = '${doomed.id}'),
          'vault', (select count(*) from public.quota_accounts where user_id = '${doomed.id}'),
          'storage', (select count(*) from storage.objects where bucket_id = 'receipt-images' and name like '${doomed.id}/%'),
          'owner_payout_kept', (select count(*) from public.user_payout_details where user_id = '${owner.id}'),
          'owner_storage_kept', (select count(*) from storage.objects where bucket_id = 'receipt-images' and name like '${owner.id}/%')
        );`,
        { tuplesOnly: true }
      ).stdout.trim()
    );
    assert.deepEqual(residualDoomed, {
      auth_users: 0,
      bills: 0,
      payout: 0,
      state: 0,
      tokens: 0,
      vault: 0,
      storage: 0,
      owner_payout_kept: 1,
      owner_storage_kept: 1,
    });
    // Repeated deletion request with deleted user's JWT rejected
    const repeatDel = await callFn(env, 'delete-account', { bearer: doomed.accessToken });
    assert.equal(repeatDel.status, 401);
    report.checks.deleteAccountE2E = residualDoomed;

    await ownerClient.removeChannel(orgChannel);
    await strangerClient.removeChannel(strangerChannel);

    report.status = 'PASSED';
    console.log('LOCAL_SUPABASE_INTEGRATION_SUMMARY=' + JSON.stringify(report));
    if (process.env.INTEGRATION_REPORT_PATH) {
      writeFileSync(process.env.INTEGRATION_REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    }
  } finally {
    fnServer?.stop();
    await pushDouble.close();
    stopLocalSupabase(env.workdir);
  }
}

run().catch((err) => {
  console.error('[interop] FAILED:', err);
  process.exitCode = 1;
});
