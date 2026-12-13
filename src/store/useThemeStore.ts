import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { COLORS, getThemeColors } from '../config/theme';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export type ThemeMode = 'dark' | 'light';

export function detectSystemTheme(): ThemeMode {
  try {
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function'
    ) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    const nativeScheme = Appearance?.getColorScheme?.();
    return nativeScheme === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

interface ThemeStoreState {
  mode: ThemeMode;
  colors: typeof COLORS.dark;
  isManualOverride: boolean;
  toggleTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

const initialSystemMode = detectSystemTheme();

export const useThemeStore = create<ThemeStoreState>()(
  persist(
    (set) => ({
      mode: initialSystemMode,
      colors: getThemeColors(initialSystemMode),
      isManualOverride: false,

      toggleTheme: () => {
        set((state) => {
          const newMode = state.mode === 'dark' ? 'light' : 'dark';
          return {
            mode: newMode,
            colors: getThemeColors(newMode),
            isManualOverride: true,
          };
        });
      },

      setMode: (mode) => {
        const validMode: ThemeMode = mode === 'light' ? 'light' : 'dark';
        set({
          mode: validMode,
          colors: getThemeColors(validMode),
          isManualOverride: true,
        });
      },
    }),
    {
      name: 'quota_theme_storage',
      version: 4,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) =>
        ({
          mode: state.mode,
          isManualOverride: state.isManualOverride,
        }) as unknown as ThemeStoreState,
      migrate: (persisted: any, version: number) => {
        if (version < 4 || !persisted?.isManualOverride) {
          return {
            mode: detectSystemTheme(),
            isManualOverride: false,
          };
        }
        return {
          mode: persisted?.mode === 'light' ? 'light' : 'dark',
          isManualOverride: true,
        };
      },
      merge: (persisted: any, currentState: ThemeStoreState): ThemeStoreState => {
        const hasManualOverride = persisted?.isManualOverride === true;
        const resolvedMode: ThemeMode = hasManualOverride
          ? persisted?.mode === 'light'
            ? 'light'
            : 'dark'
          : detectSystemTheme();
        return {
          ...currentState,
          mode: resolvedMode,
          isManualOverride: hasManualOverride,
          // Always compute colors dynamically from getThemeColors(mode) so new tokens added in git merges exist
          colors: getThemeColors(resolvedMode),
        };
      },
    }
  )
);

// Live OS / browser color scheme listeners (only active when no manual override is saved)
// Live OS / browser color scheme listeners (only active when no manual override is saved)
if (
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function'
) {
  try {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (event: MediaQueryListEvent) => {
      if (useThemeStore.getState().isManualOverride) return;
      const nextMode: ThemeMode = event.matches ? 'dark' : 'light';
      useThemeStore.setState({
        mode: nextMode,
        colors: getThemeColors(nextMode),
      });
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleMediaChange);
    } else if (typeof (mediaQuery as any).addListener === 'function') {
      (mediaQuery as any).addListener(handleMediaChange);
    }
  } catch {}
} else if (typeof Appearance?.addChangeListener === 'function') {
  try {
    Appearance.addChangeListener(({ colorScheme }) => {
      if (useThemeStore.getState().isManualOverride) return;
      if (colorScheme === 'light' || colorScheme === 'dark') {
        useThemeStore.setState({
          mode: colorScheme,
          colors: getThemeColors(colorScheme),
        });
      }
    });
  } catch {}
}
