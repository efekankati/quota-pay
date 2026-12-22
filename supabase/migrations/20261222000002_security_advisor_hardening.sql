-- =============================================================================
-- Migration: 20261222000002_security_advisor_hardening.sql
-- Purpose: Resolve all 7 actionable Supabase Security Advisor warnings:
--   1. Public Bucket Allows Listing (`storage.receipt-images`)
--   2. RLS Policy Always True (`public.quota_accounts` UPDATE)
--   3. RLS Policy Always True (`public.bills` ALL + UPDATE WITH CHECK)
--   4. RLS Policy Always True (`public.bill_splits` ALL)
--   5. Public/Signed-In Can Execute SECURITY DEFINER Function
--      (`public.get_organizer_payout_details(p_bill_id text)`) — anon + authenticated
--
-- Non-actionable warnings intentionally untouched:
--   - Extension in Public (`public.pg_net`) — Supabase-managed
--   - Leaked Password Protection Disabled — requires Supabase Pro plan
--
-- Rollout order:
--   1. Deploy Edge Functions `guest-bill-sync` and `get-payout-details`
--   2. Deploy updated Web/App client calling those Edge Functions
--   3. Run this migration in Supabase SQL Editor (idempotent, safe to re-run)
--   4. Refresh Supabase Security Advisor (9 warnings -> 2 warnings)
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. storage.receipt-images — Prevent public bucket listing while keeping
--    direct public URLs (`getPublicUrl`) working for receipt & avatar images.
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'receipt-images',
  'receipt-images',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Remove broad SELECT policy that allowed enumerating all users' objects
DROP POLICY IF EXISTS "Public read receipt images" ON storage.objects;

DROP POLICY IF EXISTS "Users upload own receipt images" ON storage.objects;
CREATE POLICY "Users upload own receipt images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

DROP POLICY IF EXISTS "Users update own receipt images" ON storage.objects;
CREATE POLICY "Users update own receipt images"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

DROP POLICY IF EXISTS "Users delete own receipt images" ON storage.objects;
CREATE POLICY "Users delete own receipt images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- =============================================================================
-- 2. public.quota_accounts — Strict owner-scoped RLS (no USING (true))
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.quota_accounts') IS NOT NULL THEN
    ALTER TABLE public.quota_accounts ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Allow read encrypted account by email hash" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Allow insert encrypted account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Allow update encrypted account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can select own quota account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can insert own quota account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can update own quota account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can delete own quota account" ON public.quota_accounts;

    CREATE POLICY "Users can select own quota account"
      ON public.quota_accounts
      FOR SELECT
      TO authenticated
      USING (user_id = (select auth.uid())::text);

    CREATE POLICY "Users can insert own quota account"
      ON public.quota_accounts
      FOR INSERT
      TO authenticated
      WITH CHECK (
        user_id = (select auth.uid())::text
        AND password_hash LIKE 'pbkdf2_sha256$%'
      );

    CREATE POLICY "Users can update own quota account"
      ON public.quota_accounts
      FOR UPDATE
      TO authenticated
      USING (user_id = (select auth.uid())::text)
      WITH CHECK (
        user_id = (select auth.uid())::text
        AND password_hash LIKE 'pbkdf2_sha256$%'
      );

    CREATE POLICY "Users can delete own quota account"
      ON public.quota_accounts
      FOR DELETE
      TO authenticated
      USING (user_id = (select auth.uid())::text);
  END IF;
END $$;

-- =============================================================================
-- 3. public.bills & public.bill_splits — Explicit owner-scoped per-command RLS
--    Guest reads/claims/split updates are routed through the validated
--    `guest-bill-sync` Edge Function (service_role).
-- =============================================================================
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_splits ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.bills
  ADD COLUMN IF NOT EXISTS organizer_id TEXT,
  ADD COLUMN IF NOT EXISTS organizer_email TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.bill_splits
  ADD COLUMN IF NOT EXISTS organizer_id TEXT;

-- Backfill `public.bills.organizer_id` / `organizer_email` from JSON payloads
UPDATE public.bills b
SET
  organizer_id = COALESCE(
    NULLIF(TRIM(b.organizer_id), ''),
    NULLIF(TRIM(b.title::jsonb -> 'bill' ->> 'organizerId'), ''),
    NULLIF(TRIM(b.title::jsonb ->> 'userId'), '')
  ),
  organizer_email = COALESCE(
    NULLIF(LOWER(TRIM(b.organizer_email)), ''),
    NULLIF(LOWER(TRIM(b.title::jsonb -> 'bill' ->> 'organizerEmail')), ''),
    NULLIF(LOWER(TRIM(b.title::jsonb ->> 'organizerEmail')), '')
  )
WHERE b.title LIKE '{%'
  AND (
    b.organizer_id IS NULL OR TRIM(b.organizer_id) = ''
    OR b.organizer_email IS NULL OR TRIM(b.organizer_email) = ''
  );

