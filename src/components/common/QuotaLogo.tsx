import React from 'react';
import { View, Image, StyleSheet, ViewStyle, ImageSourcePropType } from 'react-native';
import { EffectiveThemePalette } from '../../config/theme';
import { useThemeStore } from '../../store/useThemeStore';

export type QuotaLogoVariant = 'auto' | 'dark' | 'light' | 'badge';

export const QUOTA_MARK_ASSETS: Record<EffectiveThemePalette, ImageSourcePropType> = {
  amber: require('../../../assets/quota-mark-amber.png'),
  emerald: require('../../../assets/quota-mark-emerald.png'),
  cobalt: require('../../../assets/quota-mark-cobalt.png'),
  plum: require('../../../assets/quota-mark-plum.png'),
  christmas: require('../../../assets/quota-mark-christmas.png'),
};

interface QuotaLogoProps {
  size?: number;
  variant?: QuotaLogoVariant;
  palette?: EffectiveThemePalette;
  color?: string;
  strokeWidth?: number;
  style?: ViewStyle;
}

/**
 * Canonical QuotaPay Brand Logo
 * Uses the sculpted 3D swirl "Q" emblem in the active (or specified) palette hue.
 * - badge: rounded-square hue-matched tile containing the sculpted Q mark
 * - auto / dark / light: transparent sculpted Q mark sized cleanly
 */
export const QuotaLogo: React.FC<QuotaLogoProps> = ({
  size = 24,
  variant = 'auto',
  palette,
  style,
}) => {
  const { effectivePalette, colors } = useThemeStore();
  const activePalette = palette || effectivePalette;
  const isBadge = variant === 'badge';
  const markSize = isBadge ? Math.round(size * 0.72) : size;

  const imageMark = (
    <Image
      source={QUOTA_MARK_ASSETS[activePalette] || QUOTA_MARK_ASSETS.amber}
      style={{ width: markSize, height: markSize }}
      resizeMode="contain"
      accessibilityLabel="QuotaPay"
    />
  );

  if (isBadge) {
    const borderRadius = Math.round(size * 0.28);
    return (
      <View
        style={[
          styles.badgeContainer,
          {
            width: size,
            height: size,
            borderRadius,
            backgroundColor: colors.surfaceElevated,
            borderColor: colors.border,
          },
          style,
        ]}
        accessibilityLabel="QuotaPay"
      >
        {imageMark}
      </View>
    );
  }

  return (
    <View style={[styles.inlineContainer, { width: size, height: size }, style]} accessibilityLabel="QuotaPay">
      {imageMark}
    </View>
  );
};

const styles = StyleSheet.create({
  inlineContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeContainer: {
    backgroundColor: '#140C08',
    borderWidth: 1,
    borderColor: '#4D352B',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
