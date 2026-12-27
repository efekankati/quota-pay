import { Platform } from 'react-native';
import type { StateStorage } from 'zustand/middleware';

const STORE_DIR_NAME = 'quota_session_store';
const BYPASS_FLAG_FILENAME = 'quota_bypass_auth.flag';
const COOKIE_MIRROR_KEYS = new Set([
  'quota_auth_v3_storage',
  'quota_session_v3_cookie',
]);
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;
const MAX_SAFE_COOKIE_BYTES = 3500;

const memoryCache = new Map<string, string>();
let activeStorageUserId: string | null = null;
let testDiskDirOverride: string | null = null;
let injectedNodeFs: NodeFsLike | null = null;
let injectedNodePath: NodePathLike | null = null;

interface NativeFileLike {
  exists: boolean;
  uri: string;
  textSync(): string;
  writeSync(content: string): void;
  delete(): void;
  copySync(dest: NativeFileLike): void;
}

interface NativeDirLike {
  exists: boolean;
  uri: string;
  create(options?: { intermediates?: boolean; idempotent?: boolean }): void;
}

interface ExpoFsBindings {
  File: new (...uris: any[]) => NativeFileLike;
  Directory: new (...uris: any[]) => NativeDirLike;
  Paths: { document: NativeDirLike; cache: NativeDirLike };
}

let cachedExpoFs: ExpoFsBindings | null | undefined;

function getExpoFs(): ExpoFsBindings | null {
  if (cachedExpoFs !== undefined) {
    return cachedExpoFs;
  }
  if (Platform.OS === 'web') {
    cachedExpoFs = null;
    return null;
  }
  try {
    // Useexpo-file-system JSI synchronous APIs when running inside Android/iOS native binary
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fsMod = require('expo-file-system');
    if (fsMod && fsMod.File && fsMod.Directory && fsMod.Paths?.document) {
      cachedExpoFs = {
        File: fsMod.File,
        Directory: fsMod.Directory,
        Paths: fsMod.Paths,
      };
      return cachedExpoFs;
    }
  } catch {
    // Fallback to memory/node adapter when outside Expo native runtime
  }
  cachedExpoFs = null;
  return null;
}

