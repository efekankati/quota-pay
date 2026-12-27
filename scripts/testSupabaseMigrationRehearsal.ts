import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import {
  assertLocalUrl,
  getPgVersion,
  provisionSyntheticUser,
  runPsql,
  signLocalJwt,
  spawnPsqlSession,
  startLocalSupabase,
  stopLocalSupabase,
  type LocalSupabaseEnv,
} from './localSupabaseHarness';

function assertManifestDiagnostics(output: string) {
  const rows = output.split(/\r?\n/).filter(line => /1_(un)?matched_group_manifests/.test(line))
    .map(line => line.split('|').map(field => field.trim()));
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map(row => Number(row[7])).sort(), [0, 1, 1, 1, 2]);
  assert.equal(rows.filter(row => row[3] === 't').length, 4);
  for (const row of rows) {
    assert.equal(row[2], 'uuid');
    assert.equal(row[3], row[0] === '1_unmatched_group_manifests' ? 'f' : 't');
    assert.deepEqual(row.slice(4, 7), ['t', 't', 't'], 'organizer, sync ID and array');
    assert.deepEqual(row.slice(8, 10), ['t', 't'], 'group structure and manifest');
  }
}

const PHASE45_DIR = 'supabase/phase45';
const readPhase45 = (prefix: string) => {
  const file = {
    '00': '00_owner_diagnostics_read_only.sql',
    '01': '01_preflight_read_only.sql',
    '02': '02_backup_and_cleanup_test_bills.sql',
    '03': '03_schema_alignment.sql',
    '04': '04_rls_hardening.sql',
    '05': '05_post_migration_verification.sql',
    '06': '06_rollback.sql',
    '07': '07_activate_client_cache_cleanup.sql',
  }[prefix]!;
  return readFileSync(path.join(PHASE45_DIR, file), 'utf8');
};

const UNMATCHED_MANIFEST_OWNER = '99999999-9999-4999-8999-999999999999';

function parsePreservedNotices(text: string): Record<string, { rows: string; sha256: string }> {
  const out: Record<string, { rows: string; sha256: string }> = {};
  const re = /Preserve\s+(\S+)\s+rows=(\d+)\s+sha256=([a-f0-9]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out[m[1]] = { rows: m[2], sha256: m[3] };
  }
  return out;
}

function extractSnapshotSha256(env: LocalSupabaseEnv): string {
  const q = `
with documents as (
  select 'b' || id::text k, to_jsonb(b)::text v from public.bills b
  union all select 's' || id::text, to_jsonb(s)::text from public.bill_splits s
  union all select 'c' || attrelid::regclass::text || attnum, concat_ws('|',attname,
    format_type(atttypid,atttypmod),attnotnull,attgenerated,pg_get_expr(d.adbin,d.adrelid))
    from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where attrelid in ('public.bills'::regclass,'public.bill_splits'::regclass) and attnum>0 and not attisdropped
  union all select 'f' || conrelid::regclass::text || conname, pg_get_constraintdef(oid)
    from pg_constraint where conrelid in ('public.bills'::regclass,'public.bill_splits'::regclass)
  union all select 'i' || indexname,indexdef from pg_indexes
    where schemaname='public' and tablename in ('bills','bill_splits')
  union all select 'p' || tablename || policyname, to_jsonb(p)::text from pg_policies p
    where schemaname='public' and tablename in ('bills','bill_splits')
)
select encode(sha256(convert_to(string_agg(encode(sha256(convert_to(jsonb_build_array(k,v)::text,'UTF8')),'hex'),
  '' order by k collate "C",v collate "C"),'UTF8')),'hex') from documents;`;
  const res = runPsql(env, q, { tuplesOnly: true });
  const digest = res.stdout.trim();
  assert.match(digest, /^[a-f0-9]{64}$/, `Invalid snapshot SHA256: ${digest}`);
  return digest;
}

