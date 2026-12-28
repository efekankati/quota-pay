import { Platform } from 'react-native';
import {
  applySafeSubtleContrastRGBA,
  computeCameraCoverCropRect,
  CropRect,
  DEFAULT_MAX_LONGEST_EDGE,
  DEFAULT_SAFE_MARGIN_RATIO,
  detectReceiptBoundsRGBA,
  ImageDimensions,
  normalizeRightAngleRotation,
  scaleToLongestEdge,
  validateImageDimensions,
  warpPerspectiveRGBA,
} from './receiptBoundaryDetector';
import { base64ToBlobUrl, revokeBlobUrl } from './imageMemoryManager';
import { throwIfAborted } from './scanLifecycle';

export const DEFAULT_MAX_OUTPUT_BASE64_BYTES = 2_400_000;
export const MAX_SAFE_RECEIPT_PIXELS = 2_600_000;

/**
 * Computes memory-safe target dimensions that preserve aspect ratio, allow
 * extra vertical headroom for tall thermal receipts (aspect >= 2.2), and
 * strictly cap total decoded pixel count so Android bitmaps never OOM.
 */
export function computeMemorySafeTargetDimensions(
  width: number,
  height: number,
  maxLongestEdge: number = DEFAULT_MAX_LONGEST_EDGE,
  maxPixels: number = MAX_SAFE_RECEIPT_PIXELS
): ImageDimensions {
  const dims = validateImageDimensions(width, height);
  const longest = Math.max(dims.width, dims.height);
  const shortest = Math.min(dims.width, dims.height);
  const aspect = shortest > 0 ? longest / shortest : 1;
  const effectiveMaxEdge =
    aspect >= 2.2 ? Math.max(maxLongestEdge, 2100) : maxLongestEdge;

  let target = scaleToLongestEdge(dims.width, dims.height, effectiveMaxEdge);
  const pixels = target.width * target.height;
  if (maxPixels > 0 && pixels > maxPixels) {
    const scale = Math.sqrt(maxPixels / pixels);
    const outW = Math.max(1, Math.floor(target.width * scale));
    const outH = Math.max(1, Math.floor(target.height * scale));
    target = {
      width: outW,
      height: outH,
      aspectRatio: outW / outH,
    };
  }
  return target;
}

/**
 * Best-effort cleanup of an ephemeral scan preview/temp URI.
 * On Web, revokes `blob:` Object URLs. On Native, ONLY deletes files strictly
 * inside `FileSystem.cacheDirectory` (never touches `documentDirectory` or `qp-receipts/`).
 */
export async function cleanupEphemeralReceiptUri(uri?: string | null): Promise<void> {
  if (!uri || typeof uri !== 'string') return;
  if (uri.startsWith('blob:')) {
    revokeBlobUrl(uri);
    return;
  }
  if (Platform.OS === 'web' || !uri.startsWith('file://')) return;
  try {
    const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) return;
    const normalizedCache = cacheDir.replace(/\/+$/, '') + '/';
    if (!uri.startsWith(normalizedCache)) return;
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Best-effort cleanup only
  }
}

export interface ReceiptImageInput {
  /** Native file:// URI, web blob:/data: URI, or empty string if only base64 is given. */
  uri?: string | null;
  /** Optional raw base64 payload (with or without data:image/...;base64, prefix). */
  base64?: string | null;
  /** Optional HTML File/Blob object on web for zero-copy EXIF-aware createImageBitmap decoding. */
  file?: Blob | null;
  /** Known raw width (if provided by ImagePicker / Camera). */
  width?: number;
  /** Known raw height (if provided by ImagePicker / Camera). */
  height?: number;
  mimeType?: string;
}

export interface CameraGuideCropOptions {
  viewWidth: number;
  viewHeight: number;
  guideRect: CropRect;
  /** Extra padding ratio around the mapped guide rect (default 0.03 = 3%). */
  paddingRatio?: number;
}

