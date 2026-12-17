import React, { useState } from 'react';
import {
  Pressable,
  Text,
  StyleSheet,
  ActivityIndicator,
  Platform,
  ViewStyle,
  TextStyle,
} from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'applePay'
  | 'googlePay'
  | 'satispay'
  | 'danger';

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  isLoading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  textStyle?: TextStyle;
  icon?: React.ReactNode;
  testID?: string;
}

export const Button: React.FC<ButtonProps> = ({
  title,
  onPress,
  variant = 'primary',
  isLoading = false,
  disabled = false,
  style,
  textStyle,
  icon,
  testID,
}) => {
  const { colors, shadows } = useThemeStore();
  const { lightImpact } = useHaptics();
  const [isHovered, setIsHovered] = useState(false);

  const handlePress = () => {
    if (!disabled && !isLoading) {
      lightImpact();
      onPress();
    }
  };

  const getVariantStyles = (): { container: ViewStyle; text: TextStyle } => {
    switch (variant) {
      case 'primary':
        return {
          container: {
            backgroundColor: colors.accent,
            ...shadows.glowAccent,
          },
          text: {
            color: '#FFFFFF',
            fontFamily: FONT_FAMILIES.sansMedium,
            fontWeight: '600',
          },
        };
      case 'secondary':
        return {
          container: {
            backgroundColor: colors.glass,
            borderWidth: 1,
            borderColor: colors.border,
          },
          text: {
            color: colors.textPrimary,
            fontFamily: FONT_FAMILIES.sansMedium,
            fontWeight: '500',
          },
        };
      case 'outline':
        return {
          container: {
            backgroundColor: 'transparent',
            borderWidth: 1,
            borderColor: colors.border,
          },
          text: {
            color: colors.textPrimary,
            fontFamily: FONT_FAMILIES.sansMedium,
            fontWeight: '500',
          },
        };
      case 'applePay':
        return {
          container: { backgroundColor: colors.applePayBlack, borderWidth: 1, borderColor: colors.border },
          text: { color: colors.onAccent, fontWeight: '600', letterSpacing: -0.3 },
        };
      case 'googlePay':
        return {
          container: { backgroundColor: colors.googlePayWhite, borderWidth: 1, borderColor: colors.border },
          text: { color: '#1A110C', fontWeight: '600', letterSpacing: -0.2 },
        };
      case 'satispay':
        return {
          container: { backgroundColor: colors.satispayRed },
          text: { color: '#FFFFFF', fontWeight: '700', letterSpacing: -0.3 },
        };
      case 'danger':
        return {
          container: { backgroundColor: colors.crimsonLight, borderWidth: 1, borderColor: colors.crimson },
          text: { color: colors.crimson, fontWeight: '600' },
        };
      default:
        return {
          container: { backgroundColor: colors.accent },
          text: { color: '#FFFFFF', fontWeight: '600' },
        };
    }
  };

  const variantStyles = getVariantStyles();

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: disabled || isLoading, busy: isLoading }}
      onPress={handlePress}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      disabled={disabled || isLoading}
      style={({ pressed }) => [
        styles.baseButton,
        variantStyles.container,
        disabled && styles.disabledButton,
        !disabled &&
          !isLoading &&
          (pressed
            ? { transform: [{ scale: 0.97 }], opacity: 0.88 }
            : isHovered && Platform.OS === 'web'
            ? { transform: [{ translateY: -1 }] }
            : undefined),
        style,
      ]}
    >
      {isLoading ? (
        <ActivityIndicator
          size="small"
          color={
            variant === 'applePay' || variant === 'satispay' || variant === 'primary'
              ? '#FFFFFF'
              : colors.textPrimary
          }
        />
      ) : (
        <>
          {icon}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.baseText, variantStyles.text, textStyle]}
          >
            {title}
          </Text>
        </>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  baseButton: {
    minHeight: 48,
    paddingVertical: 11,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    gap: SPACING.sm,
  },
  baseText: {
    fontFamily: FONT_FAMILIES.sansMedium,
    fontSize: 14,
    letterSpacing: -0.2,
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  disabledButton: {
    opacity: 0.5,
  },
});
