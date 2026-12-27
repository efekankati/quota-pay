import {
  getPersistentItemSync,
  getUserScopedStorageKey,
  setPersistentItemSync,
} from './persistentStorage';
import { clearManualBillDraft, loadManualBillDraft } from './manualBillDraft';

export const CACHE_MIGRATION_VERSION = 1;
export const CACHE_MIGRATION_BASE_KEY = 'quota_cache_migration_v1';

export type CacheMigrationStatus = 'idle' | 'in_progress' | 'completed';

export interface AccountCacheMigrationState {
  version: number;
  ownerUserId: string;
  generation: string | null;
  status: CacheMigrationStatus;
  retiredBillIds: string[];
  deferredRetirementIds?: string[];
  lastCheckedAt: number | null;
  completedAt: number | null;
}

export function getCacheMigrationStorageKey(userId: string): string {
  return getUserScopedStorageKey(CACHE_MIGRATION_BASE_KEY, userId);
}

function defaultState(userId: string): AccountCacheMigrationState {
  return {
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: userId,
    generation: null,
    status: 'idle',
    retiredBillIds: [],
    lastCheckedAt: null,
    completedAt: null,
  };
}

function isValidState(raw: unknown, userId: string): raw is AccountCacheMigrationState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const s = raw as Partial<AccountCacheMigrationState>;
  if (s.version !== CACHE_MIGRATION_VERSION) return false;
  if (s.ownerUserId !== userId) return false;
  if (s.generation !== null && typeof s.generation !== 'string') return false;
  if (s.status !== 'idle' && s.status !== 'in_progress' && s.status !== 'completed') return false;
  if (!Array.isArray(s.retiredBillIds) || !s.retiredBillIds.every((id) => typeof id === 'string')) {
    return false;
  }
  if (
    s.deferredRetirementIds !== undefined &&
    (!Array.isArray(s.deferredRetirementIds) ||
      !s.deferredRetirementIds.every((id) => typeof id === 'string'))
  ) {
    return false;
  }
  return true;
}

export function loadCacheMigrationState(userId: string | null | undefined): AccountCacheMigrationState {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId) return defaultState('');
  try {
    const raw = getPersistentItemSync(getCacheMigrationStorageKey(cleanId));
    if (!raw) return defaultState(cleanId);
    const parsed: unknown = JSON.parse(raw);
    if (!isValidState(parsed, cleanId)) return defaultState(cleanId);
    return parsed;
  } catch {
    return defaultState(cleanId);
  }
}

/**
 * Persists migration state and verifies read-back so a storage failure
 * never falsely marks an incomplete migration as completed.
 */
export function saveCacheMigrationState(
  userId: string | null | undefined,
  state: AccountCacheMigrationState
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId || state.ownerUserId !== cleanId) return false;
  const key = getCacheMigrationStorageKey(cleanId);
  const serialized = JSON.stringify(state);
  try {
    setPersistentItemSync(key, serialized);
    const readBack = getPersistentItemSync(key);
    if (!readBack) return false;
    const parsed: unknown = JSON.parse(readBack);
    if (!isValidState(parsed, cleanId)) return false;
    const expectedDeferred = state.deferredRetirementIds?.length ?? 0;
    const actualDeferred = parsed.deferredRetirementIds?.length ?? 0;
    return (
      parsed.status === state.status &&
      parsed.generation === state.generation &&
      parsed.retiredBillIds.length === state.retiredBillIds.length &&
      actualDeferred === expectedDeferred
    );
  } catch {
    return false;
  }
}

function mergeRetiredIds(existing: string[], incoming: Iterable<string>): string[] {
  const merged = new Set(existing);
  for (const id of incoming) {
    if (typeof id === 'string' && id.trim()) {
      merged.add(id.trim());
    }
  }
  return Array.from(merged).sort();
}

export function markCacheMigrationInProgress(
  userId: string,
  generation: string,
  retiredIds: Iterable<string> = [],
  nowMs = Date.now()
): boolean {
  const prev = loadCacheMigrationState(userId);
  return saveCacheMigrationState(userId, {
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: userId,
    generation,
    status: 'in_progress',
    retiredBillIds: mergeRetiredIds(prev.retiredBillIds, retiredIds),
    lastCheckedAt: nowMs,
    completedAt: prev.generation === generation ? prev.completedAt : null,
  });
}