function seedLegacyFixture(
  env: LocalSupabaseEnv,
  users: {
    owners: Array<{ id: string; email: string }>;
    guest: { id: string; email: string };
    stranger: { id: string; email: string };
  }
) {
  const [owner1, owner2, owner3, owner4] = users.owners;
  const sql = `
begin;
-- Legacy financial tables matching hosted pre-reset structure
create table public.bills (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  total_amount numeric(12,2),
  status text check (status in ('pending','completed')),
  currency text,
  organizer_id text,
  organizer_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz
);
create table public.bill_splits (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  guest_name text not null,
  amount numeric not null,
  status text default 'unpaid' check (status in ('paid','unpaid')),
  paid_at timestamptz,
  payment_method text,
  organizer_id text
);
alter table public.bills enable row level security;
alter table public.bill_splits enable row level security;

-- Exactly 8 legacy permissive policies
create policy legacy_bills_select on public.bills for select using
  (organizer_id=auth.uid()::text or organizer_email=(auth.jwt()->>'email'));
create policy legacy_bills_insert on public.bills for insert with check (true);
create policy legacy_bills_update on public.bills for update using (true);
create policy legacy_bills_delete on public.bills for delete using (true);
create policy legacy_splits_select on public.bill_splits for select using (organizer_id=auth.uid()::text);
create policy legacy_splits_insert on public.bill_splits for insert with check (organizer_id=auth.uid()::text);
create policy legacy_splits_update on public.bill_splits for update using (organizer_id=auth.uid()::text);
create policy legacy_splits_delete on public.bill_splits for delete using (organizer_id=auth.uid()::text);
grant select, insert, update, delete on public.bills, public.bill_splits to anon, authenticated, service_role;

-- Supporting application tables (must remain byte-for-byte unchanged during migration)
create table public.quota_accounts (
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
create policy qa_sel on public.quota_accounts for select to authenticated using (user_id = (select auth.uid())::text);
create policy qa_upd on public.quota_accounts for update to authenticated using (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.quota_accounts to authenticated, service_role;

create table public.user_account_state (
  user_id text primary key,
  bill_groups jsonb not null default '[]'::jsonb,
  notification_state jsonb not null default '{"readIds":[]}'::jsonb,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_account_state enable row level security;
create policy uas_all on public.user_account_state for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_account_state to authenticated, service_role;

create table public.user_payout_details (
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
create policy upd_all on public.user_payout_details for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_payout_details to authenticated, service_role;

create table public.user_push_tokens (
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
create policy upt_all on public.user_push_tokens for all to authenticated
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
grant select, insert, update, delete on public.user_push_tokens to authenticated, service_role;

create table public.welcome_email_log (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  sent_at timestamptz not null default now(),
  resend_id text,
  status text not null default 'sent'
);
alter table public.welcome_email_log enable row level security;

-- Legacy payout RPC exposed to authenticated (must be locked down by 04)
create function public.get_organizer_payout_details(p_bill_id text)
returns text language sql security definer as $$ select 'legacy_exposed'::text $$;
grant execute on function public.get_organizer_payout_details(text) to anon, authenticated;

-- Seed synthetic supporting records
insert into public.quota_accounts(email_sha256, user_id, password_hash, encrypted_profile) values
  ('hash_owner1', '${owner1.id}', 'pbkdf2_sha256$synth$1', 'qenc_v1$owner1'),
  ('hash_guest',  '${users.guest.id}', 'pbkdf2_sha256$synth$2', 'qenc_v1$guest'),
  ('hash_other',  '${users.stranger.id}', 'pbkdf2_sha256$synth$3', 'qenc_v1$other');
insert into public.user_account_state(user_id, preferences) values
  ('${owner1.id}', '{"theme":"dark","lang":"en"}'),
  ('${users.stranger.id}', '{"theme":"light","lang":"it"}');
insert into public.user_payout_details(user_id, iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag) values
  ('${owner1.id}', 'DE89370400440532013000', 'Synthetic Owner One', 'Synth Bank', '@owner1', 'owner1pay', '@owner1wise');
insert into public.user_push_tokens(user_id, expo_push_token, platform, reminders_enabled) values
  ('${owner1.id}', 'ExponentPushToken[owner1]', 'android', true),
  ('${users.guest.id}', 'ExponentPushToken[guest1]', 'android', true);

-- Ensure storage bucket exists
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('receipt-images', 'receipt-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- Realtime baseline matching hosted config
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_account_state') then
      alter publication supabase_realtime add table public.user_account_state;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_payout_details') then
      alter publication supabase_realtime add table public.user_payout_details;
    end if;
  end if;
end $$;

-- Exact 187-row verified legacy inventory:
--   182 disposable financial rows:
--     i = 1..113  -> 'user_me' (113 placeholders)
--     i = 114..128 -> 15 unmatched random UUIDs (+ 1 unmatched manifest = 16 unmatched UUIDs total)
--     i = 129..131 -> 3 other legacy identifiers ('user_129'..'user_131')
--     i = 132..182 -> 51 matching Auth IDs ('${owner1.id}') (+ 4 valid manifests = 55 matching Auth total)
--     i = 1..138   -> 138 full bill envelopes (i=100 missing q_id fallback; i=101 orphan group ref; i=135 guest participant)
--     i = 139..182 -> 44 compact deletion markers
--     logical sync_id = 'bill_old_' || ((i-1)%143 + 1) -> 143 distinct IDs, 39 excess duplicates (incl. cross-owner)
with fixture as (
  select
    i,
    'bill_old_' || ((i - 1) % 143 + 1) as k,
    '2026-01-02T03:04:05.000Z' as stamp,
    case
      when i <= 113 then 'user_me'
      when i <= 128 then gen_random_uuid()::text
      when i <= 131 then 'user_' || i
      else '${owner1.id}'
    end as owner_id
  from generate_series(1, 182) i
)
insert into public.bills(title, total_amount, status, currency, organizer_id)
select
  (case
    when i > 138 then
      jsonb_build_object(
        'q_id', k,
        'deletedAt', stamp,
        'bill', jsonb_build_object(
          'id', k,
          'organizerId', owner_id,
          'organizerEmail', 'synthetic_old@test.invalid',
          'deletedAt', stamp
        )
      )
    else
      (case when i = 100 then '{}'::jsonb else jsonb_build_object('q_id', k) end) ||
      jsonb_build_object(
        'bill',
        jsonb_build_object(
          'id', k,
          'organizerId', owner_id,
          'participants',
          case
            when i = 135 then jsonb_build_array(jsonb_build_object('id', 'part_guest_1', 'userId', '${users.guest.id}', 'name', 'Synth Guest'))
            else '[]'::jsonb
          end,
          'items', '[]'::jsonb
        ) ||
        case
          when i = 101 then '{"groupId":"lost_grp","groupName":"Orphan Group"}'::jsonb
          when i = 135 then '{"groupId":"keep_o1"}'::jsonb
          else '{}'::jsonb
        end
      )
  end)::text,
  1.00,
  case when i > 138 then 'completed' else 'pending' end,
  'EUR',
  owner_id
from fixture;

-- 5 protected quota_groups manifests: 4 valid Auth owners + 1 unmatched UUID owner
insert into public.bills(title, total_amount, status, currency, organizer_id)
select jsonb_build_object('type','quota_groups','userId',uid,'q_id','groups_'||uid,
  'groups',groups,'deletedGroupIds','{}'::jsonb,'updatedAt','2026-12-01T10:00:00.000Z')::text,
  0,'completed','EUR',uid
from (values
  ('${owner2.id}', '[]'::jsonb),
  ('${owner1.id}', '[{"id":"keep_o1","name":"Trip","createdAt":"2026-11-01T00:00:00.000Z"},
                     {"id":"trip_2","name":"Dinner","emoji":"\\ud83c\\udf55","createdAt":"2026-11-02T10:00:00+01:00"}]'::jsonb),
  ('${owner3.id}', '[{"id":"keep_o3","name":"Train","createdAt":"2026-11-03T10:00:00Z"}]'::jsonb),
  ('${owner4.id}', '[{"id":"keep_o4","name":"Taxi","createdAt":"2026-11-04T10:00:00Z"}]'::jsonb),
  ('${UNMATCHED_MANIFEST_OWNER}', '[{"id":"unmatched_grp","name":"Preserved","createdAt":"2026-11-05T10:00:00Z"}]'::jsonb)
) as fixture(uid,groups);

-- Untouched internal recovery schema copy (matching hosted quota_reset_backup)
create schema quota_reset_backup;
revoke all on schema quota_reset_backup from public, anon, authenticated, service_role;
create table quota_reset_backup.bills as select * from public.bills;
create table quota_reset_backup.bill_splits as select * from public.bill_splits;
alter table quota_reset_backup.bills enable row level security;
alter table quota_reset_backup.bill_splits enable row level security;
revoke all on quota_reset_backup.bills, quota_reset_backup.bill_splits from public, anon, authenticated, service_role;

commit;
`;
  runPsql(env, sql);
}