export interface ReceiptImageProcessOptions {
  /** Cap only the longest edge (default 1800px). Never distorts aspect ratio. */
  maxLongestEdge?: number;
  /** JPEG output compression quality (0..1, default 0.88). */
  quality?: number;
  /** Automatically detect receipt paper boundaries and crop/deskew out background clutter. */
  autoIsolate?: boolean;
  /** Apply gentle non-destructive lighting/contrast cleanup for faint thermal ink. */
  autoPolish?: boolean;
  /** Optional camera viewfinder guide rect for exact cover-mode sensor crop mapping. */
  cameraGuideCrop?: CameraGuideCropOptions;
  /** Optional manual right-angle rotation (0, 90, 180, 270). */
  manualRotationDeg?: number;
  /** If true and image is landscape (width > height * 1.15) with no manual rotation, rotate 90° to portrait. */
  autoRotateLandscapeToPortrait?: boolean;
  /** Safety margin around auto-detected receipt bounds (default 0.025 = 2.5%). */
  safeMarginRatio?: number;
  /** Optional abort signal checked between preprocessing stages. */
  signal?: AbortSignal;
  /** Adaptive target cap on output JPEG base64 length (default 2.4MB). */
  maxOutputBase64Bytes?: number;
}

export interface ProcessedReceiptImage extends ImageDimensions {
  /** Upright, normalized, clean preview URI (`blob:` on web, `file://` on native). */
  uri: string;
  /** Clean JPEG base64 payload (no data: prefix) ready for Gemini OCR. */
  base64: string;
  mimeType: 'image/jpeg';
  /** True when the image was cropped (guide crop or auto-isolated). */
  cropApplied: boolean;
  /** True when 4-corner homography perspective unwarp ran. */
  perspectiveCorrected: boolean;
  /** Right-angle rotation applied during normalization (0 | 90 | 180 | 270). */
  rotationApplied: 0 | 90 | 180 | 270;
  /** Confidence of boundary detection in [0, 1]. */
  detectionConfidence: number;
  /** Diagnostic reason string from the pipeline. */
  detectionReason: string;
}

function stripDataUrlPrefix(input: string): string {
  return input.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
}

function toBlobFromInput(input: ReceiptImageInput): Blob | null {
  if (input.file) return input.file;
  if (typeof Blob === 'undefined' || typeof atob !== 'function') return null;

  const raw = input.base64
    ? stripDataUrlPrefix(input.base64)
    : input.uri?.startsWith('data:')
      ? stripDataUrlPrefix(input.uri)
      : '';
  if (!raw) return null;

  try {
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: input.mimeType || 'image/jpeg' });
  } catch {
    return null;
  }
}

interface DecodedWebSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

/**
 * Decodes an image on Web with EXIF orientation baked into upright pixels via
 * `createImageBitmap(blob, { imageOrientation: 'from-image' })`, with a safe
 * `<img>` fallback for older Safari / WebView versions.
 */
async function decodeWebImageUpright(input: ReceiptImageInput): Promise<DecodedWebSource> {
  const blob = toBlobFromInput(input);

  // Preferred path: createImageBitmap with EXIF orientation baked into pixel buffer
  if (blob && typeof createImageBitmap === 'function') {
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
      // Fall through to <img> decoding
    }
  }

  // Fallback path: HTMLImageElement (modern browsers apply EXIF automatically on drawImage)
  let objectUrlToRevoke: string | null = null;
  let loadSrc = input.uri || '';
  if (!loadSrc && blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    objectUrlToRevoke = URL.createObjectURL(blob);
    loadSrc = objectUrlToRevoke;
  } else if (!loadSrc && input.base64) {
    const clean = stripDataUrlPrefix(input.base64);
    loadSrc = `data:${input.mimeType || 'image/jpeg'};base64,${clean}`;
  }

  if (!loadSrc || typeof Image === 'undefined') {
    throw new Error('Unable to decode receipt image on web.');
  }

  return new Promise<DecodedWebSource>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => {
          if (objectUrlToRevoke && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            try {
              URL.revokeObjectURL(objectUrlToRevoke);
            } catch {}
          }
        },
      });
    };
    img.onerror = () => {
      if (objectUrlToRevoke && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(objectUrlToRevoke);
        } catch {}
      }
      reject(new Error('Failed to load receipt image for preprocessing.'));
    };
    img.src = loadSrc;
  });
}

function createOffscreenCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * Draws a canvas rotated clockwise by 90, 180, or 270 degrees into a new canvas.
 */
