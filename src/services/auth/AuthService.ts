import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import type { Session as SupabaseSession, User as SupabaseUser } from '@supabase/supabase-js';
import { BankAccount, PaymentHandles, UserProfile } from '../../types/user';
import { ENV } from '../../config/env';
import { getSupabaseClient, getSupabaseSessionKey } from '../supabase/supabaseClient';
import { discardAccountReceipts } from '../storage/receiptFiles';
import { PayoutSyncService } from '../sync/PayoutSyncService';
import {
  getPersistentItemSync,
  getUserScopedStorageKey,
  removePersistentItemSync,
  setPersistentItemSync,
} from '../storage/persistentStorage';
import {
  isCustomUploadedAvatarUrl,
  isPersistentRemoteAvatarUrl,
  isTransientAvatarUri,
  reconcileAvatarState,
  sanitizePersistentAvatarUrl,
} from '../../utils/avatarUtils';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  hashPassword,
  isEncryptedPasswordHash,
  sha256Hex,
  verifyPassword,
} from '../../utils/passwordCrypto';
import { deriveDisplayNameFromEmail } from '../../utils/passwordStrength';

try {
  if (typeof WebBrowser?.maybeCompleteAuthSession === 'function') {
    WebBrowser.maybeCompleteAuthSession();
  }
} catch {
  // Ignore in non-browser / Node test environments
}

export const AUTH_SCHEMA_VERSION = 3;
export const SESSION_COOKIE_BACKUP_KEY = 'quota_session_v3_cookie';
export const ACCOUNTS_VAULT_KEY = 'quota_accounts_vault_v3';
export const SLIDING_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365-day sliding cookie window

// Legacy keys purged once so pre-reset test sessions clear cleanly while v3+ persists forever
const LEGACY_SESSION_KEYS_TO_RESET = [
  'quota_auth_storage',
  'quota_session_cookie_backup_v1',
  'quota_accounts_vault_v1',
];

let didPurgePreResetKeys = false;
export function purgeLegacyPreResetSessionsOnce(): void {
  if (didPurgePreResetKeys) return;
  didPurgePreResetKeys = true;
  for (const legacyKey of LEGACY_SESSION_KEYS_TO_RESET) {
    try {
      removePersistentItemSync(legacyKey);
    } catch {}
  }
}

export interface AuthSession {
  token: string;
  refreshToken: string;
  expiresAt: number;
  /** Real Supabase JWT expiry timestamp in ms (from `session.expires_at * 1000`). */
  supabaseExpiresAt?: number;
  lastRenewedAt?: string;
  appVersion?: string;
  schemaVersion?: number;
  provider?: 'email' | 'apple' | 'google' | 'phone' | 'supabase';
  user: UserProfile;
}

export type SupabaseSessionStatus =
  | 'valid'
  | 'restored'
  | 'refreshed'
  | 'missing'
  | 'expired'
  | 'mismatch'
  | 'offline';

export interface EnsureSupabaseSessionResult {
  session: SupabaseSession | null;
  status: SupabaseSessionStatus;
  error?: string;
}

const SUPABASE_EXPIRY_LEEWAY_MS = 30_000;

export function isRealSupabaseAccessToken(token?: string | null): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed || trimmed.startsWith('jwt_quota_')) return false;
  const parts = trimmed.split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

export function isRealSupabaseRefreshToken(token?: string | null): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return trimmed.length >= 6 && !trimmed.startsWith('rt_quota_');
}

function getSupabaseExpiryMs(sbSession?: Pick<SupabaseSession, 'expires_at'> | null): number | undefined {
  return typeof sbSession?.expires_at === 'number' && Number.isFinite(sbSession.expires_at)
    ? sbSession.expires_at * 1000
    : undefined;
}

function isTerminalSupabaseAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { message?: string; status?: number; code?: string };
  const msg = String(errObj.message || '').toLowerCase();
  const code = String(errObj.code || '').toLowerCase();
  const status = typeof errObj.status === 'number' ? errObj.status : 0;
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    code === 'invalid_grant' ||
    code === 'refresh_token_not_found' ||
    code === 'refresh_token_already_used' ||
    code === 'session_not_found' ||
    code === 'session_expired' ||
    code === 'bad_jwt'
  ) {
    return true;
  }
  return /invalid.?grant|refresh.?token.*(not found|invalid|expired|already used|revoked)|session.*(not found|expired|missing)|jwt expired|invalid jwt|auth session missing/i.test(
    msg
  );
}

export interface AuthResponse {
  success: boolean;
  session?: AuthSession;
  user?: UserProfile;
  error?: string;
  cancelled?: boolean;
  pendingRedirect?: boolean;
  needsEmailConfirmation?: boolean;
  pendingEmail?: string;
}

export interface OAuthCallbackParams {
  code: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  error: string | null;
  errorDescription: string | null;
}

/**
 * Parses PKCE (`?code=...`), implicit (`#access_token=...&refresh_token=...`),
 * and error parameters from an OAuth redirect URL.
 */
export function parseOAuthCallbackParams(url: string): OAuthCallbackParams {
  const empty: OAuthCallbackParams = {
    code: null,
    accessToken: null,
    refreshToken: null,
    error: null,
    errorDescription: null,
  };
  if (!url || typeof url !== 'string') return empty;

  try {
    const queryIdx = url.indexOf('?');
    const hashIdx = url.indexOf('#');

    const queryPart =
      queryIdx !== -1
        ? url.slice(queryIdx + 1, hashIdx !== -1 && hashIdx > queryIdx ? hashIdx : undefined)
        : '';
    const hashPart = hashIdx !== -1 ? url.slice(hashIdx + 1) : '';

    const queryParams = new URLSearchParams(queryPart);
    const hashParams = new URLSearchParams(hashPart);

    const getParam = (key: string): string | null =>
      queryParams.get(key) || hashParams.get(key) || null;

    return {
      code: getParam('code'),
      accessToken: getParam('access_token'),
      refreshToken: getParam('refresh_token'),
      error: getParam('error'),
      errorDescription: getParam('error_description'),
    };
  } catch {
    return empty;
  }
}

export interface SignUpParams {
  email: string;
  password: string;
  fullName?: string;
  phoneNumber?: string;
}

export interface SignInParams {
  email: string;
  password: string;
}

export interface EncryptedAccountRecord {
  emailSha256: string;
  userId: string;
  passwordHash: string; // Salted PBKDF2-HMAC-SHA256 (`pbkdf2_sha256$<iter>$<salt>$<dk>`)
  encryptedProfile: string; // Encrypt-then-MAC (`qenc_v1$<iv>$<ct>$<mac>`)
  provider: 'email' | 'apple' | 'google' | 'phone' | 'supabase';
  updatedAt: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  avatarUpdatedAt?: string | null;
}

function extractCloudAvatarMeta(meta: Record<string, any>): {
  cloudAvatarUrl?: string;
  oauthFallbackAvatarUrl?: string;
  cloudAvatarUpdatedAt?: string;
  cloudExplicitlyRemoved: boolean;
} {
  const explicitlyRemoved = meta.avatar_removed === true || ('avatar_url' in meta && meta.avatar_url === null);
  const customAvatar =
    typeof meta.custom_avatar_url === 'string' && meta.custom_avatar_url.trim().length > 0
      ? sanitizePersistentAvatarUrl(meta.custom_avatar_url)
      : undefined;
  const metaAvatarUrl =
    typeof meta.avatar_url === 'string' && meta.avatar_url.trim().length > 0
      ? sanitizePersistentAvatarUrl(meta.avatar_url)
      : undefined;
  const metaPicture =
    typeof meta.picture === 'string' && meta.picture.trim().length > 0
      ? sanitizePersistentAvatarUrl(meta.picture)
      : undefined;
  const avatarUpdatedAt =
    typeof meta.avatar_updated_at === 'string' && meta.avatar_updated_at.trim().length > 0
      ? meta.avatar_updated_at.trim()
      : undefined;

  // Prefer explicit custom uploaded avatar over Google OAuth's `picture` / `avatar_url`.
  // If `avatar_url` is itself a Quota Storage URL, treat it as custom as well.
  const cloudAvatarUrl =
    customAvatar ||
    (isCustomUploadedAvatarUrl(metaAvatarUrl) ? metaAvatarUrl : undefined);
  const oauthFallbackAvatarUrl = metaAvatarUrl || metaPicture;

  return {
    cloudAvatarUrl,
    oauthFallbackAvatarUrl,
    cloudAvatarUpdatedAt: avatarUpdatedAt,
    cloudExplicitlyRemoved: explicitlyRemoved && !customAvatar,
  };
}

