-- ============================================================================
-- Quota Pay — Standalone Read-Only Owner SQL Diagnostics (Phase 4.7B)
-- ============================================================================
-- Strictly READ-ONLY:
--   - Runs inside a REPEATABLE READ READ ONLY transaction.
--   - Performs ZERO CREATE, ALTER, DROP, INSERT, UPDATE, DELETE, or TRUNCATE.
--   - Emits ZERO personal or financial data (no emails, full names, IBANs,
--     revtags, PayPal/Wise handles, group names, bill titles, or tokens).
--
-- Usage (owner workstation, private output outside Git):
--   psql.exe -X -v ON_ERROR_STOP=1 -d "service=quota_source" \
--     -f supabase/phase45/00_owner_diagnostics_read_only.sql \
--     > "$BackupDir\00_owner_diagnostics_output.txt" 2>&1
-- ============================================================================

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- ----------------------------------------------------------------------------
-- 1. Auth membership is separate from structural validity. Compare the
-- generated sync_id too when present after 03. Keep BillGroup in sync with 01/02.
-- ----------------------------------------------------------------------------
with manifests as (
  select b.*, to_jsonb(b) as row_data, b.title::jsonb as doc,
         exists(select from auth.users u where u.id::text=b.organizer_id) as auth_owner_matches
  from public.bills b where b.title::jsonb->>'type'='quota_groups'
), checks as (
  select m.*,
    (jsonb_typeof(doc->'userId')='string' and doc->>'userId'=organizer_id
      and organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') is true as organizer_matches,
    (doc->>'q_id'='groups_'||organizer_id
      and (not row_data ? 'sync_id' or row_data->>'sync_id'=doc->>'q_id')
      and count(*) over (partition by doc->>'q_id')=1) is true as sync_id_matches,
    (jsonb_typeof(doc->'groups')='array') is true as groups_is_array,
    (jsonb_typeof(doc->'groups')='array'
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
             then doc->'groups' else '[]'::jsonb end) g)) is true as all_groups_structurally_valid
  from manifests m
)
select case when auth_owner_matches then '1_matched_group_manifests'
            else '1_unmatched_group_manifests' end as diagnostic_section,
       id as physical_id,
       case when organizer_id='user_me' then 'user_me'
            when organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then 'uuid'
            else 'other_legacy' end as organizer_kind,
       auth_owner_matches, organizer_matches, sync_id_matches, groups_is_array,
       case when groups_is_array then jsonb_array_length(doc->'groups') end as group_count,
       all_groups_structurally_valid,
       (not doc ? 'bill' and organizer_matches and sync_id_matches
          and all_groups_structurally_valid) as manifest_valid,
       (select count(*) from public.bills b2 where b2.organizer_id=c.organizer_id
          and b2.id<>c.id) as other_bill_rows_same_organizer,
       doc->>'updatedAt' as manifest_updated_at, deleted_at is not null as is_soft_deleted,
       created_at, updated_at
from checks c order by id;

-- ----------------------------------------------------------------------------
-- 2. Inbound AND outbound foreign keys + delete rules (incl. storage.objects)
-- ----------------------------------------------------------------------------
WITH target_relations AS (
  SELECT c.oid,
         c.relnamespace::regnamespace::text AS schema_name,
         c.relname AS table_name
    FROM pg_class c
   WHERE c.relkind IN ('r', 'p')
     AND (
       (c.relnamespace = 'public'::regnamespace
        AND c.relname IN (
          'bills',
          'bill_splits',
          'bill_items',
          'user_payout_details',
          'quota_accounts',
          'user_account_state',
          'user_push_tokens',
          'welcome_email_log'
        ))
       OR (c.relnamespace = to_regnamespace('storage')
           AND c.relname IN ('objects', 'buckets'))
       OR (c.relnamespace = to_regnamespace('quota_reset_backup'))
       OR (c.relnamespace = to_regnamespace('quota_phase45'))
     )
),
auth_users_oid AS (
  SELECT c.oid
    FROM pg_class c
   WHERE c.relnamespace = to_regnamespace('auth')
     AND c.relname = 'users'
     AND c.relkind IN ('r', 'p')
)
SELECT '2_foreign_keys' AS diagnostic_section,
       CASE
         WHEN con.conrelid IN (SELECT oid FROM target_relations)
          AND con.confrelid IN (SELECT oid FROM target_relations) THEN 'internal_both'
         WHEN con.conrelid IN (SELECT oid FROM target_relations) THEN 'outbound'
         ELSE 'inbound'
       END AS direction,
       child_ns.nspname AS child_schema,
       child_cls.relname AS child_table,
       (SELECT string_agg(a.attname, ',' ORDER BY u.ord)
          FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum) AS child_columns,
       parent_ns.nspname AS parent_schema,
       parent_cls.relname AS parent_table,
       (SELECT string_agg(a.attname, ',' ORDER BY u.ord)
          FROM unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = u.attnum) AS parent_columns,
       con.conname AS constraint_name,
       CASE con.confdeltype
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'd' THEN 'SET DEFAULT'
         ELSE con.confdeltype::text
       END AS delete_rule,
       CASE con.confupdtype
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'd' THEN 'SET DEFAULT'
         ELSE con.confupdtype::text
       END AS update_rule
  FROM pg_constraint con
  JOIN pg_class child_cls ON child_cls.oid = con.conrelid
  JOIN pg_namespace child_ns ON child_ns.oid = child_cls.relnamespace
  JOIN pg_class parent_cls ON parent_cls.oid = con.confrelid
  JOIN pg_namespace parent_ns ON parent_ns.oid = parent_cls.relnamespace
 WHERE con.contype = 'f'
   AND (
     con.conrelid IN (SELECT oid FROM target_relations)
     OR con.confrelid IN (SELECT oid FROM target_relations)
     OR (con.confrelid IN (SELECT oid FROM auth_users_oid)
         AND child_ns.nspname IN ('public', 'storage', 'quota_reset_backup', 'quota_phase45'))
   )
 ORDER BY 2, 3, 4, 8;

