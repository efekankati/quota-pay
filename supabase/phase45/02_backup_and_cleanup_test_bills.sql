-- SQL Editor ONLY after stopping writers, reviewing 01 and restoring a full backup
-- into isolation. Keep private exports of both tables and the ID list. This cannot
-- be undone by 06. Edit both constants in a private copy only. Default aborts.
begin;
set local search_path = pg_catalog, public;
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
lock table public.bills, public.bill_splits in access exclusive mode nowait;
do $guard$
declare
  approved constant text := 'REPLACE_WITH_REVIEWED_SHA256';
  confirmed constant boolean := false;
  actual text;
begin
  if not confirmed or approved !~ '^[a-f0-9]{64}$' then raise exception 'Backup restore and snapshot approval required'; end if;
  if to_regnamespace('quota_phase45') is not null
    or (select count(*) from public.bills) <> 187
    or (select count(*) from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')) <> 8
    or (select count(*) from pg_class where oid in ('public.bills'::regclass,'public.bill_splits'::regclass)
      and relkind='r' and relrowsecurity) <> 2
    or exists (select from pg_locks where relation in ('public.bills'::regclass,'public.bill_splits'::regclass)
      and pid is distinct from pg_backend_pid())
  then raise exception 'Unexpected inventory or active sync'; end if;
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
       and is_nullable='NO' and column_default is null and is_generated='NEVER'))))
    or (select count(*) from pg_constraint where contype='p' and conrelid in
      ('public.bills'::regclass,'public.bill_splits'::regclass) and pg_get_constraintdef(oid)='PRIMARY KEY (id)')<>2
    or (select count(*) from public.bills where organizer_id='user_me')<>113
    or (select count(*) from public.bills b join auth.users u on u.id::text=b.organizer_id)<>55
    or exists(select from public.bills where nullif(btrim(organizer_id),'') is null)
    then raise exception 'Unexpected legacy schema or organizer diagnostics'; end if;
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
  '' order by k collate "C",v collate "C"),'UTF8')),'hex') into actual from documents;
  if actual is distinct from approved then raise exception 'Snapshot changed'; end if;
