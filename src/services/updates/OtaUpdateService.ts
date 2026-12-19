import { AppState, AppStateStatus, Platform } from 'react-native';
import { ENV } from '../../config/env';
import {
  flushAllPersistentStorage,
  getPersistentItemSync,
  setPersistentItemSync,
} from '../storage/persistentStorage';

const OTA_METADATA_KEY = 'quota_ota_runtime_meta_v1';
const MIN_CHECK_INTERVAL_MS = 5 * 60 * 1000; // Check at most every 5 minutes on foreground

export interface OtaRuntimeMetadata {
  appVersion: string;
  runtimeVersion: string;
  updateId: string | null;
  channel: string | null;
  isEmbeddedLaunch: boolean;
  adaptedAt: string;
  pendingUpdateFetched?: boolean;
}

interface ExpoUpdatesLike {
  isEnabled?: boolean;
  isEmbeddedLaunch?: boolean;
  updateId?: string | null;
  channel?: string | null;
  runtimeVersion?: string | null;
  checkForUpdateAsync?: () => Promise<{ isAvailable: boolean }>;
  fetchUpdateAsync?: () => Promise<{ isNew: boolean }>;
  reloadAsync?: () => Promise<void>;
}

function getSafeExpoUpdatesModule(): ExpoUpdatesLike | null {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    // Check optional native module presence first so older APK binaries without
    // ExpoUpdates compiled in never throw on require('expo-updates').
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const core = require('expo-modules-core');
    if (typeof core?.requireOptionalNativeModule === 'function') {
      const nativeMod = core.requireOptionalNativeModule('ExpoUpdates');
      if (!nativeMod) {
        return null;
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const updatesMod = require('expo-updates') as ExpoUpdatesLike;
    return updatesMod && updatesMod.isEnabled ? updatesMod : null;
  } catch {
    return null;
  }
}

export class OtaUpdateService {
  private static lastCheckMs = 0;
  private static isChecking = false;
  private static appStateSubscription: { remove: () => void } | null = null;
  private static onVersionAdaptedCallbacks: Array<(meta: OtaRuntimeMetadata) => void> = [];

  /**
   * Registers a callback invoked whenever the app boots into a newly merged OTA update
   * or upgraded APK version so stores can adapt state non-destructively.
   */
  public static onVersionAdapted(cb: (meta: OtaRuntimeMetadata) => void): () => void {
    this.onVersionAdaptedCallbacks.push(cb);
    return () => {
      this.onVersionAdaptedCallbacks = this.onVersionAdaptedCallbacks.filter((x) => x !== cb);
    };
  }

  /**
   * Initializes OTA version tracking, adapts persisted state seamlessly if an OTA update
   * or APK upgrade just landed, and starts silent background update checks.
   */
  public static initialize(): () => void {
    this.reconcileCurrentRuntimeVersion();

    if (!this.appStateSubscription && Platform.OS !== 'web') {
      this.appStateSubscription = AppState.addEventListener(
        'change',
        (nextState: AppStateStatus) => {
          if (nextState === 'background') {
            // Flush all session & bill state safely whenever app backgrounds
            flushAllPersistentStorage();
          }
        }
      );
    }

    return () => {
      if (this.appStateSubscription) {
        this.appStateSubscription.remove();
        this.appStateSubscription = null;
      }
    };
  }

  /**
   * Detects whether the running JS bundle (OTA updateId or appVersion) changed since
   * the previous launch — e.g. after a git merge shipped via EAS Update or Cloudflare deploy —
   * and triggers registered version-adaptation hooks without touching user credentials.
   */
  public static reconcileCurrentRuntimeVersion(): {
    didUpgradeOrMergeUpdate: boolean;
    metadata: OtaRuntimeMetadata;
  } {
    const updates = getSafeExpoUpdatesModule();
    const currentMeta: OtaRuntimeMetadata = {
      appVersion: ENV.APP_VERSION || '1.0.0',
      runtimeVersion: updates?.runtimeVersion || ENV.APP_VERSION || '1.0.0',
      updateId: updates?.updateId ?? null,
      channel: updates?.channel ?? (Platform.OS === 'web' ? 'web' : 'embedded'),
      isEmbeddedLaunch: updates?.isEmbeddedLaunch ?? true,
      adaptedAt: new Date().toISOString(),
      pendingUpdateFetched: false,
    };

    let previousMeta: OtaRuntimeMetadata | null = null;
    try {
      const rawPrev = getPersistentItemSync(OTA_METADATA_KEY);
      if (rawPrev) {
        previousMeta = JSON.parse(rawPrev) as OtaRuntimeMetadata;
      }
    } catch {
      previousMeta = null;
    }

    const didUpgradeOrMergeUpdate = Boolean(
      !previousMeta ||
        previousMeta.appVersion !== currentMeta.appVersion ||
        previousMeta.runtimeVersion !== currentMeta.runtimeVersion ||
        previousMeta.updateId !== currentMeta.updateId
    );

    setPersistentItemSync(OTA_METADATA_KEY, JSON.stringify(currentMeta));

    if (didUpgradeOrMergeUpdate) {
      for (const cb of this.onVersionAdaptedCallbacks) {
        try {
          cb(currentMeta);
        } catch {}
      }
    }

    return { didUpgradeOrMergeUpdate, metadata: currentMeta };
  }

  /**
   * Silently checks Expo Update servers for a newly merged JS bundle and downloads it
   * to disk cache in the background without interrupting active user workflows.
   * When `reloadImmediatelyIfFetched` is true, flushes persistent storage first and reloads.
   */
  public static async checkAndStageUpdateSilently(
    reloadImmediatelyIfFetched = false
  ): Promise<{ updateStaged: boolean }> {
    const isDevRuntime = Boolean((globalThis as any).__DEV__);
    if (Platform.OS === 'web' || isDevRuntime) {
      return { updateStaged: false };
    }

    const now = Date.now();
    if (this.isChecking || (!reloadImmediatelyIfFetched && now - this.lastCheckMs < MIN_CHECK_INTERVAL_MS)) {
      return { updateStaged: false };
    }

    const updates = getSafeExpoUpdatesModule();
    if (!updates?.checkForUpdateAsync || !updates?.fetchUpdateAsync) {
      return { updateStaged: false };
    }

    this.isChecking = true;
    this.lastCheckMs = now;

    try {
      const checkResult = await updates.checkForUpdateAsync();
      if (!checkResult?.isAvailable) {
        return { updateStaged: false };
      }

      const fetchResult = await updates.fetchUpdateAsync();
      if (fetchResult?.isNew) {
        // Persist a marker and flush all stores so next launch / reload has 100% intact state
        try {
          const raw = getPersistentItemSync(OTA_METADATA_KEY);
          const parsed: OtaRuntimeMetadata = raw
            ? JSON.parse(raw)
            : {
                appVersion: ENV.APP_VERSION || '1.0.0',
                runtimeVersion: updates.runtimeVersion || '1.0.0',
                updateId: updates.updateId ?? null,
                channel: updates.channel ?? null,
                isEmbeddedLaunch: updates.isEmbeddedLaunch ?? true,
                adaptedAt: new Date().toISOString(),
              };
          parsed.pendingUpdateFetched = true;
          setPersistentItemSync(OTA_METADATA_KEY, JSON.stringify(parsed));
        } catch {}

        flushAllPersistentStorage();

        if (reloadImmediatelyIfFetched && typeof updates.reloadAsync === 'function') {
          await updates.reloadAsync();
        }
        return { updateStaged: true };
      }
    } catch {
      // Never surface transient offline/update network errors to the user
    } finally {
      this.isChecking = false;
    }

    return { updateStaged: false };
  }

  public static getRuntimeMetadata(): OtaRuntimeMetadata | null {
    try {
      const raw = getPersistentItemSync(OTA_METADATA_KEY);
      return raw ? (JSON.parse(raw) as OtaRuntimeMetadata) : null;
    } catch {
      return null;
    }
  }

  public static getDebugDiagnostics(): {
    isEnabled: boolean;
    channel: string;
    runtimeVersion: string;
    updateId: string;
    isEmbeddedLaunch: boolean;
    appVersion: string;
    nativeBuildVersion: string;
  } {
    const updates = getSafeExpoUpdatesModule();
    let appVersion = ENV.APP_VERSION || '1.1.0';
    let nativeBuildVersion = '3';
    if (Platform.OS !== 'web') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const appMod = require('expo-application') as {
          nativeApplicationVersion?: string | null;
          nativeBuildVersion?: string | null;
        };
        if (appMod?.nativeApplicationVersion) appVersion = appMod.nativeApplicationVersion;
        if (appMod?.nativeBuildVersion) nativeBuildVersion = appMod.nativeBuildVersion;
      } catch {}
    }
    const isDevRuntime = Boolean((globalThis as any).__DEV__);
    if (Platform.OS !== 'web' && !isDevRuntime) {
      if (!updates?.isEnabled) {
        console.warn('[OTA] Expo Updates is disabled or missing native module in this build.');
      } else if (!updates?.channel) {
        console.warn(
          '[OTA] Missing expo-channel-name header in build metadata; OTA updates will not match a channel.'
        );
      }
    }

    return {
      isEnabled: Boolean(updates?.isEnabled),
      channel: updates?.channel || (Platform.OS === 'web' ? 'web' : 'missing'),
      runtimeVersion: updates?.runtimeVersion || ENV.APP_VERSION || '1.1.0',
      updateId: updates?.updateId || 'embedded',
      isEmbeddedLaunch: updates?.isEmbeddedLaunch ?? true,
      appVersion,
      nativeBuildVersion,
    };
  }
}
