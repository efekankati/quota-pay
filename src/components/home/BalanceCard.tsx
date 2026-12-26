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
  const stacked = width / fontScale < 480 || currencies.length > 1;
  const hasMultipleCurrencies = currencies.length > 1;
  const primaryBalance = currencies[0] || {
    currency: 'EUR',
    toCollect: 0,
    toCollectMinor: 0,
    settled: 0,
    settledMinor: 0,
    totalVolume: 0,
  };
  const renderCurrencyLines = (
    field: 'toCollect' | 'settled' | 'totalVolume',
    style: any
  ) =>
    hasMultipleCurrencies ? (
      <View style={styles.multiCurrencyStack}>
        {currencies.map((entry) => (
          <Text
            key={`${field}_${entry.currency}`}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
            style={[style, styles.tabularAmount, styles.multiCurrencyRowText]}
          >
            {entry.currency} {formatCurrency(entry[field], entry.currency)}
          </Text>
        ))}
      </View>
    ) : (
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[style, styles.tabularAmount]}
      >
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
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            style={[styles.eyebrow, { color: colors.textSecondary }]}
          >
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
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.55}
                    style={[styles.currencyChipAmount, styles.tabularAmount, { color: colors.textPrimary }]}
                  >
                    {formatCurrency(entry.toCollect, entry.currency)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={[
                styles.mainTotal,
                styles.tabularAmount,
                stacked && { fontSize: Math.min(32, Math.floor((width - 96) /
                  (0.65 * formatCurrency(primaryBalance.toCollect, primaryBalance.currency).length))) },
                { color: colors.textPrimary },
              ]}
            >
              {formatCurrency(primaryBalance.toCollect, primaryBalance.currency)}
            </Text>
          )}
        </View>

        {user?.bankAccount?.isSepaInstantSupported && (
          <View style={[styles.sepaPill, stacked && { maxWidth: '100%', alignSelf: 'flex-start' }, { backgroundColor: colors.accentLight }]}>
            <Zap size={13} color={colors.accent} strokeWidth={2.5} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={[styles.sepaText, { color: colors.accent }]}
            >
              {t('sepaInstant')}
            </Text>
          </View>
        )}
      </View>

      {/* Divider */}
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>{t('groupTotalSpendLabel')}</Text>
      {renderCurrencyLines('totalVolume', [styles.metricAmount, { color: colors.textPrimary }])}
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      {/* Split Balances */}
      <View style={[styles.metricsRow, stacked && { flexDirection: 'column', alignItems: 'stretch', gap: SPACING.md }]}>
        {/* Da Incassare */}
        <View style={stacked ? undefined : styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <Clock size={14} color={colors.amber} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={[styles.metricLabel, { color: colors.textSecondary }]}
            >
              {t('toCollect')}
            </Text>
          </View>
          {renderCurrencyLines('toCollect', [styles.metricAmount, { color: colors.amber }])}
        </View>

        {!stacked && <View style={[styles.metricSeparator, { backgroundColor: colors.borderSubtle }]} />}

        {/* Saldato */}
        <View style={stacked ? undefined : styles.metricItem}>
          <View style={styles.metricLabelRow}>
            <CheckCircle2 size={14} color={colors.accent} style={{ flexShrink: 0 }} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.6}
              style={[styles.metricLabel, { color: colors.textSecondary }]}
            >
              {t('settled')}
            </Text>
          </View>
          {renderCurrencyLines('settled', [styles.metricAmount, { color: colors.accent }])}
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
  tabularAmount: {
    fontVariant: ['tabular-nums'],
  },
  multiCurrencyChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs + 2,
    marginTop: 4,
  },
  currencyChip: {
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
