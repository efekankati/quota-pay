-- =============================================================================
-- Migration: 20261220000001_receipt_images_bucket.sql
-- Purpose: Create the `receipt-images` Supabase Storage bucket so normalized
--          receipt photos upload automatically and stay viewable across Web,
--          Mobile, and shared Guest Claim links.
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

-- Anyone with the receipt URL (organizer devices & shared guest claim links) can read
DROP POLICY IF EXISTS "Public read receipt images" ON storage.objects;
CREATE POLICY "Public read receipt images"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'receipt-images');

-- Authenticated users may upload only inside their own `<user_id>/...` prefix
DROP POLICY IF EXISTS "Users upload own receipt images" ON storage.objects;
CREATE POLICY "Users upload own receipt images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users update own receipt images" ON storage.objects;
CREATE POLICY "Users update own receipt images"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users delete own receipt images" ON storage.objects;
CREATE POLICY "Users delete own receipt images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'receipt-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
