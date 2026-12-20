-- =============================================================================
-- Migration: 20261219000001_payout_details_and_rls.sql
-- Purpose:
--   1. Add `iban_holder_name` for legal bank transfer beneficiary full name.
--   2. Isolate payout details (`iban`, `iban_holder_name`, `bank_name`, `revtag`,
--      `paypal_username`, `wisetag`) in `public.user_payout_details` with strict
--      per-user RLS (`auth.uid()::text = user_id`).
--   3. Tighten `public.quota_accounts` SELECT/UPDATE RLS so arbitrary users
--      cannot enumerate or read other accounts.
--   4. Provide `public.get_organizer_payout_details(p_bill_id TEXT)` SECURITY
--      DEFINER RPC so only the organizer or a joined participant of that bill
--      can retrieve payout details.
-- Idempotent & safe to re-run.
-- =============================================================================

-- 1. Dedicated RLS-protected payout details table (works standalone even if `quota_accounts` does not exist)
CREATE TABLE IF NOT EXISTS public.user_payout_details (
  user_id TEXT PRIMARY KEY,
  iban TEXT,
  iban_holder_name TEXT,
  bank_name TEXT,
  revtag TEXT,
  paypal_username TEXT,
  wisetag TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_payout_details ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can select own payout details" ON public.user_payout_details;
CREATE POLICY "Users can select own payout details"
  ON public.user_payout_details
  FOR SELECT
  USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own payout details" ON public.user_payout_details;
CREATE POLICY "Users can insert own payout details"
  ON public.user_payout_details
  FOR INSERT
  WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own payout details" ON public.user_payout_details;
CREATE POLICY "Users can update own payout details"
  ON public.user_payout_details
  FOR UPDATE
  USING (auth.uid()::text = user_id)
  WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own payout details" ON public.user_payout_details;
CREATE POLICY "Users can delete own payout details"
  ON public.user_payout_details
  FOR DELETE
  USING (auth.uid()::text = user_id);

-- 2. Conditionally extend, backfill from, and tighten `public.quota_accounts` only if it exists
DO $$
BEGIN
  IF to_regclass('public.quota_accounts') IS NOT NULL THEN
    ALTER TABLE public.quota_accounts
      ADD COLUMN IF NOT EXISTS iban_holder_name TEXT;

    -- Backfill from JSON columns if present
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'quota_accounts'
        AND column_name = 'bank_account'
    ) THEN
      INSERT INTO public.user_payout_details (
        user_id,
        iban,
        iban_holder_name,
        bank_name,
        revtag,
        paypal_username,
        wisetag,
        updated_at
      )
      SELECT
        qa.user_id,
        NULLIF(TRIM(qa.bank_account ->> 'iban'), ''),
        NULLIF(
          TRIM(
            COALESCE(
              qa.iban_holder_name,
              qa.bank_account ->> 'ibanHolderName',
              qa.bank_account ->> 'accountHolder'
            )
          ),
          ''
        ),
        NULLIF(TRIM(qa.bank_account ->> 'bankName'), ''),
        NULLIF(TRIM(qa.payment_handles ->> 'revolutTag'), ''),
        NULLIF(TRIM(qa.payment_handles ->> 'paypalUsername'), ''),
        NULLIF(TRIM(qa.payment_handles ->> 'wiseTag'), ''),
        COALESCE(qa.updated_at, NOW())
      FROM public.quota_accounts qa
      WHERE qa.user_id IS NOT NULL
        AND (
          NULLIF(TRIM(qa.bank_account ->> 'iban'), '') IS NOT NULL
          OR NULLIF(TRIM(qa.payment_handles ->> 'revolutTag'), '') IS NOT NULL
          OR NULLIF(TRIM(qa.payment_handles ->> 'paypalUsername'), '') IS NOT NULL
          OR NULLIF(TRIM(qa.payment_handles ->> 'wiseTag'), '') IS NOT NULL
        )
      ON CONFLICT (user_id) DO UPDATE SET
        iban = COALESCE(EXCLUDED.iban, public.user_payout_details.iban),
        iban_holder_name = COALESCE(EXCLUDED.iban_holder_name, public.user_payout_details.iban_holder_name),
        bank_name = COALESCE(EXCLUDED.bank_name, public.user_payout_details.bank_name),
        revtag = COALESCE(EXCLUDED.revtag, public.user_payout_details.revtag),
        paypal_username = COALESCE(EXCLUDED.paypal_username, public.user_payout_details.paypal_username),
        wisetag = COALESCE(EXCLUDED.wisetag, public.user_payout_details.wisetag),
        updated_at = GREATEST(EXCLUDED.updated_at, public.user_payout_details.updated_at);
    END IF;

    -- Tighten `quota_accounts` RLS (remove overly broad USING (true) SELECT/UPDATE)
    DROP POLICY IF EXISTS "Allow read encrypted account by email hash" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can select own quota account" ON public.quota_accounts;
    CREATE POLICY "Users can select own quota account"
      ON public.quota_accounts
      FOR SELECT
      USING (auth.uid()::text = user_id);

    DROP POLICY IF EXISTS "Allow update encrypted account" ON public.quota_accounts;
    DROP POLICY IF EXISTS "Users can update own quota account" ON public.quota_accounts;
    CREATE POLICY "Users can update own quota account"
      ON public.quota_accounts
      FOR UPDATE
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id AND password_hash LIKE 'pbkdf2_sha256$%');
  END IF;
