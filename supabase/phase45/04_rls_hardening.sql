-- SQL Editor after 03. Supersedes only financial policies and locks down the
-- obsolete payout RPC. No Storage, profile or preferences policy changes.
begin;
set local search_path = pg_catalog, public;
lock table public.bills, public.bill_splits in access exclusive mode nowait;
do $policies$
declare p record;
begin
  if not exists(select from pg_trigger where tgrelid='public.bills'::regclass and tgname='phase45_guard' and tgenabled='O')
    or not exists(select from pg_trigger where tgrelid='public.bill_splits'::regclass and tgname='phase45_split' and tgenabled='O')
    or to_regprocedure('public.check_retired_bills(text[])') is null
    then raise exception 'Missing alignment guards'; end if;
  -- Permissive policies OR together. Replace the entire reviewed two-table set.
  for p in select * from pg_policies where schemaname='public' and tablename in ('bills','bill_splits')
  loop execute format('drop policy %I on public.%I',p.policyname,p.tablename); end loop;
  if to_regprocedure('public.get_organizer_payout_details(text)') is not null then
    revoke all on function public.get_organizer_payout_details(text) from public, anon, authenticated;
    grant execute on function public.get_organizer_payout_details(text) to service_role;
  end if;
  revoke all on function public.check_retired_bills(text[]) from public, anon;
  grant execute on function public.check_retired_bills(text[]) to authenticated, service_role;
end $policies$;
alter table public.bills enable row level security;
alter table public.bill_splits enable row level security;
revoke all on public.bills, public.bill_splits from public, anon, authenticated;
grant select,insert,update,delete on public.bills, public.bill_splits to authenticated, service_role;
create policy bills_read on public.bills for select to authenticated using (organizer_id=(select auth.uid())::text);
create policy bills_create on public.bills for insert to authenticated with check (organizer_id=(select auth.uid())::text);
create policy bills_edit on public.bills for update to authenticated using (organizer_id=(select auth.uid())::text)
  with check (organizer_id=(select auth.uid())::text);
create policy bills_remove on public.bills for delete to authenticated using (organizer_id=(select auth.uid())::text);
-- Older installations may allocate the physical primary key from a sequence.
do $sequence$
declare seq regclass := pg_get_serial_sequence('public.bills','id')::regclass;
begin
  if seq is not null then execute format('grant usage on sequence %s to authenticated, service_role',seq); end if;
end $sequence$;
-- Parent visibility is necessary for every operation, including both sides of UPDATE.
create policy splits_read on public.bill_splits for select to authenticated using
  (exists(select from public.bills b where b.sync_id=bill_id and b.organizer_id=(select auth.uid())::text));
create policy splits_create on public.bill_splits for insert to authenticated with check
  (organizer_id=(select auth.uid())::text and exists(select from public.bills b where b.sync_id=bill_id and b.organizer_id=(select auth.uid())::text));
create policy splits_edit on public.bill_splits for update to authenticated using
  (exists(select from public.bills b where b.sync_id=bill_id and b.organizer_id=(select auth.uid())::text))
  with check (organizer_id=(select auth.uid())::text and exists(select from public.bills b where b.sync_id=bill_id and b.organizer_id=(select auth.uid())::text));
create policy splits_remove on public.bill_splits for delete to authenticated using
  (exists(select from public.bills b where b.sync_id=bill_id and b.organizer_id=(select auth.uid())::text));
-- Avoid sending full old JSON in DELETE replication. Soft deletes are UPDATEs.
alter table public.bills replica identity default;
alter table public.bill_splits replica identity default;
do $publication$
declare t text;
begin
  if exists(select from pg_publication where pubname='supabase_realtime') then
    foreach t in array array['bills','bill_splits'] loop
      if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t)
        then execute format('alter publication supabase_realtime add table public.%I',t); end if;
    end loop;
  end if;
end $publication$;
notify pgrst, 'reload schema';
commit;
