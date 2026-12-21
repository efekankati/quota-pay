import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ActivityIndicator,
  View,
} from 'react-native';
import { RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { useLanguageStore } from '../../store/useLanguageStore';
import { formatCurrency } from '../../utils/formatCurrency';

interface ApplePayButtonProps {
  amount: number;
  onPress: () => void;
  isLoading?: boolean;
  disabled?: boolean;
  noHorizontalMargin?: boolean;
}

export const ApplePayButton: React.FC<ApplePayButtonProps> = ({
  amount,
  onPress,
  isLoading = false,
  disabled = false,
  noHorizontalMargin = false,
}) => {
  const { heavyImpact } = useHaptics();
  const { t } = useLanguageStore();

  const handlePress = () => {
    if (!disabled && !isLoading) {
      heavyImpact();
      onPress();
    }
  };

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={handlePress}
      disabled={disabled || isLoading}
      style={[
        styles.button,
        noHorizontalMargin && { marginHorizontal: 0 },
        disabled && styles.disabled,
      ]}
      accessibilityLabel={`${t('payWithApplePay')} ${formatCurrency(amount, 'EUR')}`}
    >
      {isLoading ? (
        <ActivityIndicator color="#FFFFFF" size="small" />
      ) : (
        <View style={styles.contentRow}>
          <Text style={styles.appleSymbol}></Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.brandText}>
            {t('payWithApplePay')}
          </Text>
          <Text style={styles.amountText}> • {formatCurrency(amount, 'EUR')}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    backgroundColor: '#120C08',
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#3A2E26',
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm + 2,
  },
  disabled: {
    opacity: 0.5,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  appleSymbol: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    marginRight: 4,
  },
  payText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '500',
  },
  brandText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  amountText: {
    color: '#BFB1A6',
    fontSize: 15,
    fontWeight: '600',
  },
});
