-- One-time cutover. Requires 02 for a populated legacy project. Also bootstraps
-- a clean Supabase database. 04 must run before reopening client traffic.
begin;
set local search_path = pg_catalog, public;
set local lock_timeout = '3s';
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(), title text not null, total_amount numeric not null,
  currency text not null, status text not null check(status in ('pending','completed')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  organizer_id text not null, organizer_email text, deleted_at timestamptz
);
create table if not exists public.bill_splits (
  id uuid primary key default gen_random_uuid(), bill_id uuid not null,
  guest_name text not null, amount numeric not null,
  status text default 'unpaid' check(status in ('paid','unpaid')),
  paid_at timestamptz, payment_method text, organizer_id text
);
lock table public.bills, public.bill_splits in access exclusive mode nowait;
do $check$
declare fk record;
begin
  if exists (select from pg_trigger where tgrelid in ('public.bills'::regclass,'public.bill_splits'::regclass)
      and not tgisinternal)
    or exists (select from pg_rewrite where ev_class in ('public.bills'::regclass,'public.bill_splits'::regclass))
    or exists (select from pg_depend where classid='pg_rewrite'::regclass
      and refobjid in ('public.bills'::regclass,'public.bill_splits'::regclass))
    or exists (select from pg_inherits where inhparent in ('public.bills'::regclass,'public.bill_splits'::regclass)
      or inhrelid in ('public.bills'::regclass,'public.bill_splits'::regclass))
    or exists (select from pg_constraint where contype='f'
      and (confrelid in ('public.bills'::regclass,'public.bill_splits'::regclass)
        or conrelid='public.bill_splits'::regclass)
      and not (conrelid='public.bill_splits'::regclass and confrelid='public.bills'::regclass
        and conkey=array[(select attnum from pg_attribute where attrelid=conrelid and attname='bill_id')]
        and confkey=array[(select attnum from pg_attribute where attrelid=confrelid and attname='id')]))
    or to_regclass('public.bill_items') is not null then
    raise exception 'Unexpected financial dependency, inheritance, trigger, rule, view or FK';
  end if;
  if exists(select from public.bill_splits) or exists(select from public.bills
    where (title::jsonb->>'type'='quota_groups' and not title::jsonb ? 'bill'
      and jsonb_typeof(title::jsonb->'groups')='array'
      and title::jsonb->>'userId'=organizer_id and title::jsonb->>'q_id'='groups_'||organizer_id) is not true)
    then raise exception 'Requires empty financial tables. Never cast or reassign legacy bills'; end if;
  if (select count(*) from pg_constraint where contype='p' and conrelid in
      ('public.bills'::regclass,'public.bill_splits'::regclass) and pg_get_constraintdef(oid)='PRIMARY KEY (id)')<>2
    or exists(select from information_schema.columns where table_schema='public' and table_name='bill_splits'
       and column_name in ('id','bill_id') and udt_name<>'uuid')
    or not exists(select from information_schema.columns where table_schema='public' and table_name='bills'
      and column_name='id' and (column_default is not null or is_identity='YES'))
    then raise exception 'Unsupported key layout'; end if;
  if exists (with expected(t,c,typ) as (values
 ('bills','title','text'),('bills','organizer_id','text'),('bills','deleted_at','timestamptz'),
 ('bills','total_amount','numeric'),('bills','currency','text'),('bills','status','text'),('bills','created_at','timestamptz'),
 ('bill_splits','id','uuid'),('bill_splits','bill_id','uuid'),('bill_splits','guest_name','text'),
 ('bill_splits','amount','numeric'),('bill_splits','status','text'),('bill_splits','paid_at','timestamptz'),
 ('bill_splits','payment_method','text'),('bill_splits','organizer_id','text')
), cols as (select * from information_schema.columns where table_schema='public' and table_name in ('bills','bill_splits'))
select t,c,typ from expected e where not exists(select from cols where table_name=t and column_name=c and udt_name=typ)
union all select table_name,column_name,'unexpected or incompatible' from cols x where
 (table_name='bill_splits' and not exists(select from expected where t=table_name and c=column_name))
 or (table_name='bills' and (column_name='sync_id' or
    (column_name='id' and ((column_default is null and is_identity='NO') or udt_name not in ('uuid','int8','int4'))) or
    (column_name='created_at' and column_default is null) or
    (column_name='organizer_email' and udt_name<>'text') or (column_name='updated_at' and udt_name<>'timestamptz') or
    (column_name not in ('id','title','total_amount','currency','status','updated_at','organizer_id','organizer_email')
       and is_nullable='NO' and column_default is null and is_generated='NEVER')))) then raise exception 'Unsupported legacy layout'; end if;
  -- Only the reviewed bill_splits.bill_id -> bills.id relationship can reach here.
  for fk in select conname from pg_constraint where contype='f' and conrelid='public.bill_splits'::regclass
  loop execute format('alter table public.bill_splits drop constraint %I',fk.conname); end loop;
  -- The external id often embeds the invitation. Replicate an opaque DELETE key instead.
  execute format('alter table public.bill_splits drop constraint %I',
    (select conname from pg_constraint where conrelid='public.bill_splits'::regclass and contype='p'));
