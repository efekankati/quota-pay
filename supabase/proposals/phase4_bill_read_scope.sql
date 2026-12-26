-- Review after 20261222000002_security_advisor_hardening.sql. No data migration.
-- Raw titles contain payment history. An email match cannot authorize access.
-- Review rows with null/legacy organizer_id before rollout. Resolve ownership
-- independently, never by copying an email match. Keep the Edge service role.
BEGIN;
DROP POLICY IF EXISTS "Require organizer ID to read bill titles" ON public.bills;
CREATE POLICY "Require organizer ID to read bill titles"
  ON public.bills AS RESTRICTIVE FOR SELECT TO authenticated, anon
  USING (organizer_id = (select auth.uid())::text);
COMMIT;

-- Rollback after review (restores the prior email fallback):
-- DROP POLICY "Require organizer ID to read bill titles" ON public.bills;
