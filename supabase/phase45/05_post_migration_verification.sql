-- SQL Editor. Compare preservation results with 01. Zero discrepancies required.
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
-- The clean bootstrap has no archive. A legacy reset must retain its one private reference.
do $archive$
declare tbl text;
begin
  if to_regclass('quota_phase45.orphan_group_refs') is not null or exists(select from quota_phase45.retired) then
    if (select count(*) from quota_phase45.retired)<>143
      or (select count(*) from quota_phase45.orphan_group_refs)<>1
      or not (select relrowsecurity from pg_class where oid='quota_phase45.orphan_group_refs'::regclass)
      or exists(select from unnest(array['anon','authenticated','service_role']) r
        where has_table_privilege(r,'quota_phase45.orphan_group_refs','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
      then raise exception 'Unexpected retirement or orphan archive state'; end if;
  end if;
  foreach tbl in array array['quota_phase45.retired','quota_phase45.retired_principals','quota_phase45.migration_control'] loop
    if to_regclass(tbl) is null
      or not (select relrowsecurity from pg_class where oid=tbl::regclass)
      or exists(select from unnest(array['anon','authenticated','service_role']) r
        where has_table_privilege(r,tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
      then raise exception 'Missing or exposed private table %', tbl; end if;
  end loop;
end $archive$;
select client_cleanup_enabled, generation, activated_at from quota_phase45.migration_control;
select count(*) as retired, count(b.sync_id) as resurrected from quota_phase45.retired r left join public.bills b
  on r.sync_id=b.sync_id or r.sync_id=b.title::jsonb#>>'{bill,id}';
select wanted as missing_constraint from unnest(array['split_parent','split_seat','split_valid','split_external_key',
  'bills_sync_key','bills_owner_key','bills_total_valid']) wanted where not exists(
  select from pg_constraint where conrelid in ('public.bills'::regclass,'public.bill_splits'::regclass)
    and conname=wanted and convalidated);
select wanted as missing_guard from unnest(array['phase45_guard','phase45_split']) wanted where not exists(
  select from pg_trigger where tgrelid in ('public.bills'::regclass,'public.bill_splits'::regclass)
    and tgname=wanted and tgenabled='O');
select p.oid::regprocedure as exposed_payout from pg_proc p where p.oid=to_regprocedure('public.get_organizer_payout_details(text)')
  and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'));
select 'public.check_retired_bills(text[])' as invalid_retirement_rpc
where to_regprocedure('public.check_retired_bills(text[])') is null
  or not exists(select from pg_proc p where p.oid=to_regprocedure('public.check_retired_bills(text[])')
    and p.prosecdef
    and exists(select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
      where cfg ~ '^search_path=(""|''''|)$')
    and not has_function_privilege('public',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and has_function_privilege('authenticated',p.oid,'execute'));
-- Missing or incompatible fields. For numeric, reject a fixed scale.
with required(t,c,typ) as (values
 ('bills','sync_id','text'),('bills','title','text'),('bills','organizer_id','text'),('bills','organizer_email','text'),
 ('bills','total_amount','numeric'),('bills','status','text'),('bills','currency','text'),
 ('bills','created_at','timestamptz'),('bills','updated_at','timestamptz'),('bills','deleted_at','timestamptz'),
 ('bill_splits','row_id','uuid'),('bill_splits','id','text'),('bill_splits','bill_id','text'),('bill_splits','participant_id','text'),
 ('bill_splits','organizer_id','text'),('bill_splits','participant_name','text'),('bill_splits','owed_amount','numeric'),
 ('bill_splits','payment_method','text'),('bill_splits','status','text'),('bill_splits','paid_at','timestamptz'))
select * from required r where not exists(select from information_schema.columns x where x.table_schema='public'
  and x.table_name=r.t and x.column_name=r.c and x.udt_name=r.typ and (typ<>'numeric' or numeric_scale is null));
select c.relname as unsafe from pg_class c where c.oid in ('public.bills'::regclass,'public.bill_splits'::regclass)
  and (not relrowsecurity or relreplident<>'d' or has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated',oid,'TRUNCATE'));
select tablename,cmd,roles,qual,with_check from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')
  and (roles<>array['authenticated']::name[] or concat(qual,with_check) ~* 'email|jwt|true' or concat(qual,with_check) !~ 'auth.uid');
select t,op from unnest(array['bills','bill_splits']) t cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) op
where (select count(*) from pg_policies where schemaname='public' and tablename=t and cmd=op)<>1;
select t as missing_realtime from unnest(array['bills','bill_splits','user_account_state','user_payout_details']) t
where not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t);
select b.id,
  case
    when u.id is null and b.title::jsonb->>'type'='quota_groups' then 'unmatched_manifest_owner'
    when u.id is null then 'unmatched_bill_owner'
    else 'identity_mismatch'
  end as kind
from public.bills b left join auth.users u on u.id::text=b.organizer_id where u.id is null
  or (b.title::jsonb ? 'bill' and (b.sync_id is distinct from b.title::jsonb#>>'{bill,id}' or
    b.organizer_id is distinct from b.title::jsonb#>>'{bill,organizerId}'));
-- After queues drain, no orphan, missing, stale or prematurely paid splits.
with seats as (
 select b.sync_id,b.organizer_id,p from public.bills b, jsonb_array_elements(b.title::jsonb#>'{bill,participants}') p
)
select s.id,a.sync_id,a.p->>'id' as seat from seats a full join public.bill_splits s
 on a.sync_id=s.bill_id and a.p->>'id'=s.participant_id and a.organizer_id=s.organizer_id
where a.sync_id is null or s.id is null or s.participant_name is distinct from a.p->>'name'
 or (s.status='unpaid' and (s.paid_at is not null or s.payment_method is not null))
 or (s.status='paid' and (a.p->>'status'='pending_confirmation' or a.p->>'needsAdjustment'='true'
    or (a.p->>'status'='paid' or a.p->>'paid'='true') is not true));
commit;
