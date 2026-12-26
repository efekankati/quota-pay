import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { toLocaleUpper } from '../../utils/localeText';
import {
  formatCurrency,
  getCurrencyDecimals,
  getCurrencySymbol,
  parseMonetaryInput,
  roundToCurrency,
} from '../../utils/formatCurrency';
import { ReceiptCategory, UserShareBreakdown } from '../../types/bill';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { X } from 'lucide-react-native';

interface SplitCalculationSummaryProps {
  share: UserShareBreakdown;
  tipPercentage: number;
  tipCustomAmount?: number;
  currency?: string;
  receiptCategory?: ReceiptCategory;
  onSelectTip: (tip: number) => void;
  onSelectCustomTip?: (amount: number) => void;
  participantName: string;
  isOrganizer?: boolean;
  noHorizontalMargin?: boolean;
}

export const SplitCalculationSummary: React.FC<SplitCalculationSummaryProps> = ({
  share,
  tipPercentage,
  tipCustomAmount,
  currency = 'EUR',
  receiptCategory,
  onSelectTip,
  onSelectCustomTip,
  participantName,
  isOrganizer = false,
  noHorizontalMargin = false,
}) => {
  const currencySymbol = getCurrencySymbol(currency).trim();
  const { colors } = useThemeStore();
  const { t, language } = useLanguageStore();
  const { selectionChanged, lightImpact } = useHaptics();

  const tipOptions = [0, 5, 10, 15];
  const hasCustomActive = Boolean(tipCustomAmount && tipCustomAmount > 0);

  const [isCustomMode, setIsCustomMode] = useState<boolean>(hasCustomActive);
  const [customInputText, setCustomInputText] = useState<string>(
    tipCustomAmount && tipCustomAmount > 0 ? String(tipCustomAmount) : ''
  );

  useEffect(() => {
    if (tipCustomAmount && tipCustomAmount > 0) {
      setIsCustomMode(true);
      setCustomInputText(String(tipCustomAmount));
    }
  }, [tipCustomAmount]);

  const handleSelectPercentage = (tip: number) => {
    selectionChanged();
    setIsCustomMode(false);
    setCustomInputText('');
    onSelectTip(tip);
    if (onSelectCustomTip) {
      onSelectCustomTip(0);
    }
  };

  const handleSelectCustomMode = () => {
    selectionChanged();
    setIsCustomMode(true);
    onSelectTip(0);
  };

  const handleCustomTextChange = (text: string) => {
    setCustomInputText(text);
    const trimmed = text.trim();
    if (!trimmed) {
      if (onSelectCustomTip) {
        onSelectCustomTip(0);
      }
      return;
    }
    const parsed = parseMonetaryInput(trimmed, { currency, allowZero: true });
    if (parsed !== null && parsed >= 0) {
      if (onSelectCustomTip) {
        onSelectCustomTip(roundToCurrency(parsed, currency));
      }
    }
  };

  const handleAddPresetToCustom = (increment: number) => {
    lightImpact();
    const current = parseMonetaryInput(customInputText, { currency, allowZero: true }) ?? 0;
    const next = roundToCurrency(current + increment, currency);
    setCustomInputText(next.toFixed(getCurrencyDecimals(currency)));
    if (onSelectCustomTip) {
      onSelectCustomTip(next);
    }
  };

  const handleClearCustom = () => {
    lightImpact();
    setCustomInputText('');
    if (onSelectCustomTip) {
      onSelectCustomTip(0);
    }
  };

  const isRestaurantBill = !receiptCategory || receiptCategory === 'restaurant';
  const showCopertoRow = isRestaurantBill && share.copertoShare > 0;
  const showTipSection =
    isOrganizer && (isRestaurantBill || tipPercentage > 0 || hasCustomActive);

  return (
    <View
      style={[
        styles.card,
        SHADOWS.card,
        noHorizontalMargin && { marginHorizontal: 0 },
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.cardTitle, { color: colors.textSecondary }]}>
        {t('paymentDetailsTitle', { name: toLocaleUpper(participantName, language) })}
      </Text>

      {/* Item rows breakdown */}
      <View style={styles.breakdownList}>
        <View style={styles.row}>
          <Text style={[styles.rowLabel, { color: colors.textPrimary }]}>
            {t('claimedItemsRow', { count: share.claimedItemCount })}
          </Text>
          <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
            {formatCurrency(share.itemsShare, currency)}
          </Text>
        </View>

        {showCopertoRow && (
          <View style={styles.row}>
            <View style={styles.copertoLabelRow}>
              <Text style={[styles.rowLabel, { color: colors.textPrimary }]}>
                {t('copertoRow')}
              </Text>
              {share.copertoShare > 0 && (
                <View
                  style={[
                    styles.copertoIncludedPill,
                    { backgroundColor: colors.accentLight, borderColor: colors.accent },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[styles.copertoIncludedPillText, { color: colors.accent }]}
                  >
                    {t('included')}
                  </Text>
                </View>
              )}
            </View>
            <Text
              style={[
                styles.rowValue,
                { color: share.copertoShare > 0 ? colors.accent : colors.textPrimary },
              ]}
            >
              {formatCurrency(share.copertoShare, currency)}
            </Text>
          </View>
        )}

        {(share.discountShare || 0) > 0 && (
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: colors.accent }]}>
              {t('discountRow')}
            </Text>
            <Text style={[styles.rowValue, { color: colors.accent }]}>
              -{formatCurrency(share.discountShare || 0, currency)}
            </Text>
          </View>
        )}

        <View style={styles.row}>
          <Text style={[styles.rowLabel, { color: colors.textTertiary }]}>
            {t('vatIncludedNote')}
          </Text>
          <Text style={[styles.rowValue, { color: colors.textTertiary }]}>
            ({formatCurrency(share.vatShare, currency)})
          </Text>
        </View>

        {/* Tip Selector - EXCLUSIVELY SHOWN TO THE ORGANIZER ON DINING BILLS (OR WHEN ACTIVE) */}
        {showTipSection && (
          <View style={styles.tipSection}>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.textPrimary }]}>
                {t('tipSectionLabel')}
              </Text>
              <Text style={[styles.rowValue, { color: colors.accent }]}>
                {formatCurrency(share.tipShare, currency)}
              </Text>
            </View>

            {/* Percentage Pills + Custom Button */}
            <View style={styles.tipPillsRow}>
              {tipOptions.map((tip) => {
                const isSelected = !isCustomMode && tipPercentage === tip;

                return (
                  <TouchableOpacity
                    key={tip}
                    activeOpacity={0.8}
                    onPress={() => handleSelectPercentage(tip)}
                    style={[
                      styles.tipPill,
                      {
                        backgroundColor: isSelected ? colors.accent : colors.surfaceElevated,
                        borderColor: isSelected ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.78}
                      style={[
                        styles.tipPillText,
                        { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {tip === 0 ? t('noTip') : `${tip}%`}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {/* Custom Tip Pill */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleSelectCustomMode}
                style={[
                  styles.tipPill,
                  styles.customTipPill,
                  {
                    backgroundColor: isCustomMode ? colors.accent : colors.surfaceElevated,
                    borderColor: isCustomMode ? colors.accent : colors.border,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  style={[
                    styles.tipPillText,
                    { color: isCustomMode ? '#FFFFFF' : colors.textPrimary },
                  ]}
                >
                  {t('customTip')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Custom Amount Input Box when Custom mode is selected */}
            {isCustomMode && (
              <View
                style={[
                  styles.customInputCard,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.accent },
                ]}
              >
                <View style={styles.customInputRow}>
                  <Text style={[styles.customCurrencyPrefix, { color: colors.accent }]}>{currencySymbol}</Text>
                  <TextInput
                    style={[
                      styles.customTextInput,
                      { color: colors.textPrimary },
                      Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                    ]}
                    value={customInputText}
                    onChangeText={handleCustomTextChange}
                    placeholder={
                      getCurrencyDecimals(currency) === 0
                        ? '0'
                        : getCurrencyDecimals(currency) === 3
                        ? '0.000'
                        : '0.00'
                    }
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="decimal-pad"
                    autoFocus
                  />
                  {customInputText.length > 0 && (
                    <TouchableOpacity
                      onPress={handleClearCustom}
                      style={[styles.customClearBtn, { backgroundColor: colors.surfaceMuted }]}
                    >
                      <X size={14} color={colors.textSecondary} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Quick Increment Buttons */}
                <View style={styles.presetButtonsRow}>
                  {[1, 2, 5].map((amt) => (
                    <TouchableOpacity
                      key={amt}
                      activeOpacity={0.7}
                      onPress={() => handleAddPresetToCustom(amt)}
                      style={[
                        styles.presetChip,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.borderSubtle,
                        },
                      ]}
                    >
                      <Text style={[styles.presetChipText, { color: colors.textSecondary }]}>
                        +{amt}{currencySymbol}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
          </View>
        )}
      </View>

      {/* Grand Total Row */}
      <View style={[styles.totalDivider, { backgroundColor: colors.borderSubtle }]} />

      <View style={styles.totalRow}>
        <View style={{ flex: 1, marginRight: SPACING.md }}>
          <Text style={[styles.totalLabel, { color: colors.textSecondary }]}>
            {t('totalDueLabel')}
          </Text>
          <Text style={[styles.totalSub, { color: colors.textTertiary }]}>
            {t('sepaPsd2VerifiedNote')}
          </Text>
        </View>

        <Text
          style={[styles.grandTotalText, { color: colors.accent }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {formatCurrency(share.totalDue, currency)}
        </Text>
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
  cardTitle: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: SPACING.md,
  },
  breakdownList: {
    gap: SPACING.sm + 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowLabel: {
    fontSize: 14,
    fontWeight: '500',
    flex: 1,
    flexShrink: 1,
  },
  copertoLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  copertoIncludedPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
    flexShrink: 0,
  },
  copertoIncludedPillText: {
    fontSize: 10,
    fontWeight: '700',
    flexShrink: 1,
  },
  rowValue: {
    fontSize: 14,
    fontWeight: '700',
  },
  tipSection: {
    marginTop: SPACING.xs,
    gap: SPACING.xs + 4,
  },
  tipPillsRow: {
    flexDirection: 'row',
    gap: SPACING.xs + 2,
    marginTop: 4,
  },
  tipPill: {
    flex: 1,
    minHeight: 36,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customTipPill: {
    flex: 1.35,
  },
  tipPillText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  customInputCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    padding: SPACING.sm + 2,
    marginTop: 6,
  },
  customInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  customCurrencyPrefix: {
    fontSize: 20,
    fontWeight: '800',
  },
  customTextInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    paddingVertical: 4,
  },
  customClearBtn: {
    width: 24,
    height: 24,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetButtonsRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  presetChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  totalDivider: {
    height: 1,
    marginVertical: SPACING.lg,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  totalSub: {
    fontSize: 11,
    marginTop: 2,
  },
  grandTotalText: {
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.8,
    flexShrink: 0,
  },
});
