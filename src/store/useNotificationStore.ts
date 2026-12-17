import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  createUserScopedStateStorage,
  getPersistentItemSync,
  getUserScopedStorageKey,
  removePersistentItemSync,
  setActiveStorageUserId,
} from '../services/storage/persistentStorage';

export const NOTIFICATION_STORAGE_KEY = 'quota_notifications_v2';

interface NotificationStoreState {
  readIds: string[];
  ownerUserId: string | null;
  markAsRead: (id: string) => void;
  markAllAsRead: (ids: string[]) => void;
  clearReadIds: () => void;
  resetStore: () => void;
  hydrateForUser: (userId: string | null) => void;
}

export const useNotificationStore = create<NotificationStoreState>()(
  persist(
    (set, get) => ({
      readIds: [],
      ownerUserId: null,

      markAsRead: (id: string) => {
        if (!id) return;
        const current = get().readIds;
        if (current.includes(id)) return;
        set({ readIds: [...current, id] });
      },

      markAllAsRead: (ids: string[]) => {
        if (!ids || ids.length === 0) return;
        const merged = Array.from(new Set([...get().readIds, ...ids]));
        set({ readIds: merged });
      },

      clearReadIds: () => set({ readIds: [] }),

      resetStore: () => {
        const prevOwner = get().ownerUserId;
        set({ readIds: [], ownerUserId: null });
        if (prevOwner) {
          removePersistentItemSync(getUserScopedStorageKey(NOTIFICATION_STORAGE_KEY, prevOwner));
        }
        removePersistentItemSync('quota_notifications_v1_storage');
      },

      hydrateForUser: (userId: string | null) => {
        const normalizedId = userId && userId.trim().length > 0 ? userId.trim() : null;
        if (get().ownerUserId === normalizedId && normalizedId !== null) {
          return;
        }
        set({ readIds: [], ownerUserId: null });
        setActiveStorageUserId(normalizedId);
        if (!normalizedId) {
          return;
        }
        try {
          const raw = getPersistentItemSync(
            getUserScopedStorageKey(NOTIFICATION_STORAGE_KEY, normalizedId)
          );
          if (raw) {
            const parsed = JSON.parse(raw);
            const savedIds = Array.isArray(parsed?.state?.readIds) ? parsed.state.readIds : [];
            set({ readIds: savedIds, ownerUserId: normalizedId });
            return;
          }
        } catch {}
        set({ readIds: [], ownerUserId: normalizedId });
      },
    }),
    {
      name: NOTIFICATION_STORAGE_KEY,
      version: 2,
      storage: createJSONStorage(() => createUserScopedStateStorage(NOTIFICATION_STORAGE_KEY)),
      partialize: (state) =>
        ({
          readIds: state.readIds,
          ownerUserId: state.ownerUserId,
        }) as unknown as NotificationStoreState,
    }
  )
);
