/**
 * Pure, runtime-safe avatar URL and reconciliation helpers (compatible with React Native, Web, and Node tests).
 */

export interface ReconcileAvatarInput {
  localAvatarUrl?: string | null;
  localAvatarUpdatedAt?: string | null;
  cloudAvatarUrl?: string | null;
  cloudAvatarUpdatedAt?: string | null;
  cloudExplicitlyRemoved?: boolean;
  oauthFallbackAvatarUrl?: string | null;
}

export interface ReconciledAvatarState {
  avatarUrl?: string;
  avatarUpdatedAt?: string;
}

const TRANSIENT_URI_RE = /^(?:blob|file|content|ph|assets-library|data):/i;
const REMOTE_URL_RE = /^https?:\/\//i;

/**
 * True for transient/local URIs that must NEVER be synced as a persistent avatar URL.
 */
export function isTransientAvatarUri(uri?: string | null): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  return TRANSIENT_URI_RE.test(trimmed);
}

/**
 * True for persistent `http://` or `https://` avatar URLs safe to sync and store across devices.
 */
export function isPersistentRemoteAvatarUrl(uri?: string | null): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  return REMOTE_URL_RE.test(trimmed);
}

/**
 * True when an avatar URL points to a Quota-managed Supabase Storage object
 * rather than a third-party OAuth provider default photo (e.g. Google `googleusercontent.com`).
 */
export function isCustomUploadedAvatarUrl(uri?: string | null): boolean {
  if (!isPersistentRemoteAvatarUrl(uri)) return false;
  const trimmed = (uri as string).trim().toLowerCase();
  if (trimmed.includes('googleusercontent.com') || trimmed.includes('ggpht.com')) {
    return false;
  }
  return (
    trimmed.includes('/storage/v1/object/') &&
    (trimmed.includes('/avatar/') || trimmed.includes('/receipt-images/'))
  );
}

/**
 * Returns a clean persistent avatar URL string or `undefined` if blank or transient.
 */
export function sanitizePersistentAvatarUrl(uri?: string | null): string | undefined {
  if (!isPersistentRemoteAvatarUrl(uri)) return undefined;
  return (uri as string).trim();
}

/**
 * Adds or replaces the `v` cache-busting query parameter on a remote URL while preserving
 * existing query parameters and hash fragments.
 */
export function appendAvatarCacheBuster(url: string, version: number | string = Date.now()): string {
  const trimmed = url.trim();
  if (!trimmed || !isPersistentRemoteAvatarUrl(trimmed)) {
    return trimmed;
  }

  const hashIdx = trimmed.indexOf('#');
  const hashPart = hashIdx >= 0 ? trimmed.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;

  const queryIdx = withoutHash.indexOf('?');
  const base = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const query = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '';

  const params = new URLSearchParams(query);
  params.set('v', String(version));
  const nextQuery = params.toString();

  return `${base}${nextQuery ? `?${nextQuery}` : ''}${hashPart}`;
}

function parseTimestampMs(raw?: string | null): number {
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Reconciles local vs. cloud avatar state deterministically so:
 * - Transient URIs (`blob:`, `file://`, `content://`, `data:`) are never adopted.
 * - A newer custom uploaded avatar is NEVER reverted to an older cached or Google OAuth photo.
 * - A null/missing cloud avatar NEVER wipes a saved local/remote avatar unless explicitly removed
 *   with a timestamp greater than or equal to the local avatar timestamp.
 */
export function reconcileAvatarState(input: ReconcileAvatarInput): ReconciledAvatarState {
  const cleanLocal = sanitizePersistentAvatarUrl(input.localAvatarUrl);
  const cleanCloud = sanitizePersistentAvatarUrl(input.cloudAvatarUrl);
  const cleanOAuthFallback = sanitizePersistentAvatarUrl(input.oauthFallbackAvatarUrl);

  const localTs = parseTimestampMs(input.localAvatarUpdatedAt);
  const cloudTs = parseTimestampMs(input.cloudAvatarUpdatedAt);

  if (input.cloudExplicitlyRemoved) {
    if (!cleanLocal || !localTs || (cloudTs > 0 && cloudTs >= localTs)) {
      return {
        avatarUrl: undefined,
        avatarUpdatedAt:
          typeof input.cloudAvatarUpdatedAt === 'string' && input.cloudAvatarUpdatedAt.trim()
            ? input.cloudAvatarUpdatedAt.trim()
            : undefined,
      };
    }
    // Local upload is strictly newer than the cloud removal marker: keep local.
    return {
      avatarUrl: cleanLocal,
      avatarUpdatedAt: input.localAvatarUpdatedAt?.trim() || undefined,
    };
  }

  if (cleanLocal && cleanCloud) {
    if (localTs > cloudTs) {
      return {
        avatarUrl: cleanLocal,
        avatarUpdatedAt: input.localAvatarUpdatedAt?.trim() || undefined,
      };
    }
    if (cloudTs > localTs) {
      return {
        avatarUrl: cleanCloud,
        avatarUpdatedAt: input.cloudAvatarUpdatedAt?.trim() || undefined,
      };
    }

    const localIsCustom = isCustomUploadedAvatarUrl(cleanLocal);
    const cloudIsCustom = isCustomUploadedAvatarUrl(cleanCloud);
    if (localIsCustom && !cloudIsCustom) {
      return {
        avatarUrl: cleanLocal,
        avatarUpdatedAt: input.localAvatarUpdatedAt?.trim() || undefined,
      };
    }
    if (cloudIsCustom && !localIsCustom) {
      return {
        avatarUrl: cleanCloud,
        avatarUpdatedAt: input.cloudAvatarUpdatedAt?.trim() || undefined,
      };
    }

    return {
      avatarUrl: cleanCloud,
      avatarUpdatedAt:
        input.cloudAvatarUpdatedAt?.trim() || input.localAvatarUpdatedAt?.trim() || undefined,
    };
  }

  if (cleanLocal) {
    return {
      avatarUrl: cleanLocal,
      avatarUpdatedAt: input.localAvatarUpdatedAt?.trim() || undefined,
    };
  }

  if (cleanCloud) {
    return {
      avatarUrl: cleanCloud,
      avatarUpdatedAt: input.cloudAvatarUpdatedAt?.trim() || undefined,
    };
  }

  if (cleanOAuthFallback) {
    return {
      avatarUrl: cleanOAuthFallback,
      avatarUpdatedAt: undefined,
    };
  }

  return {
    avatarUrl: undefined,
    avatarUpdatedAt: undefined,
  };
}
