export const RETIREMENT_SQLSTATE = 'QP045';
export const RETIREMENT_CAPABILITY_ID = 'phase45_v1';
export const RETIREMENT_CHECK_BATCH_SIZE = 200;
export const VALID_SYNC_ID_RE = /^[A-Za-z0-9_-]{4,128}$/;

export interface RetiredBillCheckResult {
  capabilityAvailable: true;
  generation: string;
  retiredIds: string[];
}

export interface RetiredBillCheckUnavailable {
  capabilityAvailable: false;
  reason?: string;
}

export type ParsedRetiredBillCheck = RetiredBillCheckResult | RetiredBillCheckUnavailable;

/**
 * Returns true ONLY when the server/database returned the explicit SQLSTATE `QP045`
 * from the Phase 4.5 permanent retirement trigger (`quota_phase45.guard_bill`).
 *
 * Explicitly returns false for network failures, timeouts, generic HTTP 404,
 * RLS rejections (`42501`), auth expiry (`401`/`PGRST301`), CAS conflicts (`409`),
 * missing RPCs (`PGRST202`/`42883`), empty snapshots, Edge Function outages,
 * and generic database errors.
 */
export function isAuthoritativeRetirementError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; cause?: unknown; error?: unknown };
  if (candidate.code === RETIREMENT_SQLSTATE) return true;
  if (candidate.error && typeof candidate.error === 'object') {
    if ((candidate.error as { code?: unknown }).code === RETIREMENT_SQLSTATE) return true;
  }
  if (candidate.cause && typeof candidate.cause === 'object') {
    if ((candidate.cause as { code?: unknown }).code === RETIREMENT_SQLSTATE) return true;
  }
  return false;
}

/**
 * Recognizes PostgREST/PostgreSQL errors indicating `public.check_retired_bills(text[])`
 * has not yet been deployed on the connected backend (old backend compatibility).
 */
export function isMissingRetirementRpcError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'PGRST202' || code === '42883') return true;
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return (
    msg.includes('could not find the function') ||
    (msg.includes('check_retired_bills') && msg.includes('does not exist'))
  );
}

/**
 * Strictly validates the JSON payload returned by `public.check_retired_bills(text[])`.
 * Intersects returned IDs with the caller's exact `requestedIds` list so a malformed
 * or spoofed response can never mark arbitrary bills as retired.
 */
export function parseRetiredBillCheckResponse(
  raw: unknown,
  requestedIds: string[]
): ParsedRetiredBillCheck {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { capabilityAvailable: false, reason: 'invalid_payload' };
  }
  const obj = raw as {
    capability?: unknown;
    active?: unknown;
    generation?: unknown;
    retired_ids?: unknown;
  };
  if (obj.capability === 'phase45_inactive' || obj.active === false) {
    return { capabilityAvailable: false, reason: 'cleanup_not_activated' };
  }
  if (obj.capability !== RETIREMENT_CAPABILITY_ID) {
    return { capabilityAvailable: false, reason: 'unsupported_capability' };
  }
  if (typeof obj.generation !== 'string' || !obj.generation.trim()) {
    return { capabilityAvailable: false, reason: 'missing_generation' };
  }
  if (!Array.isArray(obj.retired_ids)) {
    return { capabilityAvailable: false, reason: 'invalid_retired_ids' };
  }

  const allowedSet = new Set(
    requestedIds.filter((id) => typeof id === 'string' && VALID_SYNC_ID_RE.test(id))
  );
  const confirmed = new Set<string>();
  for (const item of obj.retired_ids) {
    if (typeof item !== 'string' || !VALID_SYNC_ID_RE.test(item)) {
      return { capabilityAvailable: false, reason: 'malformed_retired_id' };
    }
    if (allowedSet.has(item)) {
      confirmed.add(item);
    }
  }

  return {
    capabilityAvailable: true,
    generation: obj.generation.trim(),
    retiredIds: Array.from(confirmed).sort(),
  };
}

/**
 * Deduplicates and filters candidate bill identifiers to valid sync IDs,
 * preserving safe request bounds for `public.check_retired_bills`.
 */
export function normalizeCandidateSyncIds(ids: Array<string | null | undefined>): string[] {
  const unique = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (VALID_SYNC_ID_RE.test(trimmed)) {
      unique.add(trimmed);
    }
  }
  return Array.from(unique).sort();
}
