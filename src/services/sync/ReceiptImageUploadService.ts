import { generateBillId } from '../../utils/billId';
import { remoteReceiptUrl } from '../../utils/receiptUrl';
import { pendingReceiptId, receiptFile } from '../storage/receiptFiles';
import { supabase } from '../supabase/supabaseClient';
import { AuthService } from '../auth/AuthService';
import { appendAvatarCacheBuster } from '../../utils/avatarUtils';

export const RECEIPT_IMAGES_BUCKET = 'receipt-images';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export interface UploadReceiptImageInput {
  billId: string;
  ownerId: string;
  imageId: string;
  retry: boolean;
  current: () => boolean;
  base64: string;
  mimeType?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
}

export interface UploadedReceiptImage {
  publicUrl: string;
  storagePath: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
}

export interface AvatarUploadResult {
  ok: boolean;
  publicUrl?: string;
  storagePath?: string;
  updatedAt?: string;
  error?: string;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Pure JS base64 -> Uint8Array decoder that works reliably on Web, iOS, and Android
 * without depending on Node Buffer or React Native Blob/FileReader quirks.
 */
function base64ToUint8Array(rawInput: string): Uint8Array {
  const clean = rawInput
    .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
    .replace(/[^A-Za-z0-9+/=]/g, '');

  const len = clean.length;
  if (len === 0) return new Uint8Array(0);

  let padding = 0;
  if (clean[len - 1] === '=') padding++;
  if (len > 1 && clean[len - 2] === '=') padding++;

  const outLen = Math.floor((len * 3) / 4) - padding;
  const out = new Uint8Array(outLen);

  let j = 0;
  for (let i = 0; i < len; i += 4) {
    const a = BASE64_CHARS.indexOf(clean[i]);
    const b = BASE64_CHARS.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);

    if (a < 0 || b < 0) break;

    const triple = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    if (j < outLen) out[j++] = (triple >> 16) & 0xff;
    if (j < outLen) out[j++] = (triple >> 8) & 0xff;
    if (j < outLen) out[j++] = triple & 0xff;
  }

  return out;
}

