import React from 'react';
import { View, Image, StyleSheet, ViewStyle } from 'react-native';

export type QuotaLogoVariant = 'auto' | 'dark' | 'light' | 'badge';

interface QuotaLogoProps {
  size?: number;
  variant?: QuotaLogoVariant;
  color?: string;
  strokeWidth?: number;
  style?: ViewStyle;
}

/**
 * Canonical QuotaPay Brand Logo
 * Uses the sculpted 3D swirl "Q" emblem (recolored to #FF5A1F burnt orange & #140C08 espresso).
 * - badge: rounded-square #140C08 tile containing the sculpted Q mark
 * - auto / dark / light: transparent sculpted Q mark sized cleanly
 */
export const QuotaLogo: React.FC<QuotaLogoProps> = ({
  size = 24,
  variant = 'auto',
  style,
}) => {
  const isBadge = variant === 'badge';
  const markSize = isBadge ? Math.round(size * 0.72) : size;

  const imageMark = (
    <Image
      source={require('../../../assets/quota-mark.png')}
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