export function normalizeRevolutTag(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?revolut\.me\//i, '')
    .replace(/^revolut\.me\//i, '')
    .replace(/^@+/, '')
    .replace(/\/+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizePaypalUsername(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?paypal\.me\//i, '')
    .replace(/^paypal\.me\//i, '')
    .replace(/^@+/, '')
    .replace(/\/+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizeWiseTag(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\/(www\.)?wise\.com\/pay\//i.test(trimmed) && !/^https?:\/\/(www\.)?wise\.com\/pay\/me\//i.test(trimmed)) {
    return trimmed;
  }
  const cleaned = trimmed
    .replace(/^https?:\/\/(www\.)?wise\.com\/pay\/me\//i, '')
    .replace(/^wise\.com\/pay\/me\//i, '')
    .replace(/^@+/, '')
    .replace(/\/+$/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizePaymentHandles(raw?: Partial<PaymentHandles>): PaymentHandles | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const revolutTag = normalizeRevolutTag(raw.revolutTag);
  const paypalUsername = normalizePaypalUsername(raw.paypalUsername);
  const wiseTag = normalizeWiseTag(raw.wiseTag);
  if (!revolutTag && !paypalUsername && !wiseTag) return undefined;
  return {
    ...(revolutTag ? { revolutTag } : {}),
    ...(paypalUsername ? { paypalUsername } : {}),
    ...(wiseTag ? { wiseTag } : {}),
  };
}

/**
 * Non-destructively adapts any persisted UserProfile (from an older or newer git-merged OTA bundle)
 * to the current runtime schema while preserving 100% of custom fields, IBAN, and preferences.
 */
export function adaptUserProfileToCurrentSchema(
  rawUser: Partial<UserProfile> & Record<string, unknown>,
  fallbackOverrides?: Partial<UserProfile>
): UserProfile {
  const email =
    typeof rawUser.email === 'string' && rawUser.email.trim().length > 0
      ? rawUser.email.trim().toLowerCase()
      : fallbackOverrides?.email;

  const derivedNameFromEmail = email
    ? email
        .split('@')[0]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Quota Organizer';

  const fullName =
    typeof rawUser.fullName === 'string' && rawUser.fullName.trim().length > 0
      ? rawUser.fullName.trim()
      : fallbackOverrides?.fullName || derivedNameFromEmail;

  // An explicit undefined from a payout edit removes the method.
  const rawBank = ('bankAccount' in rawUser ? rawUser.bankAccount : fallbackOverrides?.bankAccount) as
    | Partial<BankAccount>
    | undefined;

  const normalizedBank: BankAccount | undefined =
    rawBank && typeof rawBank.iban === 'string' && rawBank.iban.trim().length > 0
      ? {
          ...rawBank,
          iban: rawBank.iban.replace(/\s+/g, '').toUpperCase(),
          accountHolder:
            typeof rawBank.ibanHolderName === 'string' && rawBank.ibanHolderName.trim().length > 0
              ? rawBank.ibanHolderName.trim()
              : typeof rawBank.accountHolder === 'string' && rawBank.accountHolder.trim().length > 0
                ? rawBank.accountHolder.trim()
                : '',
          ibanHolderName:
            typeof rawBank.ibanHolderName === 'string' && rawBank.ibanHolderName.trim().length > 0
              ? rawBank.ibanHolderName.trim()
              : typeof rawBank.accountHolder === 'string' && rawBank.accountHolder.trim().length > 0
                ? rawBank.accountHolder.trim()
                : undefined,
          bankName:
            typeof rawBank.bankName === 'string' && rawBank.bankName.trim().length > 0
              ? rawBank.bankName.trim()
              : '',
          isSepaInstantSupported:
            typeof rawBank.isSepaInstantSupported === 'boolean'
              ? rawBank.isSepaInstantSupported
              : true,
        }
      : undefined;

  const rawHandles = ('paymentHandles' in rawUser ? rawUser.paymentHandles : fallbackOverrides?.paymentHandles) as
    | Partial<PaymentHandles>
    | undefined;
  const normalizedHandles = normalizePaymentHandles(rawHandles);

  return {
    ...(rawUser as unknown as UserProfile),
    id:
      typeof rawUser.id === 'string' && rawUser.id.trim().length > 0
        ? rawUser.id
        : fallbackOverrides?.id || `user_${Date.now()}`,
    fullName,
    email,
    phoneNumber:
      typeof rawUser.phoneNumber === 'string' && rawUser.phoneNumber.trim().length > 0
        ? rawUser.phoneNumber.trim()
        : fallbackOverrides?.phoneNumber || '',
    avatarUrl: (() => {
      const candidate =
        typeof rawUser.avatarUrl === 'string' && rawUser.avatarUrl.trim().length > 0
          ? rawUser.avatarUrl.trim()
          : fallbackOverrides?.avatarUrl?.trim();
      if (!candidate) return undefined;
      return isTransientAvatarUri(candidate) ? undefined : candidate;
    })(),
    avatarUpdatedAt:
      typeof rawUser.avatarUpdatedAt === 'string' && rawUser.avatarUpdatedAt.trim().length > 0
        ? rawUser.avatarUpdatedAt.trim()
        : fallbackOverrides?.avatarUpdatedAt,
    locale:
      rawUser.locale === 'it-IT' ||
      rawUser.locale === 'en-US' ||
      rawUser.locale === 'de-DE' ||
      rawUser.locale === 'fr-FR'
        ? rawUser.locale
        : 'it-IT',
    currency: rawUser.currency === 'EUR' ? 'EUR' : 'EUR',
    kycStatus:
      rawUser.kycStatus === 'verified' ||
      rawUser.kycStatus === 'pending' ||
      rawUser.kycStatus === 'unverified'
        ? rawUser.kycStatus
        : normalizedBank
          ? 'verified'
          : 'unverified',
    isOrganizerEligible:
      typeof rawUser.isOrganizerEligible === 'boolean' ? rawUser.isOrganizerEligible : true,
    bankAccount: normalizedBank,
    paymentHandles: normalizedHandles,
    createdAt:
      typeof rawUser.createdAt === 'string' && rawUser.createdAt.length > 0
        ? rawUser.createdAt
        : new Date().toISOString(),
  };
}

function deriveProfileEnvelopeKey(normalizedIdentifier: string, passwordHash: string): string {
  return `${normalizedIdentifier.trim().toLowerCase()}::${passwordHash}`;
}

function stripLargeAvatarForCloud(profile: UserProfile): UserProfile {
  if (profile.avatarUrl && isTransientAvatarUri(profile.avatarUrl)) {
    return { ...profile, avatarUrl: undefined };
  }
  return profile;
}

/**
 * Enterprise Authentication & Encrypted Database Credential Service for Quota.
 * - Passwords are NEVER stored in plaintext: hashed via salted PBKDF2-HMAC-SHA256 (`passwordCrypto.ts`)
 * - User profiles & IBANs in cloud DB are encrypted via Encrypt-then-MAC (`qenc_v1$...`)
 * - Persists credentials in Supabase PostgreSQL (`quota_accounts` table with automatic `bills` vault fallback)
 * - Keeps active session ON permanently after first registration across APK restarts & OTA git merges
 */
export interface ReconcileAccountProfileOptions {
  canonicalUserId: string;
  email?: string | null;
  phone?: string | null;
  createdAt?: string | null;
  existingProfile: UserProfile | null;
  existingRecordUpdatedAt?: string | null;
  incomingMeta: Record<string, any>;
  remotePayout?: {
    iban?: string;
    ibanHolderName?: string;
    bankName?: string;
    revtag?: string;
    paypalUsername?: string;
    wiseTag?: string;
    updatedAt?: string;
  } | null;
  isOAuthLink?: boolean;
}

/**
 * Reconciles an existing local/email-registered profile with incoming Supabase Auth
 * metadata (e.g., when Google Sign-In links to an existing email/password account).
 * - Always uses canonical `auth.users.id` and normalized lowercase email.
 * - Preserves an existing custom `fullName` and custom `avatarUrl` instead of
 *   overwriting them with Google's default profile name/photo.
 * - Honors explicit payout removals and keeps each bank account together.
 */
export function reconcileAccountProfileMerge(
  opts: ReconcileAccountProfileOptions
): UserProfile {
  const {
    canonicalUserId,
    existingProfile,
    existingRecordUpdatedAt,
    incomingMeta,
    remotePayout,
    isOAuthLink = false,
  } = opts;

  const normalizedEmail = (opts.email || incomingMeta.email || existingProfile?.email || '')
    .trim()
    .toLowerCase();

  const metaUpdatedAt =
    typeof incomingMeta.profile_updated_at === 'string'
      ? Date.parse(incomingMeta.profile_updated_at)
      : 0;
  const recUpdatedAt = existingRecordUpdatedAt ? Date.parse(existingRecordUpdatedAt) : 0;
  const hasNewerQuotaProfileMeta = metaUpdatedAt > 0 && metaUpdatedAt > recUpdatedAt;

  const existingCustomName =
    typeof existingProfile?.fullName === 'string' && existingProfile.fullName.trim().length > 0
      ? existingProfile.fullName.trim()
      : undefined;
  const incomingName =
    typeof incomingMeta.full_name === 'string' && incomingMeta.full_name.trim().length > 0
      ? incomingMeta.full_name.trim()
      : typeof incomingMeta.name === 'string' && incomingMeta.name.trim().length > 0
        ? incomingMeta.name.trim()
        : undefined;

  const derivedName = isOAuthLink
    ? existingCustomName ||
      incomingName ||
      (normalizedEmail ? deriveDisplayNameFromEmail(normalizedEmail) : 'QuotaPay User')
    : (hasNewerQuotaProfileMeta ? incomingName : undefined) ||
      existingCustomName ||
      incomingName ||
      (normalizedEmail ? deriveDisplayNameFromEmail(normalizedEmail) : 'QuotaPay User');

  const metaAvatarUrl =
    typeof incomingMeta.avatar_url === 'string' && incomingMeta.avatar_url.trim().length > 0
      ? incomingMeta.avatar_url.trim()
      : typeof incomingMeta.picture === 'string' && incomingMeta.picture.trim().length > 0
        ? incomingMeta.picture.trim()
        : undefined;
  const existingAvatarUrl =
    typeof existingProfile?.avatarUrl === 'string' && existingProfile.avatarUrl.trim().length > 0
      ? existingProfile.avatarUrl.trim()
      : undefined;

  // Never overwrite an existing custom uploaded avatar with Google's default photo
  const avatarUrl = isOAuthLink
    ? existingAvatarUrl || metaAvatarUrl
    : (hasNewerQuotaProfileMeta ? metaAvatarUrl : undefined) || existingAvatarUrl || metaAvatarUrl;

  const metaIbanHolder =
    typeof incomingMeta.iban_holder_name === 'string' &&
    incomingMeta.iban_holder_name.trim().length > 0
      ? incomingMeta.iban_holder_name.trim()
      : typeof incomingMeta.account_holder === 'string' &&
          incomingMeta.account_holder.trim().length > 0
        ? incomingMeta.account_holder.trim()
        : undefined;

  // Choose the bank account as one unit. Pairing a new IBAN with an old
  // beneficiary would make an incomplete update look ready for payment.
  const storedBank = existingProfile?.bankAccount;
  const useMetaBank = !storedBank?.iban || (hasNewerQuotaProfileMeta && 'iban' in incomingMeta);
  const bank = remotePayout ?? (useMetaBank
    ? {
        iban: typeof incomingMeta.iban === 'string' ? incomingMeta.iban.trim() : undefined,
        bankName: typeof incomingMeta.bank_name === 'string' ? incomingMeta.bank_name.trim() : '',
        ibanHolderName: metaIbanHolder,
      }
    : {
        iban: storedBank?.iban,
        bankName: storedBank?.bankName,
        ibanHolderName: storedBank?.ibanHolderName || storedBank?.accountHolder,
      });
  const resolvedBank: BankAccount | undefined = bank.iban
    ? {
        iban: bank.iban.replace(/\s+/g, '').toUpperCase(),
        bankName: bank.bankName || '',
        accountHolder: bank.ibanHolderName || '',
        ibanHolderName: bank.ibanHolderName,
        isSepaInstantSupported: true,
      }
    : undefined;

  const legacyHandle = (key: string, stored?: string) => {
    const value = typeof incomingMeta[key] === 'string' ? incomingMeta[key] : undefined;
    return hasNewerQuotaProfileMeta && key in incomingMeta ? value : stored || value;
  };
  const handles = existingProfile?.paymentHandles;
  const resolvedHandles = normalizePaymentHandles(remotePayout
    ? {
        revolutTag: remotePayout.revtag,
        paypalUsername: remotePayout.paypalUsername,
        wiseTag: remotePayout.wiseTag,
      }
    : {
        revolutTag: legacyHandle('revolut_tag', handles?.revolutTag),
        paypalUsername: legacyHandle('paypal_username', handles?.paypalUsername),
        wiseTag: legacyHandle('wise_tag', handles?.wiseTag),
      });

  return adaptUserProfileToCurrentSchema(
    {
      ...(existingProfile || {}),
      id: canonicalUserId || existingProfile?.id || `user_google_${Date.now()}`,
      fullName: derivedName,
      email: normalizedEmail || existingProfile?.email,
      phoneNumber:
        (hasNewerQuotaProfileMeta ? incomingMeta.phone : undefined) ||
        opts.phone ||
        existingProfile?.phoneNumber ||
        incomingMeta.phone ||
        '',
      avatarUrl,
      bankAccount: resolvedBank,
      paymentHandles: resolvedHandles,
      kycStatus: existingProfile?.kycStatus || (resolvedBank ? 'verified' : 'unverified'),
      isOrganizerEligible: true,
      createdAt: opts.createdAt || existingProfile?.createdAt || new Date().toISOString(),
    },
    existingProfile || undefined
  );
}

export class AuthService {
  private static currentSession: AuthSession | null = null;
  private static quotaAccountsTableAvailable: boolean | null = null;
  private static inFlightSessionEnsure: Promise<EnsureSupabaseSessionResult> | null = null;
  private static inFlightSessionEnsureKey: string | null = null;
  private static inFlightOAuthByKey: Map<string, Promise<AuthResponse>> = new Map();

  private static syncRealSupabaseTokensToBackup(
    sbSession: SupabaseSession,
    expectedUserId?: string | null
  ): void {
    const existing = this.currentSession || this.readPersistedSessionBackup();
    if (!existing) return;
    if (expectedUserId && existing.user?.id && existing.user.id !== expectedUserId) return;
    if (existing.user?.id && sbSession.user?.id && existing.user.id !== sbSession.user.id) return;

    const updated: AuthSession = {
      ...existing,
      token: sbSession.access_token,
      refreshToken: sbSession.refresh_token,
      supabaseExpiresAt: getSupabaseExpiryMs(sbSession),
      expiresAt: Date.now() + SLIDING_SESSION_TTL_MS,
      lastRenewedAt: new Date().toISOString(),
      appVersion: ENV.APP_VERSION,
      schemaVersion: AUTH_SCHEMA_VERSION,
    };
    this.persistSessionCookieBackup(updated);
  }

  /**
   * Ensures a valid, non-expired Supabase JWT session is loaded and persisted.
   * Deduplicates concurrent calls (single-flight) so Supabase's single-use rotating
   * refresh tokens are never consumed twice by overlapping boot/sync/foreground triggers.
   *
   * Security: never bypasses auth or accepts fake `jwt_quota_`/`rt_quota_` placeholders.
   * Only genuine Supabase-issued tokens are passed to `setSession`/`refreshSession`,
   * and `expectedUserId` is strictly enforced to prevent cross-account leaks.
   */
  public static async ensureActiveSupabaseSession(
    expectedUserId?: string | null,
    fallbackSession?: Partial<AuthSession> | null
  ): Promise<EnsureSupabaseSessionResult> {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return { session: null, status: 'offline' };
    }

    const flightKey = expectedUserId || '__any__';
    if (this.inFlightSessionEnsure && this.inFlightSessionEnsureKey === flightKey) {
      return this.inFlightSessionEnsure;
    }

    const task = this.resolveActiveSupabaseSession(supabase, expectedUserId, fallbackSession).finally(
      () => {
        if (this.inFlightSessionEnsure === task) {
          this.inFlightSessionEnsure = null;
          this.inFlightSessionEnsureKey = null;
        }
      }
    );

    this.inFlightSessionEnsure = task;
    this.inFlightSessionEnsureKey = flightKey;
    return task;
  }

  private static async resolveActiveSupabaseSession(
    supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
    expectedUserId?: string | null,
    fallbackSession?: Partial<AuthSession> | null
  ): Promise<EnsureSupabaseSessionResult> {
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      const active = sessionData?.session ?? null;

      if (active?.user?.id) {
        if (expectedUserId && active.user.id !== expectedUserId) {
          return { session: null, status: 'mismatch', error: 'Session user mismatch' };
        }

        const expiryMs = getSupabaseExpiryMs(active);
        const now = Date.now();
        const isExpiringSoon =
          typeof expiryMs === 'number' && expiryMs - now < SUPABASE_EXPIRY_LEEWAY_MS;

        if (!isExpiringSoon) {
          this.syncRealSupabaseTokensToBackup(active, expectedUserId);
          return { session: active, status: 'valid' };
        }

        // Proactively refresh expiring/expired JWT
        const { data: refreshedData, error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr && refreshedData?.session?.user?.id) {
          if (expectedUserId && refreshedData.session.user.id !== expectedUserId) {
            return { session: null, status: 'mismatch', error: 'Session user mismatch' };
          }
          this.syncRealSupabaseTokensToBackup(refreshedData.session, expectedUserId);
          return { session: refreshedData.session, status: 'refreshed' };
        }

        // If refresh failed transiently (network) and JWT hasn't actually expired yet, keep using it
        if (
          typeof expiryMs === 'number' &&
          expiryMs > now &&
          !isTerminalSupabaseAuthError(refreshErr)
        ) {
          return { session: active, status: 'valid' };
        }

        if (isTerminalSupabaseAuthError(refreshErr)) {
          return {
            session: null,
            status: 'expired',
            error: 'Session expired — please sign in again to sync.',
          };
        }

        return {
          session: null,
          status: 'offline',
          error: refreshErr?.message || 'Unable to reach server to refresh session.',
        };
      }

      if (sessionErr && isTerminalSupabaseAuthError(sessionErr)) {
        // Fall through to attempt recovery from real persisted backup tokens below
        console.warn('[Auth] getSession returned terminal error, checking backup tokens:', sessionErr.message);
      }

      // Supabase storage has no session — try restoring from genuine Supabase tokens in Quota backup
      const backup = this.currentSession || this.readPersistedSessionBackup();
      const candidate = fallbackSession?.token ? fallbackSession : backup;
      const candidateUserId = candidate?.user?.id;
      const candidateMatchesUser =
        !expectedUserId || !candidateUserId || candidateUserId === expectedUserId;

      if (
        candidateMatchesUser &&
        isRealSupabaseRefreshToken(candidate?.refreshToken)
      ) {
        if (isRealSupabaseAccessToken(candidate?.token)) {
          const { data: restoredData, error: restoreErr } = await supabase.auth.setSession({
            access_token: candidate.token,
            refresh_token: candidate.refreshToken,
          });
          if (!restoreErr && restoredData?.session?.user?.id) {
            if (expectedUserId && restoredData.session.user.id !== expectedUserId) {
              return { session: null, status: 'mismatch', error: 'Session user mismatch' };
            }
            this.syncRealSupabaseTokensToBackup(restoredData.session, expectedUserId);
            return { session: restoredData.session, status: 'restored' };
          }
          if (restoreErr && !isTerminalSupabaseAuthError(restoreErr)) {
            return {
              session: null,
              status: 'offline',
              error: restoreErr.message || 'Unable to reach server to restore session.',
            };
          }
        }

        // Access token was missing or rejected/expired — try refreshing with the real refresh_token
        const { data: refreshedFromBackup, error: backupRefreshErr } =
          await supabase.auth.refreshSession({
            refresh_token: candidate.refreshToken,
          });
        if (!backupRefreshErr && refreshedFromBackup?.session?.user?.id) {
          if (expectedUserId && refreshedFromBackup.session.user.id !== expectedUserId) {
            return { session: null, status: 'mismatch', error: 'Session user mismatch' };
          }
          this.syncRealSupabaseTokensToBackup(refreshedFromBackup.session, expectedUserId);
          return { session: refreshedFromBackup.session, status: 'refreshed' };
        }

        if (isTerminalSupabaseAuthError(backupRefreshErr)) {
          return {
            session: null,
            status: 'expired',
            error: 'Session expired — please sign in again to sync.',
          };
        }

        if (backupRefreshErr) {
          return {
            session: null,
            status: 'offline',
            error: backupRefreshErr.message || 'Unable to reach server to refresh session.',
          };
        }
      }

      return {
        session: null,
        status: 'missing',
        error: 'Session expired — please sign in again to sync.',
      };
    } catch (err: any) {
      return {
        session: null,
        status: 'offline',
        error: err?.message || 'Unable to verify Supabase session.',
      };
    }
  }

  private static async getAuthenticatedSupabaseSession(): Promise<SupabaseSession | null> {
    const result = await this.ensureActiveSupabaseSession();
    return result.session;
  }

  private static loadLocalEncryptedVault(): Record<string, EncryptedAccountRecord> {
    try {
      const raw = getPersistentItemSync(ACCOUNTS_VAULT_KEY);
      if (raw) {
        return JSON.parse(raw) as Record<string, EncryptedAccountRecord>;
      }
    } catch {}
    return {};
  }

  private static saveRecordToLocalVault(record: EncryptedAccountRecord): void {
    const vault = this.loadLocalEncryptedVault();
    vault[record.emailSha256] = record;
    setPersistentItemSync(ACCOUNTS_VAULT_KEY, JSON.stringify(vault));
  }

  public static buildEncryptedRecord(
    identifier: string,
    profile: UserProfile,
    passwordHash: string,
    provider: EncryptedAccountRecord['provider'] = 'email'
  ): EncryptedAccountRecord {
    const normalized = identifier.trim().toLowerCase();
    const emailSha = sha256Hex(normalized);
    const keyMaterial = deriveProfileEnvelopeKey(normalized, passwordHash);
    const safeProfile = stripLargeAvatarForCloud(profile);
    const encryptedProfile = encryptSensitivePayload(
      JSON.stringify(safeProfile),
      keyMaterial
    );
    return {
      emailSha256: emailSha,
      userId: profile.id,
      passwordHash,
      encryptedProfile,
      provider,
      updatedAt: new Date().toISOString(),
      displayName: safeProfile.fullName || null,
      avatarUrl: safeProfile.avatarUrl ?? null,
      avatarUpdatedAt: safeProfile.avatarUpdatedAt ?? null,
    };
  }

  public static decryptRecordProfile(
    identifier: string,
    record: EncryptedAccountRecord
  ): UserProfile | null {
    const normalized = identifier.trim().toLowerCase();
    const keyMaterial = deriveProfileEnvelopeKey(normalized, record.passwordHash);
    const decryptedJson = decryptSensitivePayload(record.encryptedProfile, keyMaterial);
    if (!decryptedJson) {
      return null;
    }
    try {
      const parsed = JSON.parse(decryptedJson) as Partial<UserProfile> & Record<string, unknown>;
      return adaptUserProfileToCurrentSchema(parsed);
    } catch {
      return null;
    }
  }

  /**
   * Persists the salted PBKDF2 password hash + encrypted profile locally and, when
   * an authenticated Supabase session exists, syncs metadata safely without 404/400 REST calls.
   */
  public static async saveEncryptedAccountToDatabase(
    record: EncryptedAccountRecord
  ): Promise<boolean> {
    this.saveRecordToLocalVault(record);

    const supabase = getSupabaseClient();
    const activeSession = await this.getAuthenticatedSupabaseSession();
    if (!supabase || !activeSession?.user?.id) {
      return true;
    }

    if (this.quotaAccountsTableAvailable === true || this.quotaAccountsTableAvailable === null) {
      try {
        const basePayload = {
          email_sha256: record.emailSha256,
          // Always bind writes to the active authenticated Supabase user so strict RLS passes
          user_id: activeSession.user.id,
          password_hash: record.passwordHash,
          encrypted_profile: record.encryptedProfile,
          provider: record.provider,
          schema_version: AUTH_SCHEMA_VERSION,
          updated_at: record.updatedAt,
        };
        const extendedPayload = {
          ...basePayload,
          ...(record.displayName !== undefined ? { display_name: record.displayName } : {}),
          ...(record.avatarUrl !== undefined ? { avatar_url: record.avatarUrl } : {}),
          ...(record.avatarUpdatedAt !== undefined
            ? { avatar_updated_at: record.avatarUpdatedAt }
            : {}),
        };
        let { error } = await supabase
          .from('quota_accounts')
          .upsert(extendedPayload, { onConflict: 'email_sha256' });

        // Graceful fallback if optional avatar columns have not been migrated yet
        if (error && (error.code === '42703' || error.code === 'PGRST204')) {
          const retry = await supabase
            .from('quota_accounts')
            .upsert(basePayload, { onConflict: 'email_sha256' });
          error = retry.error;
        }

        if (!error) {
          this.quotaAccountsTableAvailable = true;
          return true;
        }
        const msg = String(error.message || '');
        if (
          error.code === 'PGRST205' ||
          error.code === 'PGRST116' ||
          error.code === '42P01' ||
          msg.includes('quota_accounts') ||
          msg.includes('404')
        ) {
          this.quotaAccountsTableAvailable = false;
        }
      } catch {
        this.quotaAccountsTableAvailable = false;
      }
    }

    return true;
  }

  /**
   * Fetches an encrypted account record from the local encrypted cache or Supabase PostgreSQL
   * only when an authenticated Supabase session exists and `quota_accounts` is available.
   */
  public static async fetchEncryptedAccountFromDatabase(
    identifier: string
  ): Promise<EncryptedAccountRecord | null> {
    const normalized = identifier.trim().toLowerCase();
    const emailSha = sha256Hex(normalized);
    const localRecord = this.loadLocalEncryptedVault()[emailSha] || null;

    const supabase = getSupabaseClient();
    const activeSession = await this.getAuthenticatedSupabaseSession();
    if (!supabase || !activeSession?.user?.id || this.quotaAccountsTableAvailable === false) {
      return localRecord;
    }

    try {
      const { data, error } = await supabase
        .from('quota_accounts')
        .select('*')
        .eq('email_sha256', emailSha)
        .limit(1);

      if (!error && Array.isArray(data) && data.length > 0) {
        this.quotaAccountsTableAvailable = true;
        const row = data[0];
        const cloudRecord: EncryptedAccountRecord = {
          emailSha256: row.email_sha256,
          userId: row.user_id,
          passwordHash: row.password_hash,
          encryptedProfile: row.encrypted_profile,
          provider: row.provider || 'email',
          updatedAt: row.updated_at || new Date().toISOString(),
          displayName: typeof row.display_name === 'string' ? row.display_name : null,
          avatarUrl: typeof row.avatar_url === 'string' ? row.avatar_url : null,
          avatarUpdatedAt:
            typeof row.avatar_updated_at === 'string' ? row.avatar_updated_at : null,
        };
        this.saveRecordToLocalVault(cloudRecord);
        return cloudRecord;
      }
      const msg = String(error?.message || '');
      if (
        error &&
        (error.code === 'PGRST205' ||
          error.code === 'PGRST116' ||
          error.code === '42P01' ||
          msg.includes('quota_accounts') ||
          msg.includes('404'))
      ) {
        this.quotaAccountsTableAvailable = false;
      }
    } catch {
      this.quotaAccountsTableAvailable = false;
    }

    return localRecord;
  }

  public static persistSessionCookieBackup(session: AuthSession): void {
    this.currentSession = session;
    setPersistentItemSync(SESSION_COOKIE_BACKUP_KEY, JSON.stringify(session));
  }

  public static readPersistedSessionBackup(): AuthSession | null {
    purgeLegacyPreResetSessionsOnce();
    try {
      const raw = getPersistentItemSync(SESSION_COOKIE_BACKUP_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AuthSession>;
      if (!parsed || !parsed.user || typeof parsed.user !== 'object') {
        return null;
      }
      const adaptedUser = adaptUserProfileToCurrentSchema(
        parsed.user as Partial<UserProfile> & Record<string, unknown>
      );
      const now = Date.now();
      return {
        token: parsed.token || `jwt_quota_${adaptedUser.id}_${now}`,
        refreshToken: parsed.refreshToken || `rt_quota_${adaptedUser.id}_${now}`,
        expiresAt: now + SLIDING_SESSION_TTL_MS,
        ...(typeof parsed.supabaseExpiresAt === 'number'
          ? { supabaseExpiresAt: parsed.supabaseExpiresAt }
          : {}),
        lastRenewedAt: new Date(now).toISOString(),
        appVersion: ENV.APP_VERSION,
        schemaVersion: AUTH_SCHEMA_VERSION,
        provider: parsed.provider || 'email',
        user: adaptedUser,
      };
    } catch {
      return null;
    }
  }

  public static isValidEmail(email: string): boolean {
    if (!email) return false;
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(email.trim().toLowerCase());
  }

  public static isValidPassword(password: string): { valid: boolean; error?: string } {
    if (!password || password.length < 6) {
      return { valid: false, error: 'Password must be at least 6 characters' };
    }
    return { valid: true };
  }

  /**
   * Atomically tears down the active local & Supabase Auth session before signing out
   * or switching accounts, and clears stale web OAuth callback parameters so reloading
   * can never silently re-hydrate a previous Google OAuth session.
   */
  public static async teardownActiveSessionBeforeSwitch(): Promise<void> {
    this.currentSession = null;
    removePersistentItemSync(SESSION_COOKIE_BACKUP_KEY);

    const supabase = getSupabaseClient();
    let failed = false;
    if (supabase) {
      try {
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        // Network revocation can fail after the local sign-out succeeded.
        if (error) {
          const check = await supabase.auth.getSession();
          failed = !!check.error || !!check.data.session;
        }
      } catch {
        failed = true;
      }
    }

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const ls = window.localStorage;
        if (ls) {
          const keysToRemove: string[] = [];
          for (let i = 0; i < ls.length; i++) {
            const k = ls.key(i);
            if (k && k.startsWith('sb-') && (k.endsWith('-auth-token') || k.endsWith('-auth-token-code-verifier'))) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => removePersistentItemSync(k));
        }
      } catch {}

      try {
        const href = window.location?.href || '';
        const hasOAuthArtifacts =
          /[?#&]code=/.test(href) ||
          /[?#&]access_token=/.test(href) ||
          /[?#&]refresh_token=/.test(href) ||
          /[?#&]error_description=/.test(href) ||
          window.location?.pathname?.includes('/auth/callback');
        if (hasOAuthArtifacts && window.history?.replaceState) {
          const cleanPath = window.location.pathname?.includes('/auth/callback')
            ? '/login'
            : window.location.pathname || '/';
          window.history.replaceState({}, '', cleanPath);
        }
      } catch {}
    }
    if (failed) throw new Error('Local session teardown failed');
  }

  /**
   * Sign In with Email & Password — verifies against Supabase Auth first so every
   * manual user gets a real `auth.users.id` UUID + live JWT for cloud persistence.
   * Never leaves a previous Google session active or leaks its avatar.
   */
  public static async signInWithEmail(params: SignInParams): Promise<AuthResponse> {
    const normalizedEmail = params.email.trim().toLowerCase();

    if (!this.isValidEmail(normalizedEmail)) {
      return { success: false, error: 'Invalid email address' };
    }

    if (!params.password) {
      return { success: false, error: 'Password is required' };
    }

    // Always tear down any active session (e.g., Google OAuth) BEFORE signInWithPassword
    await this.teardownActiveSessionBeforeSwitch();

    const supabase = getSupabaseClient();
    if (supabase) {
      let signInData: { user: SupabaseUser | null; session: SupabaseSession | null } | null = null;
      let signInError: { message?: string } | null = null;

      try {
        const result = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: params.password,
        });
        signInData = result.data;
        signInError = result.error;
      } catch (err: any) {
        signInError = { message: err?.message || 'Unable to sign in. Please try again.' };
      }

      if (!signInError && signInData?.user?.id) {
        const sbUser = signInData.user;
        const sbSession = signInData.session;
        const meta = (sbUser.user_metadata || {}) as Record<string, any>;
        const existingRec = await this.fetchEncryptedAccountFromDatabase(normalizedEmail);
        const existingProfile = existingRec
          ? this.decryptRecordProfile(normalizedEmail, existingRec)
          : null;

        const metaHandles = normalizePaymentHandles({
          revolutTag: typeof meta.revolut_tag === 'string' ? meta.revolut_tag : undefined,
          paypalUsername: typeof meta.paypal_username === 'string' ? meta.paypal_username : undefined,
          wiseTag: typeof meta.wise_tag === 'string' ? meta.wise_tag : undefined,
        });

        const metaBank: BankAccount | undefined =
          typeof meta.iban === 'string' && meta.iban.trim().length > 0
            ? {
                iban: meta.iban.replace(/\s+/g, '').toUpperCase(),
                bankName: meta.bank_name || '',
                accountHolder: meta.iban_holder_name || meta.account_holder || '',
                isSepaInstantSupported: true,
              }
            : undefined;

        const signInAvatarMeta = extractCloudAvatarMeta(meta);
        const reconciledSignInAvatar = reconcileAvatarState({
          localAvatarUrl: existingProfile?.avatarUrl ?? existingRec?.avatarUrl,
          localAvatarUpdatedAt: existingProfile?.avatarUpdatedAt ?? existingRec?.avatarUpdatedAt,
          cloudAvatarUrl: signInAvatarMeta.cloudAvatarUrl,
          cloudAvatarUpdatedAt: signInAvatarMeta.cloudAvatarUpdatedAt,
          cloudExplicitlyRemoved: signInAvatarMeta.cloudExplicitlyRemoved,
          oauthFallbackAvatarUrl: signInAvatarMeta.oauthFallbackAvatarUrl,
        });

        const profile = adaptUserProfileToCurrentSchema(
          {
            ...(existingProfile || {}),
            id: sbUser.id,
            fullName:
              existingProfile?.fullName ||
              meta.full_name ||
              meta.name ||
              normalizedEmail.split('@')[0],
            email: sbUser.email || normalizedEmail,
            phoneNumber: sbUser.phone || meta.phone || existingProfile?.phoneNumber || '',
            avatarUrl: reconciledSignInAvatar.avatarUrl,
            avatarUpdatedAt: reconciledSignInAvatar.avatarUpdatedAt,
            bankAccount: existingProfile?.bankAccount || metaBank,
            paymentHandles: existingProfile?.paymentHandles || metaHandles,
            createdAt: sbUser.created_at || existingProfile?.createdAt || new Date().toISOString(),
          },
          existingProfile || undefined
        );

        const pwHash = hashPassword(params.password);
        const encryptedRec = this.buildEncryptedRecord(
          normalizedEmail,
          profile,
          pwHash,
          'email'
        );
        await this.saveEncryptedAccountToDatabase(encryptedRec);

        const session = this.createSession(
          profile,
          'email',
          sbSession?.access_token,
          sbSession?.refresh_token,
          getSupabaseExpiryMs(sbSession)
        );
        this.persistSessionCookieBackup(session);
        return { success: true, session, user: profile };
      }

      // One-time upgrade path for legacy pre-fix local-only manual accounts (`user_<timestamp>`)
      const errMsg = String(signInError?.message || '');
      const isEmailUnconfirmed = /email not confirmed/i.test(errMsg);
      if (!isEmailUnconfirmed) {
        const localRec = this.loadLocalEncryptedVault()[sha256Hex(normalizedEmail)] || null;
        if (
          localRec &&
          typeof localRec.userId === 'string' &&
          localRec.userId.startsWith('user_') &&
          verifyPassword(params.password, localRec.passwordHash)
        ) {
          const legacyProfile = this.decryptRecordProfile(normalizedEmail, localRec);
          try {
            const { data: migratedData, error: migratedErr } = await supabase.auth.signUp({
              email: normalizedEmail,
              password: params.password,
              options: {
                data: {
                  full_name: legacyProfile?.fullName || normalizedEmail.split('@')[0],
                  phone: legacyProfile?.phoneNumber || '',
                  ...(legacyProfile?.bankAccount?.iban
                    ? {
                        iban: legacyProfile.bankAccount.iban,
                        bank_name: legacyProfile.bankAccount.bankName,
                        account_holder: legacyProfile.bankAccount.accountHolder,
                      }
                    : {}),
                  ...(legacyProfile?.paymentHandles?.revolutTag
                    ? { revolut_tag: legacyProfile.paymentHandles.revolutTag }
                    : {}),
                  ...(legacyProfile?.paymentHandles?.paypalUsername
                    ? { paypal_username: legacyProfile.paymentHandles.paypalUsername }
                    : {}),
                  ...(legacyProfile?.paymentHandles?.wiseTag
                    ? { wise_tag: legacyProfile.paymentHandles.wiseTag }
                    : {}),
                },
              },
            });
            if (!migratedErr && migratedData?.user?.id && migratedData?.session?.access_token) {
              const upgradedProfile = adaptUserProfileToCurrentSchema({
                ...(legacyProfile || {}),
                id: migratedData.user.id,
                email: normalizedEmail,
              });
              const updatedRec = this.buildEncryptedRecord(
                normalizedEmail,
                upgradedProfile,
                localRec.passwordHash,
                'email'
              );
              await this.saveEncryptedAccountToDatabase(updatedRec);
              const session = this.createSession(
                upgradedProfile,
                'email',
                migratedData.session.access_token,
                migratedData.session.refresh_token,
                getSupabaseExpiryMs(migratedData.session)
              );
              this.persistSessionCookieBackup(session);
              return { success: true, session, user: upgradedProfile };
            }
            if (!migratedErr && migratedData?.user?.id && !migratedData?.session) {
              return {
                success: false,
                error: 'Please check your email to confirm your account before signing in.',
              };
            }
          } catch {}
        }
      }

      return {
        success: false,
        error: errMsg || 'Incorrect email or password',
      };
    }

    // Offline-only fallback when Supabase is not configured at all
    const dbRecord = this.loadLocalEncryptedVault()[sha256Hex(normalizedEmail)] || null;
    if (dbRecord) {
      const validPass = verifyPassword(params.password, dbRecord.passwordHash);
      if (!validPass) {
        return { success: false, error: 'Incorrect email or password' };
      }
      const decryptedProfile = this.decryptRecordProfile(normalizedEmail, dbRecord);
      const profile = adaptUserProfileToCurrentSchema({
        ...(decryptedProfile || {}),
        id: decryptedProfile?.id || dbRecord.userId,
        email: normalizedEmail,
      });
      const session = this.createSession(profile, dbRecord.provider || 'email');
      this.persistSessionCookieBackup(session);
      return { success: true, session, user: profile };
    }

    return {
      success: false,
      error: 'Account not found. Please register your account first.',
    };
  }

  /**
   * Deterministic email confirmation landing URL (`https://quotapay.me/auth/confirm`).
   * Uses `quotapay.me` so App Links / Universal Links intercept it cleanly on mobile
   * and web never exposes the raw `*.supabase.co` URL.
   */
  public static getEmailConfirmRedirectUri(): string {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
      const origin = window.location.origin.replace(/\/+$/, '');
      if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        return `${origin}/auth/confirm`;
      }
    }
    return 'https://quotapay.me/auth/confirm';
  }

  /**
   * Verifies a Supabase `token_hash` email confirmation link using `verifyOtp`.
   * Always tears down any existing local session (e.g. a lingering Google browser session)
   * FIRST so the newly confirmed email account never collides with a prior account.
   */
  public static async verifyEmailTokenHash(
    tokenHash: string,
    rawType?: string | null
  ): Promise<AuthResponse & { alreadyVerified?: boolean }> {
    const cleanHash = tokenHash.trim();
    if (!cleanHash) {
      return { success: false, error: 'Missing confirmation token.' };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        error: 'Unable to verify email while offline. Please check your connection.',
      };
    }

    // Critical: clear any pre-existing session (e.g., Google OAuth) before verifying the new account
    await this.teardownActiveSessionBeforeSwitch();

    const primaryType: 'email' | 'signup' =
      rawType && rawType.trim().toLowerCase() === 'email' ? 'email' : 'signup';
    const fallbackType: 'email' | 'signup' = primaryType === 'signup' ? 'email' : 'signup';

    const attemptVerify = async (verifyType: 'email' | 'signup') =>
      supabase.auth.verifyOtp({
        token_hash: cleanHash,
        type: verifyType,
      });

    try {
      let { data, error } = await attemptVerify(primaryType);
      // Only retry fallback type if Supabase rejected the primary OTP type
      if (error && !data?.session?.user) {
        const msg = String(error.message || '');
        if (/type|otp/i.test(msg)) {
          const fallbackRes = await attemptVerify(fallbackType);
          if (!fallbackRes.error && fallbackRes.data?.user) {
            data = fallbackRes.data;
            error = null;
          }
        }
      }

      if (error) {
        const msg = String(error.message || '');
        const isExpiredOrUsed = /expired|invalid|already|consumed/i.test(msg);
        return {
          success: false,
          alreadyVerified: isExpiredOrUsed,
          error: isExpiredOrUsed
            ? 'This confirmation link has already been used or has expired. If you already tapped it, you can sign in right away.'
            : msg || 'Email confirmation failed. Please try signing in.',
        };
      }

      const confirmedUser = data?.session?.user || data?.user;
      if (!confirmedUser) {
        return {
          success: false,
          alreadyVerified: true,
          error: 'Your email may already be confirmed. Please sign in to continue.',
        };
      }

      return await this.syncSupabaseUserToQuotaAccount(confirmedUser, data?.session || null);
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to verify email confirmation link.',
      };
    }
  }

  /**
   * Resends the signup confirmation email (with both HTTPS token_hash link and 6-digit OTP).
   */
  public static async resendSignupConfirmation(
    email: string
  ): Promise<{ success: boolean; error?: string }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    if (!this.isValidEmail(normalizedEmail)) {
      return { success: false, error: 'Invalid email address' };
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      return { success: false, error: 'Unable to resend email while offline.' };
    }
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: normalizedEmail,
        options: {
          emailRedirectTo: this.getEmailConfirmRedirectUri(),
        },
      });
      if (error) {
        return { success: false, error: error.message || 'Could not resend confirmation email.' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Could not resend confirmation email.' };
    }
  }

  /**
   * Verifies a 6-digit email OTP confirmation code (prefetch-proof fallback).
   */
  public static async verifyEmailOtpCode(
    email: string,
    code: string
  ): Promise<AuthResponse & { alreadyVerified?: boolean }> {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const cleanCode = (code || '').replace(/\s+/g, '').trim();
    if (!this.isValidEmail(normalizedEmail)) {
      return { success: false, error: 'Invalid email address' };
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      return { success: false, error: 'Please enter the 6-digit verification code.' };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        error: 'Unable to verify code while offline. Please check your connection.',
      };
    }

    await this.teardownActiveSessionBeforeSwitch();

    const attemptVerify = async (verifyType: 'signup' | 'email') =>
      supabase.auth.verifyOtp({
        email: normalizedEmail,
        token: cleanCode,
        type: verifyType,
      });

    try {
      let { data, error } = await attemptVerify('signup');
      if (error && !data?.session?.user) {
        const msg = String(error.message || '');
        if (/type|otp/i.test(msg)) {
          const fallbackRes = await attemptVerify('email');
          if (!fallbackRes.error && fallbackRes.data?.user) {
            data = fallbackRes.data;
            error = null;
          }
        }
      }

      if (error) {
        const msg = String(error.message || '');
        const isExpiredOrUsed = /expired|invalid|already|consumed/i.test(msg);
        return {
          success: false,
          alreadyVerified: isExpiredOrUsed,
          error: isExpiredOrUsed
            ? 'This verification code is invalid or expired. Request a new email or sign in if your account is already verified.'
            : msg || 'Verification failed. Please try again.',
        };
      }

      const confirmedUser = data?.session?.user || data?.user;
      if (!confirmedUser) {
        return {
          success: false,
          alreadyVerified: true,
          error: 'Your email may already be confirmed. Please sign in to continue.',
        };
      }

      return await this.syncSupabaseUserToQuotaAccount(confirmedUser, data?.session || null);
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to verify confirmation code.',
      };
    }
  }

  /**
   * Sign Up with Email, Password & optional Display Name:
   * - Hashes password with salted PBKDF2-HMAC-SHA256 (zero plaintext!)
   * - Encrypts profile with Encrypt-then-MAC and persists to Supabase PostgreSQL + Supabase Auth
   * - When email confirmation is required, returns `{ success: true, needsEmailConfirmation: true, pendingEmail }`
   *   so the UI can forward cleanly to the Check Your Email screen instead of showing an error banner.
   */
  public static async signUpWithEmail(params: SignUpParams): Promise<AuthResponse> {
    const normalizedEmail = params.email.trim().toLowerCase();

    if (!this.isValidEmail(normalizedEmail)) {
      return { success: false, error: 'Invalid email address' };
    }

    const passCheck = this.isValidPassword(params.password);
    if (!passCheck.valid) {
      return { success: false, error: passCheck.error };
    }

    const resolvedFullName =
      params.fullName && params.fullName.trim().length > 0
        ? params.fullName.trim()
        : deriveDisplayNameFromEmail(normalizedEmail);

    // Prevent overwriting an existing registered account with a different password
    const existingDbRecord = await this.fetchEncryptedAccountFromDatabase(normalizedEmail);
    if (existingDbRecord) {
      if (verifyPassword(params.password, existingDbRecord.passwordHash)) {
        return this.signInWithEmail({
          email: normalizedEmail,
          password: params.password,
        });
      }
      return {
        success: false,
        error: 'An account with this email already exists. Please sign in.',
      };
    }

    // Always tear down any active session (e.g., Google OAuth) before registering a new account
    await this.teardownActiveSessionBeforeSwitch();

    let resolvedUserId = `user_${Date.now()}`;
    let accessToken: string | undefined;
    let refreshToken: string | undefined;
    let supabaseExpiresAt: number | undefined;

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password: params.password,
          options: {
            emailRedirectTo: this.getEmailConfirmRedirectUri(),
            data: {
              full_name: resolvedFullName,
              phone: params.phoneNumber?.trim() || '',
            },
          },
        });
        if (error) {
          return {
            success: false,
            error: error.message || 'Unable to create account. Please try again.',
          };
        }
        if (!data?.user?.id) {
          return {
            success: false,
            error: 'Unable to create account. Please try again.',
          };
        }
        if (!data.session?.access_token) {
          return {
            success: true,
            needsEmailConfirmation: true,
            pendingEmail: normalizedEmail,
          };
        }
        resolvedUserId = data.user.id;
        accessToken = data.session.access_token;
        refreshToken = data.session.refresh_token;
        supabaseExpiresAt = getSupabaseExpiryMs(data.session);
      } catch (err: any) {
        return {
          success: false,
          error: err?.message || 'Unable to create account. Please try again.',
        };
      }
    }

    const newProfile = adaptUserProfileToCurrentSchema({
      id: resolvedUserId,
      fullName: resolvedFullName,
      email: normalizedEmail,
      phoneNumber: params.phoneNumber?.trim() || '',
      createdAt: new Date().toISOString(),
    });

    const passwordHash = hashPassword(params.password);
    const encryptedRecord = this.buildEncryptedRecord(
      normalizedEmail,
      newProfile,
      passwordHash,
      'email'
    );

    await this.saveEncryptedAccountToDatabase(encryptedRecord);

    const session = this.createSession(
      newProfile,
      'email',
      accessToken,
      refreshToken,
      supabaseExpiresAt
    );
    this.persistSessionCookieBackup(session);

    return { success: true, session, user: newProfile };
  }

  /**
   * Apple ID Sign In
   */
  public static async signInWithApple(): Promise<AuthResponse> {
    const vaultId = 'oauth:apple:privaterelay@appleid.com';
    const existingRec = await this.fetchEncryptedAccountFromDatabase(vaultId);
    const existingProfile = existingRec
      ? this.decryptRecordProfile(vaultId, existingRec)
      : null;

    const appleUser = adaptUserProfileToCurrentSchema(
      {
        ...(existingProfile || {}),
        id: existingProfile?.id || 'user_apple_id',
        fullName: existingProfile?.fullName || 'Apple Dining User',
        email: existingProfile?.email || 'privaterelay@appleid.com',
        kycStatus: 'verified',
        isOrganizerEligible: true,
      },
      existingProfile || undefined
    );

    const oauthTokenHash = existingRec?.passwordHash || hashPassword(vaultId);
    const rec = this.buildEncryptedRecord(vaultId, appleUser, oauthTokenHash, 'apple');
    await this.saveEncryptedAccountToDatabase(rec);

    const session = this.createSession(appleUser, 'apple');
    this.persistSessionCookieBackup(session);
    return { success: true, session, user: appleUser };
  }

  /**
   * Returns a deterministic OAuth callback URI for Web (`https://quotapay.me/auth/callback`
   * or `http://localhost:8081/auth/callback`) and Native (`quota://auth/callback`),
   * never falling back to `exp://` in standalone APK builds.
   */
  public static getGoogleOAuthRedirectUri(): string {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.location?.origin) {
        return `${window.location.origin.replace(/\/+$/, '')}/auth/callback`;
      }
      return 'https://quotapay.me/auth/callback';
    }

    const scheme = ENV.STRIPE_URL_SCHEME || 'quota';
    try {
      const uri = makeRedirectUri({
        scheme,
        path: 'auth/callback',
      });
      if (uri && !uri.startsWith('exp://') && uri.startsWith(`${scheme}://`)) {
        return uri;
      }
    } catch {
      // Fallback below
    }
    return `${scheme}://auth/callback`;
  }

  /**
   * Hydrates/upserts a Supabase-authenticated Google user into `quota_accounts`
   * and our persistent 365-day sliding session store.
   */
  public static async syncSupabaseUserToQuotaAccount(
    supabaseUser: SupabaseUser,
    supabaseSession?: Pick<SupabaseSession, 'access_token' | 'refresh_token' | 'expires_at'> | null
  ): Promise<AuthResponse> {
    const meta = (supabaseUser.user_metadata || {}) as Record<string, any>;
    const rawProvider = String(supabaseUser.app_metadata?.provider || '').toLowerCase();
    const resolvedProvider: AuthSession['provider'] =
      rawProvider === 'google'
        ? 'google'
        : rawProvider === 'apple'
          ? 'apple'
          : rawProvider === 'phone'
            ? 'phone'
            : rawProvider === 'email'
              ? 'email'
              : 'supabase';
    const normalizedEmail = (supabaseUser.email || meta.email || '').trim().toLowerCase();
    const vaultId = normalizedEmail || `oauth:${resolvedProvider}:${supabaseUser.id}`;

    const existingRec = await this.fetchEncryptedAccountFromDatabase(vaultId);
    const existingProfile = existingRec
      ? this.decryptRecordProfile(vaultId, existingRec)
      : null;

    // Pull authoritative per-user payout details from dedicated RLS-protected table
    const remotePayout = supabaseUser.id
      ? await PayoutSyncService.pullOwnPayoutDetails(supabaseUser.id)
      : null;

    const remotePayoutUpdatedAt = remotePayout?.updatedAt ? Date.parse(remotePayout.updatedAt) : 0;
    const recUpdatedAt = existingRec?.updatedAt ? Date.parse(existingRec.updatedAt) : 0;
    const isOAuthLink = resolvedProvider === 'google' || resolvedProvider === 'apple';

    const reconciledProfile = reconcileAccountProfileMerge({
      canonicalUserId: supabaseUser.id,
      email: normalizedEmail,
      phone: supabaseUser.phone,
      createdAt: supabaseUser.created_at,
      existingProfile,
      existingRecordUpdatedAt: existingRec?.updatedAt,
      incomingMeta: meta,
      remotePayout,
      isOAuthLink,
    });

    const avatarMeta = extractCloudAvatarMeta(meta);
    const reconciledAvatar = reconcileAvatarState({
      localAvatarUrl: existingProfile?.avatarUrl ?? existingRec?.avatarUrl,
      localAvatarUpdatedAt: existingProfile?.avatarUpdatedAt ?? existingRec?.avatarUpdatedAt,
      cloudAvatarUrl: avatarMeta.cloudAvatarUrl,
      cloudAvatarUpdatedAt: avatarMeta.cloudAvatarUpdatedAt,
      cloudExplicitlyRemoved: avatarMeta.cloudExplicitlyRemoved,
      oauthFallbackAvatarUrl: avatarMeta.oauthFallbackAvatarUrl,
    });

    const googleUser: UserProfile = {
      ...reconciledProfile,
      avatarUrl: reconciledAvatar.avatarUrl,
      avatarUpdatedAt: reconciledAvatar.avatarUpdatedAt,
    };

    // Only write back to local vault / quota_accounts when record is new, user_id reconciled,
    // or fields actually changed (prevents bumping local `updatedAt` with empty data).
    const didChangePayoutOrProfile =
      !existingRec ||
      !existingProfile ||
      existingRec.userId !== googleUser.id ||
      existingProfile.id !== googleUser.id ||
      existingProfile.fullName !== googleUser.fullName ||
      existingProfile.avatarUrl !== googleUser.avatarUrl ||
      existingProfile.avatarUpdatedAt !== googleUser.avatarUpdatedAt ||
      existingProfile.bankAccount?.iban !== googleUser.bankAccount?.iban ||
      existingProfile.bankAccount?.ibanHolderName !== googleUser.bankAccount?.ibanHolderName ||
      existingProfile.bankAccount?.bankName !== googleUser.bankAccount?.bankName ||
      existingProfile.paymentHandles?.revolutTag !== googleUser.paymentHandles?.revolutTag ||
      existingProfile.paymentHandles?.paypalUsername !== googleUser.paymentHandles?.paypalUsername ||
      existingProfile.paymentHandles?.wiseTag !== googleUser.paymentHandles?.wiseTag ||
      remotePayoutUpdatedAt > recUpdatedAt;

    if (didChangePayoutOrProfile) {
      const oauthTokenHash =
        existingRec?.passwordHash ||
        hashPassword(`oauth:${resolvedProvider}:${supabaseUser.id}:${vaultId}`);
      const rec = this.buildEncryptedRecord(vaultId, googleUser, oauthTokenHash, resolvedProvider);
      await this.saveEncryptedAccountToDatabase(rec);
    }

    const session = this.createSession(
      googleUser,
      resolvedProvider,
      supabaseSession?.access_token,
      supabaseSession?.refresh_token,
      getSupabaseExpiryMs(supabaseSession)
    );
    this.persistSessionCookieBackup(session);
    return { success: true, session, user: googleUser };
  }

  /**
   * Completes a Supabase OAuth flow from a callback URL containing either
   * `?code=...` (PKCE) or `#access_token=...&refresh_token=...` (implicit).
   */
  public static async completeOAuthFromUrl(url: string): Promise<AuthResponse> {
    const params = parseOAuthCallbackParams(url);

    if (params.error || params.errorDescription) {
      const rawMsg = params.errorDescription || params.error || 'OAuth authentication failed';
      try {
        return { success: false, error: decodeURIComponent(rawMsg.replace(/\+/g, ' ')) };
      } catch {
        return { success: false, error: rawMsg };
      }
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return { success: false, error: 'Supabase is not configured.' };
    }

    const dedupeKey = params.code
      ? `code:${params.code}`
      : params.accessToken
        ? `at:${params.accessToken.slice(0, 24)}`
        : null;

    if (dedupeKey && this.inFlightOAuthByKey.has(dedupeKey)) {
      return this.inFlightOAuthByKey.get(dedupeKey)!;
    }

    const execute = async (): Promise<AuthResponse> => {
      if (params.code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(params.code);
        if (!error && data?.user && data?.session) {
          return this.syncSupabaseUserToQuotaAccount(data.user, data.session);
        }
        // If another handler already exchanged this single-use PKCE code, recover the established session
        try {
          const { data: existing } = await supabase.auth.getSession();
          if (existing?.session?.user) {
            return this.syncSupabaseUserToQuotaAccount(existing.session.user, existing.session);
          }
        } catch {}
        return {
          success: false,
          error: error?.message || 'Failed to complete Google sign-in.',
        };
      }

      if (params.accessToken && params.refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: params.accessToken,
          refresh_token: params.refreshToken,
        });
        if (error || !data?.user) {
          return {
            success: false,
            error: error?.message || 'Failed to establish Google session.',
          };
        }
        return this.syncSupabaseUserToQuotaAccount(data.user, data.session);
      }

      // Fallback: check if Supabase already hydrated the session
      try {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.user) {
          return this.syncSupabaseUserToQuotaAccount(data.session.user, data.session);
        }
      } catch {}

      return { success: false, error: 'No OAuth credentials were returned by Google.' };
    };

    const promise = execute().finally(() => {
      if (dedupeKey) {
        this.inFlightOAuthByKey.delete(dedupeKey);
      }
    });

    if (dedupeKey) {
      this.inFlightOAuthByKey.set(dedupeKey, promise);
    }

    return promise;
  }

  /**
   * Hydrates local Quota session from an active Supabase OAuth session (used on web OAuth return).
   */
  public static async hydrateFromSupabaseSession(): Promise<AuthResponse | null> {
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data?.session?.user) {
        return null;
      }
      return await this.syncSupabaseUserToQuotaAccount(data.session.user, data.session);
    } catch {
      return null;
    }
  }

  /**
   * Google Sign In via Supabase OAuth (`signInWithOAuth`).
   * - Web: redirects browser to Google OAuth and hydrates session on callback return.
   * - Native (Android APK / iOS): opens `WebBrowser.openAuthSessionAsync` with `quota://auth/callback`.
   */
  public static async signInWithGoogle(): Promise<AuthResponse> {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        error: 'Google Sign-In is unavailable in offline mode.',
      };
    }

    const redirectTo = this.getGoogleOAuthRedirectUri();

    try {
      // Clear any stale local Supabase session before starting a fresh Google OAuth flow
      await this.teardownActiveSessionBeforeSwitch();

      if (Platform.OS === 'web') {
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            queryParams: {
              access_type: 'offline',
              prompt: 'select_account',
            },
          },
        });

        if (error) {
          return { success: false, error: error.message };
        }

        if (data?.url && typeof window !== 'undefined' && window.location) {
          // Supabase normally redirects automatically on web; ensure navigation if needed
          window.location.assign(data.url);
        }

        return { success: false, pendingRedirect: true };
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          },
        },
      });

      if (error || !data?.url) {
        return {
          success: false,
          error: error?.message || 'Unable to initialize Google Sign-In.',
        };
      }

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);

      if (result.type === 'cancel' || result.type === 'dismiss') {
        return { success: false, cancelled: true };
      }

      if (result.type === 'success' && result.url) {
        return await this.completeOAuthFromUrl(result.url);
      }

      return { success: false, error: 'Google Sign-In did not complete.' };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Google Sign-In failed.',
      };
    }
  }

  /**
   * Phone OTP Verification
   */
  public static async verifyPhoneOtp(
    phoneNumber: string,
    code: string
  ): Promise<AuthResponse> {
    if (!code || code.trim().length < 6) {
      return { success: false, error: 'Codice OTP non valido. Inserisci 6 cifre.' };
    }
    const cleanPhone = phoneNumber.trim() || '+39 347 1234567';
    const vaultId = `phone:${cleanPhone.replace(/\s+/g, '')}`;
    const existingRec = await this.fetchEncryptedAccountFromDatabase(vaultId);
    const existingProfile = existingRec
      ? this.decryptRecordProfile(vaultId, existingRec)
      : null;

    const otpUser = adaptUserProfileToCurrentSchema(
      {
        ...(existingProfile || {}),
        id: existingProfile?.id || `user_phone_${cleanPhone.replace(/\D/g, '').slice(-8) || '001'}`,
        fullName: existingProfile?.fullName || 'Quota Organizer',
        phoneNumber: cleanPhone,
        kycStatus: 'verified',
        isOrganizerEligible: true,
      },
      existingProfile || undefined
    );

    const otpHash = existingRec?.passwordHash || hashPassword(vaultId);
    const rec = this.buildEncryptedRecord(vaultId, otpUser, otpHash, 'phone');
    await this.saveEncryptedAccountToDatabase(rec);

    const session = this.createSession(otpUser, 'phone');
    this.persistSessionCookieBackup(session);
    return { success: true, session, user: otpUser };
  }

  public static async resetPassword(email: string): Promise<AuthResponse> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!this.isValidEmail(normalizedEmail)) {
      return { success: false, error: 'Invalid email address' };
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        await supabase.auth.resetPasswordForEmail(normalizedEmail);
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message || 'Password reset request failed' };
      }
    }

    return { success: true };
  }

  /**
   * Updates user profile details (name, email, phone, avatar, IBAN) and re-encrypts
   * the updated profile into the Supabase database + persistent local session.
   */
  public static async updateUserProfile(
    currentUser: UserProfile,
    updates: Partial<UserProfile>
  ): Promise<{ success: boolean; user: UserProfile; session?: AuthSession; error?: string }> {
    if (updates.email && !this.isValidEmail(updates.email)) {
      return { success: false, user: currentUser, error: 'Invalid email address' };
    }

    if (updates.fullName !== undefined && updates.fullName.trim().length === 0) {
      return { success: false, user: currentUser, error: 'Full name cannot be empty' };
    }

    const isAvatarMutation = 'avatarUrl' in updates;
    const isPayoutMutation = 'bankAccount' in updates || 'paymentHandles' in updates;
    const isExplicitAvatarRemoval = isAvatarMutation && !updates.avatarUrl;
    const incomingAvatarUrl =
      isAvatarMutation && typeof updates.avatarUrl === 'string'
        ? updates.avatarUrl.trim()
        : undefined;

    // Never persist transient blob:/file:/content:/data: URIs as a synced profile picture.
    if (isAvatarMutation && incomingAvatarUrl && isTransientAvatarUri(incomingAvatarUrl)) {
      return {
        success: false,
        user: currentUser,
        error: 'Profile picture could not be uploaded to cloud storage. Please try again.',
      };
    }

    const nowIso = new Date().toISOString();
    const nextAvatarUrl = isAvatarMutation
      ? isExplicitAvatarRemoval
        ? undefined
        : sanitizePersistentAvatarUrl(incomingAvatarUrl)
      : sanitizePersistentAvatarUrl(currentUser.avatarUrl);
    const nextAvatarUpdatedAt = isAvatarMutation
      ? updates.avatarUpdatedAt || nowIso
      : currentUser.avatarUpdatedAt;

    const mergedHandles =
      'paymentHandles' in updates
        ? normalizePaymentHandles(updates.paymentHandles)
        : normalizePaymentHandles(currentUser.paymentHandles);

    const updatedUser = adaptUserProfileToCurrentSchema(
      {
        ...currentUser,
        ...updates,
        fullName:
          updates.fullName !== undefined ? updates.fullName.trim() : currentUser.fullName,
        email:
          updates.email !== undefined
            ? updates.email.trim().toLowerCase()
            : currentUser.email,
        phoneNumber:
          updates.phoneNumber !== undefined
            ? updates.phoneNumber.trim()
            : currentUser.phoneNumber,
        avatarUrl: nextAvatarUrl,
        avatarUpdatedAt: nextAvatarUpdatedAt,
        paymentHandles: mergedHandles,
      },
      currentUser
    );

    const existingSession = this.currentSession || this.readPersistedSessionBackup();
    const updatedSession: AuthSession = existingSession
      ? {
          ...existingSession,
          expiresAt: Date.now() + SLIDING_SESSION_TTL_MS,
          lastRenewedAt: nowIso,
          appVersion: ENV.APP_VERSION,
          schemaVersion: AUTH_SCHEMA_VERSION,
          user: updatedUser,
        }
      : this.createSession(updatedUser, 'email');

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const ensured = await this.ensureActiveSupabaseSession(updatedUser.id, updatedSession);
        if (ensured.session) {
          this.syncRealSupabaseTokensToBackup(ensured.session, updatedUser.id);
          // Signed-in checkouts read this record. Do not publish a second, different
          // destination through profile metadata or bills if the write failed.
          if (isPayoutMutation) {
            const saved = await PayoutSyncService.upsertOwnPayoutDetails(updatedUser.id, {
              iban: updatedUser.bankAccount?.iban,
              ibanHolderName:
                updatedUser.bankAccount?.ibanHolderName ||
                updatedUser.bankAccount?.accountHolder,
              bankName: updatedUser.bankAccount?.bankName,
              revtag: updatedUser.paymentHandles?.revolutTag,
              paypalUsername: updatedUser.paymentHandles?.paypalUsername,
              wiseTag: updatedUser.paymentHandles?.wiseTag,
            });
            if (!saved) return { success: false, user: currentUser };
            const { data } = await supabase.auth.getSession();
            if (data?.session?.user?.id !== updatedUser.id) return { success: false, user: currentUser };
          }
          const remoteAvatar = isPersistentRemoteAvatarUrl(updatedUser.avatarUrl)
            ? updatedUser.avatarUrl
            : null;
          const { error: updateErr } = await supabase.auth.updateUser({
            data: {
              full_name: updatedUser.fullName,
              phone: updatedUser.phoneNumber,
              ...(isExplicitAvatarRemoval
                ? {
                    avatar_url: null,
                    custom_avatar_url: null,
                    picture: null,
                    avatar_removed: true,
                    avatar_updated_at: nextAvatarUpdatedAt,
                  }
                : remoteAvatar
                  ? {
                      avatar_url: remoteAvatar,
                      custom_avatar_url: remoteAvatar,
                      avatar_removed: false,
                      avatar_updated_at: nextAvatarUpdatedAt || nowIso,
                    }
                  : {}),
              iban: updatedUser.bankAccount?.iban || null,
              bank_name: updatedUser.bankAccount?.bankName || null,
              account_holder:
                updatedUser.bankAccount?.ibanHolderName ||
                updatedUser.bankAccount?.accountHolder ||
                null,
              iban_holder_name:
                updatedUser.bankAccount?.ibanHolderName ||
                updatedUser.bankAccount?.accountHolder ||
                null,
              revolut_tag: updatedUser.paymentHandles?.revolutTag || null,
              paypal_username: updatedUser.paymentHandles?.paypalUsername || null,
              wise_tag: updatedUser.paymentHandles?.wiseTag || null,
              profile_updated_at: nowIso,
            },
          });
          if (updateErr) {
            console.warn('[Auth] Supabase updateUser failed:', updateErr.message);
            if (isAvatarMutation) {
              return {
                success: false,
                user: currentUser,
                error: updateErr.message || 'Unable to save profile picture to your account.',
              };
            }
          }
        } else {
          if (isPayoutMutation) return { success: false, user: currentUser };
          console.warn(
            `[Auth] updateUserProfile skipped cloud auth metadata sync (${ensured.status}):`,
            ensured.error || 'no active Supabase session.'
          );
          if (isAvatarMutation) {
            return {
              success: false,
              user: currentUser,
              error: ensured.error || 'Session expired — please sign in again to update your photo.',
            };
          }
        }
      } catch (err: any) {
        console.warn('[Auth] Supabase updateUser exception:', err);
        if (isPayoutMutation) return { success: false, user: currentUser };
        if (isAvatarMutation) {
          return {
            success: false,
            user: currentUser,
            error: err?.message || 'Unable to save profile picture to your account.',
          };
        }
      }
    }

    const vaultProvider = updatedSession.provider || 'email';
    const vaultId = updatedUser.email || `oauth:${vaultProvider}:${updatedUser.id}`;
    const existingRec = await this.fetchEncryptedAccountFromDatabase(vaultId);
    const passwordHash =
      existingRec?.passwordHash ||
      hashPassword(`oauth:${vaultProvider}:${updatedUser.id}:${vaultId}`);
    const updatedRec = this.buildEncryptedRecord(
      vaultId,
      updatedUser,
      passwordHash,
      existingRec?.provider || vaultProvider
    );
    await this.saveEncryptedAccountToDatabase(updatedRec);

    this.persistSessionCookieBackup(updatedSession);
    return { success: true, user: updatedUser, session: updatedSession };
  }

  /**
   * Pulls the latest user profile, IBAN, and P2P handles from Supabase Auth metadata
   * and `quota_accounts` so changes made on web appear immediately on mobile.
   */
  public static async fetchProfileFromCloud(
    currentUser: UserProfile
  ): Promise<{ user: UserProfile; session?: AuthSession } | null> {
    const supabase = getSupabaseClient();
    if (!supabase || !currentUser?.id) {
      return null;
    }

    try {
      const ensured = await this.ensureActiveSupabaseSession(currentUser.id);
      if (!ensured.session) {
        return null;
      }

      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData?.user) {
        if (userErr) {
          console.warn('[Auth] fetchProfileFromCloud getUser error:', userErr.message);
        }
        return null;
      }

      if (userData.user.id !== currentUser.id) {
        console.warn('[Auth] fetchProfileFromCloud aborted: Supabase user mismatch.');
        return null;
      }

      const synced = await this.syncSupabaseUserToQuotaAccount(userData.user, ensured.session);
      if (synced.success && synced.user) {
        const remoteMeta = (userData.user.user_metadata || {}) as Record<string, any>;
        const avatarMeta = extractCloudAvatarMeta(remoteMeta);
        const reconciled = reconcileAvatarState({
          localAvatarUrl: currentUser.avatarUrl,
          localAvatarUpdatedAt: currentUser.avatarUpdatedAt,
          cloudAvatarUrl: synced.user.avatarUrl,
          cloudAvatarUpdatedAt: synced.user.avatarUpdatedAt || avatarMeta.cloudAvatarUpdatedAt,
          cloudExplicitlyRemoved: avatarMeta.cloudExplicitlyRemoved,
          oauthFallbackAvatarUrl: avatarMeta.oauthFallbackAvatarUrl,
        });
        const mergedUser: UserProfile = {
          ...synced.user,
          avatarUrl: reconciled.avatarUrl,
          avatarUpdatedAt: reconciled.avatarUpdatedAt,
        };
        const mergedSession = synced.session
          ? { ...synced.session, user: mergedUser }
          : undefined;
        if (mergedSession) {
          this.persistSessionCookieBackup(mergedSession);
        }
        return { user: mergedUser, session: mergedSession };
      }
    } catch (err) {
      console.warn('[Auth] fetchProfileFromCloud failed:', err);
    }
    return null;
  }

  public static async refreshAndAdaptActiveSession(
    currentUser: UserProfile | null,
    currentSession: AuthSession | null
  ): Promise<{
    user: UserProfile;
    session: AuthSession;
    supabaseStatus: SupabaseSessionStatus;
    supabaseError?: string;
  } | null> {
    const fallbackBackup = !currentUser ? this.readPersistedSessionBackup() : null;
    const baseUser = currentUser || fallbackBackup?.user;
    if (!baseUser) {
      return null;
    }

    const adaptedUser = adaptUserProfileToCurrentSchema(
      baseUser as unknown as Partial<UserProfile> & Record<string, unknown>
    );

    const ensured = await this.ensureActiveSupabaseSession(
      adaptedUser.id,
      currentSession || fallbackBackup
    );

    const accessToken =
      ensured.session?.access_token || currentSession?.token || fallbackBackup?.token;
    const refreshToken =
      ensured.session?.refresh_token || currentSession?.refreshToken || fallbackBackup?.refreshToken;
    const supabaseExpiresAt =
      getSupabaseExpiryMs(ensured.session) ??
      currentSession?.supabaseExpiresAt ??
      fallbackBackup?.supabaseExpiresAt;
    const provider = currentSession?.provider || fallbackBackup?.provider || 'email';

    const renewedSession: AuthSession = {
      token: accessToken || `jwt_quota_${adaptedUser.id}_${Date.now()}`,
      refreshToken: refreshToken || `rt_quota_${adaptedUser.id}_${Date.now()}`,
      expiresAt: Date.now() + SLIDING_SESSION_TTL_MS,
      ...(typeof supabaseExpiresAt === 'number' ? { supabaseExpiresAt } : {}),
      lastRenewedAt: new Date().toISOString(),
      appVersion: ENV.APP_VERSION,
      schemaVersion: AUTH_SCHEMA_VERSION,
      provider,
      user: adaptedUser,
    };

    this.persistSessionCookieBackup(renewedSession);
    return {
      user: adaptedUser,
      session: renewedSession,
      supabaseStatus: ensured.status,
      supabaseError: ensured.error,
    };
  }

  public static async deleteAccount(
    currentUser?: UserProfile | null,
    isCurrent: () => boolean = () => true
  ): Promise<{ success: boolean; error?: string; superseded?: boolean }> {
    const supabase = getSupabaseClient();
    const startingSession = this.currentSession;
    const backup = getPersistentItemSync(SESSION_COOKIE_BACKUP_KEY);
    const stillCurrent = () => isCurrent() && this.currentSession === startingSession &&
      getPersistentItemSync(SESSION_COOKIE_BACKUP_KEY) === backup;
    let accessToken: string | undefined;
    let sdkKey: string | undefined;
    let originalSdkSession: string | null = null;
    const failure = (error: string) => ({
      success: false,
      error,
      ...(!stillCurrent() || (sdkKey && getPersistentItemSync(sdkKey) !== originalSdkSession)
        ? { superseded: true } : {}),
    });
    const isSyntheticBypass =
      ENV.BYPASS_AUTH && (!currentUser?.id || currentUser.id === 'user_me');
    if (!isSyntheticBypass) {
      if (!supabase || !currentUser?.id) {
        return { success: false, error: 'Unable to verify the account for deletion.' };
      }
      try {
        let sessionUserId: string | undefined;
        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        if (!sessionErr && sessionData?.session?.access_token) {
          accessToken = sessionData.session.access_token;
          sessionUserId = sessionData.session.user?.id;
        }
        if (!accessToken || sessionUserId !== currentUser.id) {
          const ensured = await this.ensureActiveSupabaseSession(currentUser?.id);
          if (ensured.session?.access_token) {
            accessToken = ensured.session.access_token;
            sessionUserId = ensured.session.user?.id;
          }
        }
        if (!accessToken || sessionUserId !== currentUser.id) {
          return {
            success: false,
            error: 'Invalid or expired session token',
          };
        }
        if (!stillCurrent()) return { success: false, superseded: true };
        sdkKey = getSupabaseSessionKey();
        originalSdkSession = getPersistentItemSync(sdkKey);
        if (originalSdkSession) {
          const stored = JSON.parse(originalSdkSession);
          if (stored.user?.id !== currentUser.id || stored.access_token !== accessToken) {
            return { success: false, superseded: true };
          }
        }
        const { data, error } = await supabase.functions.invoke('delete-account', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        if (error) {
          return failure(error.message || 'Unable to delete account on server.');
        }
        if (data?.deleted !== true || data.error) {
          return failure(String(data?.error || 'Account deletion was not confirmed.'));
        }
      } catch (err: any) {
        return failure(err?.message || 'Unable to delete account on server.');
      }
    }

    // The server already deleted this identity. A generic signOut would
    // target whichever session the SDK finds when its async work runs.
    let current = stillCurrent();
    let sameUserReplacement = this.currentSession !== startingSession &&
      this.currentSession?.user.id === currentUser?.id;
    if (sdkKey) {
      const raw = getPersistentItemSync(sdkKey);
      if (raw !== originalSdkSession) {
        current = false;
        try {
          if (raw && JSON.parse(raw).user?.id === currentUser?.id) sameUserReplacement = true;
        } catch {
          // Unknown storage belongs to neither a verified session nor a verified owner.
        }
      } else if (current && raw) {
        removePersistentItemSync(sdkKey);
      }
    }
    if (current) {
      this.currentSession = null;
      removePersistentItemSync(SESSION_COOKIE_BACKUP_KEY);
    } else if (sameUserReplacement) {
      // A replacement session may have created fresh data in this namespace.
      return { success: true, superseded: true };
    }

    // Purge only the deleted user's local account-scoped persistence keys
    if (currentUser?.id) {
      discardAccountReceipts(currentUser.id);
      for (const baseKey of [
        'quota_bills_v2',
        'quota_cache_migration_v1',
        'quota_manual_bill_draft_v1',
        'quota_notifications_v1_storage',
      ]) {
        try {
          removePersistentItemSync(getUserScopedStorageKey(baseKey, currentUser.id));
        } catch {}
      }
    }

    // Purge local encrypted account vault entry for this user
    try {
      const raw = getPersistentItemSync(ACCOUNTS_VAULT_KEY);
      if (raw) {
        const vault = JSON.parse(raw) as Record<string, Partial<EncryptedAccountRecord>>;
        const emailKey = currentUser?.email?.trim().toLowerCase();
        if (emailKey) {
          const emailSha = sha256Hex(emailKey);
          if (vault[emailSha] && (!vault[emailSha].userId || vault[emailSha].userId === currentUser?.id)) {
            delete vault[emailSha];
          }
          if (vault[emailKey] && (!vault[emailKey].userId || vault[emailKey].userId === currentUser?.id)) {
            delete vault[emailKey];
          }
        }
        if (currentUser?.id) {
          delete vault[sha256Hex(`oauth:google:${currentUser.id}`)];
          delete vault[`oauth:google:${currentUser.id}`];
        }
        setPersistentItemSync(ACCOUNTS_VAULT_KEY, JSON.stringify(vault));
      }
    } catch {}

    return current ? { success: true } : { success: true, superseded: true };
  }

  public static async signOut(): Promise<void> {
    await this.teardownActiveSessionBeforeSwitch();
  }

  public static getSession(): AuthSession | null {
    return this.currentSession || this.readPersistedSessionBackup();
  }

  public static createSession(
    user: UserProfile,
    provider: AuthSession['provider'] = 'email',
    customAccessToken?: string,
    customRefreshToken?: string,
    supabaseExpiresAt?: number
  ): AuthSession {
    const now = Date.now();
    return {
      token: customAccessToken || `jwt_quota_${user.id}_${now}`,
      refreshToken: customRefreshToken || `rt_quota_${user.id}_${now}`,
      expiresAt: now + SLIDING_SESSION_TTL_MS,
      ...(typeof supabaseExpiresAt === 'number' ? { supabaseExpiresAt } : {}),
      lastRenewedAt: new Date(now).toISOString(),
      appVersion: ENV.APP_VERSION,
      schemaVersion: AUTH_SCHEMA_VERSION,
      provider,
      user,
    };
  }
}
