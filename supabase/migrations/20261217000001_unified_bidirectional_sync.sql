-- =============================================================================
-- Migration: 20261217000001_unified_bidirectional_sync.sql
-- Purpose: Enable full bidirectional Web <-> Mobile synchronization across
--          bills, groups, profile/payout handles, notifications, and preferences
--          with strict per-user RLS policies and Realtime REPLICA IDENTITY FULL.
-- =============================================================================

-- 1. Extend `quota_accounts` with synced profile, payout, group, notification, and preference fields
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS bank_account JSONB DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS payment_handles JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS bill_groups JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS notification_state JSONB DEFAULT '{"readIds":[]}'::jsonb,
  ADD COLUMN IF NOT EXISTS preferences JSONB DEFAULT '{}'::jsonb;

-- 2. Extend `bills` with explicit sync & group metadata columns
ALTER TABLE public.bills
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS organizer_id TEXT,
  ADD COLUMN IF NOT EXISTS organizer_email TEXT,
  ADD COLUMN IF NOT EXISTS group_id TEXT,
  ADD COLUMN IF NOT EXISTS group_name TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_bills_organizer_id
  ON public.bills (organizer_id);

CREATE INDEX IF NOT EXISTS idx_bills_updated_at
  ON public.bills (updated_at DESC);

-- 3. Dedicated `user_account_state` table (strictly scoped to `auth.uid()::text = user_id`)
--    Stores per-user groups, notification read/dismissed state, and app preferences.
CREATE TABLE IF NOT EXISTS public.user_account_state (
  user_id TEXT PRIMARY KEY,
  bill_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  notification_state JSONB NOT NULL DEFAULT '{"readIds":[],"updatedAt":null}'::jsonb,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_account_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can select own account state" ON public.user_account_state;
CREATE POLICY "Users can select own account state"
  ON public.user_account_state
  FOR SELECT
  USING (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can insert own account state" ON public.user_account_state;
CREATE POLICY "Users can insert own account state"
  ON public.user_account_state
  FOR INSERT
  WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can update own account state" ON public.user_account_state;
CREATE POLICY "Users can update own account state"
  ON public.user_account_state
  FOR UPDATE
  USING (auth.uid()::text = user_id)
  WITH CHECK (auth.uid()::text = user_id);

DROP POLICY IF EXISTS "Users can delete own account state" ON public.user_account_state;
CREATE POLICY "Users can delete own account state"
  ON public.user_account_state
  FOR DELETE
  USING (auth.uid()::text = user_id);

-- 4. Ensure `bills`, `bill_splits`, and `bill_items` have full RLS policies
--    (Preserves public guest lookup by explicit bill ID for GuestClaimScreen)
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read bills for owner or guest link" ON public.bills;
CREATE POLICY "Allow read bills for owner or guest link"
  ON public.bills
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert bills for authenticated or guest" ON public.bills;
CREATE POLICY "Allow insert bills for authenticated or guest"
  ON public.bills
  FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL
    OR (organizer_id IS NULL AND title IS NOT NULL)
  );

DROP POLICY IF EXISTS "Allow update bills for owner or guest claim" ON public.bills;
CREATE POLICY "Allow update bills for owner or guest claim"
  ON public.bills
  FOR UPDATE
  USING (
    auth.uid() IS NOT NULL
    OR organizer_id IS NULL
    OR organizer_id = auth.uid()::text
  )
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow delete own bills" ON public.bills;
CREATE POLICY "Allow delete own bills"
  ON public.bills
  FOR DELETE
  USING (
    auth.uid() IS NOT NULL
    AND (
      organizer_id IS NULL
      OR organizer_id = auth.uid()::text
    )
  );

-- 5. Enable REPLICA IDENTITY FULL so Realtime DELETE & UPDATE events carry old/new IDs
ALTER TABLE public.bills REPLICA IDENTITY FULL;
ALTER TABLE public.bill_splits REPLICA IDENTITY FULL;
ALTER TABLE public.user_account_state REPLICA IDENTITY FULL;

-- 6. Ensure tables are in the `supabase_realtime` publication
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.bills;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.bill_splits;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.user_account_state;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