function rotateCanvas(src: HTMLCanvasElement, degrees: 0 | 90 | 180 | 270): HTMLCanvasElement {
  if (degrees === 0) return src;
  const swap = degrees === 90 || degrees === 270;
  const out = createOffscreenCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = out.getContext('2d');
  if (!ctx) return src;

  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/**
 * Encodes a canvas into a clean JPEG Blob URL + raw base64 string (EXIF stripped).
 */
async function encodeCanvasToJpeg(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ uri: string; base64: string }> {
  const safeQuality = Math.max(0.4, Math.min(0.96, quality));
  const dataUrl = canvas.toDataURL('image/jpeg', safeQuality);
  const base64 = stripDataUrlPrefix(dataUrl);

  const blobUrl = await new Promise<string>((resolve) => {
    if (typeof canvas.toBlob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(URL.createObjectURL(blob));
          } else {
            resolve(base64ToBlobUrl(dataUrl, 'image/jpeg') || dataUrl);
          }
        },
        'image/jpeg',
        safeQuality
      );
    } else {
      resolve(base64ToBlobUrl(dataUrl, 'image/jpeg') || dataUrl);
    }
  });

  return { uri: blobUrl, base64 };
}

/**
 * Web preprocessing pipeline using offscreen `<canvas>`:
 * 1. EXIF-aware upright pixel baking (`createImageBitmap(..., { imageOrientation: 'from-image' })`)
 * 2. Exact camera guide `cover` crop (if supplied)
 * 3. Proportional longest-edge scaling
 * 4. Optional auto-upright rotation for landscape receipts + manual rotation
 * 5. Pure TS receipt paper boundary detection -> 4-corner perspective unwarp OR tight safe crop
 * 6. Gentle non-destructive lighting/contrast cleanup
 * 7. Clean JPEG encoding (orientation metadata stripped)
 */
