import { Platform } from 'react-native';

export interface AvatarImageInput {
  uri?: string | null;
  base64?: string | null;
  file?: Blob | null;
  mimeType?: string | null;
  width?: number;
  height?: number;
}

export interface NormalizedAvatarImage {
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  byteLength: number;
}

export interface AvatarNormalizeOptions {
  maxDimension?: number;
  quality?: number;
}

const DEFAULT_MAX_DIMENSION = 512;
const DEFAULT_QUALITY = 0.85;
const MAX_SAFE_AVATAR_BYTES = 4.5 * 1024 * 1024;

function stripDataUrlPrefix(raw: string): string {
  return raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '').trim();
}

function estimateBase64ByteLength(cleanBase64: string): number {
  const len = cleanBase64.replace(/[^A-Za-z0-9+/=]/g, '').length;
  if (len === 0) return 0;
  let padding = 0;
  if (cleanBase64.endsWith('==')) padding = 2;
  else if (cleanBase64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

function base64ToBlob(rawBase64: string, mimeType: string): Blob {
  const clean = stripDataUrlPrefix(rawBase64);
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/jpeg' });
}

interface DecodedWebAvatar {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function resolveWebBlob(input: AvatarImageInput): Promise<Blob> {
  if (input.file) {
    return input.file;
  }
  if (input.uri && (input.uri.startsWith('blob:') || input.uri.startsWith('data:'))) {
    const resp = await fetch(input.uri);
    if (!resp.ok) {
      throw new Error('Unable to read the selected photo.');
    }
    return await resp.blob();
  }
  if (input.base64) {
    return base64ToBlob(input.base64, input.mimeType || 'image/jpeg');
  }
  if (input.uri) {
    const resp = await fetch(input.uri);
    if (!resp.ok) {
      throw new Error('Unable to read the selected photo.');
    }
    return await resp.blob();
  }
  throw new Error('No image data was provided.');
}

async function decodeWebAvatarUpright(blob: Blob): Promise<DecodedWebAvatar> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {}
        },
      };
    } catch {
      // Fallback to HTMLImageElement below for older Safari / WebViews
    }
  }

  return await new Promise<DecodedWebAvatar>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {}
        },
      });
    };
    img.onerror = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
      reject(new Error('Could not decode the selected image. Please choose a JPEG, PNG, or WebP photo.'));
    };
    img.src = objectUrl;
  });
}

async function normalizeAvatarOnWeb(
  input: AvatarImageInput,
  maxDimension: number,
  quality: number
): Promise<NormalizedAvatarImage> {
  const blob = await resolveWebBlob(input);
  const decoded = await decodeWebAvatarUpright(blob);

  try {
    const srcW = Math.max(1, decoded.width);
    const srcH = Math.max(1, decoded.height);
    const side = Math.min(srcW, srcH);
    const originX = Math.floor((srcW - side) / 2);
    const originY = Math.floor((srcH - side) / 2);
    const target = Math.max(64, Math.min(maxDimension, side));

    const canvas = document.createElement('canvas');
    canvas.width = target;
    canvas.height = target;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to prepare image canvas.');
    }

    // Fill white background so transparent PNG/WebP avatars never render black regions
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, target, target);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, originX, originY, side, side, 0, 0, target, target);

    const dataUrl = canvas.toDataURL('image/jpeg', Math.max(0.5, Math.min(0.95, quality)));
    const base64 = stripDataUrlPrefix(dataUrl);
    const byteLength = estimateBase64ByteLength(base64);

    if (!base64 || byteLength === 0) {
      throw new Error('Failed to encode profile photo.');
    }

    return {
      base64,
      mimeType: 'image/jpeg',
      width: target,
      height: target,
      byteLength,
    };
  } finally {
    decoded.cleanup();
  }
}

async function normalizeAvatarOnNative(
  input: AvatarImageInput,
  maxDimension: number,
  quality: number
): Promise<NormalizedAvatarImage> {
  const sourceUri =
    input.uri ||
    (input.base64
      ? `data:${input.mimeType || 'image/jpeg'};base64,${stripDataUrlPrefix(input.base64)}`
      : '');

  if (!sourceUri) {
    throw new Error('No image URI was provided.');
  }

  try {
    const ImageManipulator = await import('expo-image-manipulator');

    // Pass 1: bake EXIF orientation and transcode content://, HEIC, PNG, or WebP into upright JPEG
    const upright = await ImageManipulator.manipulateAsync(sourceUri, [], {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: 0.96,
      base64: false,
    });

    const curW = Math.max(1, upright.width || input.width || maxDimension);
    const curH = Math.max(1, upright.height || input.height || maxDimension);
    const side = Math.min(curW, curH);
    const target = Math.max(64, Math.min(maxDimension, side));

    const actions: Array<
      | { crop: { originX: number; originY: number; width: number; height: number } }
      | { resize: { width: number; height: number } }
    > = [];

    if (curW !== curH) {
      actions.push({
        crop: {
          originX: Math.floor((curW - side) / 2),
          originY: Math.floor((curH - side) / 2),
          width: side,
          height: side,
        },
      });
    }

    if (side > maxDimension) {
      actions.push({
        resize: { width: target, height: target },
      });
    }

    const encoded = await ImageManipulator.manipulateAsync(upright.uri, actions, {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: Math.max(0.5, Math.min(0.95, quality)),
      base64: true,
    });

    const base64 = encoded.base64 ? stripDataUrlPrefix(encoded.base64) : '';
    const byteLength = estimateBase64ByteLength(base64);
    if (!base64 || byteLength === 0) {
      throw new Error('Failed to encode resized profile photo.');
    }

    return {
      base64,
      mimeType: 'image/jpeg',
      width: encoded.width || target,
      height: encoded.height || target,
      byteLength,
    };
  } catch (err: any) {
    // Safe fallback only when a compatible, small JPEG/PNG/WebP base64 payload already exists
    const rawMime = (input.mimeType || '').toLowerCase();
    const isSupportedFallbackMime =
      rawMime === 'image/jpeg' || rawMime === 'image/jpg' || rawMime === 'image/png' || rawMime === 'image/webp';
    const fallbackBase64 = input.base64 ? stripDataUrlPrefix(input.base64) : '';
    const fallbackBytes = fallbackBase64 ? estimateBase64ByteLength(fallbackBase64) : 0;

    if (fallbackBase64 && isSupportedFallbackMime && fallbackBytes > 0 && fallbackBytes <= MAX_SAFE_AVATAR_BYTES) {
      return {
        base64: fallbackBase64,
        mimeType: 'image/jpeg',
        width: input.width || maxDimension,
        height: input.height || maxDimension,
        byteLength: fallbackBytes,
      };
    }

    throw new Error(
      err?.message || 'Unable to process the selected profile photo. Please try another image.'
    );
  }
}

/**
 * Normalizes any picked avatar image (Android `content://`, HEIC, PNG, WebP, or Web `File`/`Blob`)
 * into a square, EXIF-upright, compressed JPEG (default max 512px) ready for Supabase Storage upload.
 */
export async function normalizeAvatarImage(
  input: AvatarImageInput,
  options?: AvatarNormalizeOptions
): Promise<NormalizedAvatarImage> {
  const maxDimension = Math.max(128, Math.min(1024, options?.maxDimension ?? DEFAULT_MAX_DIMENSION));
  const quality = Math.max(0.5, Math.min(0.95, options?.quality ?? DEFAULT_QUALITY));

  if (Platform.OS === 'web') {
    return normalizeAvatarOnWeb(input, maxDimension, quality);
  }
  return normalizeAvatarOnNative(input, maxDimension, quality);
}