-- ----------------------------------------------------------------------------
-- 3. Non-internal triggers across public, storage.objects, auth.users, recovery
-- ----------------------------------------------------------------------------
SELECT '3_non_internal_triggers' AS diagnostic_section,
       ns.nspname AS schema_name,
       cls.relname AS table_name,
       t.tgname AS trigger_name,
       CASE t.tgenabled
         WHEN 'O' THEN 'enabled'
         WHEN 'D' THEN 'disabled'
         WHEN 'R' THEN 'replica'
         WHEN 'A' THEN 'always'
         ELSE t.tgenabled::text
       END AS enabled_state,
       t.tgfoid::regprocedure::text AS function_signature,
       pg_get_triggerdef(t.oid, true) AS trigger_definition
  FROM pg_trigger t
  JOIN pg_class cls ON cls.oid = t.tgrelid
  JOIN pg_namespace ns ON ns.oid = cls.relnamespace
 WHERE NOT t.tgisinternal
   AND (
     ns.nspname = 'public'
     OR (ns.nspname = 'storage' AND cls.relname IN ('objects', 'buckets'))
     OR (ns.nspname = 'auth' AND cls.relname = 'users')
     OR ns.nspname IN ('quota_reset_backup', 'quota_phase45')
   )
 ORDER BY 2, 3, 4;

-- ----------------------------------------------------------------------------
-- 4. Row-Level Security flags across application, account, storage & recovery
-- ----------------------------------------------------------------------------
SELECT '4_rls_posture' AS diagnostic_section,
       ns.nspname AS schema_name,
       cls.relname AS table_name,
       cls.relrowsecurity AS rls_enabled,
       cls.relforcerowsecurity AS rls_forced
  FROM pg_class cls
  JOIN pg_namespace ns ON ns.oid = cls.relnamespace
 WHERE cls.relkind IN ('r', 'p')
   AND (
     ns.nspname = 'public'
     OR (ns.nspname = 'storage' AND cls.relname IN ('objects', 'buckets'))
     OR ns.nspname IN ('quota_reset_backup', 'quota_phase45')
   )
 ORDER BY 2, 3;

-- ----------------------------------------------------------------------------
-- 5. Active RLS policies (public, storage.objects/buckets, recovery schemas)
-- ----------------------------------------------------------------------------
SELECT '5_rls_policies' AS diagnostic_section,
       p.schemaname,
       p.tablename,
       p.policyname,
       p.permissive,
       p.roles,
       p.cmd,
       p.qual,
       p.with_check
  FROM pg_policies p
 WHERE p.schemaname = 'public'
    OR (p.schemaname = 'storage' AND p.tablename IN ('objects', 'buckets'))
    OR p.schemaname IN ('quota_reset_backup', 'quota_phase45')
 ORDER BY 2, 3, 4;

-- ----------------------------------------------------------------------------
-- 6. Table, schema & key routine privileges (anon / authenticated / service_role)
-- ----------------------------------------------------------------------------
SELECT '6a_table_privileges' AS diagnostic_section,
       tp.table_schema,
       tp.table_name,
       tp.grantee,
       string_agg(tp.privilege_type, ',' ORDER BY tp.privilege_type) AS privileges
  FROM information_schema.table_privileges tp
 WHERE tp.grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
   AND (
     tp.table_schema = 'public'
     OR (tp.table_schema = 'storage' AND tp.table_name IN ('objects', 'buckets'))
     OR tp.table_schema IN ('quota_reset_backup', 'quota_phase45')
   )
 GROUP BY tp.table_schema, tp.table_name, tp.grantee
 ORDER BY 2, 3, 4;

SELECT '6b_routine_privileges' AS diagnostic_section,
       ns.nspname AS routine_schema,
       p.proname AS routine_name,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       p.prosecdef AS security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
  FROM pg_proc p
  JOIN pg_namespace ns ON ns.oid = p.pronamespace
 WHERE ns.nspname = 'public'
   AND p.proname IN ('get_organizer_payout_details', 'check_retired_bills')
 ORDER BY 2, 3;

SELECT '6c_private_schema_usage' AS diagnostic_section,
       ns.nspname AS schema_name,
       has_schema_privilege('anon', ns.oid, 'USAGE') AS anon_usage,
       has_schema_privilege('authenticated', ns.oid, 'USAGE') AS authenticated_usage,
       has_schema_privilege('service_role', ns.oid, 'USAGE') AS service_role_usage
  FROM pg_namespace ns
 WHERE ns.nspname IN ('quota_reset_backup', 'quota_phase45')
 ORDER BY 2;

COMMIT;
