-- Disposable local PostgreSQL only. Run with psql -v ON_ERROR_STOP=1 -f scripts/testGuestBillReadScope.sql in an empty database.
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS text LANGUAGE sql STABLE
  AS $$ SELECT current_setting('fixture.uid', true) $$;
CREATE TABLE public.bills (organizer_id text, organizer_email text, title text);
INSERT INTO public.bills VALUES
  ('owner', 'shared@example.invalid', 'private'),
  ('guest', 'other@example.invalid', 'mine'),
  (NULL, 'shared@example.invalid', 'legacy');
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT SELECT ON public.bills TO authenticated, anon;
CREATE POLICY legacy ON public.bills FOR SELECT USING (
  organizer_id = auth.uid() OR organizer_email = 'shared@example.invalid'
);

\ir ../supabase/proposals/phase4_bill_read_scope.sql

SET ROLE authenticated;
SET fixture.uid = 'guest';
DO $$ BEGIN
  IF (SELECT count(*) FROM bills) <> 1 OR NOT EXISTS (SELECT FROM bills WHERE title = 'mine') THEN
    RAISE EXCEPTION 'guest has wrong scope';
  END IF;
END $$;
SET fixture.uid = 'owner';
DO $$ BEGIN
  IF (SELECT count(*) FROM bills) <> 1 OR NOT EXISTS (SELECT FROM bills WHERE title = 'private') THEN
    RAISE EXCEPTION 'owner has wrong scope';
  END IF;
END $$;
RESET ROLE;
SET ROLE anon;
SET fixture.uid = '';
DO $$ BEGIN
  IF EXISTS (SELECT FROM bills) THEN RAISE EXCEPTION 'anonymous title leak'; END IF;
END $$;
RESET ROLE;
