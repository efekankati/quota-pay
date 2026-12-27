import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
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

  const { currencies } = getTotalBalances();
  const { width, fontScale } = useWindowDimensions();
  const hasMultipleCurrencies = currencies.length > 1;
  const primaryBalance = currencies[0] || {
    currency: 'EUR',
    toCollect: 0,
    toCollectMinor: 0,
    settled: 0,
    settledMinor: 0,
    totalVolume: 0,
  };
  // Allow room for the badge and for two equal columns of tabular figures.
  const availableWidth = (width - 2 * (SPACING.lg + SPACING.xl)) / fontScale;
  const primaryAmount = formatCurrency(primaryBalance.toCollect, primaryBalance.currency);
  const amountLength = Math.max(
    primaryAmount.length,
    formatCurrency(primaryBalance.settled, primaryBalance.currency).length
  );
  const metricWidth = Math.max(98, amountLength * 12); // Approximate digit width at 20pt.
  const stacked = hasMultipleCurrencies || availableWidth < 2 * (metricWidth + SPACING.md);
  const heroWidth = !stacked && user?.bankAccount?.isSepaInstantSupported
    ? availableWidth * 0.52 - SPACING.sm
    : availableWidth;
  const heroSize = Math.max(18, Math.min(32, Math.floor(heroWidth / (0.65 * primaryAmount.length))));
  const renderCurrencyLines = (
    field: 'toCollect' | 'settled' | 'totalVolume',
    style: any
  ) =>
    hasMultipleCurrencies ? (
      <View style={styles.multiCurrencyStack}>
        {currencies.map((entry) => (
          <Text
            key={`${field}_${entry.currency}`}
            style={[style, styles.tabularAmount, styles.multiCurrencyRowText]}
          >
            {entry.currency} {formatCurrency(entry[field], entry.currency)}
          </Text>
        ))}
      </View>
    ) : (
      <Text style={[style, styles.tabularAmount]}>
        {formatCurrency(primaryBalance[field], primaryBalance.currency)}
      </Text>
    );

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
      <View style={[styles.topRow, stacked && { flexDirection: 'column', alignItems: 'stretch' }]}>
        <View style={stacked ? undefined : styles.topLeftCol}>
          <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
            {t('organizerBalance')}
          </Text>
          {hasMultipleCurrencies ? (
            <View style={styles.multiCurrencyChips}>
              {currencies.map((entry) => (
                <View
                  key={`hero_${entry.currency}`}
                  style={[
                    styles.currencyChip,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.currencyChipCode, { color: colors.textSecondary }]}>
                    {entry.currency}
                  </Text>
                  <Text
                    style={[styles.currencyChipAmount, styles.tabularAmount, { color: colors.textPrimary }]}
                  >
                    {formatCurrency(entry.toCollect, entry.currency)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text
              style={[
                styles.mainTotal,
                styles.tabularAmount,
                { color: colors.textPrimary, fontSize: heroSize },
              ]}
            >
              {primaryAmount}
            </Text>
          )}
        </View>

        {user?.bankAccount?.isSepaInstantSupported && (
          <View style={[styles.sepaPill, stacked && { maxWidth: '100%', alignSelf: 'flex-start' }, { backgroundColor: colors.accentLight }]}>
            <Zap size={13} color={colors.accent} strokeWidth={2.5} style={{ flexShrink: 0 }} />
            <Text style={[styles.sepaText, { color: colors.accent }]}>
              {t('sepaInstant')}
            </Text>
          </View>
        )}
      </View>

      {/* Divider */}
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <View style={styles.volumeRow}>
        <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>{t('groupTotalSpendLabel')}</Text>
        {renderCurrencyLines('totalVolume', [styles.metricAmount, { color: colors.textPrimary }])}
      </View>
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      {/* Split Balances */}
      <View style={[styles.metricsRow, stacked && { flexDirection: 'column', alignItems: 'stretch', gap: SPACING.md }]}>
        {/* Da Incassare */}
        <View style={stacked ? undefined : styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <Clock size={14} color={colors.amber} style={{ flexShrink: 0 }} />
            <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
              {t('toCollect')}
            </Text>
          </View>
          {renderCurrencyLines('toCollect', [styles.metricAmount, { color: colors.amber }])}
        </View>

        {!stacked && <View style={[styles.metricSeparator, { backgroundColor: colors.borderSubtle }]} />}

        {/* Saldato */}
        <View style={stacked ? undefined : styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <CheckCircle2 size={14} color={colors.success} style={{ flexShrink: 0 }} />
            <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
              {t('settled')}
            </Text>
          </View>
          {renderCurrencyLines('settled', [styles.metricAmount, { color: colors.success }])}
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
    marginVertical: SPACING.md,
  },
  volumeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xs,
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
  tabularAmount: {
    maxWidth: '100%',
    fontVariant: ['tabular-nums'],
  },
  multiCurrencyChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs + 2,
    marginTop: 4,
  },
  currencyChip: {
    maxWidth: '100%',
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xs,
    minWidth: 0,
  },
  currencyChipCode: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  currencyChipAmount: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  multiCurrencyStack: {
    maxWidth: '100%',
    gap: 2,
  },
  multiCurrencyRowText: {
    fontSize: 15,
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
