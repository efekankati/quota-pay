-- SQL Editor ONLY AFTER:
--   1. 01 -> 02 -> 03 -> 04 -> 05 completed cleanly with zero unexpected rows
--   2. PostgREST schema cache reload and RLS authorization smoke checks passed
--   3. Coordinated Edge Functions deployed and verified
--   4. Compatible Phase 4.6 Web/Android release verified
--
-- Default aborts. Set approved := true only in a private disposable copy during
-- authorized activation (never commit approved := true to the repository).
begin;
set local search_path = pg_catalog, public;
do $activate$
declare
  approved constant boolean := false;
begin
  if not approved then
    raise exception 'Client cache cleanup activation approval required';
  end if;
  if to_regclass('quota_phase45.migration_control') is null
    or to_regclass('quota_phase45.retired_principals') is null
    or to_regprocedure('public.check_retired_bills(text[])') is null
  then
    raise exception 'Missing Phase 4.5 alignment or retirement control objects';
  end if;
  if not exists(select from pg_trigger where tgrelid='public.bills'::regclass and tgname='phase45_guard' and tgenabled='O')
    or not exists(select from pg_trigger where tgrelid='public.bill_splits'::regclass and tgname='phase45_split' and tgenabled='O')
  then
    raise exception 'Missing required financial guard triggers';
  end if;
  if exists(select from pg_policies where schemaname='public' and tablename in ('bills','bill_splits') and policyname='phase45_pause') then
    raise exception 'phase45_pause policy is still active';
  end if;
  if not exists(select from pg_proc p where p.oid=to_regprocedure('public.check_retired_bills(text[])')
    and p.prosecdef
    and exists(select 1 from unnest(coalesce(p.proconfig, array[]::text[])) cfg
      where cfg ~ '^search_path=(""|''''|)$')
    and not has_function_privilege('public',p.oid,'execute')
    and not has_function_privilege('anon',p.oid,'execute')
    and has_function_privilege('authenticated',p.oid,'execute'))
  then
    raise exception 'check_retired_bills(text[]) privilege posture is invalid';
  end if;
  update quota_phase45.migration_control
     set client_cleanup_enabled = true,
         activated_at = now()
   where singleton;
end $activate$;
select singleton, client_cleanup_enabled, generation, activated_at
  from quota_phase45.migration_control;
commit;
