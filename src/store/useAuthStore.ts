import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { Platform } from 'react-native';
import { BankAccount, PaymentHandles, UserProfile } from '../types/user';
import {
  AUTH_SCHEMA_VERSION,
  AuthService,
  AuthSession,
  SLIDING_SESSION_TTL_MS,
  adaptUserProfileToCurrentSchema,
  normalizePaymentHandles,
  purgeLegacyPreResetSessionsOnce,
} from '../services/auth/AuthService';
import { PayoutDetailsRecord, PayoutSyncService } from '../services/sync/PayoutSyncService';
import {
  getPersistentItemSync,
  hasRuntimeAuthBypassMarker,
  persistentStateStorage,
  setActiveStorageUserId,
} from '../services/storage/persistentStorage';
import { reconcileAvatarState } from '../utils/avatarUtils';

let logoutTask: Promise<void> | undefined;
let authSwitchEpoch = 0;
let deletionSequence = 0;
let isAuthSwitchInFlight = false;

function teardownRealtimeAndAccountSync(): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AccountSyncService } = require('../services/sync/AccountSyncService');
    AccountSyncService.teardown();
  } catch {}
}

async function prepareAtomicAccountSwitch(): Promise<number> {
  authSwitchEpoch += 1;
  const myEpoch = authSwitchEpoch;
  isAuthSwitchInFlight = true;
  teardownRealtimeAndAccountSync();
  syncUserScopedStores(null);
  try {
    await AuthService.teardownActiveSessionBeforeSwitch();
  } catch (error) {
    useAuthStore.setState({
      isAuthenticated: false, user: null, session: null, isLoading: false, isResolvingSession: false,
      error: error instanceof Error ? error.message : null,
    });
    finishAtomicAccountSwitch(myEpoch);
    throw error;
  }
  return myEpoch;
}

function finishAtomicAccountSwitch(myEpoch: number): void {
  if (myEpoch === authSwitchEpoch) {
    isAuthSwitchInFlight = false;
  }
}

function syncUserScopedStores(userId: string | null): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useBillStore } = require('./useBillStore');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useNotificationStore } = require('./useNotificationStore');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { usePaymentStore } = require('./usePaymentStore');

    if (!userId) {
      useBillStore.getState().resetStore();
      useNotificationStore.getState().resetStore();
      usePaymentStore.getState().resetStore();
      setActiveStorageUserId(null);
      return;
    }

    void useBillStore.getState().hydrateForUser(userId);
    useNotificationStore.getState().hydrateForUser(userId);
  } catch {}
}
import {
  bindSupabaseAutoRefreshLifecycle,
  getSupabaseClient,
} from '../services/supabase/supabaseClient';
import { OtaUpdateService } from '../services/updates/OtaUpdateService';
import { ENV } from '../config/env';

export const AUTH_STORAGE_KEY = 'quota_auth_v3_storage';
export const POST_LOGIN_REDIRECT_KEY = 'quota_post_login_path';

export function isWebAuthConfirmPath(pathname?: string): boolean {
  if (!pathname) return false;
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return clean === '/auth/confirm' || clean.endsWith('/auth/confirm');
}

export function hasWebOAuthCallbackParams(href?: string, pathname?: string): boolean {
  if (!href && !pathname) return false;
  const targetHref = href || '';
  const targetPath = pathname || '';
  if (isWebAuthConfirmPath(targetPath)) {
    return false;
  }
  return (
    targetPath.includes('/auth/callback') ||
    /[?#&]code=/.test(targetHref) ||
    /[?#&]access_token=/.test(targetHref) ||
    /[?#&]error_description=/.test(targetHref)
  );
}

function hasPendingSupabaseLocalStorageToken(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    const ls = window.localStorage;
    if (!ls) return false;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
        const val = ls.getItem(k);
        if (val && val.includes('access_token') && val.includes('refresh_token')) {
          return true;
        }
      }
    }
  } catch {
    // ignore storage access errors
  }
  return false;
}

export function setWebPostLoginPath(path: string): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(POST_LOGIN_REDIRECT_KEY, path);
  } catch {}
}

export function consumeWebPostLoginPath(fallbackPath = '/profile'): string {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return fallbackPath;
  try {
    const saved = window.sessionStorage?.getItem(POST_LOGIN_REDIRECT_KEY);
    if (saved) {
      window.sessionStorage?.removeItem(POST_LOGIN_REDIRECT_KEY);
      return saved;
    }
  } catch {}
  return fallbackPath;
}

// Clear any pre-v3 demo/auto-signed-in keys once so the APK's Sign-In page starts active
// until the user completes their first real registration/login.
purgeLegacyPreResetSessionsOnce();

export function isTestAuthBypassActive(): boolean {
  if (typeof __DEV__ === 'undefined' || __DEV__ !== true) return false;
  const envBypass =
    ENV.BYPASS_AUTH ||
    process.env.EXPO_PUBLIC_BYPASS_AUTH === 'true' ||
    process.env.EXPO_PUBLIC_BYPASS_AUTH === '1' ||
    process.env.EXPO_PUBLIC_DISABLE_AUTH === 'true' ||
    process.env.EXPO_PUBLIC_DISABLE_AUTH === '1';
  return Boolean(envBypass || hasRuntimeAuthBypassMarker());
}

export interface PersistedAuthSlice {
  isAuthenticated: boolean;
  user: UserProfile | null;
  session: AuthSession | null;
  schemaVersion: number;
}

