import React from 'react';
import { View, StyleSheet, TouchableOpacity, Text, Platform } from 'react-native';
import { Camera, Receipt } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

interface QuickActionsProps {
  onNewBill: () => void;
  onScanReceipt: () => void;
}

export const QuickActions: React.FC<QuickActionsProps> = ({
  onNewBill,
  onScanReceipt,
}) => {
  const { colors, shadows, mode } = useThemeStore();
  const { t } = useLanguageStore();
  const { heavyImpact, lightImpact } = useHaptics();

  return (
    <View style={styles.container}>
      {/* Primary Large Tactile Button: Nuovo Conto via Scanner */}
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => {
          heavyImpact();
          onScanReceipt();
        }}
        style={[
          styles.mainTactileButton,
          shadows.glowAccent,
          { backgroundColor: colors.accent },
        ]}
      >
        <Camera
          size={22}
          color="#FFFFFF"
          strokeWidth={2.4}
        />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[
            styles.mainButtonText,
            { color: '#FFFFFF' },
          ]}
        >
          {t('newBill')}
        </Text>
      </TouchableOpacity>

      {/* Manual Conto Quick Action */}
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => {
          lightImpact();
          onNewBill();
        }}
        style={[
          styles.secondaryButton,
          { backgroundColor: colors.glass, borderColor: colors.border },
        ]}
      >
        <Receipt size={20} color={colors.textPrimary} />
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[styles.secondaryButtonText, { color: colors.textPrimary }]}
        >
          {t('manual')}
        </Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xl,
  },
  mainTactileButton: {
    flex: 1.55,
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  mainButtonText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 14,
    lineHeight: 19,
    color: '#FFFFFF',
    fontWeight: '600',
    letterSpacing: -0.2,
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  secondaryButton: {
    flex: 1,
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.xs,
  },
  secondaryButtonText: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
});
