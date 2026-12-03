import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { COLORS } from '../config/theme';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export type ThemeMode = 'dark' | 'light';

interface ThemeStoreState {
  mode: ThemeMode;
  colors: typeof COLORS.dark;
  toggleTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

export const useThemeStore = create<ThemeStoreState>()(
  persist(
    (set) => ({
      mode: 'dark', // Neo-Fintech Obsidian dark mode default
      colors: COLORS.dark,

      toggleTheme: () => {
        set((state) => {
          const newMode = state.mode === 'dark' ? 'light' : 'dark';
          return {
            mode: newMode,
            colors: COLORS[newMode],
          };
        });
      },

      setMode: (mode) => {
        const validMode: ThemeMode = mode === 'light' ? 'light' : 'dark';
        set({
          mode: validMode,
          colors: COLORS[validMode],
        });
      },
    }),
    {
      name: 'quota_theme_storage',
      version: 1,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) => ({ mode: state.mode } as unknown as ThemeStoreState),
      migrate: (persisted: any) => ({
        mode: persisted?.mode === 'light' ? 'light' : 'dark',
      }),
      merge: (persisted: any, currentState: ThemeStoreState): ThemeStoreState => {
        const validMode: ThemeMode = persisted?.mode === 'light' ? 'light' : currentState.mode;
        return {
          ...currentState,
          mode: validMode,
          // Always compute colors dynamically from COLORS[mode] so new tokens added in git merges exist
          colors: COLORS[validMode],
        };
      },
    }
  )
);
