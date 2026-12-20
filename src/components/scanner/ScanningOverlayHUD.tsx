import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Modal,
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
 *
 * Rendered inside a top-level `<Modal>` so bottom navigation (`OneUIBottomNav`) and
 * desktop sidebars are completely hidden during capture processing—matching Verify Receipt
 * as a focused full-screen flow—with a smooth cross-fade/slide handoff on completion.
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

  const useNative = Platform.OS !== 'web';
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(10)).current;
  const didNotifyFinishedRef = useRef(false);
  const isExitingRef = useRef(false);
  const onFinishedRef = useRef(onFinishedAnimation);
  onFinishedRef.current = onFinishedAnimation;

  useEffect(() => {
    if (isScanning) {
      didNotifyFinishedRef.current = false;
      isExitingRef.current = false;
      fadeAnim.setValue(0);
      slideAnim.setValue(10);
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
      ]).start();
    } else {
      fadeAnim.setValue(0);
      slideAnim.setValue(10);
    }
  }, [isScanning, fadeAnim, slideAnim, useNative]);

  useEffect(() => {
    if (isScanning && isComplete && !errorMessage) {
      successNotification();
    }
  }, [isScanning, isComplete, errorMessage, successNotification]);

  const handleComplete = () => {
    if (didNotifyFinishedRef.current || isExitingRef.current) return;
    isExitingRef.current = true;

    // Smooth cross-fade / subtle upward slide into Verify Receipt instead of a hard cut
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 220,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.timing(slideAnim, {
        toValue: -10,
        duration: 220,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }),
    ]).start(() => {
      if (didNotifyFinishedRef.current) return;
      didNotifyFinishedRef.current = true;
      onFinishedRef.current?.();
    });
  };

  if (!isScanning) return null;

  const horizontalPadding = width < 390 ? 18 : 24;
  const stageWidth = Math.min(Math.max(width - horizontalPadding * 2, 280), 380);
  const stageHeight = Math.min(Math.max(Math.round(height * 0.45), 292), 400);

  return (
    <Modal
      visible={isScanning}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onCancel}
    >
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
        <Animated.View
          style={[
            styles.stageCenter,
            { transform: [{ translateY: slideAnim }] },
          ]}
        >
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
        </Animated.View>

        {/* Footer Subtitle */}
        <View style={styles.footerSection}>
          <Text style={[styles.footerExplanation, { color: colors.textSecondary }]}>
            {t('processingExplanation')}
          </Text>
        </View>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  fullscreenBackdrop: {
    flex: 1,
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