END $$;

-- 5. Table-scoped SECURITY DEFINER RPC: returns organizer payout details ONLY if
--    caller is the organizer OR a joined participant on the specified bill.
CREATE OR REPLACE FUNCTION public.get_organizer_payout_details(p_bill_id TEXT)
RETURNS TABLE (
  iban TEXT,
  iban_holder_name TEXT,
  bank_name TEXT,
  revtag TEXT,
  paypal_username TEXT,
  wisetag TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid TEXT;
  v_caller_email TEXT;
  v_bill_json JSONB;
  v_organizer_id TEXT;
  v_is_authorized BOOLEAN := FALSE;
BEGIN
  v_caller_uid := auth.uid()::text;
  IF v_caller_uid IS NULL OR p_bill_id IS NULL OR LENGTH(TRIM(p_bill_id)) = 0 THEN
    RETURN;
  END IF;

  v_caller_email := LOWER(COALESCE(auth.jwt() ->> 'email', ''));

  SELECT (b.title::jsonb -> 'bill')
  INTO v_bill_json
  FROM public.bills b
  WHERE b.title LIKE '{%'
    AND (
      b.title::jsonb ->> 'q_id' = p_bill_id
      OR (b.title::jsonb -> 'bill' ->> 'id') = p_bill_id
    )
  ORDER BY b.created_at DESC
  LIMIT 1;

  IF v_bill_json IS NULL THEN
    RETURN;
  END IF;

  v_organizer_id := NULLIF(TRIM(v_bill_json ->> 'organizerId'), '');
  IF v_organizer_id IS NULL THEN
    RETURN;
  END IF;

  -- Organizer always has access to their own payout details
  IF v_caller_uid = v_organizer_id THEN
    v_is_authorized := TRUE;
  END IF;

  -- Check if caller is a joined participant in the bill JSON
  IF NOT v_is_authorized AND jsonb_typeof(v_bill_json -> 'participants') = 'array' THEN
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(v_bill_json -> 'participants') AS p
      WHERE (p ->> 'id') = v_caller_uid
         OR (p ->> 'userId') = v_caller_uid
         OR (v_caller_email <> '' AND LOWER(COALESCE(p ->> 'email', '')) = v_caller_email)
    )
    INTO v_is_authorized;
  END IF;

  -- Secondary check: caller appears in `bill_splits` for this bill
  IF NOT v_is_authorized THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.bill_splits bs
      WHERE bs.bill_id = p_bill_id
        AND bs.participant_id = v_caller_uid
    )
    INTO v_is_authorized;
  END IF;

  IF NOT v_is_authorized THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    upd.iban,
    upd.iban_holder_name,
    upd.bank_name,
    upd.revtag,
    upd.paypal_username,
    upd.wisetag
  FROM public.user_payout_details upd
  WHERE upd.user_id = v_organizer_id
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_organizer_payout_details(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_organizer_payout_details(TEXT) TO authenticated;