end $check$;
create schema if not exists quota_phase45;
revoke all on schema quota_phase45 from public, anon, authenticated;
create table if not exists quota_phase45.retired (sync_id text primary key);
alter table quota_phase45.retired enable row level security;
revoke all on quota_phase45.retired from public, anon, authenticated, service_role;
create table if not exists quota_phase45.retired_principals (
  sync_id text not null references quota_phase45.retired(sync_id) on delete cascade,
  user_id text not null check (length(btrim(user_id)) > 0 and user_id <> 'user_me'),
  primary key (sync_id, user_id)
);
alter table quota_phase45.retired_principals enable row level security;
revoke all on quota_phase45.retired_principals from public, anon, authenticated, service_role;
create table if not exists quota_phase45.migration_control (
  singleton boolean primary key default true check (singleton),
  client_cleanup_enabled boolean not null default false,
  generation text not null default 'phase45_reset_v1' check (length(btrim(generation)) > 0),
  activated_at timestamptz
);
alter table quota_phase45.migration_control enable row level security;
revoke all on quota_phase45.migration_control from public, anon, authenticated, service_role;
insert into quota_phase45.migration_control(singleton, client_cleanup_enabled, generation)
  values (true, false, 'phase45_reset_v1') on conflict (singleton) do nothing;
alter table public.bills enable row level security;
alter table public.bill_splits enable row level security;
drop policy if exists phase45_pause on public.bills;
drop policy if exists phase45_pause on public.bill_splits;
create policy phase45_pause on public.bills as restrictive using(false) with check(false);
create policy phase45_pause on public.bill_splits as restrictive using(false) with check(false);
-- Keep the physical PK/default. sync_id is the exact invitation key, never a LIKE pattern.
alter table public.bills
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists organizer_email text,
  add column if not exists deleted_at timestamptz,
  alter column title set not null, alter column organizer_id set not null,
  alter column total_amount type numeric using total_amount::numeric,
  add column sync_id text generated always as (title::jsonb->>'q_id') stored not null,
  add constraint bills_sync_key unique(sync_id),
  add constraint bills_owner_key unique(sync_id,organizer_id),
  add constraint bills_total_valid check(total_amount>=0 and total_amount<'Infinity'::numeric);
create index phase45_owner_history on public.bills(organizer_id,created_at desc,id);
-- One vocabulary. No duplicate legacy fields or silent alias precedence.
alter table public.bill_splits rename column guest_name to participant_name;
alter table public.bill_splits rename column amount to owed_amount;
alter table public.bill_splits
  alter column id set not null, alter column id drop default, alter column id type text using id::text,
  alter column bill_id type text using bill_id::text,
  alter column bill_id set not null, alter column participant_name set not null, alter column owed_amount set not null,
  alter column organizer_id set not null, alter column status set default 'unpaid', alter column status set not null,
  alter column owed_amount type numeric using owed_amount::numeric,
  add column row_id uuid not null default gen_random_uuid() primary key,
  add constraint split_external_key unique(id),
  add column participant_id text not null,
  add constraint split_seat unique(bill_id,participant_id),
  add constraint split_parent foreign key(bill_id,organizer_id)
    references public.bills(sync_id,organizer_id) on delete cascade,
  add constraint split_valid check(length(id)>0 and length(participant_id)>0 and
    owed_amount>=0 and owed_amount<'Infinity'::numeric and
    (status='paid' or (status='unpaid' and paid_at is null and payment_method is null)));
create index phase45_outstanding on public.bill_splits(bill_id) where status='unpaid' and owed_amount>0;