function sanitizeSegment(raw: string): string {
  return (raw || 'bill').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

export class ReceiptImageUploadService {
  /**
   * Uploads a normalized receipt JPEG to Supabase Storage under `<user_id>/<bill_id>/<image_id>.jpg`
   * and returns a permanent public URL suitable for syncing across Web, Mobile, and Guest links.
   *
   * Returns `null` (non-throwing) if offline, unauthenticated, or if the bucket isn't provisioned yet,
   * so receipt capture/OCR flows never block or fail.
   */
  public static async uploadReceiptImage(
    input: UploadReceiptImageInput
  ): Promise<UploadedReceiptImage | null> {
    if (!input.base64 || !input.billId || !supabase) return null;

    try {
      const sessionRes = await AuthService.ensureActiveSupabaseSession(input.ownerId);
      const userId = sessionRes.session?.user?.id;
      if (!userId || userId !== input.ownerId || !input.current()) {
        return null;
      }

      const bytes = base64ToUint8Array(input.base64);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
        return null;
      }

      const contentType = input.mimeType || 'image/jpeg';
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) return null;
      const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
      const storagePath = `${sanitizeSegment(userId)}/${sanitizeSegment(input.billId)}/${sanitizeSegment(input.imageId)}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(RECEIPT_IMAGES_BUCKET)
        .upload(storagePath, bytes, {
          contentType,
          cacheControl: '31536000',
          // Public downloads do not grant the SELECT permission required by upsert.
          upsert: false,
        });

      const duplicate = input.retry && (uploadError?.statusCode === '409' || uploadError?.status === 409);
      if (uploadError && !duplicate) {
        console.warn('[ReceiptImageUpload] Storage upload skipped:', uploadError.message);
        return null;
      }

      const { data: urlData } = supabase.storage
        .from(RECEIPT_IMAGES_BUCKET)
        .getPublicUrl(storagePath);

      const publicUrl = remoteReceiptUrl(urlData?.publicUrl);
      if (!publicUrl || !input.current()) return null;
      if (duplicate) {
        // A lost response can leave the immutable object in Storage. A matching
        // key alone cannot prove that the object contains this staged receipt.
        const response = await fetch(publicUrl);
        if (!response.ok || !input.current()) return null;
        const existing = new Uint8Array(await response.arrayBuffer());
        if (existing.length !== bytes.length || !bytes.every((byte, i) => byte === existing[i])) return null;
      }
      const { data } = await supabase.auth.getSession();
      if (data.session?.user.id !== userId || !input.current()) return null;

      return {
        publicUrl,
        storagePath,
        width: input.width,
        height: input.height,
        aspectRatio: input.aspectRatio,
      };
    } catch (err) {
      console.warn('[ReceiptImageUpload] Upload error:', err);
      return null;
    }
  }

  /**
   * Uploads a user avatar image to Supabase Storage under `<user_id>/avatar/<ts>.<ext>`
   * with a cache-busting `?v=<ts>` query parameter, returning structured success/error state
   * so callers can surface a retryable error instead of falling back to transient URIs.
   */
  public static async uploadAvatarImageWithResult(
    userId: string,
    base64: string,
    mimeType: string = 'image/jpeg'
  ): Promise<AvatarUploadResult> {
    if (!supabase) {
      return { ok: false, error: 'Cloud storage is not configured.' };
    }
    if (!userId || !base64) {
      return { ok: false, error: 'Missing account or image data.' };
    }
    try {
      const sessionRes = await AuthService.ensureActiveSupabaseSession(userId);
      const authedUserId = sessionRes.session?.user?.id;
      if (!authedUserId || authedUserId !== userId) {
        return {
          ok: false,
          error: sessionRes.error || 'Session expired — please sign in again to update your photo.',
        };
      }

      const bytes = base64ToUint8Array(base64);
      if (bytes.byteLength === 0) {
        return { ok: false, error: 'Selected image is empty or unreadable.' };
      }
      if (bytes.byteLength > MAX_UPLOAD_BYTES) {
        return { ok: false, error: 'Selected image exceeds the 5 MB limit.' };
      }

      const lowerMime = (mimeType || '').toLowerCase();
      const normalizedMime = lowerMime.includes('png')
        ? 'image/png'
        : lowerMime.includes('webp')
          ? 'image/webp'
          : 'image/jpeg';
      const ext = normalizedMime === 'image/png' ? 'png' : normalizedMime === 'image/webp' ? 'webp' : 'jpg';
      const ts = Date.now();
      const storagePath = `${sanitizeSegment(userId)}/avatar/${ts}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(RECEIPT_IMAGES_BUCKET)
        .upload(storagePath, bytes, {
          contentType: normalizedMime,
          cacheControl: '31536000',
          upsert: true,
        });

      if (uploadError) {
        console.warn('[ReceiptImageUpload] Avatar upload failed:', uploadError.message);
        return { ok: false, error: uploadError.message };
      }

      const { data: urlData } = supabase.storage
        .from(RECEIPT_IMAGES_BUCKET)
        .getPublicUrl(storagePath);

      if (!urlData?.publicUrl) {
        return { ok: false, error: 'Could not resolve uploaded photo URL.' };
      }

      return {
        ok: true,
        publicUrl: appendAvatarCacheBuster(urlData.publicUrl, ts),
        storagePath,
        updatedAt: new Date(ts).toISOString(),
      };
    } catch (err: any) {
      console.warn('[ReceiptImageUpload] Avatar upload error:', err);
      return { ok: false, error: err?.message || 'Avatar upload failed.' };
    }
  }

  /**
   * Uploads a user avatar JPEG to Supabase Storage under `<user_id>/avatar/<ts>.jpg`
   * (reusing the existing `receipt-images` bucket with `<auth.uid()>` folder RLS)
   * and returns a permanent public `https://` URL with a cache-busting `?v=<ts>` parameter.
   *
   * Returns `null` (non-throwing) if offline, unauthenticated, or unavailable.
   */
  public static async uploadAvatarImage(
    userId: string,
    base64: string,
    mimeType: string = 'image/jpeg'
  ): Promise<string | null> {
    const res = await this.uploadAvatarImageWithResult(userId, base64, mimeType);
    return res.ok ? res.publicUrl || null : null;
  }

  /**
   * Best-effort deletion of a previously uploaded receipt image when a user removes it.
   */
  public static async deleteReceiptImageByUrl(url?: string | null): Promise<void> {
    if (!url || !supabase || !url.includes(`/object/public/${RECEIPT_IMAGES_BUCKET}/`)) return;
    try {
      const marker = `/object/public/${RECEIPT_IMAGES_BUCKET}/`;
      const idx = url.indexOf(marker);
      if (idx === -1) return;
      const storagePath = decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
      if (!storagePath) return;
      await supabase.storage.from(RECEIPT_IMAGES_BUCKET).remove([storagePath]);
    } catch (err) {
      console.warn('[ReceiptImageUpload] Cleanup error:', err);
    }
  }
}

const attempts = new Map<string, { busy: boolean; count: number; after: number }>();

export function discardReceipt(owner: string, bill: string, uri?: string) {
  try {
    const id = pendingReceiptId(owner, bill, uri);
    if (!id) return;
    attempts.delete(id);
    const file = receiptFile(owner, bill, id);
    if (file?.exists) file.delete();
  } catch {
    // Cleanup must never interrupt a deletion or acknowledgement.
  }
}

export async function uploadPendingReceipt(
  owner: string, bill: string, uri: string | undefined, base64: string | undefined,
  current: () => boolean, staged: (uri: string) => void
) {
  const retry = !base64;
  const imageId = base64 ? generateBillId() : pendingReceiptId(owner, bill, uri);
  if (!imageId || !current()) return;
  const attempt = attempts.get(imageId) ?? { busy: false, count: 0, after: 0 };
  if (attempt.busy || attempt.count >= 3 || attempt.after > Date.now()) return;
  attempt.busy = true;
  attempt.count++;
  attempts.set(imageId, attempt);
  let durable = false;
  try {
    const file = receiptFile(owner, bill, imageId, !retry);
    if (file && base64) {
      try {
        await file.write(base64.replace(/^data:image\/[^;]+;base64,/, ''), { encoding: 'base64' });
        if (!current()) {
          file.delete();
          return;
        }
        staged(file.uri);
        durable = true;
      } catch {
        // Keep the original preview and still attempt the immediate upload.
      }
    } else if (file?.exists && !base64) {
      durable = true;
      base64 = await file.base64();
    }
    if (!base64 || !current()) return;
    const result = await ReceiptImageUploadService.uploadReceiptImage({
      ownerId: owner, billId: bill, imageId, base64, current, retry,
    });
    return result?.publicUrl;
  } catch {
    return;
  } finally {
    attempt.busy = false;
    attempt.after = Date.now() + 60_000 * attempt.count;
    if (!durable) attempts.delete(imageId);
  }
}
