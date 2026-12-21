-- =============================================================================
-- Migration: 20261222000001_avatar_storage_and_profile_sync.sql
-- Purpose: Ensure profile avatar uploads/overwrites work reliably for EVERY
--          authenticated account type (email/password AND Google OAuth), and
--          persist `avatar_url` + `avatar_updated_at` on `public.quota_accounts`.
--          Safe & idempotent to re-run.
-- =============================================================================

-- 1. Ensure `receipt-images` bucket exists and allows public reads + JPEG/PNG/WebP uploads up to 5 MB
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

-- 2. Storage RLS policies (case-insensitive UUID match for both email/password and Google OAuth users)
DROP POLICY IF EXISTS "Public read receipt images" ON storage.objects;
CREATE POLICY "Public read receipt images"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'receipt-images');

DROP POLICY IF EXISTS "Users upload own receipt images" ON storage.objects;
CREATE POLICY "Users upload own receipt images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND lower((storage.foldername(name))[1]) = lower(auth.uid()::text)
  );

DROP POLICY IF EXISTS "Users update own receipt images" ON storage.objects;
CREATE POLICY "Users update own receipt images"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND lower((storage.foldername(name))[1]) = lower(auth.uid()::text)
  )
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND lower((storage.foldername(name))[1]) = lower(auth.uid()::text)
  );

DROP POLICY IF EXISTS "Users delete own receipt images" ON storage.objects;
CREATE POLICY "Users delete own receipt images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND lower((storage.foldername(name))[1]) = lower(auth.uid()::text)
  );

-- 3. Persist avatar URL and timestamp on `public.quota_accounts`
ALTER TABLE public.quota_accounts
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ;