export interface AuthStoreState extends PersistedAuthSlice {
  otpSent: boolean;
  phonePending: string | null;
  isLoading: boolean;
  isResolvingSession: boolean;
  /** True only when Supabase is configured and the active session is genuinely expired/missing. */
  needsReauth: boolean;
  error: string | null;

  // Actions
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ success: boolean; error?: string }>;
  signInWithEmail: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  signUpWithEmail: (
    email: string,
    pass: string,
    fullName?: string,
    phone?: string
  ) => Promise<{
    success: boolean;
    needsEmailConfirmation?: boolean;
    pendingEmail?: string;
    error?: string;
  }>;
  resendSignupConfirmation: (email: string) => Promise<{ success: boolean; error?: string }>;
  verifyEmailOtpCode: (
    email: string,
    code: string
  ) => Promise<{
    success: boolean;
    alreadyVerified?: boolean;
    user?: UserProfile;
    error?: string;
  }>;
  resetPassword: (email: string) => Promise<{ success: boolean; error?: string }>;
  sendOtp: (phone: string) => Promise<boolean>;
  verifyOtp: (code: string) => Promise<boolean>;
  signInWithApple: () => Promise<boolean>;
  signInWithGoogle: () => Promise<{
    success: boolean;
    cancelled?: boolean;
    pendingRedirect?: boolean;
    error?: string;
  }>;
  completeOAuthFromUrl: (url: string) => Promise<{ success: boolean; error?: string }>;
  verifyEmailConfirmation: (
    tokenHash: string,
    type?: string | null
  ) => Promise<{
    success: boolean;
    alreadyVerified?: boolean;
    user?: UserProfile;
    error?: string;
  }>;
  initializeAuthListener: () => () => void;
  linkOrganizerIban: (account: BankAccount, paymentHandles?: PaymentHandles) => Promise<boolean>;
  updatePayoutMethods: (
    account: BankAccount | undefined,
    paymentHandles: PaymentHandles
  ) => Promise<boolean>;
  applyRemotePayoutDetails: (details: PayoutDetailsRecord) => void;
  refreshProfileFromCloud: () => Promise<boolean>;
  refreshSessionSilently: () => Promise<void>;
  adaptToMergedVersion: () => void;
  logout: () => Promise<void>;
  switchAccount: () => Promise<void>;
  deleteAccount: () => Promise<{ success: boolean; error?: string; superseded?: boolean }>;
}

export const DEFAULT_USER: UserProfile = {
  id: 'user_me',
  fullName: 'Ilaria di Piu Bella in Mondo',
  phoneNumber: '+39 347 8899112',
  email: 'ilaria.dipiu@quota.eu',
  avatarUrl: undefined,
  locale: 'it-IT',
  currency: 'EUR',
  stripeAccountId: 'acct_1StripeOrganizerEU992',
  kycStatus: 'verified',
  isOrganizerEligible: true,
  createdAt: '2026-01-15T10:00:00.000Z',
};

function buildBypassAuthSlice(): PersistedAuthSlice {
  return {
    isAuthenticated: true,
    user: DEFAULT_USER,
    session: AuthService.createSession(DEFAULT_USER, 'email'),
    schemaVersion: AUTH_SCHEMA_VERSION,
  };
}

/**
 * Reconciles any persisted auth payload (across v3 and all future git merges / OTA updates)
 * without ever discarding a registered user's active session or custom profile fields.
 * When `isTestAuthBypassActive()` is enabled for automated/UI tests, returns an instant
 * authenticated test slice without polluting persistent user storage.
 */
export function reconcilePersistedAuthSlice(rawPersisted: unknown): PersistedAuthSlice {
  const candidate = (rawPersisted && typeof rawPersisted === 'object'
    ? rawPersisted
    : {}) as Record<string, any>;

  const rawUser =
    candidate.user && typeof candidate.user === 'object'
      ? candidate.user
      : candidate.session?.user && typeof candidate.session.user === 'object'
        ? candidate.session.user
        : null;

  if (!rawUser) {
    if (isTestAuthBypassActive()) {
      return buildBypassAuthSlice();
    }

    if (candidate.isAuthenticated === false) {
      return {
        isAuthenticated: false,
        user: null,
        session: null,
        schemaVersion: AUTH_SCHEMA_VERSION,
      };
    }

    const cookieBackup = AuthService.readPersistedSessionBackup();
    if (cookieBackup?.user) {
      return {
        isAuthenticated: true,
        user: cookieBackup.user,
        session: cookieBackup,
        schemaVersion: AUTH_SCHEMA_VERSION,
      };
    }

    return {
      isAuthenticated: false,
      user: null,
      session: null,
      schemaVersion: AUTH_SCHEMA_VERSION,
    };
  }

  const adaptedUser = adaptUserProfileToCurrentSchema(rawUser);
  const now = Date.now();
  const rawSession =
    candidate.session && typeof candidate.session === 'object' ? candidate.session : null;

  const adaptedSession: AuthSession = {
    ...(rawSession || {}),
    token: rawSession?.token || `jwt_quota_${adaptedUser.id}_${now}`,
    refreshToken: rawSession?.refreshToken || `rt_quota_${adaptedUser.id}_${now}`,
    expiresAt: now + SLIDING_SESSION_TTL_MS,
    ...(typeof rawSession?.supabaseExpiresAt === 'number'
      ? { supabaseExpiresAt: rawSession.supabaseExpiresAt }
      : {}),
    lastRenewedAt: new Date(now).toISOString(),
    appVersion: ENV.APP_VERSION,
    schemaVersion: AUTH_SCHEMA_VERSION,
    provider: rawSession?.provider || 'email',
    user: adaptedUser,
  };

  AuthService.persistSessionCookieBackup(adaptedSession);

  return {
    isAuthenticated: candidate.isAuthenticated !== false,
    user: adaptedUser,
    session: adaptedSession,
    schemaVersion: AUTH_SCHEMA_VERSION,
  };
}

