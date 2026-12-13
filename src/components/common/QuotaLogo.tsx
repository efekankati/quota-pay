import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useThemeStore } from '../../store/useThemeStore';

export type QuotaLogoVariant = 'auto' | 'dark' | 'light' | 'badge';

interface QuotaLogoProps {
  size?: number;
  variant?: QuotaLogoVariant;
  color?: string;
  cutColor?: string;
  strokeWidth?: number;
  style?: ViewStyle;
}

/**
 * Canonical Inline QuotaPay Split-Receipt Emblem (quotapay.me)
 * - dark: #FFFFFF ticket + #FF5A1F slash (for #140C08 / #1B1311 surfaces)
 * - light: #0F1115 ticket + #FF5A1F slash (for #EEF0F2 / #FFFFFF surfaces)
 * - badge: #140C08 rounded-square tile with #FFFFFF ticket + #FF5A1F slash
 */
export const QuotaLogo: React.FC<QuotaLogoProps> = ({
  size = 24,
  variant = 'auto',
  color,
  cutColor = '#FF5A1F',
  strokeWidth = 2.2,
  style,
}) => {
  const { mode } = useThemeStore();
  const resolvedVariant: 'dark' | 'light' | 'badge' =
    variant === 'auto' ? (mode === 'dark' ? 'dark' : 'light') : variant;

  const ticketColor =
    color ?? (resolvedVariant === 'light' ? '#0F1115' : '#FFFFFF');

  const markSize = resolvedVariant === 'badge' ? Math.round(size * 0.56) : size;
  const markHeight = Math.round(markSize * 1.1);

  const svgMark = (
    <Svg width={markSize} height={markHeight} viewBox="0 0 20 22" fill="none">
      <Path
        d="M3 1.5C3 0.67 3.67 0 4.5 0H15.5C16.33 0 17 0.67 17 1.5V19.6L14.5 18L12 19.6L10 18.2L8 19.6L5.5 18L3 19.6V1.5Z"
        fill={ticketColor}
        opacity={0.95}
      />
      <Path
        d="M4.2 14.8L15.8 5.2"
        stroke={cutColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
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
