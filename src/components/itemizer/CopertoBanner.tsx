import React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { RADIUS, SPACING } from '../../config/theme';
import { formatCurrency } from '../../utils/formatCurrency';

interface CopertoBannerProps {
  totalCoperto: number;
  dinerCount: number;
  copertoPerPerson: number;
  currency?: string;
}

export const CopertoBanner: React.FC<CopertoBannerProps> = ({
  totalCoperto,
  dinerCount,
  copertoPerPerson,
  currency = 'EUR',
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();

  if (totalCoperto <= 0) return null;

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.accentLight,
          borderColor: colors.accent,
        },
      ]}
    >
      <View style={styles.iconSlot}>
        <ShieldCheck size={20} color={colors.accent} />
      </View>

      <View style={styles.textContainer}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: colors.accent }]}>
            {t('copertoDetectedTitle', { total: formatCurrency(totalCoperto, currency) })}
          </Text>
        </View>
        <Text style={[styles.description, { color: colors.textPrimary }]}>
          {t('copertoDetectedDesc', {
            perPerson: formatCurrency(copertoPerPerson, currency),
            diners: dinerCount,
          })}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginHorizontal: SPACING.lg,
    marginBottom: 6,
    gap: 8,
  },
  iconSlot: {
    padding: SPACING.xs,
  },
  textContainer: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  title: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: 0.2,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  },
  description: {
    fontSize: 12,
    lineHeight: 17,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}),
  },
  boldText: {
    fontWeight: '700',
  },
});