end $guard$;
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
-- Physical IDs select rows. Logical IDs can repeat and are retired as a set.
create temp table inventory on commit drop as
with envelopes as (
  select id, organizer_id, status, title::jsonb doc, title::jsonb->'bill' payload
  from public.bills
), classified as (
  select id, doc->>'q_id' as q_id, payload->>'id' as internal_id,
    case when doc ? 'q_id' then doc->>'q_id' else payload->>'id' end as sync_id,
    not (doc ? 'q_id') as fallback,
    case when doc->>'type'='quota_groups' and not doc ? 'bill'
      and jsonb_typeof(doc->'userId')='string'
      and organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and jsonb_typeof(doc->'groups')='array'
      and (select count(*)=count(distinct g->>'id')
              and coalesce(bool_and((
                jsonb_typeof(g)='object'
                and jsonb_typeof(g->'id')='string' and g->>'id' ~ '[^[:space:]]'
                and jsonb_typeof(g->'name')='string' and g->>'name' ~ '[^[:space:]]'
                and (not g ? 'emoji' or jsonb_typeof(g->'emoji')='string')
                and jsonb_typeof(g->'createdAt')='string'
                and g->>'createdAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?(Z|[+-][0-9]{2}:[0-5][0-9]))?$'
                and pg_input_is_valid(g->>'createdAt','timestamptz')
              ) is true), true)
           from jsonb_array_elements(case when jsonb_typeof(doc->'groups')='array'
             then doc->'groups' else '[]'::jsonb end) g)
      and doc->>'q_id'='groups_' || (doc->>'userId') and doc->>'userId'=organizer_id
      then 'KEEP GROUPS'
    when not (doc ?| array['type','groups','deletedGroupIds'])
      and jsonb_typeof(payload->'id')='string' and payload->>'id' ~ '^[A-Za-z0-9_-]{4,128}$'
      and left(payload->>'id',7)<>'groups_'
      and (not doc ? 'q_id' or (jsonb_typeof(doc->'q_id')='string' and doc->>'q_id'=payload->>'id'))
      then case
        when jsonb_typeof(payload->'participants')='array' and jsonb_typeof(payload->'items')='array'
          then 'REVIEW BILL'
        -- Exact compact legacy deletion marker. Never infer deletion from a missing array.
        when status='completed' and doc - array['q_id','bill','deletedAt']='{}'::jsonb
          and payload - array['id','deletedAt','organizerId','organizerEmail']='{}'::jsonb
          and payload ? 'organizerEmail' and payload->>'organizerId'=organizer_id
          and doc->>'q_id'=payload->>'id' and doc->>'deletedAt'=payload->>'deletedAt'
          and doc->>'deletedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
          then 'REVIEW TOMBSTONE'
        else 'STOP' end
    else 'STOP' end as disposition
  from envelopes
)
select * from classified;
create temp table targets on commit drop as
select id,sync_id from inventory where disposition in ('REVIEW BILL','REVIEW TOMBSTONE');
alter table targets add primary key(id), alter column sync_id set not null;
create temp table preserved on commit drop as
select b.* from public.bills b join inventory i using(id) where i.disposition='KEEP GROUPS';
create temp table unprotected on commit drop as
select b.id as bill_with_unprotected_group, b.organizer_id, ref.source, ref.gid, ref.gname
from public.bills b
cross join lateral (values
 ('bill',nullif(b.title::jsonb#>>'{bill,groupId}',''),nullif(b.title::jsonb#>>'{bill,groupName}','')),
 ('columns',nullif(to_jsonb(b)->>'group_id',''),nullif(to_jsonb(b)->>'group_name',''))
) ref(source,gid,gname)
where (ref.gid is not null or ref.gname is not null) and not exists(
 select from public.bills m, jsonb_array_elements(case when jsonb_typeof(m.title::jsonb->'groups')='array' then m.title::jsonb->'groups' else '[]'::jsonb end) g
 where m.title::jsonb->>'type'='quota_groups' and m.organizer_id=b.organizer_id
 and g->>'id'=ref.gid and (ref.gname is null or g->>'name'=ref.gname));

-- Preserve only the reviewed association and its provenance. Never infer a new group or owner.
create table quota_phase45.orphan_group_refs (
  physical_id text primary key, sync_id text not null references quota_phase45.retired(sync_id),
  organizer_id text not null, source text not null, group_id text, group_name text,
  check (group_id is not null or group_name is not null)
);
alter table quota_phase45.orphan_group_refs enable row level security;
revoke all on quota_phase45.orphan_group_refs from public, anon, authenticated, service_role;
do $cleanup$
declare n bigint; keep bigint; children bigint;
begin
  select count(*) into keep from preserved;
  if keep<>5 or (select count(distinct title::jsonb->>'q_id') from preserved)<>5
    or exists(select from inventory where disposition='STOP')
    or (select count(*) from targets)<>182 or keep + (select count(*) from targets)<>187
    or (select count(*) from inventory where disposition='REVIEW TOMBSTONE')<>44
    or (select count(*) from inventory where fallback)<>1
    or (select count(distinct sync_id) from targets)<>143
    or (select count(*)-count(distinct sync_id) from targets)<>39
    then raise exception 'Unrecognized records or changed logical inventory'; end if;
  if (select count(*) from unprotected)<>1 or not exists(
    select from unprotected u join targets t on t.id=u.bill_with_unprotected_group)
    then raise exception 'Unexpected unprotected group reference'; end if;
  select count(*) into children from public.bill_splits;
  if children<>0 or exists (select from public.bill_splits s left join targets t on t.id::text=s.bill_id::text where t.id is null)
    then raise exception 'Unexpected, unmapped or protected split'; end if;

  insert into quota_phase45.retired select distinct sync_id from targets;
  get diagnostics n = row_count;
  if n<>143 or exists(select sync_id from targets except select sync_id from quota_phase45.retired)
    then raise exception 'Retirement mismatch'; end if;
  -- Bind retired sync IDs strictly to non-placeholder owning/participating user IDs
  -- so check_retired_bills(text[]) never leaks unrelated users' historical bill IDs.
  insert into quota_phase45.retired_principals(sync_id, user_id)
  select distinct t.sync_id, btrim(u.uid)
  from targets t
  join public.bills b on b.id = t.id
  cross join lateral (
    select b.organizer_id as uid
    union all
    select b.title::jsonb#>>'{bill,organizerId}'
    union all
    select p->>'userId'
      from jsonb_array_elements(
        case when jsonb_typeof(b.title::jsonb#>'{bill,participants}')='array'
          then b.title::jsonb#>'{bill,participants}' else '[]'::jsonb end
      ) p
    union all
    select case when p->>'id' !~ '^part_' then p->>'id' else null end
      from jsonb_array_elements(
        case when jsonb_typeof(b.title::jsonb#>'{bill,participants}')='array'
          then b.title::jsonb#>'{bill,participants}' else '[]'::jsonb end
      ) p
  ) u
  where u.uid is not null and length(btrim(u.uid)) > 0 and btrim(u.uid) <> 'user_me'
  on conflict (sync_id, user_id) do nothing;
  insert into quota_phase45.orphan_group_refs(physical_id,sync_id,organizer_id,source,group_id,group_name)
    select t.id::text,t.sync_id,u.organizer_id,u.source,u.gid,u.gname
    from unprotected u join targets t on t.id=u.bill_with_unprotected_group;
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Orphan archive mismatch'; end if;

  delete from public.bill_splits s using targets t where s.bill_id::text=t.id::text;
  get diagnostics n = row_count;
  if n<>children then raise exception 'Split count changed'; end if;
  delete from public.bills b using targets t where b.id=t.id;
  get diagnostics n = row_count;
  if n<>187-keep or (select count(*) from public.bills)<>keep or exists(select from public.bill_splits)
    or exists(select to_jsonb(p) from preserved p except all select to_jsonb(b) from public.bills b)
    then raise exception 'Unexpected residual rows or changed manifests'; end if;
end $cleanup$;
-- Block all client writes between independently reviewed scripts.
create policy phase45_pause on public.bills as restrictive for all to public using(false) with check(false);
create policy phase45_pause on public.bill_splits as restrictive for all to public using(false) with check(false);
select count(*) as retired, (select count(*) from quota_phase45.orphan_group_refs) as archived_refs
from quota_phase45.retired;
commit;
