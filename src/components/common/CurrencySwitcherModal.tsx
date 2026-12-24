import React, { useLayoutEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  ScrollView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ArrowRightLeft, Check, RefreshCw, Tag, X } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { SUPPORTED_CURRENCIES } from '../../utils/currencyDetection';
import { formatAmount, getCurrencySymbol } from '../../utils/formatCurrency';
import { formatExchangeRate } from '../../services/currency/ExchangeRateService';
import { ConversionQuote, ConversionSelection } from '../../services/currency/ConversionSelection';
import { RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

interface CurrencySwitcherModalProps {
  visible: boolean;
  billId: string;
  currentCurrency: string;
  previewTotal?: number;
  onClose: () => void;
  onChangeCurrencyOnly: (targetCurrency: string) => void;
  onConvertCurrency: (targetCurrency: string, rate: number, from: string) => boolean;
}

export const CurrencySwitcherModal: React.FC<CurrencySwitcherModalProps> = ({
  visible,
  billId,
  currentCurrency,
  previewTotal = 0,
  onClose,
  onChangeCurrencyOnly,
  onConvertCurrency,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();
  const insets = useSafeAreaInsets();
  const bottomInset = Platform.OS === 'web' ? 0 : Math.max(insets.bottom, 12);

  const normalizedCurrent = (currentCurrency || 'EUR').toUpperCase();
  const [selection] = useState(() => new ConversionSelection());
  const [quote, setQuote] = useState<ConversionQuote | null>(null);
  const [manualInput, setManualInput] = useState<string | null>(null);

  useLayoutEffect(() => {
    setQuote(null);
    setManualInput(null);
    return () => selection.clear();
  }, [selection, visible, billId, normalizedCurrent]);

  const reset = () => {
    selection.clear();
    setQuote(null);
    setManualInput(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const handlePickCurrency = (code: string) => {
    lightImpact();
    if (code === normalizedCurrent) {
      close();
      return;
    }
    setManualInput(null);
    void selection.select(normalizedCurrent, code, setQuote);
  };

  const selectedTarget = quote?.to;
  const loadingRate = quote?.status === 'loading';
  const liveRate = quote?.status === 'ready' ? quote.result.rate : null;
  const rateDate = quote?.status === 'ready' ? quote.result.date : undefined;
  const rateError = manualInput === null && quote?.status === 'failed'
    ? t('fxRateUnavailable')
    : null;

  const getRate = () => {
    if (!visible || !quote) return null;
    const rate = selection.rateFor(quote, normalizedCurrent, manualInput);
    return rate !== null && Number.isFinite(previewTotal * rate) ? rate : null;
  };
  const activeRate = getRate();
  const convertedPreview = activeRate !== null ? previewTotal * activeRate : null;

  const editRate = (input: string) => {
    if (visible && quote && quote.status !== 'loading' && selection.isCurrent(quote, normalizedCurrent)) {
      setManualInput(input);
    }
  };

  const handleChangeOnly = () => {
    if (!visible || !quote || !selection.isCurrent(quote, normalizedCurrent)) return;
    reset();
    successNotification();
    onChangeCurrencyOnly(quote.to);
    onClose();
  };

  const handleConvert = () => {
    const rate = getRate();
    if (!quote || rate === null) return;
    reset();
    if (!onConvertCurrency(quote.to, rate, quote.from)) return;
    successNotification();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <View style={styles.backdrop}>
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={close}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              paddingBottom: SPACING.lg + bottomInset,
            },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleWrap}>
              {selectedTarget ? (
                <TouchableOpacity
                  testID="currency-back-btn"
                  onPress={() => {
                    lightImpact();
                    reset();
                  }}
                  style={[styles.iconBtn, { backgroundColor: colors.surfaceElevated }]}
                >
                  <ArrowLeft size={18} color={colors.textPrimary} />
                </TouchableOpacity>
              ) : null}
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                {selectedTarget
                  ? t('currencySwitchModeTitle', {
                      from: normalizedCurrent,
                      to: selectedTarget,
                    })
                  : t('selectCurrencyTitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={close}
              style={[styles.iconBtn, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {!selectedTarget ? (
            <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
              {SUPPORTED_CURRENCIES.map((cur) => {
                const isSelected = cur.code === normalizedCurrent;
                return (
                  <TouchableOpacity
                    key={cur.code}
                    testID={`currency-option-${cur.code}`}
                    activeOpacity={0.75}
                    onPress={() => handlePickCurrency(cur.code)}
                    style={[
                      styles.currencyRow,
                      {
                        backgroundColor: isSelected
                          ? colors.accentLight
                          : colors.surfaceElevated,
                        borderColor: isSelected ? colors.accent : colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.currencyLeft}>
                      <View
                        style={[
                          styles.symbolBadge,
                          {
                            backgroundColor: isSelected
                              ? colors.accent
                              : colors.surface,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.symbolBadgeText,
                            { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                          ]}
                        >
                          {cur.symbol}
                        </Text>
                      </View>
                      <Text style={[styles.currencyLabel, { color: colors.textPrimary }]}>
                        {cur.label}
                      </Text>
                    </View>
                    {isSelected && <Check size={18} color={colors.accent} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : (
            <View style={styles.optionsWrap}>
              {/* Option A: Change currency symbol/code only */}
              <TouchableOpacity
                testID="currency-change-only-btn"
                activeOpacity={0.85}
                onPress={handleChangeOnly}
                style={[
                  styles.optionCard,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={[styles.optionIconBox, { backgroundColor: colors.surface }]}>
                  <Tag size={18} color={colors.textPrimary} />
                </View>
                <View style={styles.optionTextWrap}>
                  <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>
                    {t('currencyChangeOnlyTitle')}
                  </Text>
                  <Text style={[styles.optionDesc, { color: colors.textSecondary }]}>
                    {t('currencyChangeOnlyDesc', {
                      from: normalizedCurrent,
                      to: selectedTarget,
                    })}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Option B: Convert amounts using live exchange rate */}
              <View
                style={[
                  styles.optionCardColumn,
                  {
                    backgroundColor: colors.accentLight,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <View style={styles.optionTopRow}>
                  <View style={[styles.optionIconBox, { backgroundColor: colors.accent }]}>
                    <ArrowRightLeft size={18} color="#FFFFFF" />
                  </View>
                  <View style={styles.optionTextWrap}>
                    <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>
                      {t('currencyConvertLiveTitle')}
                    </Text>
                    <Text style={[styles.optionDesc, { color: colors.textSecondary }]}>
                      {t('currencyConvertLiveDesc')}
                    </Text>
                  </View>
                </View>

                {loadingRate ? (
                  <View style={styles.rateStatusRow}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={[styles.rateStatusText, { color: colors.textSecondary }]}>
                      {t('fxFetchingRate')}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.rateBox}>
                    {liveRate && manualInput === null ? (
                      <View style={styles.rateRowBetween}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.rateText, { color: colors.textPrimary }]}>
                            {`1 ${normalizedCurrent} = ${formatExchangeRate(liveRate)} ${selectedTarget}`}
                          </Text>
                          {rateDate ? (
                            <Text style={[styles.rateDateText, { color: colors.textTertiary }]}>
                              {`Frankfurter · ${rateDate}`}
                            </Text>
                          ) : null}
                        </View>
                        <TouchableOpacity
                          onPress={() => editRate(String(liveRate))}
                          style={styles.inlineLinkBtn}
                        >
                          <Text style={[styles.inlineLinkText, { color: colors.accent }]}>
                            {t('fxEditRate')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.manualRateWrap}>
                        {rateError || (manualInput !== null && activeRate === null) ? (
                          <Text style={[styles.rateErrorText, { color: colors.danger }]}>
                            {rateError || t('fxInvalidRateError')}
                          </Text>
                        ) : null}
                        <Text style={[styles.manualRateLabel, { color: colors.textSecondary }]}>
                          {`1 ${normalizedCurrent} = ? ${selectedTarget}`}
                        </Text>
                        <View style={styles.manualRateInputRow}>
                          <TextInput
                            testID="currency-manual-rate-input"
                            style={[
                              styles.manualRateInput,
                              {
                                backgroundColor: colors.surface,
                                borderColor: colors.border,
                                color: colors.textPrimary,
                              },
                            ]}
                            value={manualInput ?? ''}
                            onChangeText={editRate}
                            keyboardType="decimal-pad"
                            placeholder="0.027"
                            placeholderTextColor={colors.textTertiary}
                          />
                          <TouchableOpacity
                            testID="currency-retry-btn"
                            onPress={() => handlePickCurrency(selectedTarget)}
                            style={[
                              styles.retryBtn,
                              { backgroundColor: colors.surface, borderColor: colors.border },
                            ]}
                          >
                            <RefreshCw size={16} color={colors.textPrimary} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}

                    {previewTotal > 0 && convertedPreview !== null ? (
                      <Text style={[styles.previewText, { color: colors.textSecondary }]}>
                        {`${getCurrencySymbol(normalizedCurrent)}${formatAmount(previewTotal)} → ${getCurrencySymbol(selectedTarget)}${formatAmount(convertedPreview)}`}
                      </Text>
                    ) : null}
                  </View>
                )}

                <TouchableOpacity
                  testID="currency-convert-confirm-btn"
                  activeOpacity={0.85}
                  disabled={activeRate === null}
                  onPress={handleConvert}
                  style={[
                    styles.convertBtn,
                    {
                      backgroundColor: activeRate === null ? colors.border : colors.accent,
                    },
                  ]}
                >
                  <Text style={styles.convertBtnText}>
                    {t('currencyConvertApplyBtn', { to: selectedTarget })}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    maxHeight: '85%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flex: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    flexShrink: 1,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    maxHeight: 380,
  },
  currencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: 8,
  },
  currencyLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  symbolBadge: {
    minWidth: 38,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  symbolBadgeText: {
    fontSize: 14,
    fontWeight: '700',
  },
  currencyLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  optionsWrap: {
    gap: 12,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  optionCardColumn: {
    gap: 12,
    padding: 14,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  optionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  optionIconBox: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionTextWrap: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  optionDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  rateStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  rateStatusText: {
    fontSize: 13,
    fontWeight: '500',
  },
  rateBox: {
    gap: 8,
  },
  rateRowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rateText: {
    fontSize: 14,
    fontWeight: '700',
  },
  rateDateText: {
    fontSize: 11,
    marginTop: 2,
  },
  inlineLinkBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  inlineLinkText: {
    fontSize: 12,
    fontWeight: '700',
  },
  manualRateWrap: {
    gap: 6,
  },
  rateErrorText: {
    fontSize: 12,
    fontWeight: '500',
  },
  manualRateLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  manualRateInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  manualRateInput: {
    flex: 1,
    height: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: '600',
  },
  retryBtn: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewText: {
    fontSize: 13,
    fontWeight: '600',
  },
  convertBtn: {
    height: 44,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  convertBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