async function postRest(
  env: LocalSupabaseEnv,
  restPath: string,
  options: { method?: string; bearer?: string; apikey?: string; body?: unknown; prefer?: string } = {}
) {
  assertLocalUrl('PostgREST', env.restUrl);
  const headers: Record<string, string> = {
    apikey: options.apikey || env.anonKey,
    'Content-Type': 'application/json',
  };
  if (options.bearer) headers.Authorization = `Bearer ${options.bearer}`;
  if (options.prefer) headers.Prefer = options.prefer;
  const res = await fetch(`${env.restUrl}${restPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text };
}

async function testConcurrentWriterLock(env: LocalSupabaseEnv, approved02: string) {
  const locker = spawnPsqlSession(env);
  let ready = false;
  locker.stdout.on('data', (chunk) => {
    if (String(chunk).includes('LOCK_HELD')) ready = true;
  });
  locker.stdin.write("begin; select id from public.bills limit 1 for update; select 'LOCK_HELD';\n");
  for (let i = 0; i < 40 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, 'Concurrent locker connection did not acquire row lock');
  try {
    const blocked = runPsql(env, approved02, { allowFail: true });
    assert.notEqual(blocked.status, 0, '02 must abort immediately under NOWAIT when concurrent writer holds lock');
    assert.match(blocked.stderr + blocked.stdout, /could not obtain lock|55P03/i);
  } finally {
    locker.stdin.write('rollback;\n\\q\n');
    await new Promise<void>((resolve) => locker.once('exit', () => resolve()));
  }
  console.log('[rehearsal] Concurrent writer NOWAIT lock conflict aborted cleanly (zero partial mutations)');
}

async function run() {
  const keepRunning = process.env.KEEP_LOCAL_SUPABASE === '1';
  const env = startLocalSupabase(process.cwd());
  const report: Record<string, any> = {
    startedAt: new Date().toISOString(),
    pgVersion: getPgVersion(env),
    apiUrl: env.apiUrl,
    dbContainer: env.dbContainer,
    checks: {},
  };

  try {
    const owner1 = await provisionSyntheticUser(env, { email: 'owner1@rehearsal.invalid', password: 'SynthPass!12345' });
    const owner2 = await provisionSyntheticUser(env, { email: 'owner2@rehearsal.invalid', password: 'SynthPass!12345' });
    const owner3 = await provisionSyntheticUser(env, { email: 'owner3@rehearsal.invalid', password: 'SynthPass!12345' });
    const owner4 = await provisionSyntheticUser(env, { email: 'owner4@rehearsal.invalid', password: 'SynthPass!12345' });
    const guest = await provisionSyntheticUser(env, { email: 'guest@rehearsal.invalid', password: 'SynthPass!12345' });
    const stranger = await provisionSyntheticUser(env, { email: 'stranger@rehearsal.invalid', password: 'SynthPass!12345' });

    seedLegacyFixture(env, { owners: [owner1, owner2, owner3, owner4], guest, stranger });

    // Wait briefly for schema cache
    await new Promise((r) => setTimeout(r, 1500));

    // Step A0: 00_owner_diagnostics_read_only.sql (strictly read-only, zero PII, includes storage.objects & non-internal triggers)
    const diagPre = runPsql(env, readPhase45('00'));
    const diagPreText = diagPre.stdout + '\n' + diagPre.stderr;
    assertManifestDiagnostics(diagPreText);
    assert.match(diagPreText, /1_unmatched_group_manifests/, '00 diagnostic missing unmatched manifest section');
    assert.match(diagPreText, /2_foreign_keys/, '00 diagnostic missing foreign key section');
    assert.match(diagPreText, /storage\s*\|\s*objects/, '00 diagnostic must audit storage.objects');
    assert.match(diagPreText, /3_non_internal_triggers/, '00 diagnostic missing non-internal trigger section');
    assert.match(diagPreText, /4_rls_posture/, '00 diagnostic missing RLS posture section');
    assert.match(diagPreText, /5_rls_policies/, '00 diagnostic missing RLS policies section');
    assert.match(diagPreText, /6a_table_privileges/, '00 diagnostic missing table privileges section');
    assert.match(diagPreText, /6b_routine_privileges/, '00 diagnostic missing routine privileges section');
    assert.match(diagPreText, /6c_private_schema_usage/, '00 diagnostic missing private schema usage section');
    // Confirm 00 caused zero row mutations
    assert.equal(runPsql(env, 'select count(*) from public.bills;', { tuplesOnly: true }).stdout.trim(), '187');
    console.log('[rehearsal] 00_owner_diagnostics_read_only.sql verified pre-migration (read-only, 0 mutations)');

    // Step A: 01_preflight_read_only.sql
    const preflightOut = runPsql(env, readPhase45('01'));
    const preflightText = preflightOut.stdout + '\n' + preflightOut.stderr;
    const preserved01 = parsePreservedNotices(preflightText);
    assert.ok(preserved01['quota_accounts'] || preserved01['public.quota_accounts'], `Missing quota_accounts baseline notice. Got keys: ${Object.keys(preserved01).join(', ')}`);
    assert.ok(preserved01['user_payout_details'] || preserved01['public.user_payout_details'], 'Missing user_payout_details baseline notice');
    assert.ok(preserved01['auth.users'], 'Missing auth.users baseline notice');
    const snapshotSha = extractSnapshotSha256(env);

    // Check exact inventory counts via SQL queries
    const invSummary = JSON.parse(
      runPsql(
        env,
        `select json_build_object(
          'total', (select count(*) from public.bills),
          'placeholders', (select count(*) from public.bills where organizer_id='user_me'),
          'unmatched_uuid', (select count(*) from public.bills b left join auth.users u on u.id::text=b.organizer_id where u.id is null and b.organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
          'matching_auth', (select count(*) from public.bills b join auth.users u on u.id::text=b.organizer_id),
          'splits', (select count(*) from public.bill_splits),
          'policies', (select count(*) from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')),
          'manifests', (select count(*) from public.bills where title::jsonb->>'type'='quota_groups'),
          'unmatched_manifests', (select count(*) from public.bills b where b.title::jsonb->>'type'='quota_groups' and not exists (select 1 from auth.users u where u.id::text=b.organizer_id))
        );`,
        { tuplesOnly: true }
      ).stdout.trim()
    );
    assert.deepEqual(invSummary, {
      total: 187,
      placeholders: 113,
      unmatched_uuid: 16,
      matching_auth: 55,
      splits: 0,
      policies: 8,
      manifests: 5,
      unmatched_manifests: 1,
    });
    report.checks.preflightInventory = invSummary;
    report.snapshotSha256 = snapshotSha;
    console.log('[rehearsal] 01 preflight verified exact 187-row legacy inventory + unmatched manifest owner');

    // Capture exact original 5 manifests + quota_reset_backup hash
    const manifestsBefore = runPsql(
      env,
      `select encode(sha256(convert_to(string_agg(to_jsonb(b)::text, '' order by b.id), 'UTF8')), 'hex') from public.bills b where title::jsonb->>'type'='quota_groups';`,
      { tuplesOnly: true }
    ).stdout.trim();
    const backupBefore = runPsql(
      env,
      `select count(*) || ':' || encode(sha256(convert_to(string_agg(to_jsonb(b)::text, '' order by b.id), 'UTF8')), 'hex') from quota_reset_backup.bills b;`,
      { tuplesOnly: true }
    ).stdout.trim();

    // Default fail-closed checks on unmodified repo scripts
    assert.notEqual(runPsql(env, readPhase45('02'), { allowFail: true }).status, 0, 'Unmodified 02 must abort');
    assert.notEqual(runPsql(env, readPhase45('06'), { allowFail: true }).status, 0, 'Unmodified 06 must abort');
    assert.notEqual(runPsql(env, readPhase45('07'), { allowFail: true }).status, 0, 'Unmodified 07 must abort');

    // Prepare private disposable approved copies in memory only (never modify repo SQL defaults)
    const approved02 = readPhase45('02')
      .replace('REPLACE_WITH_REVIEWED_SHA256', snapshotSha)
      .replace('boolean := false', 'boolean := true');

    // Concurrent writer NOWAIT lock conflict test
    await testConcurrentWriterLock(env, approved02);

    // Interrupted transaction rollback test (force error after DELETE before COMMIT)
    const interrupted02 = approved02.replace('commit;', 'select 1/0; commit;');
    const interruptedRes = runPsql(env, interrupted02, { allowFail: true });
    assert.notEqual(interruptedRes.status, 0, 'Interrupted 02 must abort');
    assert.equal(runPsql(env, 'select count(*) from public.bills;', { tuplesOnly: true }).stdout.trim(), '187');
    assert.equal(runPsql(env, "select coalesce(to_regnamespace('quota_phase45')::text, 'none');", { tuplesOnly: true }).stdout.trim(), 'none');
    console.log('[rehearsal] Interrupted 02 transaction rolled back cleanly (187 rows intact)');

    // Snapshot drift test
    runPsql(env, "update public.bills set total_amount = 2.00 where organizer_id = 'user_me' and total_amount = 1.00;");
    const driftRes = runPsql(env, approved02, { allowFail: true });
    assert.notEqual(driftRes.status, 0);
    assert.match(driftRes.stderr + driftRes.stdout, /Snapshot changed/);
    runPsql(env, "update public.bills set total_amount = 1.00 where organizer_id = 'user_me' and total_amount = 2.00;");
    console.log('[rehearsal] Snapshot drift guard aborted cleanly');

    // Forward sequence: 02 -> 03 -> 04 -> 05
    runPsql(env, approved02);
    runPsql(env, readPhase45('03'));
    runPsql(env, readPhase45('04'));
    const verifyOut = runPsql(env, readPhase45('05'));
    const verifyText = verifyOut.stdout + '\n' + verifyOut.stderr;
    const preserved05 = parsePreservedNotices(verifyText);

    // Re-run 00_owner_diagnostics_read_only.sql post-04 to verify non-internal triggers (phase45_guard, phase45_split) & storage.objects
    const diagPost = runPsql(env, readPhase45('00'));
    const diagPostText = diagPost.stdout + '\n' + diagPost.stderr;
    assertManifestDiagnostics(diagPostText);
    assert.match(diagPostText, /phase45_guard/, '00 diagnostic must detect phase45_guard trigger post-04');
    assert.match(diagPostText, /phase45_split/, '00 diagnostic must detect phase45_split trigger post-04');
    assert.match(diagPostText, /check_retired_bills/, '00 diagnostic must inspect check_retired_bills routine privileges');
    console.log('[rehearsal] 00_owner_diagnostics_read_only.sql verified post-04 (non-internal triggers + RPC privileges)');

    // Every single Preserve table count & SHA256 digest must match 01 byte-for-byte
    for (const [rel, base] of Object.entries(preserved01)) {
      assert.deepEqual(preserved05[rel], base, `Preserved table ${rel} changed between 01 and 05!`);
    }

    const postCounts = JSON.parse(
      runPsql(
        env,
        `select json_build_object(
          'bills', (select count(*) from public.bills),
          'splits', (select count(*) from public.bill_splits),
          'retired', (select count(*) from quota_phase45.retired),
          'retired_principals', (select count(*) from quota_phase45.retired_principals),
          'orphan_refs', (select count(*) from quota_phase45.orphan_group_refs),
          'cleanup_enabled', (select client_cleanup_enabled from quota_phase45.migration_control where singleton),
          'policies', (select count(*) from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')),
          'resurrected', (select count(b.sync_id) from quota_phase45.retired r left join public.bills b on r.sync_id=b.sync_id or r.sync_id=b.title::jsonb#>>'{bill,id}')
        );`,
        { tuplesOnly: true }
      ).stdout.trim()
    );
    assert.equal(postCounts.bills, 5);
    assert.equal(postCounts.splits, 0);
    assert.equal(postCounts.retired, 143);
    assert.equal(postCounts.orphan_refs, 1);
    assert.equal(postCounts.cleanup_enabled, false, '04 must NOT activate client cleanup prematurely');
    assert.equal(postCounts.policies, 8);
    assert.equal(postCounts.resurrected, 0);
    report.checks.postMigrationCounts = postCounts;

    // Compare all original columns (excluding the newly added generated sync_id column from 03)
    const manifestsAfter = runPsql(
      env,
      `select encode(sha256(convert_to(string_agg((to_jsonb(b) - 'sync_id')::text, '' order by b.id), 'UTF8')), 'hex') from public.bills b where title::jsonb->>'type'='quota_groups';`,
      { tuplesOnly: true }
    ).stdout.trim();
    assert.equal(manifestsAfter, manifestsBefore, 'Protected manifests changed!');

    const backupAfter = runPsql(
      env,
      `select count(*) || ':' || encode(sha256(convert_to(string_agg(to_jsonb(b)::text, '' order by b.id), 'UTF8')), 'hex') from quota_reset_backup.bills b;`,
      { tuplesOnly: true }
    ).stdout.trim();
    assert.equal(backupAfter, backupBefore, 'Internal quota_reset_backup changed!');

    // Verify 05 flags EXACTLY the 1 unmatched_manifest_owner and nothing else
    const ownerFlagRows = JSON.parse(
      runPsql(
        env,
        `select coalesce(json_agg(q), '[]'::json) from (
          select b.id,
            case
              when u.id is null and b.title::jsonb->>'type'='quota_groups' then 'unmatched_manifest_owner'
              when u.id is null then 'unmatched_bill_owner'
              else 'identity_mismatch'
            end as kind
          from public.bills b left join auth.users u on u.id::text=b.organizer_id
          where u.id is null
            or (b.title::jsonb ? 'bill' and (b.sync_id is distinct from b.title::jsonb#>>'{bill,id}' or
              b.organizer_id is distinct from b.title::jsonb#>>'{bill,organizerId}'))
        ) q;`,
        { tuplesOnly: true }
      ).stdout.trim()
    );
    assert.equal(ownerFlagRows.length, 1);
    assert.equal(ownerFlagRows[0].kind, 'unmatched_manifest_owner');
    report.checks.unmatchedManifestDiagnostic = { count: ownerFlagRows.length, kind: ownerFlagRows[0].kind };
    console.log('[rehearsal] 02->03->04->05 verified counts, hashes, backup preservation & unmatched manifest flag');

    // Clone empty post-migration DB via pg_dump/psql inside the local container
    // (TEMPLATE postgres is blocked by active Supabase service connections).
    runPsql(env, 'drop database if exists phase45_rollback_clone; create database phase45_rollback_clone;');
    const { execFileSync } = require('node:child_process');
    const dumped = execFileSync(
      'docker',
      ['exec', env.dbContainer, 'pg_dump', '-U', 'postgres', '-d', 'postgres', '--schema=auth', '--schema=public', '--schema=quota_phase45', '--no-owner'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    runPsql(env, dumped, { dbName: 'phase45_rollback_clone', onErrorStop: false });

    // Wait for PostgREST schema cache reload after NOTIFY pgrst, 'reload schema'
    await new Promise((r) => setTimeout(r, 2000));

    // Verify unmatched manifest ownership via real PostgREST + real JWT sessions
    const unmatchedPath = `/bills?organizer_id=eq.${UNMATCHED_MANIFEST_OWNER}&select=id,organizer_id`;
    const anonManifest = await postRest(env, unmatchedPath, { apikey: env.anonKey });
    assert.ok(anonManifest.status === 401 || anonManifest.status === 403, `anon should be denied unmatched manifest, got ${anonManifest.status}`);
    for (const actor of [owner1, guest, stranger]) {
      const readRes = await postRest(env, unmatchedPath, { apikey: env.anonKey, bearer: actor.accessToken });
      assert.equal(readRes.status, 200);
      assert.deepEqual(readRes.json, [], `Unrelated actor ${actor.email} must not see unmatched manifest`);
      const updRes = await postRest(env, unmatchedPath, {
        method: 'PATCH',
        apikey: env.anonKey,
        bearer: actor.accessToken,
        body: { organizer_id: actor.id },
        prefer: 'return=representation',
      });
      assert.ok(updRes.status === 403 || (updRes.status === 200 && Array.isArray(updRes.json) && updRes.json.length === 0));
    }
    const privUpd = runPsql(
      env,
      `update public.bills set total_amount = 0 where organizer_id = '${UNMATCHED_MANIFEST_OWNER}';`,
      { allowFail: true }
    );
    assert.notEqual(privUpd.status, 0);
    assert.match(privUpd.stderr + privUpd.stdout, /Unknown organizer/);
    console.log('[rehearsal] Unmatched manifest isolation verified across PostgREST JWTs and guard_bill()');

    // Pre-activation gate check via real PostgREST RPC
    const anonRpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      body: { p_sync_ids: ['bill_old_1'] },
    });
    assert.ok(anonRpc.status === 401 || anonRpc.status === 403, `anon RPC must be denied, got ${anonRpc.status}`);

    const preActRpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: owner1.accessToken,
      body: { p_sync_ids: ['bill_old_1', 'bill_old_135', 'bill_old_100'] },
    });
    assert.equal(preActRpc.status, 200);
    assert.deepEqual(preActRpc.json, {
      capability: 'phase45_inactive',
      active: false,
      generation: 'phase45_reset_v1',
      retired_ids: [],
    });

    const expiredJwt = signLocalJwt(env.jwtSecret, { sub: owner1.id, role: 'authenticated', email: owner1.email }, -60);
    const expiredRpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: expiredJwt,
      body: { p_sync_ids: ['bill_old_1'] },
    });
    assert.equal(expiredRpc.status, 401, 'Expired JWT must be rejected by PostgREST');
    console.log('[rehearsal] Pre-07 inactive activation gate & expired JWT rejection verified via PostgREST');

    // Activate via 07 (private disposable approved copy)
    const approved07 = readPhase45('07').replace('boolean := false', 'boolean := true');
    runPsql(env, approved07);

    // Post-activation per-principal authorization via real PostgREST RPC
    const o1Rpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: owner1.accessToken,
      body: { p_sync_ids: ['bill_old_1', 'bill_old_135', 'bill_old_100', 'bill_never_existed', 'bad id!'] },
    });
    assert.equal(o1Rpc.status, 200);
    assert.deepEqual(o1Rpc.json, {
      capability: 'phase45_v1',
      active: true,
      generation: 'phase45_reset_v1',
      retired_ids: ['bill_old_1', 'bill_old_135'],
    });

    const guestRpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: guest.accessToken,
      body: { p_sync_ids: ['bill_old_1', 'bill_old_135', 'bill_old_100'] },
    });
    assert.equal(guestRpc.status, 200);
    assert.deepEqual(guestRpc.json.retired_ids, ['bill_old_135']);

    const strangerRpc = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: stranger.accessToken,
      body: { p_sync_ids: ['bill_old_1', 'bill_old_135', 'bill_old_100'] },
    });
    assert.equal(strangerRpc.status, 200);
    assert.deepEqual(strangerRpc.json.retired_ids, []);

    // >200 IDs raw RPC rejection (22023)
    const tooMany = await postRest(env, '/rpc/check_retired_bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: owner1.accessToken,
      body: { p_sync_ids: Array.from({ length: 201 }, (_, i) => `bill_x_${i}`) },
    });
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.json?.code, '22023');

    // Verify BillSyncService.checkRetiredBills batches 250 candidate IDs seamlessly against real PostgREST
    const origLoad = (Module as any)._load;
    (Module as any)._load = function (name: string, ...args: unknown[]) {
      if (name === 'react-native') return { Platform: { OS: 'android' }, AppState: {}, NativeModules: {} };
      if (name.startsWith('expo-')) return { requireOptionalNativeModule: () => null, expoConfig: {} };
      return origLoad.call(this, name, ...args);
    };
    const { BillSyncServiceImpl } = require('../src/services/sync/BillSyncService');
    (Module as any)._load = origLoad;

    const fakeSdk = {
      auth: { getSession: async () => ({ data: { session: { user: { id: owner1.id } } }, error: null }) },
      rpc: async (fn: string, args: any) => {
        const r = await postRest(env, `/rpc/${fn}`, {
          method: 'POST',
          apikey: env.anonKey,
          bearer: owner1.accessToken,
          body: args,
        });
        return r.status >= 400 ? { data: null, error: r.json } : { data: r.json, error: null };
      },
    };
    const svc = new BillSyncServiceImpl(() => fakeSdk);
    const candidates250 = [
      'bill_old_135',
      'bill_old_100',
      ...Array.from({ length: 248 }, (_, i) => `bill_cand_${i}`),
    ];
    const batchedCheck = await svc.checkRetiredBills(owner1.id, candidates250);
    assert.equal(batchedCheck.capabilityAvailable, true);
    assert.deepEqual(Array.from(batchedCheck.retiredIds), ['bill_old_135']);

    // Verify QP045 blocks resurrecting ANY retired ID (even unattributed bill_old_100) via real PostgREST
    const resurrectRes = await postRest(env, '/bills', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: owner1.accessToken,
      body: {
        title: JSON.stringify({
          q_id: 'bill_old_100',
          bill: { id: 'bill_old_100', organizerId: owner1.id, participants: [], items: [] },
        }),
        total_amount: 10,
        status: 'pending',
        currency: 'EUR',
        organizer_id: owner1.id,
      },
    });
    assert.equal(resurrectRes.json?.code, 'QP045', `Expected QP045, got ${JSON.stringify(resurrectRes)}`);

    // Verify legacy payout RPC is locked down
    const payoutRpcRes = await postRest(env, '/rpc/get_organizer_payout_details', {
      method: 'POST',
      apikey: env.anonKey,
      bearer: owner1.accessToken,
      body: { p_bill_id: 'bill_old_135' },
    });
    assert.ok(payoutRpcRes.status === 401 || payoutRpcRes.status === 403 || payoutRpcRes.json?.code === '42501');

    // Verify 06_rollback.sql containment on disposable clone (clean clone + dirty clone refusal)
    const approved06 = readPhase45('06').replace('boolean := false', 'boolean := true');
    runPsql(env, `
      insert into public.bills(title, total_amount, status, currency, organizer_id)
      values (jsonb_build_object('q_id','bill_new_live_1','bill',jsonb_build_object('id','bill_new_live_1','organizerId','${owner1.id}','participants','[]'::jsonb,'items','[]'::jsonb))::text, 10, 'pending', 'EUR', '${owner1.id}');
    `, { dbName: 'phase45_rollback_clone' });
    const refused06 = runPsql(env, approved06, { dbName: 'phase45_rollback_clone', allowFail: true });
    assert.notEqual(refused06.status, 0);
    assert.match(refused06.stderr + refused06.stdout, /New financial data/);
    runPsql(env, "delete from public.bills where sync_id = 'bill_new_live_1';", { dbName: 'phase45_rollback_clone' });
    runPsql(env, approved06, { dbName: 'phase45_rollback_clone' });

    const cloneState = JSON.parse(
      runPsql(
        env,
        `select json_build_object(
          'bills', (select count(*) from public.bills),
          'retired', (select count(*) from quota_phase45.retired),
          'pause_policies', (select count(*) from pg_policies where schemaname='public' and tablename in ('bills','bill_splits') and policyname='phase45_pause'),
          'cleanup_enabled', (select client_cleanup_enabled from quota_phase45.migration_control where singleton),
          'split_id_type', (select udt_name from information_schema.columns where table_schema='public' and table_name='bill_splits' and column_name='id'),
          'auth_exec_rpc', (select has_function_privilege('authenticated', to_regprocedure('public.check_retired_bills(text[])'), 'execute'))
        );`,
        { dbName: 'phase45_rollback_clone', tuplesOnly: true }
      ).stdout.trim()
    );
    assert.deepEqual(cloneState, {
      bills: 5,
      retired: 143,
      pause_policies: 2,
      cleanup_enabled: false,
      split_id_type: 'uuid',
      auth_exec_rpc: false,
    });
    report.checks.rollbackContainment = cloneState;
    report.status = 'PASSED';
    console.log('[rehearsal] 06_rollback.sql containment verified on disposable clone (182 deleted rows NOT restored)');
    console.log('MIGRATION_REHEARSAL_SUMMARY=' + JSON.stringify(report));

    if (process.env.REHEARSAL_REPORT_PATH) {
      writeFileSync(process.env.REHEARSAL_REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    }
  } finally {
    if (!keepRunning) {
      stopLocalSupabase(env.workdir);
    }
  }
}

run().catch((err) => {
  console.error('[rehearsal] FAILED:', err);
  process.exitCode = 1;
});
