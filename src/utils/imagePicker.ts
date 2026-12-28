import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export interface PickedImageAsset {
  uri: string;
  base64?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  fileName?: string;
  fileSize?: number;
  file?: Blob;
}

export interface PickedImageResult {
  canceled: boolean;
  asset?: PickedImageAsset;
}

export interface GalleryPickerOptions {
  allowsEditing?: boolean;
  aspect?: [number, number];
  quality?: number;
  base64?: boolean;
}

export interface CameraPickerOptions extends GalleryPickerOptions {
  cameraType?: 'front' | 'back';
}

export interface WebFileInputAttributes {
  type: 'file';
  accept: 'image/*';
  capture?: 'user' | 'environment';
}

// Pure helper describing the HTML `<input>` attributes for Web media selection.
// - Gallery picks MUST use `accept="image/*"` (no leading comma, no PDF/`*/*`)
//   and NO `capture` attribute so Android Chrome (14+), Samsung Internet, iOS Safari,
//   and desktop browsers open the Photo Library / Gallery directly.
// - Camera picks explicitly set `capture="user"` or `capture="environment"`.
export function buildWebFileInputAttributes(
  mode: 'gallery' | 'camera',
  cameraType: 'front' | 'back' = 'back'
): WebFileInputAttributes {
  if (mode === 'camera') {
    return {
      type: 'file',
      accept: 'image/*',
      capture: cameraType === 'front' ? 'user' : 'environment',
    };
  }
  return {
    type: 'file',
    accept: 'image/*',
  };
}

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i;
export const MAX_WEB_IMAGE_FILE_BYTES = 25 * 1024 * 1024;

function isAcceptedImageFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith('image/')) {
    return true;
  }
  // Some Android browsers leave `file.type` empty for HEIC or certain Gallery items
  if (!file.type && file.name && IMAGE_EXTENSION_RE.test(file.name)) {
    return true;
  }
  return false;
}

function readWebFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image.'));
    reader.onload = (event) => {
      const res = event.target?.result;
      if (typeof res !== 'string') {
        reject(new Error('Failed to read selected image.'));
        return;
      }
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.readAsDataURL(file);
  });
}

function readWebImageDimensions(objectUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 0,
        height: img.naturalHeight || img.height || 0,
      });
    };
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = objectUrl;
  });
}

function openWebImageInput(
  mode: 'gallery' | 'camera',
  options?: { cameraType?: 'front' | 'back'; base64?: boolean }
): Promise<PickedImageResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ canceled: true });
  }

  const attrs = buildWebFileInputAttributes(mode, options?.cameraType);
  const input = document.createElement('input');
  input.type = attrs.type;
  input.accept = attrs.accept;
  if (attrs.capture) {
    input.setAttribute('capture', attrs.capture);
  } else {
    input.removeAttribute('capture');
  }
  input.style.position = 'fixed';
  input.style.top = '-9999px';
  input.style.left = '-9999px';
  input.style.opacity = '0';
  input.style.pointerEvents = 'none';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  document.body.appendChild(input);

  return new Promise<PickedImageResult>((resolve, reject) => {
    let settled = false;
    let focusCleanupTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (focusCleanupTimer) {
        clearTimeout(focusCleanupTimer);
        focusCleanupTimer = null;
      }
      window.removeEventListener('focus', onWindowFocus);
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    const finish = (result: PickedImageResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const onCancel = () => {
      finish({ canceled: true });
    };

    const onWindowFocus = () => {
      // Fallback for browsers that do not emit the `cancel` event on file inputs
      if (focusCleanupTimer) clearTimeout(focusCleanupTimer);
      focusCleanupTimer = setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          finish({ canceled: true });
        }
      }, 400);
    };

    const onChange = async () => {
      const file = input.files?.[0];
      if (!file) {
        finish({ canceled: true });
        return;
      }

      if (!isAcceptedImageFile(file)) {
        fail(new Error('Unsupported file type. Please choose an image photo.'));
        return;
      }

      if (file.size > MAX_WEB_IMAGE_FILE_BYTES) {
        fail(new Error('Image file is too large (max 25MB). Please choose a smaller photo.'));
        return;
      }

      let uri = '';
      try {
        uri = URL.createObjectURL(file);
        const dims = await readWebImageDimensions(uri);
        const base64 = options?.base64 !== false ? await readWebFileAsBase64(file) : undefined;
        finish({
          canceled: false,
          asset: {
            uri,
            base64,
            mimeType: file.type || 'image/jpeg',
            width: dims.width || undefined,
            height: dims.height || undefined,
            fileName: file.name,
            fileSize: file.size,
            file,
          },
        });
      } catch (err) {
        if (uri && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try {
            URL.revokeObjectURL(uri);
          } catch {}
        }
        fail(err);
      }
    };

    input.addEventListener('change', onChange, { once: true });
    input.addEventListener('cancel', onCancel, { once: true });
    window.addEventListener('focus', onWindowFocus, { once: true });
    input.click();
  });
}

// Picks a single image from the user's native Gallery / Photo Picker.
// - Android / iOS: Uses `expo-image-picker` with `mediaTypes: ['images']` and `legacy: false`
//   (modern Android `PickVisualMedia.ImageOnly` Photo Picker — never generic `*/*` file chooser).
// - Web: Uses `<input type="file" accept="image/*" />` with NO `capture` attribute and NO leading
//   comma (avoids expo-image-picker web's `accept=",image/*"` bug).
export async function pickImageFromGallery(
  options?: GalleryPickerOptions
): Promise<PickedImageResult> {
  if (Platform.OS === 'web') {
    return openWebImageInput('gallery', { base64: options?.base64 ?? true });
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    legacy: false,
    allowsMultipleSelection: false,
    allowsEditing: options?.allowsEditing ?? false,
    ...(options?.aspect ? { aspect: options.aspect } : {}),
    quality: options?.quality ?? 0.85,
    base64: options?.base64 ?? true,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { canceled: true };
  }

  const asset = result.assets[0];
  return {
    canceled: false,
    asset: {
      uri: asset.uri,
      base64: asset.base64 ?? undefined,
      mimeType: asset.mimeType ?? undefined,
      width: asset.width,
      height: asset.height,
      fileName: asset.fileName ?? undefined,
      fileSize: asset.fileSize ?? undefined,
    },
  };
}

// Captures a single image using the device Camera.
// - Android / iOS: Uses `expo-image-picker` `launchCameraAsync` with `mediaTypes: ['images']`.
// - Web: Uses `<input type="file" accept="image/*" capture="user|environment" />`.
export async function captureImageFromCamera(
  options?: CameraPickerOptions
): Promise<PickedImageResult> {
  if (Platform.OS === 'web') {
    return openWebImageInput('camera', {
      cameraType: options?.cameraType ?? 'back',
      base64: options?.base64 ?? true,
    });
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    cameraType:
      options?.cameraType === 'front'
        ? ImagePicker.CameraType.front
        : ImagePicker.CameraType.back,
    allowsEditing: options?.allowsEditing ?? false,
    ...(options?.aspect ? { aspect: options.aspect } : {}),
    quality: options?.quality ?? 0.85,
    base64: options?.base64 ?? true,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { canceled: true };
  }

  const asset = result.assets[0];
  return {
    canceled: false,
    asset: {
      uri: asset.uri,
      base64: asset.base64 ?? undefined,
      mimeType: asset.mimeType ?? undefined,
      width: asset.width,
      height: asset.height,
      fileName: asset.fileName ?? undefined,
      fileSize: asset.fileSize ?? undefined,
    },
  };
}