export function markCacheMigrationCompleted(
  userId: string,
  generation: string,
  retiredIds: Iterable<string> = [],
  nowMs = Date.now()
): boolean {
  const prev = loadCacheMigrationState(userId);
  return saveCacheMigrationState(userId, {
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: userId,
    generation,
    status: 'completed',
    retiredBillIds: mergeRetiredIds(prev.retiredBillIds, retiredIds),
    lastCheckedAt: nowMs,
    completedAt: nowMs,
  });
}

export function recordAuthoritativeRetiredIds(
  userId: string | null | undefined,
  retiredIds: Iterable<string>,
  generation?: string | null,
  nowMs = Date.now()
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId) return false;
  const prev = loadCacheMigrationState(cleanId);
  const nextIds = mergeRetiredIds(prev.retiredBillIds, retiredIds);
  if (
    nextIds.length === prev.retiredBillIds.length &&
    (generation === undefined || prev.generation === generation)
  ) {
    return true;
  }
  return saveCacheMigrationState(cleanId, {
    ...prev,
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: cleanId,
    generation: generation !== undefined ? generation : prev.generation,
    retiredBillIds: nextIds,
    lastCheckedAt: nowMs,
  });
}

export function getCachedRetiredBillIds(userId: string | null | undefined): Set<string> {
  const state = loadCacheMigrationState(userId);
  return new Set(state.retiredBillIds);
}

/**
 * Records a bill ID that received SQLSTATE `QP045` before server-controlled
 * client cleanup (`07_activate_client_cache_cleanup.sql`) was enabled.
 * Preserves the local bill and draft intact while preventing infinite write retries.
 */
export function recordDeferredRetirementId(
  userId: string | null | undefined,
  billId: string,
  nowMs = Date.now()
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  const cleanBillId = typeof billId === 'string' ? billId.trim() : '';
  if (!cleanId || !cleanBillId) return false;
  const prev = loadCacheMigrationState(cleanId);
  const nextDeferred = mergeRetiredIds(prev.deferredRetirementIds ?? [], [cleanBillId]);
  if (
    prev.deferredRetirementIds &&
    nextDeferred.length === prev.deferredRetirementIds.length &&
    nextDeferred.every((id, idx) => id === prev.deferredRetirementIds![idx])
  ) {
    return true;
  }
  return saveCacheMigrationState(cleanId, {
    ...prev,
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: cleanId,
    deferredRetirementIds: nextDeferred,
    lastCheckedAt: nowMs,
  });
}

export function clearDeferredRetirementIds(
  userId: string | null | undefined,
  billIds: Iterable<string>
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId) return false;
  const removeSet = new Set<string>();
  for (const id of billIds) {
    if (typeof id === 'string' && id.trim()) removeSet.add(id.trim());
  }
  if (removeSet.size === 0) return true;
  const prev = loadCacheMigrationState(cleanId);
  const existing = prev.deferredRetirementIds ?? [];
  const remaining = existing.filter((id) => !removeSet.has(id));
  if (remaining.length === existing.length) return true;
  return saveCacheMigrationState(cleanId, {
    ...prev,
    version: CACHE_MIGRATION_VERSION,
    ownerUserId: cleanId,
    deferredRetirementIds: remaining,
  });
}

/**
 * Deletes the account's manual bill draft ONLY if it points to a confirmed retired billId.
 * Always preserves null-ID drafts and drafts belonging to unrelated non-retired bills.
 */
export function cleanupRetiredManualDraft(
  userId: string | null | undefined,
  retiredIds: Set<string>
): boolean {
  const cleanId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId || retiredIds.size === 0) return false;
  const draft = loadManualBillDraft(undefined, cleanId);
  if (!draft || draft.billId === null) return false;
  if (!retiredIds.has(draft.billId)) return false;
  clearManualBillDraft(cleanId);
  return true;
}
