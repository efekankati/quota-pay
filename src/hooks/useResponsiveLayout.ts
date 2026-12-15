import { Platform, useWindowDimensions } from 'react-native';
import { SPACING } from '../config/theme';

export interface ResponsiveLayout {
  width: number;
  height: number;
  isWeb: boolean;
  isTabletWeb: boolean;
  isDesktopWeb: boolean;
  isWideWeb: boolean;
  workspaceMaxWidth: number;
  workspaceGutter: number;
}

/**
 * Shared responsive breakpoint hook for QuotaPay web & mobile views.
 * - Mobile (< 768px or native iOS/Android): preserves compact mobile layout.
 * - Tablet Web (>= 768px) & Desktop Web (>= 1024px): enables centered workspaces,
 *   left sidebar navigation rail, natural-width buttons, and multi-column grids.
 */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isTabletWeb = isWeb && width >= 768;
  const isDesktopWeb = isWeb && width >= 1024;

  return {
    width,
    height,
    isWeb,
    isTabletWeb,
    isDesktopWeb,
    isWideWeb: isTabletWeb,
    workspaceMaxWidth: 1080,
    workspaceGutter: isDesktopWeb ? 36 : isTabletWeb ? 24 : SPACING.lg,
  };
}
