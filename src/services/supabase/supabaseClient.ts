import { AppState, Platform } from 'react-native';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { ENV } from '../../config/env';
import { supabaseAuthStorage } from '../storage/persistentStorage';

/**
 * Sanitizes the Supabase URL, auto-correcting any typos like supbase.com -> supabase.co
 */
export const getCleanSupabaseUrl = (): string => {
  try {
    let url = typeof ENV?.SUPABASE_URL === 'string' ? ENV.SUPABASE_URL.trim() : '';
    if (url.includes('supbase.com')) {
      url = url.replace('supbase.com', 'supabase.co');
    }
    return url;
  } catch {
    return '';
  }
};

/**
 * Checks whether valid Supabase credentials have been configured.
 */
export const isSupabaseConfigured = (): boolean => {
  try {
    const url = getCleanSupabaseUrl();
    const anonKey = typeof ENV?.SUPABASE_ANON_KEY === 'string' ? ENV.SUPABASE_ANON_KEY.trim() : '';
    return Boolean(
      url &&
      (url.startsWith('https://') || url.startsWith('http://')) &&
      anonKey.length > 10
    );
  } catch {
    return false;
  }
};

// Keep the SDK default key explicit so deletion can remove just the session
// that authorized the request, without a delayed signOut of a different user.
export function getSupabaseSessionKey(): string {
  return `sb-${new URL(getCleanSupabaseUrl()).hostname.split('.')[0]}-auth-token`;
}

const GLOBAL_SUPABASE_KEY = '__quotaSupabaseClient__' as const;

type GlobalWithSupabase = typeof globalThis & {
  [GLOBAL_SUPABASE_KEY]?: SupabaseClient | null;
};

let clientInstance: SupabaseClient | null =
  (globalThis as GlobalWithSupabase)[GLOBAL_SUPABASE_KEY] ?? null;

/**
 * Returns the singleton Supabase client instance if configured, or null in offline/mock mode.
 * Cached on `globalThis` so HMR / Fast Refresh or multiple bundle evaluations in the browser
 * never instantiate multiple GoTrueClient instances under the same storage key.
 */
export const getSupabaseClient = (): SupabaseClient | null => {
  const globalScope = globalThis as GlobalWithSupabase;

  if (clientInstance) {
    return clientInstance;
  }

  if (globalScope[GLOBAL_SUPABASE_KEY]) {
    clientInstance = globalScope[GLOBAL_SUPABASE_KEY]!;
    return clientInstance;
  }

  if (isSupabaseConfigured()) {
    try {
      const sanitizedUrl = getCleanSupabaseUrl();
      clientInstance = createClient(sanitizedUrl, ENV.SUPABASE_ANON_KEY, {
        auth: {
          storage: supabaseAuthStorage,
          storageKey: getSupabaseSessionKey(),
          persistSession: true,
          autoRefreshToken: true,
          // Keep URL parsing owned exclusively by AuthService.completeOAuthFromUrl()
          // so PKCE ?code=... is never double-exchanged (which consumes the single-use
          // code_verifier and races with /auth/callback and /auth/confirm handlers).
          detectSessionInUrl: false,
          flowType: 'pkce',
        },
      });
      globalScope[GLOBAL_SUPABASE_KEY] = clientInstance;
      return clientInstance;
    } catch (err) {
      console.warn('[Supabase] Failed to initialize client:', err);
      return null;
    }
  }

  return null;
};

export const supabase = getSupabaseClient();

let isAutoRefreshBound = false;

/**
 * Binds React Native AppState to Supabase auto-refresh so expired JWTs
 * renew immediately when the native app returns to the foreground.
 */
export function bindSupabaseAutoRefreshLifecycle(): () => void {
  if (Platform.OS === 'web' || isAutoRefreshBound) {
    return () => {};
  }
  const client = getSupabaseClient();
  if (!client) {
    return () => {};
  }
  isAutoRefreshBound = true;

  if (AppState.currentState === 'active') {
    try {
      client.auth.startAutoRefresh();
    } catch {}
  }

  const sub = AppState.addEventListener('change', (nextState) => {
    try {
      if (nextState === 'active') {
        client.auth.startAutoRefresh();
      } else {
        client.auth.stopAutoRefresh();
      }
    } catch {}
  });

  return () => {
    isAutoRefreshBound = false;
    sub.remove();
  };
}
