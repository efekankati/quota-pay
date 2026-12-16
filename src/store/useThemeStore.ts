import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  SHADOWS,
  ThemeColors,
  ThemePalette,
  getThemeColors,
  getThemeShadows,
} from '../config/theme';
import { persistentStateStorage } from '../services/storage/persistentStorage';

export type ThemeMode = 'dark' | 'light';
export type ThemePreference = 'system' | 'light' | 'dark';

function normalizePalette(raw: unknown): ThemePalette {
  if (raw === 'emerald' || raw === 'cobalt' || raw === 'plum' || raw === 'amber') {
    return raw;
  }
  return 'amber';
}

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
  themeMode: ThemePreference;
  themePalette: ThemePalette;
  isPaletteUnlocked: boolean;
  mode: ThemeMode;
  colors: ThemeColors;
  shadows: typeof SHADOWS;
  isManualOverride: boolean;
  setAuthPaletteUnlocked: (unlocked: boolean) => void;
  setPreference: (preference: ThemePreference) => void;
  setThemePalette: (palette: ThemePalette) => void;
  syncSystemColorScheme: (scheme: 'light' | 'dark' | null | undefined) => void;
  resetToSystem: () => void;
  toggleTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(255, 107, 53, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(255, 107, 53, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function syncWebScrollbarVars(accentHex: string): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--qp-scroll-track', 'transparent');
  rootStyle.setProperty('--qp-scroll-thumb', hexToRgba(accentHex, 0.3));
  rootStyle.setProperty('--qp-scroll-thumb-hover', hexToRgba(accentHex, 0.65));
  rootStyle.setProperty('--qp-scroll-thumb-active', accentHex);
}

const initialSystemMode = detectSystemTheme();
const initialColors = getThemeColors(initialSystemMode, 'amber');
syncWebScrollbarVars(initialColors.accent);

export const useThemeStore = create<ThemeStoreState>()(
  persist(
    (set, get) => ({
      preference: 'system',
      themeMode: 'system',
      themePalette: 'amber',
      isPaletteUnlocked: false,
      mode: initialSystemMode,
      colors: getThemeColors(initialSystemMode, 'amber'),
      shadows: getThemeShadows('amber', initialSystemMode),
      isManualOverride: false,

      setAuthPaletteUnlocked: (unlocked) => {
        const state = get();
        const activePalette: ThemePalette = unlocked ? state.themePalette : 'amber';
        const nextColors = getThemeColors(state.mode, activePalette);
        syncWebScrollbarVars(nextColors.accent);
        set({
          isPaletteUnlocked: unlocked,
          colors: nextColors,
          shadows: getThemeShadows(activePalette, state.mode),
        });
      },

      setPreference: (preference) => {
        const nextPref: ThemePreference =
          preference === 'light' || preference === 'dark' ? preference : 'system';
        const nextMode = resolveThemeMode(nextPref);
        const state = get();
        const activePalette: ThemePalette = state.isPaletteUnlocked ? state.themePalette : 'amber';
        const nextColors = getThemeColors(nextMode, activePalette);
        syncWebScrollbarVars(nextColors.accent);
        set({
          preference: nextPref,
          themeMode: nextPref,
          mode: nextMode,
          colors: nextColors,
          shadows: getThemeShadows(activePalette, nextMode),
          isManualOverride: nextPref !== 'system',
        });
      },

      setThemePalette: (palette) => {
        const nextPalette = normalizePalette(palette);
        const state = get();
        const activeMode = state.mode;
        const effectivePalette: ThemePalette = state.isPaletteUnlocked ? nextPalette : 'amber';
        const nextColors = getThemeColors(activeMode, effectivePalette);
        syncWebScrollbarVars(nextColors.accent);
        set({
          themePalette: nextPalette,
          colors: nextColors,
          shadows: getThemeShadows(effectivePalette, activeMode),
        });
      },

      syncSystemColorScheme: (scheme) => {
        const state = get();
        if (state.preference !== 'system' || state.isManualOverride) {
          return;
        }
        const nextMode = resolveThemeMode('system', scheme);
        if (nextMode !== state.mode) {
          const effectivePalette: ThemePalette = state.isPaletteUnlocked ? state.themePalette : 'amber';
          const nextColors = getThemeColors(nextMode, effectivePalette);
          syncWebScrollbarVars(nextColors.accent);
          set({
            mode: nextMode,
            colors: nextColors,
            shadows: getThemeShadows(effectivePalette, nextMode),
          });
        }
      },

      resetToSystem: () => {
        const nextMode = detectSystemTheme();
        const state = get();
        const effectivePalette: ThemePalette = state.isPaletteUnlocked ? state.themePalette : 'amber';
        const nextColors = getThemeColors(nextMode, effectivePalette);
        syncWebScrollbarVars(nextColors.accent);
        set({
          preference: 'system',
          themeMode: 'system',
          mode: nextMode,
          colors: nextColors,
          shadows: getThemeShadows(effectivePalette, nextMode),
          isManualOverride: false,
        });
      },

      toggleTheme: () => {
        set((state) => {
          const newMode: ThemeMode = state.mode === 'dark' ? 'light' : 'dark';
          const effectivePalette: ThemePalette = state.isPaletteUnlocked ? state.themePalette : 'amber';
          const nextColors = getThemeColors(newMode, effectivePalette);
          syncWebScrollbarVars(nextColors.accent);
          return {
            preference: newMode,
            themeMode: newMode,
            mode: newMode,
            colors: nextColors,
            shadows: getThemeShadows(effectivePalette, newMode),
            isManualOverride: true,
          };
        });
      },

      setMode: (mode) => {
        const validMode: ThemeMode = mode === 'light' ? 'light' : 'dark';
        const state = get();
        const effectivePalette: ThemePalette = state.isPaletteUnlocked ? state.themePalette : 'amber';
        const nextColors = getThemeColors(validMode, effectivePalette);
        syncWebScrollbarVars(nextColors.accent);
        set({
          preference: validMode,
          themeMode: validMode,
          mode: validMode,
          colors: nextColors,
          shadows: getThemeShadows(effectivePalette, validMode),
          isManualOverride: true,
        });
      },
    }),
    {
      name: 'quota_theme_storage',
      version: 6,
      storage: createJSONStorage(() => persistentStateStorage),
      partialize: (state) =>
        ({
          preference: state.preference,
          themeMode: state.themeMode,
          themePalette: state.themePalette,
          mode: state.mode,
          isManualOverride: state.isManualOverride,
        }) as unknown as ThemeStoreState,
      migrate: (persisted: any, version: number) => {
        const resolvedPalette = normalizePalette(persisted?.themePalette);
        const hasExplicitOverride =
          version >= 4 &&
          persisted?.isManualOverride === true &&
          persisted?.preference !== 'system';
        if (!hasExplicitOverride) {
          return {
            preference: 'system' as ThemePreference,
            themeMode: 'system' as ThemePreference,
            themePalette: resolvedPalette,
            mode: detectSystemTheme(),
            isManualOverride: false,
          };
        }
        const explicitMode: ThemeMode = persisted?.mode === 'light' ? 'light' : 'dark';
        return {
          preference: explicitMode,
          themeMode: explicitMode,
          themePalette: resolvedPalette,
          mode: explicitMode,
          isManualOverride: true,
        };
      },
      merge: (persisted: any, currentState: ThemeStoreState): ThemeStoreState => {
        const resolvedPalette = normalizePalette(persisted?.themePalette);
        const hasManualOverride =
          persisted?.isManualOverride === true && persisted?.preference !== 'system';
        const resolvedPreference: ThemePreference = hasManualOverride
          ? persisted?.mode === 'light'
            ? 'light'
            : 'dark'
          : 'system';
        const resolvedMode = resolveThemeMode(resolvedPreference);
        const effectivePalette: ThemePalette = currentState.isPaletteUnlocked ? resolvedPalette : 'amber';
        return {
          ...currentState,
          preference: resolvedPreference,
          themeMode: resolvedPreference,
          themePalette: resolvedPalette,
          mode: resolvedMode,
          isManualOverride: hasManualOverride,
          // Compute colors & hue-tinted shadows dynamically for the active palette and mode
          colors: getThemeColors(resolvedMode, effectivePalette),
          shadows: getThemeShadows(effectivePalette, resolvedMode),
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
