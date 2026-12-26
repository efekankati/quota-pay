import { getSupabaseClient } from '../supabase/supabaseClient';
import { AuthService } from '../auth/AuthService';
import { BillSyncService, isBillOwnedByUser } from './BillSyncService';
import { PayoutSyncService } from './PayoutSyncService';

const REAUTH_SYNC_ERROR_MESSAGE = 'Session expired — please sign in again to sync';

export interface SyncedPreferencesPayload {
  themePalette?: string;
  preference?: 'system' | 'light' | 'dark';
  christmasThemeEnabled?: boolean;
  language?: string;
  paymentRemindersEnabled?: boolean;
  updatedAt?: string;
}

export interface SyncedNotificationPayload {
  readIds: string[];
  updatedAt?: string;
}

export interface AccountSyncDiagnostics {
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  pendingOutboxCount: number;
  isSyncing: boolean;
}

type DiagnosticsListener = (diag: AccountSyncDiagnostics) => void;

class AccountSyncServiceImpl {
  private isSyncing = false;
  private lastFullSyncAtMs = 0;
  private inFlightSyncPromise: Promise<void> | null = null;
  private prefWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private notifWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private accountStateChannel: any = null;
  private payoutDetailsChannel: any = null;
  private activeRealtimeUserId: string | null = null;
  private listeners: Set<DiagnosticsListener> = new Set();
  private lastAppliedPrefTs = 0;
  private lastAppliedNotifTs = 0;
  private userAccountStateAvailable: boolean | null = null;
  private lastAuthSyncError: string | null = null;
  private lastProfileSyncError: string | null = null;
  private syncEpoch = 0;

  /**
   * Atomically tears down timers, Realtime channels, and in-flight sync state
   * before signing out or switching accounts so delayed events cannot leak across users.
   */
  public teardown(): void {
    this.syncEpoch += 1;
    if (this.prefWriteTimer) {
      clearTimeout(this.prefWriteTimer);
      this.prefWriteTimer = null;
    }
    if (this.notifWriteTimer) {
      clearTimeout(this.notifWriteTimer);
      this.notifWriteTimer = null;
    }
    this.isSyncing = false;
    this.inFlightSyncPromise = null;
    this.lastFullSyncAtMs = 0;
    this.lastAppliedPrefTs = 0;
    this.lastAppliedNotifTs = 0;
    this.lastAuthSyncError = null;
    this.lastProfileSyncError = null;

    const supabase = getSupabaseClient();
    if (this.accountStateChannel) {
      const ch = this.accountStateChannel;
      this.accountStateChannel = null;
      if (supabase) {
        try {
          supabase.removeChannel(ch);
        } catch {}
      }
    }
    if (this.payoutDetailsChannel) {
      const ch = this.payoutDetailsChannel;
      this.payoutDetailsChannel = null;
      if (supabase) {
        try {
          supabase.removeChannel(ch);
        } catch {}
      }
    }
    this.activeRealtimeUserId = null;

    PayoutSyncService.resetAvailability();
    BillSyncService.resetSyncState();
    BillSyncService.teardownChannels();
    this.notifyDiagnostics();
  }

