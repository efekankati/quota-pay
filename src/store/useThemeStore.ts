import { Appearance, Platform } from 'react-native';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import {
  EffectiveThemePalette,
  SHADOWS,
  ThemeColors,
  ThemePalette,
  getThemeColors,
  getThemeShadows,
} from '../config/theme';
import { persistentStateStorage } from '../services/storage/persistentStorage';

const CHRISTMAS_STORAGE_KEY = 'quota_seasonal_christmas_v1';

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
  christmasThemeEnabled: boolean;
  isChristmasActive: boolean;
  effectivePalette: EffectiveThemePalette;
  isPaletteUnlocked: boolean;
  mode: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  shadows: typeof SHADOWS;
  isManualOverride: boolean;
  setChristmasTheme: (enabled: boolean) => void;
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
  const isChristmas = accentHex.toUpperCase() === '#D93848';
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--qp-scroll-track', 'transparent');
  rootStyle.setProperty('--qp-scroll-thumb', hexToRgba(accentHex, isChristmas ? 0.35 : 0.3));
  rootStyle.setProperty('--qp-scroll-thumb-hover', hexToRgba(accentHex, isChristmas ? 0.7 : 0.65));
  rootStyle.setProperty('--qp-scroll-thumb-active', accentHex);
}

const initialColors = getThemeColors('dark', 'christmas');
syncWebScrollbarVars(initialColors.accent);

function computeEffective(
  christmasEnabled: boolean,
  isUnlocked: boolean,
  savedPalette: ThemePalette,
  prefMode: ThemeMode
): {
  effectivePalette: EffectiveThemePalette;
  resolvedMode: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  shadows: typeof SHADOWS;
} {
  if (christmasEnabled) {
    return {
      effectivePalette: 'christmas',
      resolvedMode: 'dark',
      isDark: true,
      colors: getThemeColors('dark', 'christmas'),
      shadows: getThemeShadows('christmas', 'dark'),
    };
  }
  const activePalette: ThemePalette = isUnlocked ? savedPalette : 'amber';
  return {
    effectivePalette: activePalette,
    resolvedMode: prefMode,
    isDark: prefMode === 'dark',
    colors: getThemeColors(prefMode, activePalette),
    shadows: getThemeShadows(activePalette, prefMode),
  };
}

