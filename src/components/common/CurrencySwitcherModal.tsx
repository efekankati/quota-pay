import React, { useEffect, useState } from 'react';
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
import {
  fetchExchangeRate,
  formatExchangeRate,
} from '../../services/currency/ExchangeRateService';
import { RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

interface CurrencySwitcherModalProps {
  visible: boolean;
  currentCurrency: string;
  previewTotal?: number;
  onClose: () => void;
  onChangeCurrencyOnly: (targetCurrency: string) => void;
  onConvertCurrency: (targetCurrency: string, rate: number) => void;
}

export const CurrencySwitcherModal: React.FC<CurrencySwitcherModalProps> = ({
  visible,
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
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [loadingRate, setLoadingRate] = useState(false);
  const [rateError, setRateError] = useState<string | null>(null);
  const [liveRate, setLiveRate] = useState<number | null>(null);
  const [rateDate, setRateDate] = useState<string | undefined>(undefined);
  const [manualRateInput, setManualRateInput] = useState('');
  const [showManualRate, setShowManualRate] = useState(false);

  useEffect(() => {
    if (!visible) {
      setSelectedTarget(null);
      setLoadingRate(false);
      setRateError(null);
      setLiveRate(null);
      setRateDate(undefined);
      setManualRateInput('');
      setShowManualRate(false);
    }
  }, [visible]);

  const loadRate = async (target: string) => {
    setLoadingRate(true);
    setRateError(null);
    setLiveRate(null);
    setRateDate(undefined);
    try {
      const res = await fetchExchangeRate(normalizedCurrent, target);
      setLiveRate(res.rate);
      setRateDate(res.date);
      setManualRateInput(formatExchangeRate(res.rate));
      setShowManualRate(false);
    } catch (err: any) {
      setRateError(err?.message || t('fxRateUnavailable'));
      setShowManualRate(true);
    } finally {
      setLoadingRate(false);
    }
  };

  const handlePickCurrency = (code: string) => {
    lightImpact();
    if (code === normalizedCurrent) {
      onClose();
      return;
    }
    setSelectedTarget(code);
    void loadRate(code);
  };

  const handleChangeOnly = () => {
    if (!selectedTarget) return;
    successNotification();
    onChangeCurrencyOnly(selectedTarget);
    onClose();
  };

  const handleConvert = () => {
    if (!selectedTarget) return;
    const rawRate = showManualRate
      ? parseFloat(manualRateInput.replace(',', '.'))
      : liveRate ?? parseFloat(manualRateInput.replace(',', '.'));
    if (!rawRate || !Number.isFinite(rawRate) || rawRate <= 0) {
      setRateError(t('fxInvalidRateError'));
      return;
    }
    successNotification();
    onConvertCurrency(selectedTarget, rawRate);
    onClose();
  };

  const activeRate = showManualRate
    ? parseFloat(manualRateInput.replace(',', '.'))
    : liveRate;
  const convertedPreview =
    activeRate && Number.isFinite(activeRate) && activeRate > 0
      ? previewTotal * activeRate
      : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={onClose}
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
                  onPress={() => {
                    lightImpact();
                    setSelectedTarget(null);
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
              onPress={onClose}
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
                    {liveRate && !showManualRate ? (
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
                          onPress={() => setShowManualRate(true)}
                          style={styles.inlineLinkBtn}
                        >
                          <Text style={[styles.inlineLinkText, { color: colors.accent }]}>
                            {t('fxEditRate')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.manualRateWrap}>
                        {rateError ? (
                          <Text style={[styles.rateErrorText, { color: colors.danger }]}>
                            {rateError}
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
                            value={manualRateInput}
                            onChangeText={(txt) => {
                              setManualRateInput(txt);
                              setRateError(null);
                            }}
                            keyboardType="decimal-pad"
                            placeholder="0.027"
                            placeholderTextColor={colors.textTertiary}
                          />
                          <TouchableOpacity
                            onPress={() => void loadRate(selectedTarget)}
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
                  disabled={loadingRate}
                  onPress={handleConvert}
                  style={[
                    styles.convertBtn,
                    {
                      backgroundColor: loadingRate ? colors.border : colors.accent,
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