async function processOnWeb(
  input: ReceiptImageInput,
  options: Required<
    Pick<
      ReceiptImageProcessOptions,
      'maxLongestEdge' | 'quality' | 'autoIsolate' | 'autoPolish' | 'safeMarginRatio' | 'maxOutputBase64Bytes'
    >
  > &
    ReceiptImageProcessOptions
): Promise<ProcessedReceiptImage> {
  throwIfAborted(options.signal);
  const decoded = await decodeWebImageUpright(input);
  let canvas: HTMLCanvasElement | null = null;
  try {
    throwIfAborted(options.signal);
    let cropApplied = false;
    let perspectiveCorrected = false;
    let detectionConfidence = 0;
    let detectionReason = 'none';
    let rotationApplied: 0 | 90 | 180 | 270 = 0;

    // Step 1: Optional camera guide `cover` crop mapped accurately to decoded upright pixels
    let sx = 0;
    let sy = 0;
    let sw = decoded.width;
    let sh = decoded.height;

    if (options.cameraGuideCrop) {
      const mapped = computeCameraCoverCropRect({
        viewWidth: options.cameraGuideCrop.viewWidth,
        viewHeight: options.cameraGuideCrop.viewHeight,
        guideRect: options.cameraGuideCrop.guideRect,
        photoWidth: decoded.width,
        photoHeight: decoded.height,
        paddingRatio: options.cameraGuideCrop.paddingRatio ?? 0.03,
      });
      sx = mapped.originX;
      sy = mapped.originY;
      sw = mapped.width;
      sh = mapped.height;
      if (sw < decoded.width || sh < decoded.height) {
        cropApplied = true;
        detectionReason = 'camera_guide_crop';
      }
    }

    // Step 2: Bake EXIF orientation & memory-bounded proportional scaling
    const scaled = computeMemorySafeTargetDimensions(sw, sh, options.maxLongestEdge);
    canvas = createOffscreenCanvas(scaled.width, scaled.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('2D canvas context unavailable.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, scaled.width, scaled.height);

    const replaceCanvas = (next: HTMLCanvasElement) => {
      if (canvas && canvas !== next) {
        canvas.width = 0;
        canvas.height = 0;
      }
      canvas = next;
    };

    // Step 3: Manual rotation or optional auto-upright for sideways receipts
    const manualDeg = normalizeRightAngleRotation(options.manualRotationDeg);
    if (manualDeg !== 0) {
      replaceCanvas(rotateCanvas(canvas, manualDeg));
      rotationApplied = manualDeg;
    } else if (options.autoRotateLandscapeToPortrait && canvas.width > canvas.height * 1.18) {
      replaceCanvas(rotateCanvas(canvas, 90));
      rotationApplied = 90;
    }

    throwIfAborted(options.signal);

    // Step 4: Automatic paper boundary isolation (perspective unwarp OR tight safe crop)
    if (options.autoIsolate && canvas.width >= 48 && canvas.height >= 48) {
      const workCtx = canvas.getContext('2d', { willReadFrequently: true });
      if (workCtx) {
        const imgData = workCtx.getImageData(0, 0, canvas.width, canvas.height);
        const detection = detectReceiptBoundsRGBA(
          imgData.data,
          canvas.width,
          canvas.height,
          options.safeMarginRatio
        );
        detectionConfidence = detection.confidence;
        detectionReason = detection.reason;

        if (detection.found) {
          if (detection.shouldWarp && detection.quad) {
            const warped = warpPerspectiveRGBA(
              imgData.data,
              canvas.width,
              canvas.height,
              detection.quad,
              options.maxLongestEdge
            );
            if (warped && warped.width >= 32 && warped.height >= 32) {
              const warpCanvas = createOffscreenCanvas(warped.width, warped.height);
              const warpCtx = warpCanvas.getContext('2d', { willReadFrequently: true });
              if (warpCtx) {
                const outData = warpCtx.createImageData(warped.width, warped.height);
                outData.data.set(warped.rgba);
                warpCtx.putImageData(outData, 0, 0);
                replaceCanvas(warpCanvas);
                cropApplied = true;
                perspectiveCorrected = true;
              }
            }
          } else {
            const r = detection.cropRect;
            if (r.width >= 32 && r.height >= 32) {
              const cropDims = computeMemorySafeTargetDimensions(r.width, r.height, options.maxLongestEdge);
              const cropCanvas = createOffscreenCanvas(cropDims.width, cropDims.height);
              const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
              if (cropCtx) {
                cropCtx.imageSmoothingEnabled = true;
                cropCtx.imageSmoothingQuality = 'high';
                cropCtx.drawImage(
                  canvas,
                  r.originX,
                  r.originY,
                  r.width,
                  r.height,
                  0,
                  0,
                  cropDims.width,
                  cropDims.height
                );
                replaceCanvas(cropCanvas);
                cropApplied = true;
              }
            }
          }
        }
      }
    }

    throwIfAborted(options.signal);

    // Step 5: Subtle non-destructive lighting/contrast cleanup for faint thermal ink
    if (options.autoPolish && canvas.width >= 32 && canvas.height >= 32) {
      const polishCtx = canvas.getContext('2d', { willReadFrequently: true });
      if (polishCtx) {
        const imgData = polishCtx.getImageData(0, 0, canvas.width, canvas.height);
        applySafeSubtleContrastRGBA(imgData.data, canvas.width, canvas.height);
        polishCtx.putImageData(imgData, 0, 0);
      }
    }

    throwIfAborted(options.signal);

    // Step 6: Adaptive compression capped by maxOutputBase64Bytes
    let encoded = await encodeCanvasToJpeg(canvas, options.quality);
    const adaptiveSteps: Array<{ quality: number; scale: number }> = [
      { quality: 0.74, scale: 1 },
      { quality: 0.60, scale: 0.8 },
    ];
    for (const step of adaptiveSteps) {
      if (encoded.base64.length <= options.maxOutputBase64Bytes) break;
      throwIfAborted(options.signal);
      if (step.scale < 1) {
        const downCanvas = createOffscreenCanvas(
          Math.max(32, Math.round(canvas.width * step.scale)),
          Math.max(32, Math.round(canvas.height * step.scale))
        );
        const downCtx = downCanvas.getContext('2d');
        if (downCtx) {
          downCtx.imageSmoothingEnabled = true;
          downCtx.imageSmoothingQuality = 'high';
          downCtx.drawImage(canvas, 0, 0, downCanvas.width, downCanvas.height);
          replaceCanvas(downCanvas);
        }
      }
      const nextEncoded = await encodeCanvasToJpeg(canvas, step.quality);
      if (encoded.uri !== nextEncoded.uri && encoded.uri.startsWith('blob:')) {
        revokeBlobUrl(encoded.uri);
      }
      encoded = nextEncoded;
    }

    const finalDims = validateImageDimensions(canvas.width, canvas.height);

    return {
      uri: encoded.uri,
      base64: encoded.base64,
      mimeType: 'image/jpeg',
      width: finalDims.width,
      height: finalDims.height,
      aspectRatio: finalDims.aspectRatio,
      cropApplied,
      perspectiveCorrected,
      rotationApplied,
      detectionConfidence,
      detectionReason,
    };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
    decoded.cleanup();
  }
}

/**
 * Native (iOS / Android) preprocessing pipeline using `expo-image-manipulator`:
 * - Always bakes EXIF orientation permanently into upright pixel buffers
 * - Applies exact camera viewfinder `cover` crop when captured from CameraView
 * - Proportionally caps longest edge at `maxLongestEdge` (1800px default)
 * - Supports optional manual rotation (`0/90/180/270`) and auto-upright portrait orientation
 * - Falls back gracefully if the native module isn't linked in an older binary
 */
async function processOnNative(
  input: ReceiptImageInput,
  options: Required<
    Pick<
      ReceiptImageProcessOptions,
      'maxLongestEdge' | 'quality' | 'autoIsolate' | 'autoPolish' | 'safeMarginRatio' | 'maxOutputBase64Bytes'
    >
  > &
    ReceiptImageProcessOptions
): Promise<ProcessedReceiptImage> {
  throwIfAborted(options.signal);
  const sourceUri =
    input.uri ||
    (input.base64
      ? `data:${input.mimeType || 'image/jpeg'};base64,${stripDataUrlPrefix(input.base64)}`
      : '');
  const fallbackBase64 = input.base64 ? stripDataUrlPrefix(input.base64) : '';
  const fallbackDims = validateImageDimensions(input.width || 1, input.height || 1);

  if (!sourceUri) {
    return {
      uri: '',
      base64: fallbackBase64,
      mimeType: 'image/jpeg',
      width: fallbackDims.width,
      height: fallbackDims.height,
      aspectRatio: fallbackDims.aspectRatio,
      cropApplied: false,
      perspectiveCorrected: false,
      rotationApplied: 0,
      detectionConfidence: 0,
      detectionReason: 'missing_source_uri',
    };
  }

  const intermediateUris: string[] = [];
  try {
    // Dynamic import avoids breaking web/node bundles and gracefully falls back if APK lacks native module
    const ImageManipulator = await import('expo-image-manipulator');
    throwIfAborted(options.signal);

    // Step 1: No-op save pass bakes EXIF orientation permanently into upright pixel buffers
    const upright = await ImageManipulator.manipulateAsync(sourceUri, [], {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: 0.96,
      base64: false,
    });
    if (upright.uri && upright.uri !== sourceUri) {
      intermediateUris.push(upright.uri);
    }
    throwIfAborted(options.signal);

    const actions: Array<
      | { crop: CropRect }
      | { rotate: number }
      | { resize: { width?: number; height?: number } }
    > = [];

    let curW = upright.width || fallbackDims.width;
    let curH = upright.height || fallbackDims.height;
    let cropApplied = false;
    let rotationApplied: 0 | 90 | 180 | 270 = 0;
    let detectionReason = 'exif_baked';

    // Step 2: Exact camera guide `cover` crop mapped against the upright sensor pixels
    if (options.cameraGuideCrop && curW > 0 && curH > 0) {
      const mapped = computeCameraCoverCropRect({
        viewWidth: options.cameraGuideCrop.viewWidth,
        viewHeight: options.cameraGuideCrop.viewHeight,
        guideRect: options.cameraGuideCrop.guideRect,
        photoWidth: curW,
        photoHeight: curH,
        paddingRatio: options.cameraGuideCrop.paddingRatio ?? 0.03,
      });
      if (mapped.width < curW || mapped.height < curH) {
        actions.push({ crop: mapped });
        curW = mapped.width;
        curH = mapped.height;
        cropApplied = true;
        detectionReason = 'camera_guide_crop';
      }
    }

    // Step 3: Manual rotation or optional auto-upright portrait check
    const manualDeg = normalizeRightAngleRotation(options.manualRotationDeg);
    if (manualDeg !== 0) {
      actions.push({ rotate: manualDeg });
      if (manualDeg === 90 || manualDeg === 270) {
        [curW, curH] = [curH, curW];
      }
      rotationApplied = manualDeg;
    } else if (options.autoRotateLandscapeToPortrait && curW > curH * 1.18) {
      actions.push({ rotate: 90 });
      [curW, curH] = [curH, curW];
      rotationApplied = 90;
    }

    // Step 4: Memory-bounded proportional scaling (caps both edge and total pixels)
    const safeDims = computeMemorySafeTargetDimensions(curW, curH, options.maxLongestEdge);
    if (safeDims.width < curW || safeDims.height < curH) {
      if (safeDims.width >= safeDims.height) {
        actions.push({ resize: { width: safeDims.width } });
      } else {
        actions.push({ resize: { height: safeDims.height } });
      }
      curW = safeDims.width;
      curH = safeDims.height;
    }

    let result = await ImageManipulator.manipulateAsync(upright.uri, actions, {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: Math.max(0.4, Math.min(0.95, options.quality)),
      base64: true,
    });
    let finalBase64 = result.base64 ? stripDataUrlPrefix(result.base64) : fallbackBase64;
    let finalW = result.width || curW;
    let finalH = result.height || curH;

    // Step 5: Adaptive compression pass if encoded payload still exceeds maxOutputBase64Bytes
    const adaptiveSteps: Array<{ quality: number; scale: number }> = [
      { quality: 0.72, scale: 1 },
      { quality: 0.58, scale: 0.8 },
    ];
    for (const step of adaptiveSteps) {
      if (finalBase64.length <= options.maxOutputBase64Bytes) break;
      throwIfAborted(options.signal);
      if (result.uri && result.uri !== sourceUri) {
        intermediateUris.push(result.uri);
      }
      const retryActions: Array<{ resize: { width?: number; height?: number } }> = [];
      if (step.scale < 1) {
        const nextW = Math.max(32, Math.round(finalW * step.scale));
        retryActions.push({ resize: { width: nextW } });
      }
      result = await ImageManipulator.manipulateAsync(result.uri, retryActions, {
        format: ImageManipulator.SaveFormat.JPEG,
        compress: step.quality,
        base64: true,
      });
      finalBase64 = result.base64 ? stripDataUrlPrefix(result.base64) : finalBase64;
      finalW = result.width || finalW;
      finalH = result.height || finalH;
    }

    // Remove superseded intermediate cache files
    for (const tmp of intermediateUris) {
      if (tmp && tmp !== result.uri && tmp !== sourceUri) {
        void cleanupEphemeralReceiptUri(tmp);
      }
    }

    throwIfAborted(options.signal);
    const finalDims = validateImageDimensions(finalW, finalH);
    return {
      uri: result.uri,
      base64: finalBase64,
      mimeType: 'image/jpeg',
      width: finalDims.width,
      height: finalDims.height,
      aspectRatio: finalDims.aspectRatio,
      cropApplied,
      perspectiveCorrected: false,
      rotationApplied,
      detectionConfidence: cropApplied ? 0.8 : 0.5,
      detectionReason,
    };
  } catch (err: any) {
    for (const tmp of intermediateUris) {
      if (tmp && tmp !== sourceUri) {
        void cleanupEphemeralReceiptUri(tmp);
      }
    }
    if (err?.code === 'cancelled' || options.signal?.aborted) {
      throw err;
    }
    console.warn('[receiptImageProcessor] Native manipulator fallback:', err);
    return {
      uri: sourceUri,
      base64: fallbackBase64,
      mimeType: 'image/jpeg',
      width: fallbackDims.width,
      height: fallbackDims.height,
      aspectRatio: fallbackDims.aspectRatio,
      cropApplied: false,
      perspectiveCorrected: false,
      rotationApplied: 0,
      detectionConfidence: 0,
      detectionReason: 'native_fallback',
    };
  }
}

/**
 * Single unified entry point for normalizing every receipt image across
 * Mobile Camera, Mobile Gallery, Web File Upload / Drag & Drop, and Manual Quota photo attachment.
 */
export async function processReceiptImage(
  input: ReceiptImageInput,
  options: ReceiptImageProcessOptions = {}
): Promise<ProcessedReceiptImage> {
  const merged = {
    maxLongestEdge: options.maxLongestEdge ?? DEFAULT_MAX_LONGEST_EDGE,
    quality: options.quality ?? 0.88,
    autoIsolate: options.autoIsolate ?? true,
    autoPolish: options.autoPolish ?? true,
    safeMarginRatio: options.safeMarginRatio ?? DEFAULT_SAFE_MARGIN_RATIO,
    maxOutputBase64Bytes: options.maxOutputBase64Bytes ?? DEFAULT_MAX_OUTPUT_BASE64_BYTES,
    cameraGuideCrop: options.cameraGuideCrop,
    manualRotationDeg: options.manualRotationDeg,
    autoRotateLandscapeToPortrait: options.autoRotateLandscapeToPortrait ?? false,
    signal: options.signal,
  };

  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return processOnWeb(input, merged);
  }
  return processOnNative(input, merged);
}

/**
 * Applies an optional manual rotation (90°/180°/270°) to an already normalized receipt image.
 */
export async function rotateReceiptImage(
  sourceUri: string,
  rotationDeg: 90 | 180 | 270,
  options: { width?: number; height?: number; quality?: number } = {}
): Promise<ProcessedReceiptImage> {
  return processReceiptImage(
    {
      uri: sourceUri,
      width: options.width,
      height: options.height,
    },
    {
      autoIsolate: false,
      autoPolish: false,
      manualRotationDeg: rotationDeg,
      quality: options.quality ?? 0.9,
    }
  );
}
