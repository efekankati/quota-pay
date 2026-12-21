-- =============================================================================
-- Migration: 20261221000001_welcome_email_trigger.sql
-- Purpose: Automatically trigger the `send-welcome-email` Edge Function via
--          Resend template when a user either:
--            (a) confirms their email after email/password sign-up, OR
--            (b) creates an account via Google OAuth (`email_confirmed_at` set on INSERT).
--
-- Required Vault secrets (add once via SQL Editor or Dashboard -> Vault):
--   SELECT vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   SELECT vault.create_secret('<random-webhook-secret>', 'welcome_webhook_secret');
-- =============================================================================

-- 1. Enable pg_net for asynchronous, non-blocking HTTP calls from Postgres triggers
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 2. Idempotency & audit log table (strict RLS, no client read/write policies)
CREATE TABLE IF NOT EXISTS public.welcome_email_log (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resend_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
);

ALTER TABLE public.welcome_email_log ENABLE ROW LEVEL SECURITY;

-- 3. SECURITY DEFINER trigger function with empty search_path
CREATE OR REPLACE FUNCTION public.dispatch_welcome_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_project_url TEXT;
  v_webhook_secret TEXT;
  v_endpoint TEXT;
  v_payload JSONB;
BEGIN
  -- Guard against missing email or unconfirmed rows
  IF NEW.email IS NULL OR pg_catalog.btrim(NEW.email) = '' OR NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT decrypted_secret
      INTO v_project_url
      FROM vault.decrypted_secrets
     WHERE name = 'project_url'
     LIMIT 1;

    SELECT decrypted_secret
      INTO v_webhook_secret
      FROM vault.decrypted_secrets
     WHERE name = 'welcome_webhook_secret'
     LIMIT 1;

    IF v_project_url IS NULL OR pg_catalog.btrim(v_project_url) = '' THEN
      RAISE WARNING '[dispatch_welcome_email] Missing Vault secret: project_url';
      RETURN NEW;
    END IF;

    IF v_webhook_secret IS NULL OR pg_catalog.btrim(v_webhook_secret) = '' THEN
      RAISE WARNING '[dispatch_welcome_email] Missing Vault secret: welcome_webhook_secret';
      RETURN NEW;
    END IF;

    v_endpoint := pg_catalog.rtrim(pg_catalog.btrim(v_project_url), '/') || '/functions/v1/send-welcome-email';
    v_payload := pg_catalog.jsonb_build_object(
      'user_id', NEW.id,
      'email', NEW.email,
      'email_confirmed_at', NEW.email_confirmed_at
    );

    PERFORM net.http_post(
      url := v_endpoint,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'x-welcome-secret', pg_catalog.btrim(v_webhook_secret)
      ),
      body := v_payload,
      timeout_milliseconds := 5000
    );
  EXCEPTION
    WHEN OTHERS THEN
      -- Never block auth sign-ups or email confirmations on Vault / network / Resend errors
      RAISE WARNING '[dispatch_welcome_email] Failed to queue welcome email for %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

-- 4. Attach triggers on auth.users
DROP TRIGGER IF EXISTS on_auth_user_welcome_insert ON auth.users;
CREATE TRIGGER on_auth_user_welcome_insert
  AFTER INSERT ON auth.users
  FOR EACH ROW
  WHEN (NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.dispatch_welcome_email();

DROP TRIGGER IF EXISTS on_auth_user_welcome_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_welcome_confirmed
  AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.dispatch_welcome_email();
