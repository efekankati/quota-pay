import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CheckCircle2, Clock, Zap } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useBillStore } from '../../store/useBillStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { formatCurrency } from '../../utils/formatCurrency';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface BalanceCardProps {
  noHorizontalMargin?: boolean;
}

export const BalanceCard: React.FC<BalanceCardProps> = ({ noHorizontalMargin = false }) => {
  const { colors } = useThemeStore();
  const { getTotalBalances } = useBillStore();
  const { user } = useAuthStore();
  const { t } = useLanguageStore();

  const { toCollect, settled } = getTotalBalances();

  return (
    <View
      style={[
        styles.card,
        SHADOWS.card,
        noHorizontalMargin && { marginHorizontal: 0 },
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {/* Top Banner */}
      <View style={styles.topRow}>
        <View style={styles.topLeftCol}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.eyebrow, { color: colors.textSecondary }]}
          >
            {t('organizerBalance')}
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.mainTotal, { color: colors.textPrimary }]}
          >
            {formatCurrency(toCollect, 'EUR')}
          </Text>
        </View>

        {user?.bankAccount?.isSepaInstantSupported && (
          <View style={[styles.sepaPill, { backgroundColor: colors.accentLight }]}>
            <Zap size={13} color={colors.accent} strokeWidth={2.5} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.sepaText, { color: colors.accent }]}
            >
              {t('sepaInstant')}
            </Text>
          </View>
        )}
      </View>

      {/* Divider */}
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      {/* Split Balances */}
      <View style={styles.metricsRow}>
        {/* Da Incassare */}
        <View style={styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <Clock size={14} color={colors.amber} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.metricLabel, { color: colors.textSecondary }]}
            >
              {t('toCollect')}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.metricAmount, { color: colors.amber }]}
          >
            {formatCurrency(toCollect, 'EUR')}
          </Text>
        </View>

        <View style={[styles.metricSeparator, { backgroundColor: colors.borderSubtle }]} />

        {/* Saldato */}
        <View style={styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <CheckCircle2 size={14} color={colors.accent} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.metricLabel, { color: colors.textSecondary }]}
            >
              {t('settled')}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.metricAmount, { color: colors.accent }]}
          >
            {formatCurrency(settled, 'EUR')}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    borderWidth: 1,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xl,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  topLeftCol: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 4,
    flexShrink: 1,
  },
  mainTotal: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -1,
  },
  sepaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xxs + 2,
    borderRadius: RADIUS.full,
    maxWidth: '48%',
    flexShrink: 1,
  },
  sepaText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  divider: {
    height: 1,
    marginVertical: SPACING.lg,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricItem: {
    flex: 1,
    minWidth: 0,
  },
  metricSeparator: {
    width: 1,
    alignSelf: 'stretch',
    marginVertical: 4,
    marginHorizontal: SPACING.md,
  },
  metricLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  metricAmount: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  payoutButton: {
    marginTop: SPACING.lg,
    minHeight: 46,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
  },
  payoutButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
