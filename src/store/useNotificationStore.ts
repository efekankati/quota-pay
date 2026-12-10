import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export const NOTIFICATION_STORAGE_KEY = 'quota_notifications_v1_storage';

interface NotificationStoreState {
  readIds: string[];
  markAsRead: (id: string) => void;
  markAllAsRead: (ids: string[]) => void;
  clearReadIds: () => void;
}

export const useNotificationStore = create<NotificationStoreState>()(
  persist(
    (set, get) => ({
      readIds: [],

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
    }),
    {
      name: NOTIFICATION_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) => ({ readIds: state.readIds } as unknown as NotificationStoreState),
    }
  )
);