-- Backfill `public.bill_splits.organizer_id` from matching `public.bills` row
UPDATE public.bill_splits bs
SET organizer_id = b.organizer_id
FROM public.bills b
WHERE (bs.organizer_id IS NULL OR TRIM(bs.organizer_id) = '')
  AND b.organizer_id IS NOT NULL
  AND TRIM(b.organizer_id) <> ''
  AND (
    b.id::text = bs.bill_id::text
    OR (
      b.title LIKE '{%'
      AND (
        (b.title::jsonb ->> 'q_id') = bs.bill_id::text
        OR (b.title::jsonb -> 'bill' ->> 'id') = bs.bill_id::text
      )
    )
  );

CREATE INDEX IF NOT EXISTS idx_bill_splits_organizer_id
  ON public.bill_splits (organizer_id);

-- Drop overly permissive legacy policies on `public.bills`
DROP POLICY IF EXISTS "Allow anon read and insert on bills" ON public.bills;
DROP POLICY IF EXISTS "Allow read bills for owner or guest link" ON public.bills;
DROP POLICY IF EXISTS "Allow insert bills for authenticated or guest" ON public.bills;
DROP POLICY IF EXISTS "Allow update bills for owner or guest claim" ON public.bills;
DROP POLICY IF EXISTS "Allow delete own bills" ON public.bills;
DROP POLICY IF EXISTS "Owners can select own bills" ON public.bills;
DROP POLICY IF EXISTS "Owners can insert own bills" ON public.bills;
DROP POLICY IF EXISTS "Owners can update own bills" ON public.bills;
DROP POLICY IF EXISTS "Owners can delete own bills" ON public.bills;

CREATE POLICY "Owners can select own bills"
  ON public.bills
  FOR SELECT
  TO authenticated
  USING (
    organizer_id = (select auth.uid())::text
    OR (
      organizer_email IS NOT NULL
      AND LOWER(organizer_email) = LOWER(COALESCE((select auth.jwt()) ->> 'email', ''))
    )
  );

CREATE POLICY "Owners can insert own bills"
  ON public.bills
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organizer_id = (select auth.uid())::text
  );

CREATE POLICY "Owners can update own bills"
  ON public.bills
  FOR UPDATE
  TO authenticated
  USING (
    organizer_id = (select auth.uid())::text
  )
  WITH CHECK (
    organizer_id = (select auth.uid())::text
  );

CREATE POLICY "Owners can delete own bills"
  ON public.bills
  FOR DELETE
  TO authenticated
  USING (
    organizer_id = (select auth.uid())::text
  );

-- Drop overly permissive legacy policies on `public.bill_splits`
DROP POLICY IF EXISTS "Allow anon read, insert, update on bill_splits" ON public.bill_splits;
DROP POLICY IF EXISTS "Owners or participants can select bill splits" ON public.bill_splits;
DROP POLICY IF EXISTS "Owners can insert bill splits" ON public.bill_splits;
DROP POLICY IF EXISTS "Owners can update bill splits" ON public.bill_splits;
DROP POLICY IF EXISTS "Owners can delete bill splits" ON public.bill_splits;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'bill_splits'
      AND column_name = 'participant_id'
  ) THEN
    EXECUTE $policy$
      CREATE POLICY "Owners or participants can select bill splits"
        ON public.bill_splits
        FOR SELECT
        TO authenticated
        USING (
          organizer_id = (select auth.uid())::text
          OR participant_id::text = (select auth.uid())::text
        )
    $policy$;
  ELSE
    EXECUTE $policy$
      CREATE POLICY "Owners or participants can select bill splits"
        ON public.bill_splits
        FOR SELECT
        TO authenticated
        USING (
          organizer_id = (select auth.uid())::text
        )
    $policy$;
  END IF;
END $$;

CREATE POLICY "Owners can insert bill splits"
  ON public.bill_splits
  FOR INSERT
  TO authenticated
  WITH CHECK (
    organizer_id = (select auth.uid())::text
  );

CREATE POLICY "Owners can update bill splits"
  ON public.bill_splits
  FOR UPDATE
  TO authenticated
  USING (
    organizer_id = (select auth.uid())::text
  )
  WITH CHECK (
    organizer_id = (select auth.uid())::text
  );

CREATE POLICY "Owners can delete bill splits"
  ON public.bill_splits
  FOR DELETE
  TO authenticated
  USING (
    organizer_id = (select auth.uid())::text
  );

-- =============================================================================
-- 4. public.get_organizer_payout_details(p_bill_id TEXT) — Revoke direct
--    PUBLIC/anon/authenticated EXECUTE; payout lookups now go through the
--    `get-payout-details` Edge Function (service_role).
-- =============================================================================
DO $$
BEGIN
  IF to_regprocedure('public.get_organizer_payout_details(text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.get_organizer_payout_details(TEXT) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.get_organizer_payout_details(TEXT) FROM anon;
    REVOKE ALL ON FUNCTION public.get_organizer_payout_details(TEXT) FROM authenticated;
    GRANT EXECUTE ON FUNCTION public.get_organizer_payout_details(TEXT) TO service_role;
  END IF;
END $$;

COMMIT;
