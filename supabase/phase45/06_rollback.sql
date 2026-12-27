-- INCIDENT CONTAINMENT ONLY after 03/04. SQL Editor. Stop writers, save a new
-- backup and review dependencies. Does NOT restore deleted records or permissive
-- policies. Reverses the empty split layout only. Keep sync_id and the permanent
-- retirement guard. Requires a reviewed forward repair before clients can resume.
begin;
set local search_path = pg_catalog, public;
lock table public.bills, public.bill_splits in access exclusive mode nowait;
do $guard$
declare approved constant boolean := false;
begin
  if not approved then raise exception 'Rollback approval required'; end if;
  if exists(select from public.bill_splits) or exists(select from public.bills
     where (title::jsonb->>'type') is distinct from 'quota_groups')
    or not exists(select from pg_trigger where tgrelid='public.bills'::regclass and tgname='phase45_guard' and tgenabled='O')
    then raise exception 'New financial data or missing retirement guard. Forward repair required'; end if;
end $guard$;
drop policy if exists phase45_pause on public.bills;
drop policy if exists phase45_pause on public.bill_splits;
create policy phase45_pause on public.bills as restrictive using(false) with check(false);
create policy phase45_pause on public.bill_splits as restrictive using(false) with check(false);
drop policy if exists splits_read on public.bill_splits;
drop policy if exists splits_create on public.bill_splits;
drop policy if exists splits_edit on public.bill_splits;
drop policy if exists splits_remove on public.bill_splits;
drop trigger phase45_split on public.bill_splits;
drop function quota_phase45.guard_split();
drop index public.phase45_outstanding;
alter table public.bill_splits drop constraint split_parent, drop constraint split_seat, drop constraint split_valid;
alter table public.bill_splits drop column row_id, drop constraint split_external_key;
alter table public.bill_splits drop column participant_id,
  alter column id type uuid using id::uuid, alter column id set default gen_random_uuid(),
  alter column bill_id type uuid using bill_id::uuid, alter column organizer_id drop not null,
  alter column status drop not null;
alter table public.bill_splits add primary key(id);
alter table public.bill_splits rename column participant_name to guest_name;
alter table public.bill_splits rename column owed_amount to amount;
-- Restore a former physical FK only from its reviewed 01 definition. Keep the
-- parent uniqueness, precision and owner protections, and payout RPC lockdown.
do $revoke_rpc$
begin
  if to_regclass('quota_phase45.migration_control') is not null then
    update quota_phase45.migration_control
       set client_cleanup_enabled = false,
           activated_at = null
     where singleton;
  end if;
  if to_regprocedure('public.check_retired_bills(text[])') is not null then
    revoke execute on function public.check_retired_bills(text[]) from public, anon, authenticated;
  end if;
end $revoke_rpc$;
notify pgrst, 'reload schema';
commit;
