import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import Svg, { Circle, Path, G } from 'react-native-svg';
import { useThemeStore } from '../../store/useThemeStore';

export type QuotaLogoVariant = 'auto' | 'dark' | 'light' | 'badge';

interface QuotaLogoProps {
  size?: number;
  variant?: QuotaLogoVariant;
  color?: string;
  strokeWidth?: number;
  style?: ViewStyle;
}

/**
 * Canonical QuotaPay Original "Q" Brand Icon
 * Exact original geometric Q (circular ring + 45-degree angled tail),
 * recolored to the #FF5A1F / #FF6B2C burnt-orange & #140C08 / #EEF0F2 palette.
 */
export const QuotaLogo: React.FC<QuotaLogoProps> = ({
  size = 24,
  variant = 'auto',
  color,
  strokeWidth = 3,
  style,
}) => {
  const { mode } = useThemeStore();
  const resolvedVariant: 'dark' | 'light' | 'badge' =
    variant === 'auto' ? (mode === 'dark' ? 'dark' : 'light') : variant;

  const markColor =
    color ?? (resolvedVariant === 'dark' ? '#FF6B2C' : '#FF5A1F');

  const markSize = resolvedVariant === 'badge' ? Math.round(size * 0.64) : size;

  const svgMark = (
    <Svg width={markSize} height={markSize} viewBox="0 0 32 32" fill="none">
      <G
        stroke={markColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Main circular body of the Q */}
        <Circle cx="15" cy="14" r="9" />
        {/* Distinctive dynamic angled tail */}
        <Path d="M17.5 16.5L25 24" />
      </G>
    </Svg>
  );

  if (resolvedVariant === 'badge') {
    const borderRadius = Math.round(size * 0.28);
    return (
      <View
        style={[
          styles.badgeContainer,
          {
            width: size,
            height: size,
            borderRadius,
          },
          style,
        ]}
        accessibilityLabel="QuotaPay"
      >
        {svgMark}
      </View>
    );
  }

  return (
    <View style={style} accessibilityLabel="QuotaPay">
      {svgMark}
    </View>
  );
};

const styles = StyleSheet.create({
  badgeContainer: {
    backgroundColor: '#140C08',
    borderWidth: 1,
    borderColor: '#4D352B',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