-- Only the trigger owner sees the retirement list. SQLSTATE QP045 alone means
-- permanent retirement. A missing row, RLS error or network failure never does.
create or replace function quota_phase45.guard_bill() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare doc jsonb := new.title::jsonb; key text := doc->>'q_id';
begin
  if exists(select from quota_phase45.retired r where r.sync_id=key or r.sync_id=doc#>>'{bill,id}')
    then raise exception using errcode='QP045',message='Retired test bill'; end if;
  if tg_op='UPDATE' and (old.id is distinct from new.id or old.sync_id is distinct from key
    or old.organizer_id is distinct from new.organizer_id) then raise exception 'Immutable bill identity'; end if;
  if not exists(select from auth.users u where u.id::text=new.organizer_id)
    then raise exception 'Unknown organizer'; end if;
  if doc->>'type'='quota_groups' then
    if (not doc ? 'bill' and key='groups_'||new.organizer_id and doc->>'userId'=new.organizer_id
        and jsonb_typeof(doc->'groups')='array') is not true then raise exception 'Invalid manifest'; end if;
  elsif (key ~ '^[A-Za-z0-9_-]{4,128}$' and left(key,7)<>'groups_' and key=doc#>>'{bill,id}'
     and doc#>>'{bill,organizerId}'=new.organizer_id and jsonb_typeof(doc#>'{bill,participants}')='array'
     and jsonb_typeof(doc#>'{bill,items}')='array' and not doc ? 'type') is not true then
    raise exception 'Invalid bill identity or payload';
  end if;
  return new;
end $fn$;
revoke all on function quota_phase45.guard_bill() from public,anon,authenticated;
create trigger phase45_guard before insert or update on public.bills
  for each row execute function quota_phase45.guard_bill();

-- Service-role guest upserts must not move an existing split onto another bill.
create or replace function quota_phase45.guard_split() returns trigger
language plpgsql set search_path='' as $fn$
declare seat jsonb; currency_code text;
begin
  if tg_op='UPDATE' and (old.row_id,old.id,old.bill_id,old.organizer_id,old.participant_id)
      is distinct from (new.row_id,new.id,new.bill_id,new.organizer_id,new.participant_id)
    then raise exception 'Immutable split identity'; end if;
  select p,b.currency into strict seat,currency_code from public.bills b,
    jsonb_array_elements(b.title::jsonb#>'{bill,participants}') p
    where b.sync_id=new.bill_id and b.organizer_id=new.organizer_id and p->>'id'=new.participant_id
    for share of b;
  if new.id is distinct from coalesce(nullif(seat->>'splitId',''),
    'split_'||regexp_replace(new.bill_id,'^bill_','')||'_'||regexp_replace(new.participant_id,'^part_',''))
    or new.participant_name is distinct from seat->>'name'
    then raise exception 'Split does not match canonical seat'; end if;
  if new.status='unpaid' and seat->>'status'='paid' and coalesce(seat->>'needsAdjustment','false')='false'
      and upper(coalesce(seat->>'paidCurrency',currency_code))=upper(currency_code)
      and coalesce((seat->>'paidAmount')::numeric,new.owed_amount)>=new.owed_amount
    then raise exception 'Stale unpaid projection'; end if;
  if new.status='paid' and ((seat->>'status'='paid' or seat->>'paid'='true')
      and coalesce(seat->>'status','')<>'pending_confirmation'
      and coalesce(seat->>'needsAdjustment','false')='false'
      and upper(coalesce(seat->>'paidCurrency',currency_code))=upper(currency_code)) is not true
    then raise exception 'Unconfirmed payment'; end if;
  return new;
end $fn$;
revoke all on function quota_phase45.guard_split() from public,anon,authenticated;
create trigger phase45_split before insert or update on public.bill_splits
  for each row execute function quota_phase45.guard_split();

-- Authorization-aware read-only RPC so authenticated clients can verify exact
-- candidate bill IDs associated with their OWN account against the private
-- retirement registry without exposing unrelated users' historical IDs.
-- Stays inactive (`active: false`, `capability: 'phase45_inactive'`) until
-- `07_activate_client_cache_cleanup.sql` explicitly enables cleanup after verification.
-- Returns ONLY matches from the supplied list (max 200). Paused until 04 grants EXECUTE.
create or replace function public.check_retired_bills(p_sync_ids text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uid text := (select auth.uid())::text;
  v_enabled boolean := false;
  v_gen text := 'phase45_reset_v1';
  valid_ids text[];
begin
  if v_uid is null or length(btrim(v_uid)) = 0 then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if coalesce(array_length(p_sync_ids, 1), 0) > 200 then
    raise exception 'Too many bill identifiers (max 200)' using errcode = '22023';
  end if;
  select c.client_cleanup_enabled, c.generation
    into v_enabled, v_gen
    from quota_phase45.migration_control c
   where c.singleton;
  if not coalesce(v_enabled, false) then
    return jsonb_build_object(
      'capability', 'phase45_inactive',
      'active', false,
      'generation', coalesce(v_gen, 'phase45_reset_v1'),
      'retired_ids', '[]'::jsonb
    );
  end if;
  select coalesce(array_agg(distinct s), array[]::text[])
    into valid_ids
    from unnest(coalesce(p_sync_ids, array[]::text[])) as s
    where s is not null and s ~ '^[A-Za-z0-9_-]{4,128}$';
  return jsonb_build_object(
    'capability', 'phase45_v1',
    'active', true,
    'generation', coalesce(v_gen, 'phase45_reset_v1'),
    'retired_ids', coalesce(
      (select jsonb_agg(r.sync_id order by r.sync_id)
         from quota_phase45.retired r
        where r.sync_id = any(valid_ids)
          and exists (
            select 1
              from quota_phase45.retired_principals rp
             where rp.sync_id = r.sync_id
               and rp.user_id = v_uid
          )),
      '[]'::jsonb
    )
  );
end $fn$;
revoke all on function public.check_retired_bills(text[]) from public, anon, authenticated;
commit;
