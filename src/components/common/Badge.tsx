import React from 'react';
import { View, Text, StyleSheet, ViewStyle, Platform } from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { toLocaleUpper } from '../../utils/localeText';
import { FONT_FAMILIES, RADIUS, SPACING } from '../../config/theme';

interface BadgeProps {
  label: string;
  variant?: 'accent' | 'success' | 'warning' | 'danger' | 'blue' | 'amber' | 'crimson' | 'muted';
  style?: ViewStyle;
}

export const Badge: React.FC<BadgeProps> = ({
  label,
  variant = 'accent',
  style,
}) => {
  const { colors } = useThemeStore();
  const language = useLanguageStore((s) => s.language);

  const getColors = () => {
    switch (variant) {
      case 'success':
        return { bg: colors.successLight, text: colors.success };
      case 'warning':
        return { bg: colors.warningLight, text: colors.warning };
      case 'danger':
        return { bg: colors.dangerLight, text: colors.danger };
      case 'accent':
        return { bg: colors.accentSoft, text: colors.accentSoftInk };
      case 'blue':
        return { bg: colors.blueLight, text: colors.blue };
      case 'amber':
        return { bg: colors.amberLight, text: colors.amber };
      case 'crimson':
        return { bg: colors.crimsonLight, text: colors.crimson };
      case 'muted':
      default:
        return { bg: colors.surfaceMuted, text: colors.textSecondary };
    }
  };

  const current = getColors();

  return (
    <View style={[styles.badge, { backgroundColor: current.bg }, style]}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        style={[styles.text, { color: current.text }]}
      >
        {toLocaleUpper(label, language)}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  text: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
});
