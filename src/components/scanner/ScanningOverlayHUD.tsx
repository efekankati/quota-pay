import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { X } from 'lucide-react-native';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useThemeStore } from '../../store/useThemeStore';
import { SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { QuotaLogo } from '../common/QuotaLogo';
import {
  ParsedOcrBillSummary,
  ReceiptOcrSplitVisualizer,
} from './ReceiptOcrSplitVisualizer';

interface ScanningOverlayHUDProps {
  isScanning: boolean;
  isComplete?: boolean;
  receiptImageUri?: string | null;
  parsedBill?: ParsedOcrBillSummary | null;
  errorMessage?: string | null;
  onFinishedAnimation?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

/**
 * Fullscreen Theme-Aware Receipt Analysis Overlay (Web + iOS + Android).
 * Powered by `ReceiptOcrSplitVisualizer` with real receipt imagery, real parsed data,
 * synchronized 3-phase animation, QuotaPay branding, and 60fps GPU-accelerated transitions.
 */
export const ScanningOverlayHUD: React.FC<ScanningOverlayHUDProps> = ({
  isScanning,
  isComplete = false,
  receiptImageUri,
  parsedBill,
  errorMessage,
  onFinishedAnimation,
  onRetry,
  onCancel,
}) => {
  const { t } = useLanguageStore();
  const { colors } = useThemeStore();
  const { successNotification } = useHaptics();
  const { width, height } = useWindowDimensions();

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const didNotifyFinishedRef = useRef(false);
  const onFinishedRef = useRef(onFinishedAnimation);
  onFinishedRef.current = onFinishedAnimation;

  useEffect(() => {
    if (isScanning) {
      didNotifyFinishedRef.current = false;
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      }).start();
    } else {
      fadeAnim.setValue(0);
    }
  }, [isScanning, fadeAnim]);

  useEffect(() => {
    if (isScanning && isComplete && !errorMessage) {
      successNotification();
    }
  }, [isScanning, isComplete, errorMessage, successNotification]);

  const handleComplete = () => {
    if (didNotifyFinishedRef.current) return;
    didNotifyFinishedRef.current = true;
    onFinishedRef.current?.();
  };

  if (!isScanning) return null;

  const stageWidth = Math.min(Math.max(width - 40, 272), 380);
  const stageHeight = Math.min(Math.max(Math.round(height * 0.48), 300), 420);

  return (
    <Animated.View
      style={[
        styles.fullscreenBackdrop,
        { backgroundColor: colors.background, opacity: fadeAnim },
        Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : undefined,
      ]}
    >
      {/* Top Bar with Integrated Theme-Aware QuotaPay Logo */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <QuotaLogo variant="badge" size={28} />
          <Text style={[styles.screenHeading, { color: colors.textPrimary }]} numberOfLines={1}>
            {t('processingReceiptTitle')}
          </Text>
        </View>
        {onCancel ? (
          <TouchableOpacity
            activeOpacity={0.72}
            onPress={onCancel}
            style={[
              styles.cancelButton,
              { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('cancel')}
          >
            <X size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : (
          <View style={styles.cancelSpacer} />
        )}
      </View>

      {/* Center Live OCR Split-Reveal Visualizer */}
      <View style={styles.stageCenter}>
        <ReceiptOcrSplitVisualizer
          receiptImageUri={receiptImageUri}
          parsedBill={parsedBill}
          isComplete={isComplete}
          errorMessage={errorMessage}
          onRevealComplete={handleComplete}
          onSkipHold={handleComplete}
          onRetry={onRetry}
          onCancel={onCancel}
          stageWidth={stageWidth}
          stageHeight={stageHeight}
        />
      </View>

      {/* Footer Subtitle */}
      <View style={styles.footerSection}>
        <Text style={[styles.footerExplanation, { color: colors.textSecondary }]}>
          {t('processingExplanation')}
        </Text>
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  fullscreenBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Platform.OS === 'web' ? 24 : 54,
    paddingBottom: Platform.OS === 'web' ? 28 : 40,
    paddingHorizontal: SPACING.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 420,
    gap: 12,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  screenHeading: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  cancelButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cancelSpacer: {
    width: 36,
    height: 36,
  },
  stageCenter: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerSection: {
    maxWidth: 340,
    alignItems: 'center',
    marginTop: SPACING.sm,
  },
  footerExplanation: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
});
