import { AppState, Platform } from 'react-native';
import * as Brightness from 'expo-brightness';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

const KEEP_AWAKE_TAG = 'quota-qr-fullscreen';
type Restore = () => Promise<void>;

async function boost(visible: () => boolean): Promise<Restore | undefined> {
  if (Platform.OS === 'web') {
    try {
      const lock = await navigator.wakeLock?.request('screen');
      return lock && (() => lock.release());
    } catch {
      return undefined;
    }
  }

  let restore: Restore | undefined;
  const release = async () => {
    try {
      await restore?.();
    } finally {
      await deactivateKeepAwake(KEEP_AWAKE_TAG);
    }
  };
  try {
    await activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    // Android's restoreSystemBrightnessAsync clears the activity override.
    // Neither it nor setBrightnessAsync changes Settings.System.
    const followsSystem = Platform.OS === 'android' && await Brightness.isUsingSystemBrightnessAsync();
    const previous = followsSystem ? null : await Brightness.getBrightnessAsync();
    if (!visible()) {
      await release();
      return undefined;
    }
    restore = previous === null
      ? () => Brightness.restoreSystemBrightnessAsync()
      : () => Brightness.setBrightnessAsync(previous);
    await Brightness.setBrightnessAsync(1);
    return release;
  } catch {
    // The native setter may reject after applying the override.
    await release().catch(() => {});
    return undefined;
  }
}

export class BrightnessService {
  private static users = 0;
  private static active = false;
  private static subscription?: ReturnType<typeof AppState.addEventListener>;
  private static restore?: Restore;
  private static pending = Promise.resolve();

  // Serialize native changes so a rapid close/reopen cannot snapshot the
  // previous boost as the user's original brightness.
  private static reconcile(): Promise<void> {
    const visible = () => this.users > 0 && this.active;
    this.pending = this.pending.then(async () => {
      if (visible() && !this.restore) this.restore = await boost(visible);
      if (!visible() && this.restore) {
        const restore = this.restore;
        this.restore = undefined;
        await restore();
      }
    }).catch(() => {});
    return this.pending;
  }

  // Return cleanup synchronously, including while the native read is pending.
  static setBrightnessToMax(): Restore {
    if (++this.users === 1) {
      this.active = !AppState.currentState || AppState.currentState === 'active';
      this.subscription = AppState.addEventListener('change', state => {
        this.active = state === 'active';
        void this.reconcile();
      });
    }
    void this.reconcile();
    let closed = false;
    return () => {
      if (closed) return this.pending;
      closed = true;
      if (--this.users === 0) {
        this.subscription?.remove();
        this.subscription = undefined;
      }
      return this.reconcile();
    };
  }
}
