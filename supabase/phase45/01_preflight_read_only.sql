-- SQL Editor, database owner. Save each result (run SELECTs separately if needed).
-- Any error, invalid JSON, unexpected dependency or unclassified row is a STOP.
begin isolation level repeatable read read only;
set local search_path = pg_catalog, public;
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
select table_name,column_name,data_type,udt_name,numeric_precision,numeric_scale,is_nullable,column_default,
  is_generated,generation_expression from information_schema.columns where table_schema='public' order by 1,ordinal_position;
select conrelid::regclass as child,confrelid::regclass as parent,conname,convalidated,pg_get_constraintdef(oid)
from pg_constraint where connamespace='public'::regnamespace or confrelid in ('public.bills'::regclass,'public.bill_splits'::regclass);
select * from pg_indexes where schemaname='public';
select c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relreplident,c.relkind,st.n_live_tup as estimated_rows
from pg_class c left join pg_stat_user_tables st on st.relid=c.oid where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','v','m');
select * from pg_policies where schemaname in ('public','storage','quota_phase45');
select * from information_schema.role_table_grants where table_schema='public' and grantee in ('PUBLIC','anon','authenticated','service_role');
select tgrelid::regclass,tgenabled,tgisinternal,pg_get_triggerdef(oid) from pg_trigger where tgrelid in ('public.bills'::regclass,'public.bill_splits'::regclass);
select r.ev_class::regclass as dependent,r.rulename from pg_depend d join pg_rewrite r on r.oid=d.objid
where d.classid='pg_rewrite'::regclass and d.refobjid in ('public.bills'::regclass,'public.bill_splits'::regclass);
select oid::regprocedure,prosecdef,proacl from pg_proc where pronamespace='public'::regnamespace and (prosecdef or proname in ('record_gemini_tokens','reconcile_quota_account'));
select * from pg_publication_tables where pubname='supabase_realtime';
select pid,application_name,state,xact_start,wait_event_type from pg_stat_activity
where datname=current_database() and pid<>pg_backend_pid() and (state is distinct from 'idle' or xact_start is not null);
select relation::regclass,pid,mode,granted from pg_locks where relation in ('public.bills'::regclass,'public.bill_splits'::regclass);
select count(*) as total, count(*) filter(where organizer_id is null) as nulls,
 count(*) filter(where btrim(organizer_id)='') as blanks,
 count(*) filter(where organizer_id='user_me') as placeholders,
 count(*) filter(where u.id is null) as unmatched,
 count(*) filter(where u.id is null and organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') as unmatched_uuid,
 count(u.id) as matching_auth from public.bills b left join auth.users u on u.id::text=b.organizer_id;
select to_regclass('public.bill_items') as unexpected_items,
 (select count(*) from public.bill_splits) as splits,
 (select count(*) from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')) as policy_count;
select status,count(*) from public.bill_splits group by status;
-- Inventory other possible financial dependencies, even without a declared FK.
select table_schema,table_name,column_name from information_schema.columns
where table_schema not in ('pg_catalog','information_schema') and
 (table_name ~* 'bill|payment|settle|transaction|receipt|claim|ledger' or column_name ~* 'bill_id|split_id');
-- Compare counts and content digests before/after during the write freeze. No raw secrets in results.
select count(*) as auth_users, (select count(*) from auth.identities) as identities from auth.users;
do $baseline$
declare r record; n bigint; fingerprint text;
begin
  for r in select oid::regclass as rel from pg_class where relkind in ('r','p') and
    ((relnamespace='public'::regnamespace and relname in ('profiles','user_profiles','quota_accounts',
      'user_account_state','user_payout_details','user_push_tokens','groups','bill_groups','welcome_email_log'))
      or (relnamespace=to_regnamespace('storage') and relname in ('buckets','objects'))
      or (relnamespace='auth'::regnamespace and relname in ('users','identities'))) order by 1
  loop
    execute format('select count(*), encode(sha256(convert_to(string_agg(h, '''' order by h),''UTF8'')),''hex'')
      from (select encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex'') h from %s t) q', r.rel)
      into n,fingerprint;
    raise notice 'Preserve % rows=% sha256=%', r.rel,n,fingerprint;
  end loop;
end $baseline$;
select count(*) as group_manifests, encode(sha256(convert_to(string_agg(title,'' order by id),'UTF8')),'hex') as groups_hash
from public.bills where title::jsonb->>'type'='quota_groups';
-- Keep every manifest, including unmatched owners. Review before authorizing cutover.
select count(*) as unmatched_manifest_owners from public.bills b
where title::jsonb->>'type'='quota_groups' and not exists(
  select from auth.users u where u.id::text=b.organizer_id);
-- Non-PII structural diagnostics for unmatched manifests (no emails, names or group titles).
select b.id as physical_id,
  case
    when b.organizer_id = 'user_me' then 'user_me'
    when b.organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then 'uuid'
    else 'other_legacy'
  end as organizer_kind,
  case when jsonb_typeof(b.title::jsonb->'groups')='array'
    then jsonb_array_length(b.title::jsonb->'groups') else null end as group_count,
  b.title::jsonb->>'updatedAt' as manifest_updated_at
from public.bills b
where b.title::jsonb->>'type'='quota_groups' and not exists(
  select from auth.users u where u.id::text=b.organizer_id)
order by b.id;
-- Empty expected. Review any new required fields and verify both id primary keys.
with expected(t,c,typ) as (values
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
       and is_nullable='NO' and column_default is null and is_generated='NEVER')));
-- Exactly one association on a targeted bill must be reviewed privately and archived by 02.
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
-- Export all physical IDs, including every copy of each logical ID. Any STOP blocks 02.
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
select c.*,count(*) over(partition by sync_id) as physical_copies,
 (select count(*) from public.bill_splits s where s.bill_id::text=c.id::text) as children
from classified c order by id;
select s.id,s.bill_id,b.id is null as orphan from public.bill_splits s
left join public.bills b on s.bill_id::text=b.id::text order by s.id;
-- 02 recomputes this exact snapshot under exclusive locks. Never auto-populate approval.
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
  '' order by k collate "C",v collate "C"),'UTF8')),'hex') as snapshot_sha256 from documents;
commit;