function sanitizeKey(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function isProbablyValidValue(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string' || raw.length === 0) {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

function ensureNativeStoreDir(expoFs: ExpoFsBindings): NativeDirLike | null {
  try {
    const dir = new expoFs.Directory(expoFs.Paths.document, STORE_DIR_NAME);
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
    return dir;
  } catch {
    return null;
  }
}

/**
 * Node-only disk directory override used by automated persistence & OTA tests
 * to verify real filesystem crash recovery and cold-start hydration outside Android.
 */
export function configureNodeTestStorageDir(
  dirPath: string | null,
  fsImpl?: NodeFsLike | null,
  pathImpl?: NodePathLike | null
): void {
  testDiskDirOverride = dirPath;
  injectedNodeFs = fsImpl ?? null;
  injectedNodePath = pathImpl ?? null;
  memoryCache.clear();
}

export function clearMemoryStorageCacheForTests(): void {
  memoryCache.clear();
}

interface NodeFsLike {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, data: string, enc: string): void;
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  unlinkSync(p: string): void;
}

interface NodePathLike {
  join(...parts: string[]): string;
}

function getNodeFs(): NodeFsLike | null {
  return testDiskDirOverride ? injectedNodeFs : null;
}

function getNodePath(): NodePathLike | null {
  return testDiskDirOverride ? injectedNodePath : null;
}

function compactPayloadForCookie(rawValue: string): string {
  const encoded = encodeURIComponent(rawValue);
  if (encoded.length <= MAX_SAFE_COOKIE_BYTES) {
    return encoded;
  }
  try {
    const parsed = JSON.parse(rawValue);
    const clone = JSON.parse(JSON.stringify(parsed));
    if (clone?.state?.user?.avatarUrl?.startsWith?.('data:')) {
      delete clone.state.user.avatarUrl;
    }
    if (clone?.user?.avatarUrl?.startsWith?.('data:')) {
      delete clone.user.avatarUrl;
    }
    // Strip duplicated nested user profile inside persisted Zustand session so
    // real Supabase JWT access/refresh tokens stay under the 4KB cookie limit.
    if (clone?.state?.user && clone?.state?.session?.user) {
      delete clone.state.session.user;
    }
    let stripped = encodeURIComponent(JSON.stringify(clone));
    if (stripped.length <= MAX_SAFE_COOKIE_BYTES) {
      return stripped;
    }
    if (clone?.state?.user?.avatarUrl) {
      delete clone.state.user.avatarUrl;
    }
    if (clone?.user?.avatarUrl) {
      delete clone.user.avatarUrl;
    }
    stripped = encodeURIComponent(JSON.stringify(clone));
    return stripped.length <= MAX_SAFE_COOKIE_BYTES ? stripped : '';
  } catch {
    return '';
  }
}

function readWebCookie(name: string): string | null {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
    return null;
  }
  const cookieKey = `${sanitizeKey(name)}=`;
  const parts = document.cookie.split(';');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (part.startsWith(cookieKey)) {
      try {
        const decoded = decodeURIComponent(part.slice(cookieKey.length));
        if (isProbablyValidValue(decoded)) {
          return decoded;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function writeWebCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  const encoded = compactPayloadForCookie(value);
  if (!encoded) return;
  const isHttps =
    typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const secureAttr = isHttps ? '; Secure' : '';
  document.cookie = `${sanitizeKey(name)}=${encoded}; Max-Age=${ONE_YEAR_SECONDS}; Path=/; SameSite=Lax${secureAttr}`;
}

function deleteWebCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${sanitizeKey(name)}=; Max-Age=0; Path=/; SameSite=Lax`;
}

/**
 * Read the actual primary copy for write verification and read-modify-write.
 * A missing key is distinct from an unavailable backend. Never acknowledge a
 * write using the optimistic memory cache or a previous backup.
 */
export function readPersistentPrimarySync(name: string): string | null {
  const filename = sanitizeKey(name) + '.json';
  if (testDiskDirOverride && injectedNodeFs && injectedNodePath) {
    const file = injectedNodePath.join(testDiskDirOverride, filename);
    return injectedNodeFs.existsSync(file) ? injectedNodeFs.readFileSync(file, 'utf-8') : null;
  }
  if (Platform.OS === 'web' || (typeof window !== 'undefined' && window.localStorage)) {
    return window.localStorage.getItem(name);
  }
  const fs = getExpoFs();
  const dir = fs && ensureNativeStoreDir(fs);
  if (!fs || !dir) throw new Error('Persistent storage unavailable');
  const file = new fs.File(dir, filename);
  return file.exists ? file.textSync() : null;
}

// Only use shadow recovery when loading, never as proof of a new write.
// An unreadable primary without a usable backup must block mutations.
export function readRecoverableItemSync(name: string): string | null {
  const primary = readPersistentPrimarySync(name);
  if (isProbablyValidValue(primary)) return primary;
  memoryCache.delete(name);
  const recovered = getPersistentItemSync(name);
  if (primary !== null && recovered === null) throw new Error('Corrupt persistent item');
  return recovered;
}

/**
 * Synchronous read across Native APK (JSI FileSystem), Web (localStorage + Cookie),
 * and Node test harness. Guaranteed non-throwing.
 */
export function getPersistentItemSync(name: string): string | null {
  const isWebLocalStorage =
    !testDiskDirOverride &&
    (Platform.OS === 'web' || (typeof window !== 'undefined' && Boolean(window.localStorage)));

  // On Web, localStorage is already synchronous and may be updated by other tabs,
  // Supabase BroadcastChannel, or direct cleanup — avoid returning stale memoryCache entries.
  if (!isWebLocalStorage && memoryCache.has(name)) {
    return memoryCache.get(name) ?? null;
  }

  // 1. Node test harness disk directory (when configured in unit tests)
  if (testDiskDirOverride) {
    const nodeFs = getNodeFs();
    const nodePath = getNodePath();
    if (nodeFs && nodePath) {
      const safeKey = sanitizeKey(name);
      const primaryPath = nodePath.join(testDiskDirOverride, `${safeKey}.json`);
      const backupPath = nodePath.join(testDiskDirOverride, `${safeKey}.bak.json`);
      try {
        if (nodeFs.existsSync(primaryPath)) {
          const primaryText = nodeFs.readFileSync(primaryPath, 'utf-8');
          if (isProbablyValidValue(primaryText)) {
            memoryCache.set(name, primaryText);
            return primaryText;
          }
        }
      } catch {}
      try {
        if (nodeFs.existsSync(backupPath)) {
          const backupText = nodeFs.readFileSync(backupPath, 'utf-8');
          if (isProbablyValidValue(backupText)) {
            try {
              nodeFs.writeFileSync(primaryPath, backupText, 'utf-8');
            } catch {}
            memoryCache.set(name, backupText);
            return backupText;
          }
        }
      } catch {}
      return null;
    }
  }

  // 2. Web / iOS Standalone PWA: localStorage + 1-year sliding first-party cookie fallback
  if (Platform.OS === 'web' || (typeof window !== 'undefined' && window.localStorage)) {
    try {
      const stored = window.localStorage?.getItem(name);
      if (isProbablyValidValue(stored)) {
        memoryCache.set(name, stored);
        if (COOKIE_MIRROR_KEYS.has(name)) {
          writeWebCookie(name, stored);
        }
        return stored;
      }
      if (stored === null) {
        memoryCache.delete(name);
      }
    } catch {}

    if (COOKIE_MIRROR_KEYS.has(name)) {
      const cookieVal = readWebCookie(name);
      if (isProbablyValidValue(cookieVal)) {
        memoryCache.set(name, cookieVal);
        try {
          window.localStorage?.setItem(name, cookieVal);
        } catch {}
        return cookieVal;
      }
    }
    return null;
  }

  // 3. Native Android APK & iOS: JSI synchronous internal app-private Paths.document
  const expoFs = getExpoFs();
  if (expoFs) {
    const dir = ensureNativeStoreDir(expoFs);
    if (dir) {
      const safeKey = sanitizeKey(name);
      const primaryFile = new expoFs.File(dir, `${safeKey}.json`);
      const backupFile = new expoFs.File(dir, `${safeKey}.bak.json`);

      try {
        if (primaryFile.exists) {
          const text = primaryFile.textSync();
          if (isProbablyValidValue(text)) {
            memoryCache.set(name, text);
            return text;
          }
        }
      } catch {}

      // Automatic crash-safe recovery from shadow .bak file
      try {
        if (backupFile.exists) {
          const bakText = backupFile.textSync();
          if (isProbablyValidValue(bakText)) {
            try {
              primaryFile.writeSync(bakText);
            } catch {}
            memoryCache.set(name, bakText);
            return bakText;
          }
        }
      } catch {}
    }
  }

  return null;
}

/**
 * Dual-copy crash-safe write across Native APK, Web/PWA, and Node test harness.
 */
export function setPersistentItemSync(name: string, value: string, verifyPrimary = false): void {
  // A verified item must never be replayed from optimistic memory after a failed write.
  if (verifyPrimary) memoryCache.delete(name);
  else memoryCache.set(name, value);

  // 1. Node test harness disk directory
  if (testDiskDirOverride) {
    const nodeFs = getNodeFs();
    const nodePath = getNodePath();
    if (nodeFs && nodePath) {
      const safeKey = sanitizeKey(name);
      try {
        nodeFs.mkdirSync(testDiskDirOverride, { recursive: true });
        nodeFs.writeFileSync(
          nodePath.join(testDiskDirOverride, `${safeKey}.json`),
          value,
          'utf-8'
        );
        if (verifyPrimary && readPersistentPrimarySync(name) !== value) return;
        nodeFs.writeFileSync(
          nodePath.join(testDiskDirOverride, `${safeKey}.bak.json`),
          value,
          'utf-8'
        );
      } catch {}
      return;
    }
  }

  // 2. Web / PWA
  if (Platform.OS === 'web' || (typeof window !== 'undefined' && window.localStorage)) {
    try {
      window.localStorage?.setItem(name, value);
    } catch {}
    if (COOKIE_MIRROR_KEYS.has(name)) {
      writeWebCookie(name, value);
    }
    return;
  }

  // 3. Native Android APK & iOS
  const expoFs = getExpoFs();
  if (expoFs) {
    const dir = ensureNativeStoreDir(expoFs);
    if (dir) {
      const safeKey = sanitizeKey(name);
      const primaryFile = new expoFs.File(dir, `${safeKey}.json`);
      const backupFile = new expoFs.File(dir, `${safeKey}.bak.json`);
      try {
        primaryFile.writeSync(value);
        if (verifyPrimary && primaryFile.textSync() !== value) return;
      } catch (err) {
        if (verifyPrimary) return;
        console.warn(`[Storage] Failed to write primary file for ${safeKey}:`, err);
      }
      try {
        backupFile.writeSync(value);
      } catch (err) {
        console.warn(`[Storage] Failed to write backup file for ${safeKey}:`, err);
      }
    } else {
      console.warn(`[Storage] Native store directory unavailable; ${name} cached in memory only.`);
    }
  }
}

export function removePersistentItemSync(name: string): void {
  memoryCache.delete(name);

  if (testDiskDirOverride) {
    const nodeFs = getNodeFs();
    const nodePath = getNodePath();
    if (nodeFs && nodePath) {
      const safeKey = sanitizeKey(name);
      for (const suffix of ['.json', '.bak.json']) {
        try {
          const p = nodePath.join(testDiskDirOverride, `${safeKey}${suffix}`);
          if (nodeFs.existsSync(p)) nodeFs.unlinkSync(p);
        } catch {}
      }
      return;
    }
  }

  if (Platform.OS === 'web' || (typeof window !== 'undefined' && window.localStorage)) {
    try {
      window.localStorage?.removeItem(name);
    } catch {}
    if (COOKIE_MIRROR_KEYS.has(name)) {
      deleteWebCookie(name);
    }
    return;
  }

  const expoFs = getExpoFs();
  if (expoFs) {
    const dir = ensureNativeStoreDir(expoFs);
    if (dir) {
      const safeKey = sanitizeKey(name);
      const primaryFile = new expoFs.File(dir, `${safeKey}.json`);
      const backupFile = new expoFs.File(dir, `${safeKey}.bak.json`);
      try {
        if (primaryFile.exists) primaryFile.delete();
      } catch {}
      try {
        if (backupFile.exists) backupFile.delete();
      } catch {}
    }
  }
}

/**
 * Copies a picked image (e.g. selfie/gallery avatar in temporary cache) into permanent
 * internal document storage on Android/iOS so OS cache cleanup and OTA updates never lose it.
 */
export function persistAvatarUriLocally(sourceUri?: string): string | undefined {
  if (!sourceUri) return undefined;
  if (
    Platform.OS === 'web' ||
    sourceUri.startsWith('http://') ||
    sourceUri.startsWith('https://') ||
    sourceUri.startsWith('data:')
  ) {
    return sourceUri;
  }

  const expoFs = getExpoFs();
  if (!expoFs) return sourceUri;

  try {
    const dir = ensureNativeStoreDir(expoFs);
    if (!dir) return sourceUri;

    // Already inside permanent store directory
    if (sourceUri.includes(STORE_DIR_NAME)) {
      return sourceUri;
    }

    const srcFile = new expoFs.File(sourceUri);
    if (!srcFile.exists) return sourceUri;

    const extMatch = sourceUri.match(/\.(jpg|jpeg|png|webp)(\?.*)?$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const destFile = new expoFs.File(dir, `profile_avatar_current.${ext}`);
    if (destFile.exists) {
      try {
        destFile.delete();
      } catch {}
    }
    srcFile.copySync(destFile);
    return destFile.uri;
  } catch {
    return sourceUri;
  }
}

/**
 * Checks whether automated UI/E2E test auth bypass is active via:
 *  1. `?bypass_auth=1` / `?bypass_auth=true` URL query on Web
 *  2. `Paths.document/quota_bypass_auth.flag` marker file written by E2E runner on Android/iOS
 *  3. `quota_bypass_auth.flag` inside Node test harness directory
 */
export function hasRuntimeAuthBypassMarker(): boolean {
  if (testDiskDirOverride) {
    const nodeFs = getNodeFs();
    const nodePath = getNodePath();
    if (nodeFs && nodePath) {
      try {
        return nodeFs.existsSync(nodePath.join(testDiskDirOverride, BYPASS_FLAG_FILENAME));
      } catch {
        return false;
      }
    }
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.search) {
    try {
      const params = new URLSearchParams(window.location.search);
      const v = params.get('bypass_auth')?.toLowerCase();
      if (v === '1' || v === 'true') {
        return true;
      }
    } catch {}
  }

  const expoFs = getExpoFs();
  if (expoFs) {
    try {
      const flagFile = new expoFs.File(expoFs.Paths.document, BYPASS_FLAG_FILENAME);
      return Boolean(flagFile.exists);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Flushes all cached entries to disk synchronously prior to an OTA bundle reload.
 */
export function flushAllPersistentStorage(): void {
  for (const [key, value] of memoryCache.entries()) {
    setPersistentItemSync(key, value);
  }
}

/**
 * Synchronous StateStorage adapter for Zustand `persist` middleware.
 * Hydrates synchronously on cold APK launch so authenticated users never see a login screen flash.
 */
export const persistentStateStorage: StateStorage = {
  getItem: (name: string): string | null => getPersistentItemSync(name),
  setItem: (name: string, value: string): void => setPersistentItemSync(name, value),
  removeItem: (name: string): void => removePersistentItemSync(name),
};

export function setActiveStorageUserId(userId: string | null): void {
  activeStorageUserId = userId && userId.trim().length > 0 ? userId.trim() : null;
}

export function getActiveStorageUserId(): string | null {
  return activeStorageUserId;
}

export function getUserScopedStorageKey(baseKey: string, userId?: string | null): string {
  const effectiveId = userId !== undefined ? userId : activeStorageUserId;
  if (!effectiveId || !effectiveId.trim()) {
    return `${baseKey}_guest`;
  }
  return `${baseKey}_${sanitizeKey(effectiveId.trim())}`;
}

/**
 * User-isolated StateStorage adapter for Zustand `persist` middleware.
 * Never reads from or writes to another user's namespace, and refuses to
 * persist authenticated slices when no active user is signed in.
 */
export function createUserScopedStateStorage(baseKey: string): StateStorage {
  return {
    getItem: (): string | null => {
      if (!activeStorageUserId) return null;
      return getPersistentItemSync(getUserScopedStorageKey(baseKey, activeStorageUserId));
    },
    setItem: (_name: string, value: string): void => {
      if (!activeStorageUserId) return;
      setPersistentItemSync(getUserScopedStorageKey(baseKey, activeStorageUserId), value);
    },
    removeItem: (): void => {
      if (!activeStorageUserId) return;
      removePersistentItemSync(getUserScopedStorageKey(baseKey, activeStorageUserId));
    },
  };
}

/**
 * Async-compatible SupportedStorage adapter for `@supabase/supabase-js` GoTrueClient.
 * Keeps Supabase JWT & refresh_token persisted across APK restarts and OTA updates.
 */
export const supabaseAuthStorage = {
  getItem: async (key: string): Promise<string | null> => getPersistentItemSync(key),
  setItem: async (key: string, value: string): Promise<void> => {
    setPersistentItemSync(key, value);
  },
  removeItem: async (key: string): Promise<void> => {
    removePersistentItemSync(key);
  },
};
