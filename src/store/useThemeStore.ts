import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { COLORS, getThemeColors } from '../config/theme';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export type ThemeMode = 'dark' | 'light';
export type ThemePreference = 'system' | 'light' | 'dark';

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

function resolveThemeMode(
  preference: ThemePreference,
  systemScheme?: 'light' | 'dark' | null
): ThemeMode {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  if (systemScheme === 'light' || systemScheme === 'dark') {
    return systemScheme;
  }
  return detectSystemTheme();
}

interface ThemeStoreState {
  preference: ThemePreference;
  mode: ThemeMode;
  colors: typeof COLORS.dark;
  isManualOverride: boolean;
  setPreference: (preference: ThemePreference) => void;
  syncSystemColorScheme: (scheme: 'light' | 'dark' | null | undefined) => void;
  resetToSystem: () => void;
  toggleTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

const initialSystemMode = detectSystemTheme();

export const useThemeStore = create<ThemeStoreState>()(
  persist(
    (set, get) => ({
      preference: 'system',
      mode: initialSystemMode,
      colors: getThemeColors(initialSystemMode),
      isManualOverride: false,

      setPreference: (preference) => {
        const nextPref: ThemePreference =
          preference === 'light' || preference === 'dark' ? preference : 'system';
        const nextMode = resolveThemeMode(nextPref);
        set({
          preference: nextPref,
          mode: nextMode,
          colors: getThemeColors(nextMode),
          isManualOverride: nextPref !== 'system',
        });
      },

      syncSystemColorScheme: (scheme) => {
        const state = get();
        if (state.preference !== 'system' || state.isManualOverride) {
          return;
        }
        const nextMode = resolveThemeMode('system', scheme);
        if (nextMode !== state.mode) {
          set({
            mode: nextMode,
            colors: getThemeColors(nextMode),
          });
        }
      },

      resetToSystem: () => {
        const nextMode = detectSystemTheme();
        set({
          preference: 'system',
          mode: nextMode,
          colors: getThemeColors(nextMode),
          isManualOverride: false,
        });
      },

      toggleTheme: () => {
        set((state) => {
          const newMode: ThemeMode = state.mode === 'dark' ? 'light' : 'dark';
          return {
            preference: newMode,
            mode: newMode,
            colors: getThemeColors(newMode),
            isManualOverride: true,
          };
        });
      },

      setMode: (mode) => {
        const validMode: ThemeMode = mode === 'light' ? 'light' : 'dark';
        set({
          preference: validMode,
          mode: validMode,
          colors: getThemeColors(validMode),
          isManualOverride: true,
        });
      },
    }),
    {
      name: 'quota_theme_storage',
      version: 5,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) =>
        ({
          preference: state.preference,
          mode: state.mode,
          isManualOverride: state.isManualOverride,
        }) as unknown as ThemeStoreState,
      migrate: (persisted: any, version: number) => {
        const hasExplicitOverride =
          version >= 4 &&
          persisted?.isManualOverride === true &&
          persisted?.preference !== 'system';
        if (!hasExplicitOverride) {
          return {
            preference: 'system' as ThemePreference,
            mode: detectSystemTheme(),
            isManualOverride: false,
          };
        }
        const explicitMode: ThemeMode = persisted?.mode === 'light' ? 'light' : 'dark';
        return {
          preference: explicitMode,
          mode: explicitMode,
          isManualOverride: true,
        };
      },
      merge: (persisted: any, currentState: ThemeStoreState): ThemeStoreState => {
        const hasManualOverride =
          persisted?.isManualOverride === true && persisted?.preference !== 'system';
        const resolvedPreference: ThemePreference = hasManualOverride
          ? persisted?.mode === 'light'
            ? 'light'
            : 'dark'
          : 'system';
        const resolvedMode = resolveThemeMode(resolvedPreference);
        return {
          ...currentState,
          preference: resolvedPreference,
          mode: resolvedMode,
          isManualOverride: hasManualOverride,
          // Always compute colors dynamically from getThemeColors(mode) so current orange tokens load immediately
          colors: getThemeColors(resolvedMode),
        };
      },
    }
  )
);

// Live OS / browser color scheme listeners (active whenever preference is 'system')
if (
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function'
) {
  try {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (event: MediaQueryListEvent) => {
      useThemeStore.getState().syncSystemColorScheme(event.matches ? 'dark' : 'light');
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
      if (colorScheme === 'light' || colorScheme === 'dark') {
        useThemeStore.getState().syncSystemColorScheme(colorScheme);
      }
    });
  } catch {}
}