function getInitialFallbackSlice(): PersistedAuthSlice {
  const backup = AuthService.readPersistedSessionBackup();
  if (backup?.user) {
    return {
      isAuthenticated: true,
      user: backup.user,
      session: backup,
      schemaVersion: AUTH_SCHEMA_VERSION,
    };
  }
  if (isTestAuthBypassActive()) {
    return buildBypassAuthSlice();
  }
  return {
    isAuthenticated: false,
    user: null,
    session: null,
    schemaVersion: AUTH_SCHEMA_VERSION,
  };
}

function getInitialResolvingFlag(initialSlice: PersistedAuthSlice): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (hasWebOAuthCallbackParams(window.location?.href, window.location?.pathname)) {
    return true;
  }
  if (!initialSlice.isAuthenticated && hasPendingSupabaseLocalStorageToken()) {
    return true;
  }
  return false;
}

export const useAuthStore = create<AuthStoreState>()(
  persist(
    (set, get) => {
      const initialSlice = getInitialFallbackSlice();
      const initialResolving = getInitialResolvingFlag(initialSlice);
      return {
      ...initialSlice,
      otpSent: false,
      phonePending: null,
      isLoading: initialResolving,
      isResolvingSession: initialResolving,
      needsReauth: false,
      error: null,

      updateProfile: async (updates: Partial<UserProfile>) => {
        const currentUser = get().user;
        if (!currentUser) {
          return { success: false, error: 'Not signed in' };
        }
        set({ isLoading: true, error: null });

        const result = await AuthService.updateUserProfile(currentUser, updates);
        if (result.success) {
          set({
            user: result.user,
            session: result.session || get().session,
            isLoading: false,
          });
          return { success: true };
        }
        set({ isLoading: false, error: result.error || 'Failed to update profile' });
        return { success: false, error: result.error };
      },

      signInWithEmail: async (email: string, pass: string) => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, error: null });
        const myEpoch = await prepareAtomicAccountSwitch().catch(() => null);
        if (myEpoch === null) return { success: false, error: get().error || undefined };
        try {
          const response = await AuthService.signInWithEmail({ email, password: pass });
          if (myEpoch !== authSwitchEpoch) {
            return { success: false, error: 'Account switch interrupted.' };
          }
          if (response.success && response.user) {
            const session = response.session || AuthService.createSession(response.user, 'email');
            set({
              isAuthenticated: true,
              user: response.user,
              session,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            syncUserScopedStores(response.user.id);
            return { success: true };
          }
          const errorMsg = response.error || 'Credenziali non valide.';
          set({
            isAuthenticated: false,
            user: null,
            session: null,
            isLoading: false,
            isResolvingSession: false,
            needsReauth: false,
            error: errorMsg,
          });
          return { success: false, error: errorMsg };
        } finally {
          finishAtomicAccountSwitch(myEpoch);
        }
      },

      signUpWithEmail: async (email: string, pass: string, fullName?: string, phone?: string) => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, error: null });
        const myEpoch = await prepareAtomicAccountSwitch().catch(() => null);
        if (myEpoch === null) return { success: false, error: get().error || undefined };
        try {
          const response = await AuthService.signUpWithEmail({
            email,
            password: pass,
            fullName,
            phoneNumber: phone,
          });
          if (myEpoch !== authSwitchEpoch) {
            return { success: false, error: 'Account switch interrupted.' };
          }
          if (response.success && response.needsEmailConfirmation) {
            set({
              isAuthenticated: false,
              user: null,
              session: null,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            return {
              success: true,
              needsEmailConfirmation: true,
              pendingEmail: response.pendingEmail || email.trim().toLowerCase(),
            };
          }
          if (response.success && response.user) {
            const session = response.session || AuthService.createSession(response.user, 'email');
            set({
              isAuthenticated: true,
              user: response.user,
              session,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            syncUserScopedStores(response.user.id);
            return { success: true };
          }
          const errorMsg = response.error || 'Impossibile completare la registrazione.';
          set({
            isAuthenticated: false,
            user: null,
            session: null,
            isLoading: false,
            isResolvingSession: false,
            needsReauth: false,
            error: errorMsg,
          });
          return { success: false, error: errorMsg };
        } finally {
          finishAtomicAccountSwitch(myEpoch);
        }
      },

      resendSignupConfirmation: async (email: string) => {
        return await AuthService.resendSignupConfirmation(email);
      },

      verifyEmailOtpCode: async (email: string, code: string) => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, isResolvingSession: true, error: null });
        const myEpoch = await prepareAtomicAccountSwitch().catch(() => null);
        if (myEpoch === null) return { success: false, error: get().error || undefined };
        try {
          const response = await AuthService.verifyEmailOtpCode(email, code);
          if (myEpoch !== authSwitchEpoch) {
            return { success: false, error: 'Verification interrupted.' };
          }
          if (response.success && response.user) {
            const session = response.session || AuthService.createSession(response.user, 'email');
            set({
              isAuthenticated: true,
              user: response.user,
              session,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            syncUserScopedStores(response.user.id);
            return { success: true, user: response.user };
          }
          set({
            isAuthenticated: false,
            user: null,
            session: null,
            isLoading: false,
            isResolvingSession: false,
            error: response.error || null,
          });
          return {
            success: false,
            alreadyVerified: response.alreadyVerified,
            error: response.error,
          };
        } finally {
          finishAtomicAccountSwitch(myEpoch);
        }
      },

      resetPassword: async (email: string) => {
        set({ isLoading: true, error: null });
        const response = await AuthService.resetPassword(email);
        set({ isLoading: false });
        return response;
      },

      sendOtp: async (phone: string) => {
        set({ isLoading: true, error: null });
        await new Promise((resolve) => setTimeout(resolve, 250));
        set({ otpSent: true, phonePending: phone, isLoading: false });
        return true;
      },

      verifyOtp: async (code: string) => {
        if (isAuthSwitchInFlight) return false;
        set({ isLoading: true, error: null });
        const pendingPhone = get().phonePending || '+39 347 1234567';
        const epoch = authSwitchEpoch;
        const response = await AuthService.verifyPhoneOtp(pendingPhone, code);
        if (isAuthSwitchInFlight || epoch !== authSwitchEpoch) return false;
        if (response.success && response.user) {
          const session = response.session || AuthService.createSession(response.user, 'phone');
          set({
            isAuthenticated: true,
            user: response.user,
            session,
            schemaVersion: AUTH_SCHEMA_VERSION,
            otpSent: false,
            phonePending: null,
            isLoading: false,
            error: null,
          });
          syncUserScopedStores(response.user.id);
          return true;
        }
        set({
          isLoading: false,
          error: response.error || 'Codice OTP non valido. Inserisci 123456.',
        });
        return false;
      },

      signInWithApple: async () => {
        if (isAuthSwitchInFlight) return false;
        set({ isLoading: true, error: null });
        const epoch = authSwitchEpoch;
        const response = await AuthService.signInWithApple();
        if (isAuthSwitchInFlight || epoch !== authSwitchEpoch) return false;
        if (response.success && response.user) {
          const session = response.session || AuthService.createSession(response.user, 'apple');
          set({
            isAuthenticated: true,
            user: response.user,
            session,
            schemaVersion: AUTH_SCHEMA_VERSION,
            isLoading: false,
          });
          syncUserScopedStores(response.user.id);
          return true;
        }
        set({ isLoading: false });
        return false;
      },

      signInWithGoogle: async () => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, error: null });
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          try {
            if (!window.sessionStorage?.getItem(POST_LOGIN_REDIRECT_KEY)) {
              window.sessionStorage?.setItem(POST_LOGIN_REDIRECT_KEY, '/profile');
            }
          } catch {}
        }
        const myEpoch = await prepareAtomicAccountSwitch().catch(() => null);
        if (myEpoch === null) return { success: false, error: get().error || undefined };
        try {
          const response = await AuthService.signInWithGoogle();
          if (myEpoch !== authSwitchEpoch) {
            return { success: false, cancelled: true };
          }
          if (response.success && response.user) {
            const session = response.session || AuthService.createSession(response.user, 'google');
            set({
              isAuthenticated: true,
              user: response.user,
              session,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            syncUserScopedStores(response.user.id);
            return { success: true };
          }
          if (response.pendingRedirect) {
            // Web browser is redirecting to Google; keep loading state cleanly
            return { success: false, pendingRedirect: true };
          }
          if (response.cancelled) {
            set({
              isAuthenticated: false,
              user: null,
              session: null,
              isLoading: false,
              error: null,
            });
            return { success: false, cancelled: true };
          }
          const errorMsg = response.error || 'Google Sign-In failed.';
          set({
            isAuthenticated: false,
            user: null,
            session: null,
            isLoading: false,
            error: errorMsg,
          });
          return { success: false, error: errorMsg };
        } finally {
          finishAtomicAccountSwitch(myEpoch);
        }
      },

      completeOAuthFromUrl: async (url: string) => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, isResolvingSession: true, error: null });
        const epoch = authSwitchEpoch;
        const response = await AuthService.completeOAuthFromUrl(url);
        if (isAuthSwitchInFlight || epoch !== authSwitchEpoch) return { success: false };
        if (response.success && response.user) {
          const session = response.session || AuthService.createSession(response.user, 'google');
          set({
            isAuthenticated: true,
            user: response.user,
            session,
            schemaVersion: AUTH_SCHEMA_VERSION,
            isLoading: false,
            isResolvingSession: false,
            needsReauth: false,
            error: null,
          });
          syncUserScopedStores(response.user.id);
          return { success: true };
        }
        set({ isLoading: false, isResolvingSession: false, error: response.error || null });
        return { success: false, error: response.error };
      },

      verifyEmailConfirmation: async (tokenHash: string, type?: string | null) => {
        if (isAuthSwitchInFlight) return { success: false };
        set({ isLoading: true, isResolvingSession: true, error: null });
        const myEpoch = await prepareAtomicAccountSwitch().catch(() => null);
        if (myEpoch === null) return { success: false, error: get().error || undefined };
        try {
          const response = await AuthService.verifyEmailTokenHash(tokenHash, type);
          if (myEpoch !== authSwitchEpoch) {
            return { success: false, error: 'Verification interrupted.' };
          }
          if (response.success && response.user) {
            const session = response.session || AuthService.createSession(response.user, 'email');
            set({
              isAuthenticated: true,
              user: response.user,
              session,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isLoading: false,
              isResolvingSession: false,
              needsReauth: false,
              error: null,
            });
            syncUserScopedStores(response.user.id);
            return { success: true, user: response.user };
          }
          set({
            isAuthenticated: false,
            user: null,
            session: null,
            isLoading: false,
            isResolvingSession: false,
            error: response.error || null,
          });
          return {
            success: false,
            alreadyVerified: response.alreadyVerified,
            error: response.error,
          };
        } finally {
          finishAtomicAccountSwitch(myEpoch);
        }
      },

      initializeAuthListener: () => {
        const supabase = getSupabaseClient();
        let active = true;
        let handlingOAuthCallback = false;

        // On Web, handle OAuth callback return (?code=... or #access_token=... on /auth/callback)
        // Skip entirely on /auth/confirm so a lingering Google session never interferes with email verification.
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.href) {
          const href = window.location.href;
          const pathname = window.location.pathname || '';
          if (isWebAuthConfirmPath(pathname)) {
            if (get().isResolvingSession) {
              set({ isResolvingSession: false, isLoading: false });
            }
            return () => {
              active = false;
            };
          }
          const hasOAuthParams = hasWebOAuthCallbackParams(href, pathname);

          if (hasOAuthParams) {
            handlingOAuthCallback = true;
            set({ isLoading: true, isResolvingSession: true });
            AuthService.completeOAuthFromUrl(href)
              .then((res) => {
                if (!active) return;
                if (res.success && res.user) {
                  const targetPath = consumeWebPostLoginPath('/profile');
                  try {
                    if (window.history?.replaceState) {
                      window.history.replaceState({}, '', targetPath);
                    }
                  } catch {}
                  const session =
                    res.session || AuthService.createSession(res.user, 'google');
                  set({
                    isAuthenticated: true,
                    user: res.user,
                    session,
                    schemaVersion: AUTH_SCHEMA_VERSION,
                    isLoading: false,
                    isResolvingSession: false,
                    needsReauth: false,
                    error: null,
                  });
                  syncUserScopedStores(res.user.id);
                } else {
                  try {
                    if (window.history?.replaceState) {
                      window.history.replaceState({}, '', '/login');
                    }
                  } catch {}
                  set({
                    isLoading: false,
                    isResolvingSession: false,
                    error: res.error || null,
                  });
                }
              })
              .catch(() => {
                if (active) {
                  try {
                    window.history?.replaceState?.({}, '', '/login');
                  } catch {}
                  set({ isLoading: false, isResolvingSession: false });
                }
              });
          }
        }

        if (!supabase) {
          if (!handlingOAuthCallback && get().isResolvingSession) {
            set({ isResolvingSession: false, isLoading: false });
          }
          return () => {
            active = false;
          };
        }

        const unbindAutoRefresh = bindSupabaseAutoRefreshLifecycle();

        const { data: authListener } = supabase.auth.onAuthStateChange(
          async (event, sbSession) => {
            if (!active) return;
            // Ignore transient auth events triggered while an atomic account switch is in progress
            if (isAuthSwitchInFlight) {
              return;
            }
            const eventEpoch = authSwitchEpoch;
            if (event === 'INITIAL_SESSION' && !sbSession?.user) {
              if (!handlingOAuthCallback) {
                const current = get();
                if (current.isAuthenticated && current.user?.id) {
                  // Storage had no Supabase session — try restoring/refreshing from backup tokens
                  void current.refreshSessionSilently();
                } else if (current.isResolvingSession) {
                  set({ isResolvingSession: false, isLoading: false });
                }
              }
              return;
            }
            if (
              (event === 'SIGNED_IN' ||
                event === 'TOKEN_REFRESHED' ||
                event === 'INITIAL_SESSION' ||
                event === 'USER_UPDATED') &&
              sbSession?.user
            ) {
              const current = get();
              const isDifferentUser = Boolean(
                current.user?.id && current.user.id !== sbSession.user.id
              );
              // Never allow a delayed TOKEN_REFRESHED from a previous account to hijack the active session
              if (event === 'TOKEN_REFRESHED' && isDifferentUser) {
                return;
              }
              // Persist rotated Supabase tokens immediately on TOKEN_REFRESHED for the active user
              // so quota_auth_v3_storage and quota_session_v3_cookie never hold a stale single-use refresh_token.
              if (event === 'TOKEN_REFRESHED' && current.isAuthenticated && !isDifferentUser && current.user) {
                const baseSession = current.session || AuthService.createSession(current.user, 'supabase');
                const updatedSession: AuthSession = {
                  ...baseSession,
                  token: sbSession.access_token,
                  refreshToken: sbSession.refresh_token,
                  supabaseExpiresAt:
                    typeof sbSession.expires_at === 'number' ? sbSession.expires_at * 1000 : baseSession.supabaseExpiresAt,
                  expiresAt: Date.now() + SLIDING_SESSION_TTL_MS,
                  lastRenewedAt: new Date().toISOString(),
                  appVersion: ENV.APP_VERSION,
                  schemaVersion: AUTH_SCHEMA_VERSION,
                  user: current.user,
                };
                const wasNeedingReauth = current.needsReauth;
                AuthService.persistSessionCookieBackup(updatedSession);
                set({
                  session: updatedSession,
                  needsReauth: false,
                  isResolvingSession: false,
                  error: null,
                });
                if (wasNeedingReauth) {
                  try {
                    // eslint-disable-next-line @typescript-eslint/no-var-requires
                    const { AccountSyncService } = require('../services/sync/AccountSyncService');
                    void AccountSyncService.syncAllFromCloud({ force: true });
                  } catch {}
                }
                return;
              }
              if (
                !current.isAuthenticated ||
                isDifferentUser ||
                event === 'USER_UPDATED' ||
                event === 'SIGNED_IN' ||
                event === 'INITIAL_SESSION'
              ) {
                if (isDifferentUser) {
                  teardownRealtimeAndAccountSync();
                  syncUserScopedStores(null);
                }
                const wasNeedingReauth = current.needsReauth;
                const synced = await AuthService.syncSupabaseUserToQuotaAccount(
                  sbSession.user,
                  sbSession
                );
                if (
                  active &&
                  !isAuthSwitchInFlight &&
                  eventEpoch === authSwitchEpoch &&
                  synced.success &&
                  synced.user
                ) {
                  const latestCurrent = get();
                  const meta = (sbSession.user.user_metadata || {}) as Record<string, any>;
                  const explicitlyRemoved =
                    meta.avatar_removed === true ||
                    ('avatar_url' in meta && meta.avatar_url === null && !meta.custom_avatar_url);
                  const reconciledUser =
                    !isDifferentUser && latestCurrent.user?.id === synced.user.id
                      ? (() => {
                          const reconciledAvatar = reconcileAvatarState({
                            localAvatarUrl: latestCurrent.user.avatarUrl,
                            localAvatarUpdatedAt: latestCurrent.user.avatarUpdatedAt,
                            cloudAvatarUrl: synced.user.avatarUrl,
                            cloudAvatarUpdatedAt:
                              synced.user.avatarUpdatedAt ||
                              (typeof meta.avatar_updated_at === 'string'
                                ? meta.avatar_updated_at
                                : undefined),
                            cloudExplicitlyRemoved: explicitlyRemoved,
                          });
                          return {
                            ...synced.user,
                            avatarUrl: reconciledAvatar.avatarUrl,
                            avatarUpdatedAt: reconciledAvatar.avatarUpdatedAt,
                          };
                        })()
                      : synced.user;
                  const nextSession = synced.session
                    ? { ...synced.session, user: reconciledUser }
                    : latestCurrent.session;
                  if (nextSession) {
                    AuthService.persistSessionCookieBackup(nextSession);
                  }
                  set({
                    isAuthenticated: true,
                    user: reconciledUser,
                    session: nextSession,
                    schemaVersion: AUTH_SCHEMA_VERSION,
                    isLoading: false,
                    isResolvingSession: false,
                    needsReauth: false,
                    error: null,
                  });
                  if (!current.isAuthenticated || isDifferentUser) {
                    syncUserScopedStores(reconciledUser.id);
                  } else if (wasNeedingReauth) {
                    try {
                      // eslint-disable-next-line @typescript-eslint/no-var-requires
                      const { AccountSyncService } = require('../services/sync/AccountSyncService');
                      void AccountSyncService.syncAllFromCloud({ force: true });
                    } catch {}
                  }
                }
              }
            } else if (event === 'SIGNED_OUT') {
              if (active && !isAuthSwitchInFlight && eventEpoch === authSwitchEpoch) {
                teardownRealtimeAndAccountSync();
                syncUserScopedStores(null);
                set({
                  isAuthenticated: false,
                  user: null,
                  session: null,
                  needsReauth: false,
                  isLoading: false,
                });
              }
            }
          }
        );

        return () => {
          active = false;
          unbindAutoRefresh();
          authListener?.subscription?.unsubscribe();
        };
      },

      linkOrganizerIban: async (account: BankAccount, paymentHandles?: PaymentHandles) => {
        const currentUser = get().user;
        const epoch = authSwitchEpoch;
        if (!currentUser) {
          return false;
        }
        set({ isLoading: true });
        const result = await AuthService.updateUserProfile(currentUser, {
          bankAccount: account,
          ...(paymentHandles !== undefined ? { paymentHandles } : {}),
          isOrganizerEligible: true,
          kycStatus: 'verified',
        });
        if (epoch !== authSwitchEpoch || get().user?.id !== currentUser.id) return false;
        set({
          user: result.user,
          session: result.session || get().session,
          isLoading: false,
        });
        return result.success;
      },

      updatePayoutMethods: async (
        account: BankAccount | undefined,
        paymentHandles: PaymentHandles
      ) => {
        const currentUser = get().user;
        const epoch = authSwitchEpoch;
        if (!currentUser) {
          return false;
        }
        set({ isLoading: true });
        PayoutSyncService.resetAvailability();
        const result = await AuthService.updateUserProfile(currentUser, {
          bankAccount: account && account.iban.trim().length > 0 ? account : undefined,
          paymentHandles,
          isOrganizerEligible: true,
          kycStatus: 'verified',
        });
        if (epoch !== authSwitchEpoch || get().user?.id !== currentUser.id) return false;
        set({
          user: result.user,
          session: result.session || get().session,
          isLoading: false,
        });
        return result.success;
      },

      applyRemotePayoutDetails: (details: PayoutDetailsRecord) => {
        const currentUser = get().user;
        if (!currentUser || !get().isAuthenticated) return;

        const nextBankAccount: BankAccount | undefined = details.iban
          ? {
              iban: details.iban.replace(/\s+/g, '').toUpperCase(),
              bankName: details.bankName || '',
              accountHolder: details.ibanHolderName || '',
              ibanHolderName: details.ibanHolderName,
              isSepaInstantSupported: currentUser.bankAccount?.isSepaInstantSupported ?? true,
            }
          : undefined;

        const nextHandles = normalizePaymentHandles({
          revolutTag: details.revtag,
          paypalUsername: details.paypalUsername,
          wiseTag: details.wiseTag,
        });

        const unchanged =
          currentUser.bankAccount?.iban === nextBankAccount?.iban &&
          currentUser.bankAccount?.bankName === nextBankAccount?.bankName &&
          currentUser.bankAccount?.accountHolder === nextBankAccount?.accountHolder &&
          currentUser.bankAccount?.ibanHolderName === nextBankAccount?.ibanHolderName &&
          currentUser.paymentHandles?.revolutTag === nextHandles?.revolutTag &&
          currentUser.paymentHandles?.paypalUsername === nextHandles?.paypalUsername &&
          currentUser.paymentHandles?.wiseTag === nextHandles?.wiseTag;

        if (unchanged) return;

        const mergedUser = adaptUserProfileToCurrentSchema(
          {
            ...currentUser,
            bankAccount: nextBankAccount,
            paymentHandles: nextHandles,
            kycStatus: nextBankAccount?.iban ? 'verified' : currentUser.kycStatus,
          },
          currentUser
        );
        const currentSession = get().session;
        const updatedSession = currentSession
          ? { ...currentSession, user: mergedUser }
          : null;
        if (updatedSession) {
          AuthService.persistSessionCookieBackup(updatedSession);
        }
        set({
          user: mergedUser,
          session: updatedSession || currentSession,
          schemaVersion: AUTH_SCHEMA_VERSION,
        });
      },

      refreshProfileFromCloud: async () => {
        if (isAuthSwitchInFlight) {
          return false;
        }
        const currentUser = get().user;
        if (!currentUser || !get().isAuthenticated) {
          return false;
        }
        const myEpoch = authSwitchEpoch;
        const targetUserId = currentUser.id;
        const cloudResult = await AuthService.fetchProfileFromCloud(currentUser);
        if (
          myEpoch !== authSwitchEpoch ||
          isAuthSwitchInFlight ||
          get().user?.id !== targetUserId
        ) {
          return false;
        }

        if (cloudResult?.user && cloudResult.user.id === targetUserId) {
          set({
            user: cloudResult.user,
            session: cloudResult.session || get().session,
            schemaVersion: AUTH_SCHEMA_VERSION,
          });

          // If canonical `user_payout_details` returned empty (not error) while user metadata
          // or local state already holds payout details, backfill the table so both platforms converge.
          if (PayoutSyncService.getLastPullStatus() === 'empty') {
            const u = cloudResult.user;
            const hasAnyPayout = Boolean(
              u.bankAccount?.iban ||
                u.paymentHandles?.revolutTag ||
                u.paymentHandles?.paypalUsername ||
                u.paymentHandles?.wiseTag
            );
            if (hasAnyPayout) {
              void PayoutSyncService.upsertOwnPayoutDetails(targetUserId, {
                iban: u.bankAccount?.iban,
                ibanHolderName: u.bankAccount?.ibanHolderName || u.bankAccount?.accountHolder,
                bankName: u.bankAccount?.bankName,
                revtag: u.paymentHandles?.revolutTag,
                paypalUsername: u.paymentHandles?.paypalUsername,
                wiseTag: u.paymentHandles?.wiseTag,
              });
            }
          }
          return true;
        }

        // Fallback: even if auth.getUser() failed transiently, pull canonical `user_payout_details` directly
        const directPayout = await PayoutSyncService.pullOwnPayoutDetailsWithStatus(targetUserId);
        if (
          myEpoch !== authSwitchEpoch ||
          isAuthSwitchInFlight ||
          get().user?.id !== targetUserId
        ) {
          return false;
        }
        if (directPayout.status === 'found' && directPayout.record) {
          get().applyRemotePayoutDetails(directPayout.record);
          return true;
        }
        return false;
      },

      refreshSessionSilently: async () => {
        if (isAuthSwitchInFlight) {
          return;
        }
        if (
          Platform.OS === 'web' &&
          typeof window !== 'undefined' &&
          isWebAuthConfirmPath(window.location?.pathname)
        ) {
          // Never auto-rehydrate a lingering browser session on /auth/confirm
          if (get().isResolvingSession) {
            set({ isResolvingSession: false, isLoading: false });
          }
          return;
        }
        const myEpoch = authSwitchEpoch;
        const isOAuthCallbackNow =
          Platform.OS === 'web' &&
          typeof window !== 'undefined' &&
          hasWebOAuthCallbackParams(window.location?.href, window.location?.pathname);

        if (isTestAuthBypassActive() && !AuthService.readPersistedSessionBackup()) {
          if (!get().isAuthenticated) {
            set({ ...buildBypassAuthSlice(), isResolvingSession: false, isLoading: false });
          }
          return;
        }
        const { isAuthenticated, user, session } = get();
        if (!isAuthenticated && !user) {
          const backup = AuthService.readPersistedSessionBackup();
          if (backup?.user) {
            set({
              isAuthenticated: true,
              user: backup.user,
              session: backup,
              schemaVersion: AUTH_SCHEMA_VERSION,
              isResolvingSession: false,
              isLoading: false,
            });
            syncUserScopedStores(backup.user.id);
            void get().refreshProfileFromCloud();
            return;
          }
          const shouldHydrateSupabase =
            Platform.OS !== 'web' ||
            isOAuthCallbackNow ||
            hasPendingSupabaseLocalStorageToken();
          if (shouldHydrateSupabase) {
            const sbHydrated = await AuthService.hydrateFromSupabaseSession();
            if (myEpoch !== authSwitchEpoch || isAuthSwitchInFlight) {
              return;
            }
            if (sbHydrated?.success && sbHydrated.user) {
              set({
                isAuthenticated: true,
                user: sbHydrated.user,
                session: sbHydrated.session || AuthService.createSession(sbHydrated.user, 'supabase'),
                schemaVersion: AUTH_SCHEMA_VERSION,
                isResolvingSession: false,
                isLoading: false,
              });
              syncUserScopedStores(sbHydrated.user.id);
              return;
            }
          }
          if (!isOAuthCallbackNow && get().isResolvingSession) {
            set({ isResolvingSession: false, isLoading: false });
          }
          return;
        }
        const refreshed = await AuthService.refreshAndAdaptActiveSession(user, session);
        if (myEpoch !== authSwitchEpoch || isAuthSwitchInFlight) {
          return;
        }
        if (refreshed && (!user?.id || refreshed.user.id === user.id)) {
          const isSessionDead =
            (refreshed.supabaseStatus === 'expired' || refreshed.supabaseStatus === 'missing') &&
            !isTestAuthBypassActive();
          set({
            isAuthenticated: true,
            user: refreshed.user,
            session: refreshed.session,
            schemaVersion: AUTH_SCHEMA_VERSION,
            isResolvingSession: false,
            needsReauth: isSessionDead,
          });
          if (!isSessionDead && refreshed.supabaseStatus !== 'offline') {
            void get().refreshProfileFromCloud();
          }
        } else if (!isOAuthCallbackNow && get().isResolvingSession) {
          set({ isResolvingSession: false });
        }
      },

      adaptToMergedVersion: () => {
        const current = get();
        const reconciled = reconcilePersistedAuthSlice({
          isAuthenticated: current.isAuthenticated,
          user: current.user,
          session: current.session,
          schemaVersion: current.schemaVersion,
        });
        set(reconciled);
      },

      logout: () => {
        if (logoutTask) return logoutTask;
        if (isAuthSwitchInFlight) return Promise.reject(new Error('Account switch interrupted.'));
        logoutTask = (async () => {
          const epoch = await prepareAtomicAccountSwitch();
          try {
            set({
              isAuthenticated: false, user: null, session: null, otpSent: false,
              phonePending: null, needsReauth: false, error: null,
              isLoading: false, isResolvingSession: false, schemaVersion: AUTH_SCHEMA_VERSION,
            });
          } finally {
            finishAtomicAccountSwitch(epoch);
          }
        })().finally(() => { logoutTask = undefined; });
        return logoutTask;
      },

      switchAccount: async () => {
        await get().logout();
      },

      deleteAccount: async () => {
        if (isAuthSwitchInFlight) return { success: false, superseded: true };
        const { user, session } = get();
        const epoch = authSwitchEpoch;
        const request = ++deletionSequence;
        set({ isLoading: true, error: null });
        const persisted = getPersistentItemSync(AUTH_STORAGE_KEY);
        const current = () => request === deletionSequence && epoch === authSwitchEpoch &&
          !isAuthSwitchInFlight && get().user?.id === user?.id && get().session === session &&
          getPersistentItemSync(AUTH_STORAGE_KEY) === persisted;
        const result = await AuthService.deleteAccount(user, current);
        if (result.superseded || !current() || (!result.success && (!get().isLoading || get().error !== null))) {
          return { ...result, superseded: true };
        }
        if (!result.success) {
          set({ isLoading: false, error: result.error || 'Failed to delete account' });
          return result;
        }
        // Keep the final identity check and reset in one synchronous turn.
        // Zustand replaces the persisted slice when setting the signed-out state.
        authSwitchEpoch++;
        teardownRealtimeAndAccountSync();
        syncUserScopedStores(null);
        set({
          isAuthenticated: false,
          user: null,
          session: null,
          otpSent: false,
          phonePending: null,
          needsReauth: false,
          isLoading: false,
          error: null,
          schemaVersion: AUTH_SCHEMA_VERSION,
        });
        return { success: true };
      },
    };
    },
    {
      name: AUTH_STORAGE_KEY,
      version: AUTH_SCHEMA_VERSION,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state): PersistedAuthSlice => {
        // Never write synthetic E2E bypass session into persistent disk storage
        if (isTestAuthBypassActive() && state.user?.id === DEFAULT_USER.id && !AuthService.readPersistedSessionBackup()) {
          return {
            isAuthenticated: false,
            user: null,
            session: null,
            schemaVersion: AUTH_SCHEMA_VERSION,
          };
        }
        return {
          isAuthenticated: state.isAuthenticated,
          user: state.user,
          session: state.session,
          schemaVersion: state.schemaVersion,
        };
      },
      migrate: (persistedState: unknown): PersistedAuthSlice => {
        return reconcilePersistedAuthSlice(persistedState);
      },
      merge: (persistedState: unknown, currentState: AuthStoreState): AuthStoreState => {
        const reconciled = reconcilePersistedAuthSlice(persistedState);
        return {
          ...currentState,
          ...reconciled,
        };
      },
    }
  )
);

OtaUpdateService.onVersionAdapted(() => {
  useAuthStore.getState().adaptToMergedVersion();
});
