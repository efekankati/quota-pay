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
revoke all on quota_phase45.retired from public, anon, authenticated;
-- Classify by positive shape. Never silently treat a manifest or unknown wrapper as a bill.
create temp table targets on commit drop as
select id, title::jsonb->>'q_id' as sync_id from public.bills b
cross join lateral (select title::jsonb doc) j
where not (doc ?| array['type','groups','deletedGroupIds'])
 and doc->>'q_id'=doc#>>'{bill,id}' and doc->>'q_id' ~ '^[A-Za-z0-9_-]{4,128}$'
 and left(doc->>'q_id',7)<>'groups_'
 and jsonb_typeof(doc#>'{bill,participants}')='array' and jsonb_typeof(doc#>'{bill,items}')='array';
alter table targets add primary key(id), add unique(sync_id);
do $cleanup$
declare n bigint; keep bigint; children bigint;
begin
  select count(*) into keep from public.bills b cross join lateral (select title::jsonb doc) j
    where doc->>'type'='quota_groups' and not doc ? 'bill' and jsonb_typeof(doc->'groups')='array'
    and doc->>'q_id'='groups_' || (doc->>'userId') and doc->>'userId'=organizer_id;
  if keep + (select count(*) from targets) <> 187 or keep=187 then raise exception 'Unrecognized records'; end if;
  if exists(select b.id as bill_with_unprotected_group from public.bills b
cross join lateral (values
 (nullif(b.title::jsonb#>>'{bill,groupId}',''),nullif(b.title::jsonb#>>'{bill,groupName}','')),
 (nullif(to_jsonb(b)->>'group_id',''),nullif(to_jsonb(b)->>'group_name',''))
) ref(gid,gname)
where (ref.gid is not null or ref.gname is not null) and not exists(
 select from public.bills m, jsonb_array_elements(m.title::jsonb->'groups') g
 where m.title::jsonb->>'type'='quota_groups' and m.organizer_id=b.organizer_id
 and g->>'id'=ref.gid and (ref.gname is null or g->>'name'=ref.gname))) then raise exception 'Unprotected group reference'; end if;
  select count(*) into children from public.bill_splits;
  if exists (select from public.bill_splits s left join targets t on t.id::text=s.bill_id::text where t.id is null)
    then raise exception 'Unmapped or protected split'; end if;
  insert into quota_phase45.retired select sync_id from targets;
  delete from public.bill_splits s using targets t where s.bill_id::text=t.id::text;
  get diagnostics n = row_count;
  if n<>children then raise exception 'Split count changed'; end if;
  delete from public.bills b using targets t where b.id=t.id;
  get diagnostics n = row_count;
  if n<>187-keep or (select count(*) from public.bills)<>keep or exists(select from public.bill_splits)
    then raise exception 'Unexpected residual rows'; end if;
end $cleanup$;
-- Block all client writes between independently reviewed scripts.
create policy phase45_pause on public.bills as restrictive for all to public using(false) with check(false);
create policy phase45_pause on public.bill_splits as restrictive for all to public using(false) with check(false);
select count(*) as retired from quota_phase45.retired;
commit;
