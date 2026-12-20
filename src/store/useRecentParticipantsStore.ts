import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { persistentStateStorage } from '../services/storage/persistentStorage';
import { useAuthStore } from './useAuthStore';

export interface RecentParticipantEntry {
  name: string;
  count: number;
  lastUsedAt: number;
}

const MAX_RECENT_PARTICIPANTS = 50;
const GUEST_SCOPE_KEY = '_guest';

/**
 * Generic self/placeholder labels across supported locales that should never
 * appear as learned participant suggestions.
 */
const BUILTIN_EXCLUDED_LABELS = new Set<string>([
  'me',
  'you',
  'io',
  'tu',
  'ben',
  'sen',
  'yo',
  'ich',
  'moi',
  'organizer',
  'organizzatore',
  'organizatör',
  'organizador',
  'organisator',
  'organisateur',
]);

function normalizeDisplayName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function stripOrganizerSuffix(normalized: string): string {
  return normalized.replace(/\s*\((?:organizer|organizzatore|organizatör|organizador|organisator|organisateur)\)\s*$/i, '').trim();
}

function toComparisonKey(raw: string): string {
  return normalizeDisplayName(raw).toLocaleLowerCase();
}

function getActiveScopeKey(): string {
  const userId = useAuthStore.getState().user?.id;
  return userId && userId.trim().length > 0 ? userId.trim() : GUEST_SCOPE_KEY;
}

function buildExcludedKeySet(extraExcludes: string[] = []): Set<string> {
  const excluded = new Set<string>(BUILTIN_EXCLUDED_LABELS);

  const user = useAuthStore.getState().user;
  if (user?.fullName) {
    const fullKey = toComparisonKey(user.fullName);
    if (fullKey) {
      excluded.add(fullKey);
    }
  }
  if (user?.email) {
    const emailKey = toComparisonKey(user.email);
    if (emailKey) {
      excluded.add(emailKey);
    }
    const localPart = user.email.split('@')[0];
    if (localPart) {
      const localKey = toComparisonKey(localPart);
      if (localKey) {
        excluded.add(localKey);
      }
    }
  }

  for (const raw of extraExcludes) {
    if (typeof raw !== 'string') continue;
    const key = toComparisonKey(raw);
    if (key) {
      excluded.add(key);
    }
    const stripped = toComparisonKey(stripOrganizerSuffix(raw));
    if (stripped) {
      excluded.add(stripped);
    }
  }

  return excluded;
}

function isExcludedName(displayName: string, excludedKeys: Set<string>): boolean {
  if (!displayName) return true;
  const fullKey = displayName.toLocaleLowerCase();
  if (excludedKeys.has(fullKey)) return true;

  const stripped = stripOrganizerSuffix(displayName);
  if (!stripped) return true;
  if (excludedKeys.has(stripped.toLocaleLowerCase())) return true;

  return false;
}

function sortEntries(entries: RecentParticipantEntry[]): RecentParticipantEntry[] {
  return [...entries].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
    return a.name.localeCompare(b.name);
  });
}

interface RecentParticipantsState {
  entriesByScope: Record<string, RecentParticipantEntry[]>;
  recordParticipants: (names: string[], excludeNames?: string[]) => void;
  getSuggestions: (alreadyAdded?: string[], limit?: number) => string[];
  clearRecentParticipants: () => void;
}

export const useRecentParticipantsStore = create<RecentParticipantsState>()(
  persist(
    (set, get) => ({
      entriesByScope: {},

      recordParticipants: (names, excludeNames = []) => {
        if (!Array.isArray(names) || names.length === 0) return;

        const excludedKeys = buildExcludedKeySet(excludeNames);
        const seenInBatch = new Set<string>();
        const cleanedBatch: string[] = [];

        for (const raw of names) {
          if (typeof raw !== 'string') continue;
          const displayName = normalizeDisplayName(raw);
          if (isExcludedName(displayName, excludedKeys)) continue;

          const key = displayName.toLocaleLowerCase();
          if (seenInBatch.has(key)) continue;
          seenInBatch.add(key);
          cleanedBatch.push(displayName);
        }

        if (cleanedBatch.length === 0) return;

        const scopeKey = getActiveScopeKey();
        const now = Date.now();

        set((state) => {
          const existing = state.entriesByScope[scopeKey] ?? [];
          const byKey = new Map<string, RecentParticipantEntry>();

          for (const entry of existing) {
            const key = toComparisonKey(entry.name);
            if (!key) continue;
            const prev = byKey.get(key);
            if (prev) {
              byKey.set(key, {
                name: entry.lastUsedAt >= prev.lastUsedAt ? normalizeDisplayName(entry.name) : prev.name,
                count: prev.count + entry.count,
                lastUsedAt: Math.max(prev.lastUsedAt, entry.lastUsedAt),
              });
            } else {
              byKey.set(key, {
                name: normalizeDisplayName(entry.name),
                count: Math.max(1, entry.count || 1),
                lastUsedAt: entry.lastUsedAt || now,
              });
            }
          }

          for (const displayName of cleanedBatch) {
            const key = displayName.toLocaleLowerCase();
            const current = byKey.get(key);
            if (current) {
              byKey.set(key, {
                name: displayName,
                count: current.count + 1,
                lastUsedAt: now,
              });
            } else {
              byKey.set(key, {
                name: displayName,
                count: 1,
                lastUsedAt: now,
              });
            }
          }

          const nextEntries = sortEntries(Array.from(byKey.values())).slice(
            0,
            MAX_RECENT_PARTICIPANTS
          );

          return {
            entriesByScope: {
              ...state.entriesByScope,
              [scopeKey]: nextEntries,
            },
          };
        });
      },

      getSuggestions: (alreadyAdded = [], limit = 8) => {
        if (limit <= 0) return [];
        const scopeKey = getActiveScopeKey();
        const entries = get().entriesByScope[scopeKey];
        if (!entries || entries.length === 0) return [];

        const excludedKeys = buildExcludedKeySet(alreadyAdded);
        const deduped = new Map<string, RecentParticipantEntry>();

        for (const entry of entries) {
          const displayName = normalizeDisplayName(entry.name);
          if (isExcludedName(displayName, excludedKeys)) continue;

          const key = displayName.toLocaleLowerCase();
          const prev = deduped.get(key);
          if (prev) {
            deduped.set(key, {
              name: entry.lastUsedAt >= prev.lastUsedAt ? displayName : prev.name,
              count: prev.count + entry.count,
              lastUsedAt: Math.max(prev.lastUsedAt, entry.lastUsedAt),
            });
          } else {
            deduped.set(key, {
              name: displayName,
              count: entry.count,
              lastUsedAt: entry.lastUsedAt,
            });
          }
        }

        return sortEntries(Array.from(deduped.values()))
          .slice(0, limit)
          .map((entry) => entry.name);
      },

      clearRecentParticipants: () => {
        const scopeKey = getActiveScopeKey();
        set((state) => {
          const next = { ...state.entriesByScope };
          delete next[scopeKey];
          return { entriesByScope: next };
        });
      },
    }),
    {
      name: 'quota_recent_participants_v1',
      version: 1,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) =>
        ({
          entriesByScope: state.entriesByScope,
        }) as unknown as RecentParticipantsState,
    }
  )
);
