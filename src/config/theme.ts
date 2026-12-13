export const COLORS = {
  dark: {
    background: '#062415',
    surface: '#0A301D',
    surfaceElevated: '#0F3D26',
    surfaceMuted: '#144B2F',
    border: '#134027',
    borderSubtle: '#0F3521',
    textPrimary: '#FFFFFF',
    textSecondary: '#80CDA3',
    textTertiary: '#80CDA3',
    accent: '#00B359', // Vivid Emerald Green (70% brightness)
    accentHover: '#00994C',
    accentLight: 'rgba(0, 179, 89, 0.16)',
    coral: '#F23D18', // Vivid Warm Coral (-137.5° hue, 95% brightness)
    coralLight: 'rgba(242, 61, 24, 0.16)',
    sage: '#80CDA3', // Pale Sage (-61.8% saturation, 81% brightness)
    blue: '#3B82F6',
    blueLight: 'rgba(59, 130, 246, 0.15)',
    amber: '#F23D18',
    amberLight: 'rgba(242, 61, 24, 0.16)',
    crimson: '#F87171',
    crimsonLight: 'rgba(248, 113, 113, 0.15)',
    satispayRed: '#FA4B53', // Official Satispay Red
    satispayLight: 'rgba(250, 75, 83, 0.15)',
    applePayBlack: '#000000',
    googlePayWhite: '#FFFFFF',
    overlay: 'rgba(2, 14, 8, 0.78)',
  },
  light: {
    background: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceElevated: '#F1F5F9',
    surfaceMuted: '#E2E8F0',
    border: '#CBD5E1',
    borderSubtle: '#E2E8F0',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textTertiary: '#64748B',
    accent: '#00B359',
    accentHover: '#00994C',
    accentLight: 'rgba(0, 179, 89, 0.12)',
    coral: '#F23D18',
    coralLight: 'rgba(242, 61, 24, 0.12)',
    sage: '#2E6F4E',
    blue: '#2563EB',
    blueLight: 'rgba(37, 99, 235, 0.12)',
    amber: '#F23D18',
    amberLight: 'rgba(242, 61, 24, 0.12)',
    crimson: '#DC2626',
    crimsonLight: 'rgba(220, 38, 38, 0.12)',
    satispayRed: '#D92638',
    satispayLight: 'rgba(217, 38, 56, 0.12)',
    applePayBlack: '#000000',
    googlePayWhite: '#FFFFFF',
    overlay: 'rgba(6, 36, 21, 0.45)',
  },
};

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
    shadowColor: '#00B359',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 5,
  },
};
