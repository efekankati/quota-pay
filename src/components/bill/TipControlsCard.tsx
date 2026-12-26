import React, { useEffect, useState } from 'react';
import {
  Platform,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { Percent } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import {
  formatCurrency,
  getCurrencyDecimals,
  getCurrencySymbol,
  parseMonetaryInput,
  roundToCurrency,
} from '../../utils/formatCurrency';
import { RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

const TIP_PRESETS = [0, 5, 10, 15, 20];

interface TipControlsCardProps {
  currency: string;
  baseAmount: number;
  effectiveTipAmount?: number;
  tipPercentage: number;
  tipCustomAmount?: number;
  onChangeTipPercentage: (pct: number) => void;
  onChangeTipCustomAmount: (amount: number) => void;
  compact?: boolean;
}

export const TipControlsCard: React.FC<TipControlsCardProps> = ({
  currency,
  baseAmount,
  effectiveTipAmount: effectiveTipAmountProp,
  tipPercentage,
  tipCustomAmount,
  onChangeTipPercentage,
  onChangeTipCustomAmount,
  compact = false,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const currencyDecimals = getCurrencyDecimals(currency);

  const isCustomFlat = tipCustomAmount !== undefined && tipCustomAmount > 0;
  const isCustomPct = !isCustomFlat && !TIP_PRESETS.includes(tipPercentage) && tipPercentage > 0;
  const [customMode, setCustomMode] = useState<'percent' | 'amount'>(
    isCustomFlat ? 'amount' : 'percent'
  );
  const [customInput, setCustomInput] = useState(
    isCustomFlat
      ? tipCustomAmount!.toFixed(currencyDecimals)
      : isCustomPct
      ? String(tipPercentage)
      : ''
  );

  useEffect(() => {
    if (tipCustomAmount !== undefined && tipCustomAmount > 0) {
      setCustomMode('amount');
      setCustomInput(String(tipCustomAmount));
    } else if (TIP_PRESETS.includes(tipPercentage)) {
      setCustomInput('');
    }
  }, [tipPercentage, tipCustomAmount]);

  const effectiveTipAmount =
    effectiveTipAmountProp !== undefined
      ? effectiveTipAmountProp
      : isCustomFlat
      ? roundToCurrency(tipCustomAmount!, currency)
      : baseAmount > 0 && tipPercentage > 0
      ? roundToCurrency(baseAmount * (tipPercentage / 100), currency)
      : 0;

  const handleApplyCustom = (raw: string, mode: 'percent' | 'amount') => {
    setCustomInput(raw);
    const cleaned = raw.trim();
    if (!cleaned) {
      if (mode === 'amount') {
        onChangeTipCustomAmount(0);
      } else {
        onChangeTipPercentage(0);
      }
      return;
    }
    const parsed = mode === 'percent' ? parseFloat(cleaned.replace(',', '.')) : parseMonetaryInput(cleaned, { currency, allowZero: true });
    if (parsed === null || !Number.isFinite(parsed) || parsed < 0) return;
    if (mode === 'percent') {
      onChangeTipPercentage(Math.min(100, Math.round(parsed * 100) / 100));
    } else {
      onChangeTipCustomAmount(roundToCurrency(parsed, currency));
    }
  };

  return (
    <View
      testID="tip-controls-card"
      style={[
        styles.card,
        compact && styles.cardCompact,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Percent size={14} color={colors.accent} />
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            {t('tipSectionLabel')}
          </Text>
        </View>
        <Text style={[styles.tipValue, { color: colors.accent }]}>
          {effectiveTipAmount > 0
            ? `+${formatCurrency(effectiveTipAmount, currency)}`
            : formatCurrency(0, currency)}
        </Text>
      </View>

      {/* Preset percentages */}
      <View style={styles.presetsRow}>
        {TIP_PRESETS.map((pct) => {
          const isActive = !isCustomFlat && tipPercentage === pct;
          return (
            <TouchableOpacity
              key={pct}
              testID={`tip-preset-${pct}`}
              activeOpacity={0.8}
              onPress={() => {
                lightImpact();
                setCustomInput('');
                onChangeTipPercentage(pct);
              }}
              style={[
                styles.presetPill,
                compact && styles.presetPillCompact,
                {
                  backgroundColor: isActive ? colors.accent : colors.surfaceElevated,
                  borderColor: isActive ? colors.accent : colors.borderSubtle,
                },
              ]}
            >
              <Text
                style={[
                  styles.presetText,
                  { color: isActive ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                {`${pct}%`}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Custom % or flat amount */}
      <View style={styles.customRow}>
        <View
          style={[
            styles.modeToggle,
            { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
          ]}
        >
          <TouchableOpacity
            onPress={() => {
              lightImpact();
              setCustomMode('percent');
              if (customInput) handleApplyCustom(customInput, 'percent');
            }}
            style={[
              styles.modeBtn,
              compact && styles.modeBtnCompact,
              customMode === 'percent' && { backgroundColor: colors.accent },
            ]}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: customMode === 'percent' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              %
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              lightImpact();
              setCustomMode('amount');
              if (customInput) handleApplyCustom(customInput, 'amount');
            }}
            style={[
              styles.modeBtn,
              compact && styles.modeBtnCompact,
              customMode === 'amount' && { backgroundColor: colors.accent },
            ]}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: customMode === 'amount' ? '#FFFFFF' : colors.textSecondary },
              ]}
            >
              {getCurrencySymbol(currency).trim()}
            </Text>
          </TouchableOpacity>
        </View>

        <TextInput
          testID="tip-custom-input"
          style={[
            styles.customInput,
            compact && styles.customInputCompact,
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: colors.borderSubtle,
              color: colors.textPrimary,
            },
          ]}
          value={customInput}
          onChangeText={(txt) => handleApplyCustom(txt, customMode)}
          keyboardType="decimal-pad"
          placeholder={
            customMode === 'percent'
              ? t('tipCustomPercentPlaceholder')
              : t('tipCustomAmountPlaceholder')
          }
          placeholderTextColor={colors.textTertiary}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    gap: 10,
    marginBottom: SPACING.sm,
  },
  cardCompact: {
    borderRadius: RADIUS.md,
    padding: 8,
    gap: 6,
    marginBottom: 6,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
  },
  tipValue: {
    fontSize: 13,
    fontWeight: '700',
  },
  presetsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  presetPill: {
    flex: 1,
    height: 34,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetPillCompact: {
    height: 28,
    borderRadius: RADIUS.sm,
  },
  presetText: {
    fontSize: 12,
    fontWeight: '700',
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeToggle: {
    flexDirection: 'row',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    padding: 2,
  },
  modeBtn: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm - 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnCompact: {
    minWidth: 28,
    height: 26,
    paddingHorizontal: 6,
  },
  modeBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  customInput: {
    flex: 1,
    height: 38,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 0,
    fontSize: 13,
    fontWeight: '600',
    ...(Platform.OS === 'android'
      ? { textAlignVertical: 'center', includeFontPadding: false }
      : {}),
  },
  customInputCompact: {
    height: 34,
    paddingHorizontal: 10,
    paddingVertical: 0,
    fontSize: 12.5,
  },
});
