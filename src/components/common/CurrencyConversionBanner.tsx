import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ArrowRightLeft } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { formatExchangeRate } from '../../services/currency/ExchangeRateService';
import { RADIUS, SPACING } from '../../config/theme';

interface CurrencyConversionBannerProps {
  originalCurrency?: string;
  currency?: string;
  exchangeRate?: number;
  convertedAt?: string;
  compact?: boolean;
}

export const CurrencyConversionBanner: React.FC<CurrencyConversionBannerProps> = ({
  originalCurrency,
  currency,
  exchangeRate,
  convertedAt,
  compact = false,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();

  if (
    !originalCurrency ||
    !currency ||
    !exchangeRate ||
    !Number.isFinite(exchangeRate) ||
    exchangeRate <= 0 ||
    originalCurrency.toUpperCase() === currency.toUpperCase()
  ) {
    return null;
  }

  const from = originalCurrency.toUpperCase();
  const to = currency.toUpperCase();
  const rateStr = formatExchangeRate(exchangeRate);
  let dateLabel = '';
  if (convertedAt) {
    const parsed = new Date(convertedAt);
    if (!isNaN(parsed.getTime())) {
      dateLabel = parsed.toISOString().slice(0, 10);
    }
  }

  const label = t('fxConvertedBanner', {
    from,
    to,
    rate: rateStr,
  });

  return (
    <View
      testID="currency-conversion-banner"
      style={[
        styles.banner,
        compact && styles.bannerCompact,
        {
          backgroundColor: colors.accentLight,
          borderColor: colors.accent,
        },
      ]}
    >
      <ArrowRightLeft size={compact ? 12 : 14} color={colors.accent} />
      <Text
        style={[
          styles.text,
          compact && styles.textCompact,
          { color: colors.textPrimary },
        ]}
        numberOfLines={2}
      >
        {label}
        {dateLabel ? ` (${dateLabel})` : ''}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.sm,
  },
  bannerCompact: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 6,
  },
  text: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  textCompact: {
    fontSize: 11,
    lineHeight: 15,
  },
});