export const useThemeStore = create<ThemeStoreState>()(
  persist(
    (set, get) => ({
      preference: 'system',
      themeMode: 'system',
      themePalette: 'amber',
      christmasThemeEnabled: true,
      isChristmasActive: true,
      effectivePalette: 'christmas',
      isPaletteUnlocked: false,
      mode: 'dark',
      isDark: true,
      colors: initialColors,
      shadows: getThemeShadows('christmas', 'dark'),
      isManualOverride: false,

      setChristmasTheme: (enabled) => {
        try {
          Promise.resolve(
            persistentStateStorage.setItem(CHRISTMAS_STORAGE_KEY, enabled ? 'true' : 'false')
          ).catch(() => {});
        } catch {}
        const state = get();
        const prefMode = resolveThemeMode(state.preference);
        const computed = computeEffective(enabled, state.isPaletteUnlocked, state.themePalette, prefMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          christmasThemeEnabled: enabled,
          isChristmasActive: enabled,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
        });
      },

      setAuthPaletteUnlocked: (unlocked) => {
        const state = get();
        const prefMode = resolveThemeMode(state.preference);
        const computed = computeEffective(state.christmasThemeEnabled, unlocked, state.themePalette, prefMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          isPaletteUnlocked: unlocked,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
        });
      },

      setPreference: (preference) => {
        const nextPref: ThemePreference =
          preference === 'light' || preference === 'dark' ? preference : 'system';
        const nextMode = resolveThemeMode(nextPref);
        const state = get();
        const shouldDisableChristmas = state.christmasThemeEnabled && nextPref !== 'system';
        const nextChristmas = shouldDisableChristmas ? false : state.christmasThemeEnabled;
        if (shouldDisableChristmas) {
          try {
            Promise.resolve(persistentStateStorage.setItem(CHRISTMAS_STORAGE_KEY, 'false')).catch(() => {});
          } catch {}
        }
        const computed = computeEffective(nextChristmas, state.isPaletteUnlocked, state.themePalette, nextMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          preference: nextPref,
          themeMode: nextPref,
          christmasThemeEnabled: nextChristmas,
          isChristmasActive: nextChristmas,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
          isManualOverride: nextPref !== 'system',
        });
      },

      setThemePalette: (palette) => {
        const nextPalette = normalizePalette(palette);
        const state = get();
        if (state.christmasThemeEnabled) {
          try {
            Promise.resolve(persistentStateStorage.setItem(CHRISTMAS_STORAGE_KEY, 'false')).catch(() => {});
          } catch {}
        }
        const prefMode = resolveThemeMode(state.preference);
        const computed = computeEffective(false, state.isPaletteUnlocked, nextPalette, prefMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          themePalette: nextPalette,
          christmasThemeEnabled: false,
          isChristmasActive: false,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
        });
      },

      syncSystemColorScheme: (scheme) => {
        const state = get();
        if (state.christmasThemeEnabled || state.preference !== 'system' || state.isManualOverride) {
          return;
        }
        const nextMode = resolveThemeMode('system', scheme);
        if (nextMode !== state.mode) {
          const computed = computeEffective(false, state.isPaletteUnlocked, state.themePalette, nextMode);
          syncWebScrollbarVars(computed.colors.accent);
          set({
            effectivePalette: computed.effectivePalette,
            mode: computed.resolvedMode,
            isDark: computed.isDark,
            colors: computed.colors,
            shadows: computed.shadows,
          });
        }
      },

      resetToSystem: () => {
        const nextMode = detectSystemTheme();
        const state = get();
        const computed = computeEffective(state.christmasThemeEnabled, state.isPaletteUnlocked, state.themePalette, nextMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          preference: 'system',
          themeMode: 'system',
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
          isManualOverride: false,
        });
      },

      toggleTheme: () => {
        set((state) => {
          if (state.christmasThemeEnabled) {
            try {
              Promise.resolve(persistentStateStorage.setItem(CHRISTMAS_STORAGE_KEY, 'false')).catch(() => {});
            } catch {}
          }
          const newMode: ThemeMode = state.christmasThemeEnabled
            ? resolveThemeMode(state.preference)
            : state.mode === 'dark'
            ? 'light'
            : 'dark';
          const computed = computeEffective(false, state.isPaletteUnlocked, state.themePalette, newMode);
          syncWebScrollbarVars(computed.colors.accent);
          return {
            preference: newMode,
            themeMode: newMode,
            christmasThemeEnabled: false,
            isChristmasActive: false,
            effectivePalette: computed.effectivePalette,
            mode: computed.resolvedMode,
            isDark: computed.isDark,
            colors: computed.colors,
            shadows: computed.shadows,
            isManualOverride: true,
          };
        });
      },

      setMode: (mode) => {
        const validMode: ThemeMode = mode === 'light' ? 'light' : 'dark';
        const state = get();
        if (state.christmasThemeEnabled) {
          try {
            Promise.resolve(persistentStateStorage.setItem(CHRISTMAS_STORAGE_KEY, 'false')).catch(() => {});
          } catch {}
        }
        const computed = computeEffective(false, state.isPaletteUnlocked, state.themePalette, validMode);
        syncWebScrollbarVars(computed.colors.accent);
        set({
          preference: validMode,
          themeMode: validMode,
          christmasThemeEnabled: false,
          isChristmasActive: false,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          colors: computed.colors,
          shadows: computed.shadows,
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
        const computed = computeEffective(
          currentState.christmasThemeEnabled,
          currentState.isPaletteUnlocked,
          resolvedPalette,
          resolvedMode
        );
        return {
          ...currentState,
          preference: resolvedPreference,
          themeMode: resolvedPreference,
          themePalette: resolvedPalette,
          effectivePalette: computed.effectivePalette,
          mode: computed.resolvedMode,
          isDark: computed.isDark,
          isManualOverride: hasManualOverride,
          colors: computed.colors,
          shadows: computed.shadows,
        };
      },
    }
  )
);

// Hydrate seasonal Christmas flag from its isolated revert-safe key
try {
  Promise.resolve(persistentStateStorage.getItem(CHRISTMAS_STORAGE_KEY))
    .then((raw) => {
      if (raw === 'false') {
        useThemeStore.getState().setChristmasTheme(false);
      }
    })
    .catch(() => {});
} catch {}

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
