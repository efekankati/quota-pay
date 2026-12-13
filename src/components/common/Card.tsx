import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface CardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  variant?: 'elevated' | 'flat' | 'accent' | 'darkBand';
}

export const Card: React.FC<CardProps> = ({
  children,
  style,
  variant = 'elevated',
}) => {
  const { colors } = useThemeStore();

  const getBackgroundColor = () => {
    switch (variant) {
      case 'accent':
        return colors.accentSoft;
      case 'flat':
        return colors.surfaceElevated;
      case 'darkBand':
        return colors.darkBand;
      case 'elevated':
      default:
        return colors.surface;
    }
  };

  const getBorderColor = () => {
    switch (variant) {
      case 'accent':
        return colors.accent;
      case 'darkBand':
        return colors.darkBandBorder;
      default:
        return colors.borderSubtle;
    }
  };

  return (
    <View
      style={[
        styles.baseCard,
        variant === 'elevated' && SHADOWS.card,
        {
          backgroundColor: getBackgroundColor(),
          borderColor: getBorderColor(),
        },
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  baseCard: {
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    borderWidth: 1,
  },
});
