import { Platform } from 'react-native';

export const COLORS = {
  dark: {
    background: '#140C08',
    surface: '#211612',
    surfaceElevated: '#2D1E18',
    surfaceMuted: '#3B2820',
    border: '#4D352B',
    borderSubtle: '#35241D',
    textPrimary: '#FFFFFF',
    textSecondary: '#F2E7E1',
    textTertiary: '#B8ABA5',
    accent: '#FF6B2C',
    accentHover: '#FF814A',
    accentLight: 'rgba(255, 107, 44, 0.24)',
    coral: '#FF6B2C',
    coralLight: 'rgba(255, 107, 44, 0.24)',
    sage: '#F2E7E1',
    blue: '#60A5FA',
    blueLight: 'rgba(96, 165, 250, 0.2)',
    amber: '#FF814A',
    amberLight: 'rgba(255, 129, 74, 0.24)',
    crimson: '#FB7185',
    crimsonLight: 'rgba(251, 113, 133, 0.2)',
    satispayRed: '#FF5C64',
    satispayLight: 'rgba(255, 92, 100, 0.2)',
    applePayBlack: '#000000',
    googlePayWhite: '#FFFFFF',
    overlay: 'rgba(20, 12, 8, 0.78)',
  },
  light: {
    background: '#EEF0F2',
    surface: '#FFFFFF',
    surfaceElevated: '#E5E8EC',
    surfaceMuted: '#DDE1E6',
    border: '#C4C9CF',
    borderSubtle: '#D6DBE2',
    textPrimary: '#0F1115',
    textSecondary: '#2A2E35',
    textTertiary: '#8B9098',
    accent: '#FF5A1F',
    accentHover: '#E04A14',
    accentLight: 'rgba(255, 90, 31, 0.14)',
    coral: '#FF5A1F',
    coralLight: 'rgba(255, 90, 31, 0.14)',
    sage: '#2A2E35',
    blue: '#2563EB',
    blueLight: 'rgba(37, 99, 235, 0.12)',
    amber: '#FF5A1F',
    amberLight: 'rgba(255, 90, 31, 0.14)',
    crimson: '#DC2626',
    crimsonLight: 'rgba(220, 38, 38, 0.12)',
    satispayRed: '#D92638',
    satispayLight: 'rgba(217, 38, 56, 0.12)',
    applePayBlack: '#0F1115',
    googlePayWhite: '#FFFFFF',
    overlay: 'rgba(15, 17, 21, 0.45)',
  },
};

export const WEB_COLORS: typeof COLORS = COLORS;

export function getThemeColors(mode: 'dark' | 'light'): typeof COLORS.dark {
  return COLORS[mode];
}

export const TYPOGRAPHY = {
  displayLarge: {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '700' as const,
    letterSpacing: -0.8,
  },
  displayMedium: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.6,
  },
  titleLarge: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600' as const,
    letterSpacing: -0.4,
  },
  titleMedium: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
  },
  bodyLarge: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '400' as const,
  },
  bodyMedium: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400' as const,
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
  },
  monoCurrency: {
    fontVariant: ['tabular-nums'] as ('tabular-nums')[],
    fontWeight: '700' as const,
  },
};

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 36,
};

export const RADIUS = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 26,
  full: 9999,
};

export const SHADOWS = {
  card: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 3,
  },
  floating: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 6,
  },
  glowAccent: {
    shadowColor: '#FF5A1F',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 5,
  },
};