  public getDiagnostics(): AccountSyncDiagnostics {
    let pendingOutboxCount = 0;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useBillStore } = require('../../store/useBillStore');
      const s = useBillStore.getState();
      pendingOutboxCount =
        (s.pendingUpsertIds?.length || 0) + (s.pendingDeleteIds?.length || 0);
    } catch {}

    const rawBillError = BillSyncService.getLastSyncError();
    const resolvedError =
      this.lastAuthSyncError ||
      this.lastProfileSyncError ||
      (rawBillError === 'Missing Supabase session' ? REAUTH_SYNC_ERROR_MESSAGE : rawBillError);

    return {
      lastSyncedAt: BillSyncService.getLastSyncedAt(),
      lastSyncError: resolvedError,
      pendingOutboxCount,
      isSyncing: this.isSyncing,
    };
  }

  public subscribeToDiagnostics(listener: DiagnosticsListener): () => void {
    this.listeners.add(listener);
    const unsubBillStatus = BillSyncService.subscribeToSyncStatus(() => {
      this.notifyDiagnostics();
    });
    return () => {
      this.listeners.delete(listener);
      unsubBillStatus();
    };
  }

  private notifyDiagnostics(): void {
    const snapshot = this.getDiagnostics();
    this.listeners.forEach((cb) => {
      try {
        cb(snapshot);
      } catch {}
    });
  }

  private isMissingTableError(error: any): boolean {
    const msg = String(error?.message || '');
    return (
      error?.code === 'PGRST205' ||
      error?.code === 'PGRST116' ||
      error?.code === '42P01' ||
      msg.includes('user_account_state') ||
      msg.includes('404')
    );
  }

  /**
   * Unified bidirectional sync across Profile/Payouts, Bills/Outbox/Tombstones,
   * Groups, Notifications, and Preferences.
   */
  public async syncAllFromCloud(options?: { force?: boolean }): Promise<void> {
    const now = Date.now();
    if (!options?.force && now - this.lastFullSyncAtMs < 1500 && this.inFlightSyncPromise) {
      return this.inFlightSyncPromise;
    }
    if (this.inFlightSyncPromise) {
      return this.inFlightSyncPromise;
    }

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useAuthStore } = require('../../store/useAuthStore');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useBillStore } = require('../../store/useBillStore');

    const authState = useAuthStore.getState();
    if (!authState.isAuthenticated || !authState.user?.id) {
      return;
    }

    const userId = authState.user.id;
    const myEpoch = this.syncEpoch;
    this.isSyncing = true;
    this.notifyDiagnostics();

    const run = (async () => {
      try {
        this.lastFullSyncAtMs = Date.now();
        if (options?.force) {
          PayoutSyncService.resetAvailability();
        }

        // Ensure a valid/refreshed Supabase session before fanning out to cloud sync calls
        const ensured = await AuthService.ensureActiveSupabaseSession(userId, authState.session);
        if (this.syncEpoch !== myEpoch) return;

        if (
          ensured.status === 'expired' ||
          ensured.status === 'missing' ||
          ensured.status === 'mismatch'
        ) {
          this.lastAuthSyncError =
            ensured.status === 'mismatch'
              ? 'Account session changed — please sign in again'
              : REAUTH_SYNC_ERROR_MESSAGE;
          if (useAuthStore.getState().user?.id === userId) {
            useAuthStore.setState({ needsReauth: true });
          }
          return;
        }

        if (ensured.status === 'offline' && ensured.error) {
          this.lastAuthSyncError = ensured.error;
          return;
        }

        this.lastAuthSyncError = null;
        if (
          ensured.session &&
          (ensured.status === 'restored' || ensured.status === 'refreshed') &&
          useAuthStore.getState().user?.id === userId
        ) {
          const currentAuth = useAuthStore.getState();
          if (currentAuth.session) {
            useAuthStore.setState({
              needsReauth: false,
              session: {
                ...currentAuth.session,
                token: ensured.session.access_token,
                refreshToken: ensured.session.refresh_token,
                supabaseExpiresAt:
                  typeof ensured.session.expires_at === 'number'
                    ? ensured.session.expires_at * 1000
                    : currentAuth.session.supabaseExpiresAt,
              },
            });
          }
        } else if (useAuthStore.getState().needsReauth && ensured.status === 'valid') {
          useAuthStore.setState({ needsReauth: false });
        }

        const [profileOk] = await Promise.all([
          useAuthStore.getState().refreshProfileFromCloud(),
          useBillStore.getState().syncFromCloud(),
          this.pullAccountStateFromCloud(userId),
        ]);
        if (this.syncEpoch === myEpoch) {
          this.lastProfileSyncError = !profileOk ? PayoutSyncService.getLastSyncError() : null;
        }
      } catch (err) {
        console.warn('[AccountSync] syncAllFromCloud failed:', err);
      } finally {
        if (this.syncEpoch === myEpoch) {
          this.isSyncing = false;
          this.inFlightSyncPromise = null;
          this.notifyDiagnostics();
        }
      }
    })();

    this.inFlightSyncPromise = run;
    return run;
  }

  /**
   * Refreshes ONLY bills from Supabase without touching auth/profile/avatar state.
   * Used by pull-to-refresh on live feed screens (HomeScreen, QuotasScreen).
   */
  public async syncBillsOnlyFromCloud(options?: { force?: boolean }): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useAuthStore } = require('../../store/useAuthStore');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useBillStore } = require('../../store/useBillStore');

    const authState = useAuthStore.getState();
    const userId = authState.user?.id;
    if (!authState.isAuthenticated || !userId) {
      return;
    }

    const myEpoch = this.syncEpoch;
    this.isSyncing = true;
    this.notifyDiagnostics();

    try {
      const ensured = await AuthService.ensureActiveSupabaseSession(userId, authState.session);
      if (this.syncEpoch !== myEpoch) return;
      if (
        ensured.status === 'expired' ||
        ensured.status === 'missing' ||
        ensured.status === 'mismatch'
      ) {
        return;
      }
      if (options?.force || ensured.status === 'valid' || ensured.status === 'restored' || ensured.status === 'refreshed') {
        await useBillStore.getState().syncFromCloud();
      }
    } catch (err) {
      console.warn('[AccountSync] syncBillsOnlyFromCloud failed:', err);
    } finally {
      if (this.syncEpoch === myEpoch) {
        this.isSyncing = false;
        this.notifyDiagnostics();
      }
    }
  }

  /**
   * Pulls `notification_state` and `preferences` from `public.user_account_state`
   * and applies them cleanly if newer than local edits.
   */
  public async pullAccountStateFromCloud(userId: string): Promise<void> {
    if (!userId || this.userAccountStateAvailable === false) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const myEpoch = this.syncEpoch;
    try {
      const ensured = await AuthService.ensureActiveSupabaseSession(userId);
      if (this.syncEpoch !== myEpoch) return;
      if (!ensured.session?.user?.id || ensured.session.user.id !== userId) {
        return;
      }

      const { data, error } = await supabase
        .from('user_account_state')
        .select('notification_state, preferences, updated_at')
        .eq('user_id', userId)
        .limit(1);

      if (this.syncEpoch !== myEpoch) return;

      if (error) {
        if (this.isMissingTableError(error)) {
          this.userAccountStateAvailable = false;
        } else {
          console.warn('[AccountSync] pullAccountStateFromCloud error:', error.message);
        }
        return;
      }

      this.userAccountStateAvailable = true;
      const row = data && data.length > 0 ? data[0] : null;
      if (!row) return;

      this.applyCloudNotificationState(row.notification_state);
      this.applyCloudPreferences(row.preferences);
    } catch (err) {
      console.warn('[AccountSync] pullAccountStateFromCloud exception:', err);
    }
  }

  private applyCloudNotificationState(rawNotif: unknown): void {
    if (!rawNotif || typeof rawNotif !== 'object') return;
    const notif = rawNotif as SyncedNotificationPayload;
    if (!Array.isArray(notif.readIds)) return;

    const cloudTs = notif.updatedAt ? Date.parse(notif.updatedAt) : 0;
    if (cloudTs && cloudTs < this.lastAppliedNotifTs) return;
    if (cloudTs) this.lastAppliedNotifTs = cloudTs;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useNotificationStore } = require('../../store/useNotificationStore');
      useNotificationStore.getState().applyRemoteReadIds(notif.readIds);
    } catch {}
  }

  private applyCloudPreferences(rawPrefs: unknown): void {
    if (!rawPrefs || typeof rawPrefs !== 'object') return;
    const prefs = rawPrefs as SyncedPreferencesPayload;
    const cloudTs = prefs.updatedAt ? Date.parse(prefs.updatedAt) : 0;
    if (cloudTs && cloudTs <= this.lastAppliedPrefTs) return;
    if (cloudTs) this.lastAppliedPrefTs = cloudTs;

    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useThemeStore } = require('../../store/useThemeStore');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useLanguageStore } = require('../../store/useLanguageStore');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useSettingsStore } = require('../../store/useSettingsStore');

      const themeStore = useThemeStore.getState();
      if (prefs.preference && themeStore.preference !== prefs.preference) {
        themeStore.setPreference(prefs.preference, { skipCloudSync: true });
      }
      if (
        typeof prefs.christmasThemeEnabled === 'boolean' &&
        themeStore.christmasThemeEnabled !== prefs.christmasThemeEnabled
      ) {
        themeStore.setChristmasTheme(prefs.christmasThemeEnabled, { skipCloudSync: true });
      }
      if (prefs.themePalette && themeStore.themePalette !== prefs.themePalette) {
        themeStore.setThemePalette(prefs.themePalette as any, { skipCloudSync: true });
      }

      const langStore = useLanguageStore.getState();
      if (prefs.language && langStore.language !== prefs.language) {
        langStore.setLanguage(prefs.language as any, { skipCloudSync: true });
      }

      const settingsStore = useSettingsStore.getState();
      if (
        typeof prefs.paymentRemindersEnabled === 'boolean' &&
        settingsStore.paymentRemindersEnabled !== prefs.paymentRemindersEnabled
      ) {
        settingsStore.setPaymentRemindersEnabled(prefs.paymentRemindersEnabled, {
          skipCloudSync: true,
        });
      }
    } catch (err) {
      console.warn('[AccountSync] applyCloudPreferences error:', err);
    }
  }

  /**
   * Debounced write of notification read state for the signed-in user.
   */
  public scheduleNotificationPush(userId: string | null, readIds: string[]): void {
    if (!userId || this.userAccountStateAvailable === false) return;
    if (this.notifWriteTimer) clearTimeout(this.notifWriteTimer);

    this.notifWriteTimer = setTimeout(() => {
      void this.pushAccountStateField(userId, {
        notification_state: {
          readIds,
          updatedAt: new Date().toISOString(),
        },
      });
    }, 350);
  }

  /**
   * Debounced write of user preferences when signed in (unauthenticated sessions stay local).
   */
  public schedulePreferencesPush(): void {
    if (this.userAccountStateAvailable === false) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { useAuthStore } = require('../../store/useAuthStore');
      const auth = useAuthStore.getState();
      if (!auth.isAuthenticated || !auth.user?.id) return;

      const userId = auth.user.id;
      if (this.prefWriteTimer) clearTimeout(this.prefWriteTimer);

      this.prefWriteTimer = setTimeout(() => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { useThemeStore } = require('../../store/useThemeStore');
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { useLanguageStore } = require('../../store/useLanguageStore');
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { useSettingsStore } = require('../../store/useSettingsStore');

        const t = useThemeStore.getState();
        const l = useLanguageStore.getState();
        const s = useSettingsStore.getState();
        const nowIso = new Date().toISOString();
        this.lastAppliedPrefTs = Date.parse(nowIso);

        void this.pushAccountStateField(userId, {
          preferences: {
            themePalette: t.themePalette,
            preference: t.preference,
            christmasThemeEnabled: t.christmasThemeEnabled,
            language: l.language,
            paymentRemindersEnabled: s.paymentRemindersEnabled,
            updatedAt: nowIso,
          },
        });
      }, 450);
    } catch {}
  }

  private async pushAccountStateField(
    userId: string,
    fields: Record<string, any>
  ): Promise<void> {
    const supabase = getSupabaseClient();
    if (!supabase || !userId || this.userAccountStateAvailable === false) return;

    try {
      const ensured = await AuthService.ensureActiveSupabaseSession(userId);
      if (!ensured.session?.user?.id || ensured.session.user.id !== userId) {
        return;
      }

      const { data, error } = await supabase
        .from('user_account_state')
        .upsert(
          {
            user_id: userId,
            ...fields,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' }
        )
        .select('user_id');

      if (error) {
        if (this.isMissingTableError(error)) {
          this.userAccountStateAvailable = false;
        } else {
          console.warn('[AccountSync] pushAccountStateField error:', error.message);
        }
        return;
      }

      this.userAccountStateAvailable = true;
      if (!data || data.length === 0) {
        console.warn('[AccountSync] RLS blocked mutation on user_account_state for user:', userId);
      }
    } catch (err) {
      console.warn('[AccountSync] pushAccountStateField exception:', err);
    }
  }

  /**
   * Subscribes to Realtime updates for the authenticated user's bills, deletions,
   * notification state, and preferences; cleans up cleanly on logout/unmount.
   */
  public subscribeToAccountRealtime(userId: string, userEmail?: string): () => void {
    const supabase = getSupabaseClient();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useBillStore } = require('../../store/useBillStore');

    const unsubBills = BillSyncService.subscribeToBillUpdates((cloudBill) => {
      if (useBillStore.getState().ownerUserId !== userId) return;
      if ((cloudBill as any)?.deletedAt) {
        useBillStore.getState().upsertBill(cloudBill);
        return;
      }
      if (isBillOwnedByUser(cloudBill, userId, userEmail) ||
          useBillStore.getState().bills.some((b: { id: string }) => b.id === cloudBill.id)) {
        useBillStore.getState().upsertBill(cloudBill);
      }
    });

    if (supabase && this.activeRealtimeUserId !== userId) {
      if (this.accountStateChannel) {
        supabase.removeChannel(this.accountStateChannel);
        this.accountStateChannel = null;
      }
      if (this.payoutDetailsChannel) {
        supabase.removeChannel(this.payoutDetailsChannel);
        this.payoutDetailsChannel = null;
      }
      this.activeRealtimeUserId = userId;
      this.accountStateChannel = supabase
        .channel(`account_state_${userId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'user_account_state',
            filter: `user_id=eq.${userId}`,
          },
          (payload: any) => {
            const row = payload?.new;
            if (!row) return;
            this.applyCloudNotificationState(row.notification_state);
            this.applyCloudPreferences(row.preferences);
          }
        )
        .subscribe();

      this.payoutDetailsChannel = supabase
        .channel(`payout_details_${userId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'user_payout_details',
            filter: `user_id=eq.${userId}`,
          },
          (payload: any) => {
            const row = payload?.new;
            const normalized = PayoutSyncService.normalizeRow(row);
            if (!normalized) return;
            try {
              // eslint-disable-next-line @typescript-eslint/no-var-requires
              const { useAuthStore } = require('../../store/useAuthStore');
              if (useAuthStore.getState().user?.id === userId) {
                useAuthStore.getState().applyRemotePayoutDetails(normalized);
              }
            } catch {}
          }
        )
        .subscribe();
    }

    return () => {
      unsubBills();
      if (supabase && this.accountStateChannel) {
        supabase.removeChannel(this.accountStateChannel);
        this.accountStateChannel = null;
      }
      if (supabase && this.payoutDetailsChannel) {
        supabase.removeChannel(this.payoutDetailsChannel);
        this.payoutDetailsChannel = null;
      }
      this.activeRealtimeUserId = null;
    };
  }
}

export const AccountSyncService = new AccountSyncServiceImpl();
