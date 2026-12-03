-- =============================================================================
-- Migration: 20261203000001_quota_accounts.sql
-- Purpose: Encrypted User Credentials & Profile Vault in Supabase PostgreSQL
-- Stores salted PBKDF2-HMAC-SHA256 password hashes (`password_hash`) and
-- Encrypt-then-MAC (`qenc_v1$...`) profile envelopes. Raw passwords are NEVER stored.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.quota_accounts (
  email_sha256 TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  encrypted_profile TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'email',
  schema_version INT NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quota_accounts_user_id
  ON public.quota_accounts (user_id);

ALTER TABLE public.quota_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read encrypted account by email hash" ON public.quota_accounts;
CREATE POLICY "Allow read encrypted account by email hash"
  ON public.quota_accounts
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert encrypted account" ON public.quota_accounts;
CREATE POLICY "Allow insert encrypted account"
  ON public.quota_accounts
  FOR INSERT
  WITH CHECK (password_hash LIKE 'pbkdf2_sha256$%');

DROP POLICY IF EXISTS "Allow update encrypted account" ON public.quota_accounts;
CREATE POLICY "Allow update encrypted account"
  ON public.quota_accounts
  FOR UPDATE
  USING (true)
  WITH CHECK (password_hash LIKE 'pbkdf2_sha256$%');
