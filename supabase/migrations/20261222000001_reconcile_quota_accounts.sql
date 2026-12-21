-- =============================================================================
-- Migration: 20261222000001_reconcile_quota_accounts.sql
-- Purpose: Ensure ONE canonical `quota_accounts` row per `auth.users.id` when
--          the same normalized email registers via email/password and later
--          authenticates via Google OAuth (or vice versa).
-- Safe & idempotent: can be re-run without error.
-- =============================================================================

-- 1. Deduplicate any existing rows that share the same user_id, keeping the
--    most recently updated row.
WITH ranked AS (
  SELECT
    ctid,
    ROW_NUMBER() OVER (
      PARTITION BY user_id
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
    ) AS rn
  FROM public.quota_accounts
  WHERE user_id IS NOT NULL AND user_id <> ''
)
DELETE FROM public.quota_accounts qa
USING ranked r
WHERE qa.ctid = r.ctid
  AND r.rn > 1;

-- 2. Prevent duplicate rows per canonical user_id going forward.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_quota_accounts_user_id
  ON public.quota_accounts (user_id)
  WHERE user_id IS NOT NULL AND user_id <> '';

-- 3. Idempotent reconciliation RPC: links/updates the canonical row for the
--    signed-in auth.uid() without creating duplicates or breaking FKs.
CREATE OR REPLACE FUNCTION public.reconcile_quota_account(
  p_email_sha256 TEXT,
  p_password_hash TEXT,
  p_encrypted_profile TEXT,
  p_provider TEXT DEFAULT 'email',
  p_schema_version INT DEFAULT 3
)
RETURNS public.quota_accounts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT;
  v_result public.quota_accounts;
BEGIN
  v_uid := auth.uid()::text;
  IF v_uid IS NULL OR v_uid = '' THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_password_hash IS NULL OR p_password_hash NOT LIKE 'pbkdf2_sha256$%' THEN
    RAISE EXCEPTION 'Invalid password hash format';
  END IF;

  -- Remove any conflicting stale row owned by this same canonical auth.uid()
  -- under a different email hash (e.g., email casing or prior placeholder).
  DELETE FROM public.quota_accounts
  WHERE user_id = v_uid
    AND email_sha256 <> p_email_sha256;

  INSERT INTO public.quota_accounts (
    email_sha256,
    user_id,
    password_hash,
    encrypted_profile,
    provider,
    schema_version,
    created_at,
    updated_at
  )
  VALUES (
    p_email_sha256,
    v_uid,
    p_password_hash,
    p_encrypted_profile,
    COALESCE(NULLIF(trim(p_provider), ''), 'email'),
    COALESCE(p_schema_version, 3),
    NOW(),
    NOW()
  )
  ON CONFLICT (email_sha256) DO UPDATE
    SET user_id = v_uid,
        encrypted_profile = EXCLUDED.encrypted_profile,
        provider = EXCLUDED.provider,
        schema_version = EXCLUDED.schema_version,
        updated_at = NOW()
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_quota_account(TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_quota_account(TEXT, TEXT, TEXT, TEXT, INT) TO authenticated;
