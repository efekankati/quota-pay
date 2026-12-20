import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Minus,
  Plus,
  PlusCircle,
  X,
} from 'lucide-react-native';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useBillStore } from '../../store/useBillStore';
import { FONT_FAMILIES, RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { QuotaLogo } from '../common/QuotaLogo';
import { FloatingBottomModal } from '../common/FloatingBottomModal';
import {
  ParsedOcrBillSummary,
  ParsedOcrLinePreview,
  ReceiptOcrSplitVisualizer,
} from './ReceiptOcrSplitVisualizer';

export interface ScanningHudNewItemPayload {
  name: string;
  quantity: number;
  unitPrice: number;
  isCoperto?: boolean;
}

interface ScanningOverlayHUDProps {
  isScanning: boolean;
  isComplete?: boolean;
  billId?: string | null;
  receiptImageUri?: string | null;
  parsedBill?: ParsedOcrBillSummary | null;
  errorMessage?: string | null;
  onFinishedAnimation?: () => void;
  /**
   * Invoked when the user taps the interactive top-right `SPLIT` button on the
   * ready receipt card. When omitted (legacy callers), falls back to `onFinishedAnimation`.
   */
  onSplit?: (billId?: string) => void;
  /**
   * Invoked when the user adds a missing item inside the inline receipt card.
   * When omitted, updates `useBillStore.addItemToBill` using `billId` (or `activeBillId`).
   */
  onAddItem?: (item: ScanningHudNewItemPayload) => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

interface ReviewLineItem extends ParsedOcrLinePreview {
  isNewlyAdded?: boolean;
}

function formatCurrencyAmount(amount: number, currency = 'EUR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const code = (currency || 'EUR').toUpperCase();
  const symbol =
    code === 'EUR'
      ? '€'
      : code === 'USD'
      ? '$'
      : code === 'GBP'
      ? '£'
      : code === 'TRY'
      ? '₺'
      : `${code} `;
  return `${symbol}${safe.toFixed(2)}`;
}

const DashedDivider: React.FC<{ color: string }> = ({ color }) => {
  if (Platform.OS === 'web') {
    return (
      <View
        style={{
          width: '100%',
          borderBottomWidth: 1,
          borderStyle: 'dashed',
          borderBottomColor: color,
        }}
      />
    );
  }
  return (
    <View style={{ width: '100%', flexDirection: 'row', overflow: 'hidden', height: 1, gap: 4 }}>
      {Array.from({ length: 52 }).map((_, idx) => (
        <View
          key={idx}
          style={{
            width: 5,
            height: 1,
            backgroundColor: color,
            opacity: 0.75,
          }}
        />
      ))}
    </View>
  );
};

interface AnimatedReceiptRowProps {
  item: ReviewLineItem;
  currency: string;
  reduceMotion: boolean;
  useNative: boolean;
  textPrimary: string;
  textTertiary: string;
  accent: string;
  accentLight: string;
  isDark: boolean;
}

const AnimatedReceiptRow: React.FC<AnimatedReceiptRowProps> = ({
  item,
  currency,
  reduceMotion,
  useNative,
  textPrimary,
  textTertiary,
  accent,
  accentLight,
  isDark,
}) => {
  const opacity = useRef(new Animated.Value(item.isNewlyAdded && !reduceMotion ? 0 : 1)).current;
  const translateY = useRef(new Animated.Value(item.isNewlyAdded && !reduceMotion ? 10 : 0)).current;
  const scale = useRef(new Animated.Value(item.isNewlyAdded && !reduceMotion ? 0.96 : 1)).current;

  useEffect(() => {
    if (!item.isNewlyAdded || reduceMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      scale.setValue(1);
      return;
    }
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.spring(scale, {
        toValue: 1,
        damping: 20,
        stiffness: 280,
        mass: 0.85,
        useNativeDriver: useNative,
      }),
    ]).start();
  }, [item.isNewlyAdded, opacity, translateY, scale, reduceMotion, useNative]);

  return (
    <Animated.View
      style={[
        styles.reviewItemRow,
        item.isNewlyAdded && {
          backgroundColor: isDark ? 'rgba(255, 107, 44, 0.12)' : 'rgba(255, 90, 31, 0.08)',
          borderRadius: RADIUS.sm,
          paddingHorizontal: 8,
          paddingVertical: 6,
          marginHorizontal: -8,
        },
        {
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <View style={styles.reviewItemNameWrap}>
        <Text
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[styles.reviewItemName, { color: textPrimary }]}
        >
          {item.quantity > 1 ? (
            <Text style={[styles.reviewItemQty, { color: textTertiary }]}>
              {item.quantity}×{' '}
            </Text>
          ) : null}
          {item.name}
        </Text>
        {item.isCoperto ? (
          <View style={[styles.copertoMiniTag, { backgroundColor: accentLight }]}>
            <Text style={[styles.copertoMiniTagText, { color: accent }]}>Coperto</Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.reviewItemPrice, { color: textPrimary }]}>
        {formatCurrencyAmount(item.totalPrice, currency)}
      </Text>
    </Animated.View>
  );
};

/**
 * Fullscreen Theme-Aware Receipt Analysis & Inline Confirmation Overlay (Web + iOS + Android).
 *
 * Flow:
 * 1. Keeps the smooth `ReceiptOcrSplitVisualizer` laser scan and unbroken photo→digital reveal.
 * 2. Once analysis completes, stays on the digitized receipt card (bypassing the separate
 *    BillVerificationScreen) with:
 *    - Interactive top-right `SPLIT` button (jumps straight to Itemizer / "I already paid")
 *    - Scrollable item window with responsive `maxHeight`
 *    - Embedded `+ Add Missing Item` button opening a centered floating modal
 *    - Live updating item count badge and `Total` row with smooth item entrance animations
 */
export const ScanningOverlayHUD: React.FC<ScanningOverlayHUDProps> = ({
  isScanning,
  isComplete = false,
  billId,
  receiptImageUri,
  parsedBill,
  errorMessage,
  onFinishedAnimation,
  onSplit,
  onAddItem,
  onRetry,
  onCancel,
}) => {
  const { t } = useLanguageStore();
  const { colors, mode } = useThemeStore();
  const { lightImpact, successNotification } = useHaptics();
  const { width, height } = useWindowDimensions();
  const isDark = mode === 'dark';
  const isWeb = Platform.OS === 'web';
  const useNative = !isWeb;

  const [reduceMotion, setReduceMotion] = useState(false);
  const [hudPhase, setHudPhase] = useState<'analyzing' | 'review'>('analyzing');
  const [reviewItems, setReviewItems] = useState<ReviewLineItem[]>([]);
  const [addedTotalDelta, setAddedTotalDelta] = useState(0);
  const [addedSubtotalDelta, setAddedSubtotalDelta] = useState(0);
  const [addedCopertoDelta, setAddedCopertoDelta] = useState(0);

  // Embedded "Add Missing Item" centered modal state
  const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemQuantity, setNewItemQuantity] = useState(1);
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemIsCoperto, setNewItemIsCoperto] = useState(false);
  const [addItemError, setAddItemError] = useState<string | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(10)).current;
  const reviewFadeAnim = useRef(new Animated.Value(0)).current;
  const reviewScaleAnim = useRef(new Animated.Value(0.97)).current;
  const reviewTranslateY = useRef(new Animated.Value(8)).current;
  const badgePulseAnim = useRef(new Animated.Value(1)).current;
  const splitBtnScaleAnim = useRef(new Animated.Value(1)).current;

  const itemsScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didNotifyFinishedRef = useRef(false);
  const isExitingRef = useRef(false);
  const seededBillRef = useRef<ParsedOcrBillSummary | null>(null);

  const onFinishedRef = useRef(onFinishedAnimation);
  onFinishedRef.current = onFinishedAnimation;
  const onSplitRef = useRef(onSplit);
  onSplitRef.current = onSplit;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => setReduceMotion(Boolean(enabled)))
      .catch(() => {});

    if (isWeb && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mql.matches) setReduceMotion(true);
      const onChange = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
      mql.addEventListener?.('change', onChange);
      return () => mql.removeEventListener?.('change', onChange);
    }
  }, [isWeb]);

  useEffect(() => {
    return () => {
      if (autoScrollTimerRef.current) {
        clearTimeout(autoScrollTimerRef.current);
      }
    };
  }, []);

  // Reset & smoothly enter when overlay opens
  useEffect(() => {
    if (isScanning) {
      didNotifyFinishedRef.current = false;
      isExitingRef.current = false;
      seededBillRef.current = null;
      setHudPhase('analyzing');
      setReviewItems([]);
      setAddedTotalDelta(0);
      setAddedSubtotalDelta(0);
      setAddedCopertoDelta(0);
      setIsAddItemModalOpen(false);
      setAddItemError(null);
      reviewFadeAnim.setValue(0);
      reviewScaleAnim.setValue(reduceMotion ? 1 : 0.97);
      reviewTranslateY.setValue(reduceMotion ? 0 : 8);

      if (reduceMotion) {
        fadeAnim.setValue(1);
        slideAnim.setValue(0);
      } else {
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
      }
    } else {
      fadeAnim.setValue(0);
      slideAnim.setValue(10);
      setHudPhase('analyzing');
      setIsAddItemModalOpen(false);
    }
  }, [isScanning, fadeAnim, slideAnim, reviewFadeAnim, reviewScaleAnim, reviewTranslateY, reduceMotion, useNative]);

  // Seed local review items once parsedBill arrives for this scan session
  useEffect(() => {
    if (!isScanning || !parsedBill) return;
    if (seededBillRef.current === parsedBill) return;
    seededBillRef.current = parsedBill;
    setReviewItems(parsedBill.items.map((it) => ({ ...it, isNewlyAdded: false })));
    setAddedTotalDelta(0);
    setAddedSubtotalDelta(0);
    setAddedCopertoDelta(0);
  }, [isScanning, parsedBill]);

  useEffect(() => {
    if (isScanning && isComplete && !errorMessage) {
      successNotification();
    }
  }, [isScanning, isComplete, errorMessage, successNotification]);

  // If error occurs while reviewing, fall back to analyzer error view
  useEffect(() => {
    if (errorMessage && hudPhase === 'review') {
      setHudPhase('analyzing');
    }
  }, [errorMessage, hudPhase]);

  const transitionToReview = useCallback(() => {
    if (errorMessage || !parsedBill) return;
    setReviewItems((prev) =>
      prev.length > 0 ? prev : parsedBill.items.map((it) => ({ ...it, isNewlyAdded: false }))
    );
    setHudPhase('review');
    if (reduceMotion) {
      reviewFadeAnim.setValue(1);
      reviewScaleAnim.setValue(1);
      reviewTranslateY.setValue(0);
      return;
    }
    reviewFadeAnim.setValue(0);
    reviewScaleAnim.setValue(0.97);
    reviewTranslateY.setValue(8);
    Animated.parallel([
      Animated.timing(reviewFadeAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.spring(reviewScaleAnim, {
        toValue: 1,
        damping: 22,
        stiffness: 260,
        mass: 0.9,
        useNativeDriver: useNative,
      }),
      Animated.timing(reviewTranslateY, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
    ]).start();
  }, [errorMessage, parsedBill, reduceMotion, reviewFadeAnim, reviewScaleAnim, reviewTranslateY, useNative]);

  const handleProceedSplit = useCallback(() => {
    if (didNotifyFinishedRef.current || isExitingRef.current) return;
    isExitingRef.current = true;
    lightImpact();
    successNotification();

    const effectiveBillId = billId || useBillStore.getState().activeBillId || undefined;
    const triggerExitCallback = () => {
      if (didNotifyFinishedRef.current) return;
      didNotifyFinishedRef.current = true;
      if (onSplitRef.current) {
        onSplitRef.current(effectiveBillId);
      } else {
        onFinishedRef.current?.();
      }
    };

    if (reduceMotion) {
      triggerExitCallback();
      return;
    }

    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 210,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.timing(slideAnim, {
        toValue: -10,
        duration: 210,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }),
    ]).start(() => {
      triggerExitCallback();
    });
  }, [billId, fadeAnim, slideAnim, lightImpact, successNotification, reduceMotion, useNative]);

  const pulseSummaryBadge = useCallback(() => {
    if (reduceMotion) return;
    badgePulseAnim.stopAnimation();
    badgePulseAnim.setValue(1);
    Animated.sequence([
      Animated.timing(badgePulseAnim, {
        toValue: 1.08,
        duration: 130,
        easing: Easing.out(Easing.quad),
        useNativeDriver: useNative,
      }),
      Animated.spring(badgePulseAnim, {
        toValue: 1,
        damping: 16,
        stiffness: 260,
        useNativeDriver: useNative,
      }),
    ]).start();
  }, [badgePulseAnim, reduceMotion, useNative]);

  const openAddItemModal = useCallback(() => {
    lightImpact();
    setNewItemName('');
    setNewItemQuantity(1);
    setNewItemPrice('');
    setNewItemIsCoperto(false);
    setAddItemError(null);
    setIsAddItemModalOpen(true);
  }, [lightImpact]);

  const closeAddItemModal = useCallback(() => {
    lightImpact();
    setAddItemError(null);
    setIsAddItemModalOpen(false);
  }, [lightImpact]);

  const handleConfirmAddItem = useCallback(() => {
    const trimmedName = newItemName.trim();
    const parsedPrice = parseFloat(newItemPrice.replace(',', '.'));
    if (!trimmedName || isNaN(parsedPrice) || parsedPrice <= 0) {
      setAddItemError(t('invalidItemError'));
      return;
    }

    const qty = Math.max(1, newItemQuantity);
    const roundedTotal = Math.round(parsedPrice * 100) / 100;
    const unitPrice = Math.round((roundedTotal / qty) * 100) / 100;

    // Persist immediately to the bill store via callback or fallback activeBillId
    if (onAddItem) {
      onAddItem({
        name: trimmedName,
        quantity: qty,
        unitPrice,
        isCoperto: newItemIsCoperto,
      });
    } else {
      const targetBillId = billId || useBillStore.getState().activeBillId;
      if (targetBillId) {
        useBillStore.getState().addItemToBill(targetBillId, {
          name: trimmedName,
          quantity: qty,
          unitPrice,
          isCoperto: newItemIsCoperto,
        });
      }
    }

    // Immediately append locally with smooth animation and live total update
    const addedItem: ReviewLineItem = {
      id: `hud_added_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName,
      quantity: qty,
      totalPrice: roundedTotal,
      isCoperto: newItemIsCoperto,
      isNewlyAdded: true,
    };

    setReviewItems((prev) => [...prev, addedItem]);
    setAddedTotalDelta((prev) => Math.round((prev + roundedTotal) * 100) / 100);
    if (newItemIsCoperto) {
      setAddedCopertoDelta((prev) => Math.round((prev + roundedTotal) * 100) / 100);
    } else {
      setAddedSubtotalDelta((prev) => Math.round((prev + roundedTotal) * 100) / 100);
    }

    successNotification();
    pulseSummaryBadge();
    setIsAddItemModalOpen(false);
    setNewItemName('');
    setNewItemQuantity(1);
    setNewItemPrice('');
    setNewItemIsCoperto(false);
    setAddItemError(null);

    // Smoothly scroll the items window so the newly added item is visible
    if (autoScrollTimerRef.current) clearTimeout(autoScrollTimerRef.current);
    autoScrollTimerRef.current = setTimeout(() => {
      itemsScrollRef.current?.scrollToEnd({ animated: !reduceMotion });
    }, 80);
  }, [
    newItemName,
    newItemPrice,
    newItemQuantity,
    newItemIsCoperto,
    onAddItem,
    billId,
    t,
    successNotification,
    pulseSummaryBadge,
    reduceMotion,
  ]);

  // Display calculations (preserve Gemini total exactly and apply live deltas for added items)
  const currency = parsedBill?.currency || 'EUR';
  const liveTotal = useMemo(
    () => Math.round(((parsedBill?.total || 0) + addedTotalDelta) * 100) / 100,
    [parsedBill?.total, addedTotalDelta]
  );
  const liveCopertoTotal = useMemo(
    () => Math.round(((parsedBill?.copertoTotal || 0) + addedCopertoDelta) * 100) / 100,
    [parsedBill?.copertoTotal, addedCopertoDelta]
  );
  const liveSubtotal = useMemo(() => {
    const baseSub =
      parsedBill?.subtotal !== undefined && parsedBill.subtotal > 0
        ? parsedBill.subtotal
        : 0;
    return Math.round((baseSub + (baseSub > 0 ? addedSubtotalDelta : 0)) * 100) / 100;
  }, [parsedBill?.subtotal, addedSubtotalDelta]);

  const nonCopertoItems = useMemo(
    () => reviewItems.filter((it) => !it.isCoperto || it.isNewlyAdded),
    [reviewItems]
  );
  const totalItemsCount = reviewItems.length;

  const hasCoperto = liveCopertoTotal > 0;
  const hasServiceFee = Boolean(parsedBill?.serviceFee && parsedBill.serviceFee > 0);
  const hasVat = Boolean(parsedBill?.vatAmount && parsedBill.vatAmount > 0);
  const hasSubtotal = Boolean(
    liveSubtotal > 0 &&
      (hasCoperto || hasServiceFee || hasVat || Math.abs(liveSubtotal - liveTotal) > 0.01)
  );

  if (!isScanning) return null;

  const horizontalPadding = width < 390 ? 18 : 24;
  const stageWidth = Math.min(Math.max(width - horizontalPadding * 2, 280), 400);
  const stageHeight = Math.min(Math.max(Math.round(height * 0.45), 292), 400);

  // Responsive maxHeight for the scrollable items list so the two-tier card header
  // (brand/SPLIT + full-width merchant name), "+ Add Missing Item" button, and Total
  // row stay anchored and visible on both web and mobile.
  const reservedHeight =
    (isWeb ? 286 : 336) +
    (hasSubtotal ? 22 : 0) +
    (hasCoperto ? 22 : 0) +
    (hasServiceFee ? 22 : 0) +
    (hasVat ? 22 : 0);
  const itemsWindowMaxHeight = Math.min(Math.max(height - reservedHeight, 128), 348);

  const digitalSurface = isDark ? colors.surfaceElevated : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255, 107, 44, 0.38)' : 'rgba(255, 90, 31, 0.28)';
  const isReviewStage = hudPhase === 'review' && Boolean(parsedBill) && !errorMessage;

  const stageItems: Array<{ key: 'scan' | 'items' | 'split'; label: string }> = [
    { key: 'scan', label: t('ocrStageScan') },
    { key: 'items', label: t('ocrStageItems') },
    { key: 'split', label: t('ocrStageSplit') },
  ];

  return (
    <Modal
      visible={isScanning}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {
        if (isAddItemModalOpen) {
          closeAddItemModal();
          return;
        }
        onCancel?.();
      }}
    >
      <Animated.View
        style={[
          styles.fullscreenBackdrop,
          { backgroundColor: colors.background, opacity: fadeAnim },
          isWeb ? ({ isolation: 'isolate' } as any) : undefined,
        ]}
      >
        {/* Top Bar with Integrated Theme-Aware QuotaPay Logo */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <QuotaLogo variant="badge" size={28} />
            <Text style={[styles.screenHeading, { color: colors.textPrimary }]} numberOfLines={1}>
              {isReviewStage ? t('ocrStatusReady') : t('processingReceiptTitle')}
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

        {/* Center Stage: Live OCR Split-Reveal -> Inline Interactive Receipt Card */}
        <Animated.View
          style={[
            styles.stageCenter,
            { transform: [{ translateY: slideAnim }] },
          ]}
        >
          {!isReviewStage ? (
            <ReceiptOcrSplitVisualizer
              receiptImageUri={receiptImageUri}
              parsedBill={parsedBill}
              isComplete={isComplete}
              errorMessage={errorMessage}
              onRevealComplete={transitionToReview}
              onSkipHold={transitionToReview}
              onRetry={onRetry}
              onCancel={onCancel}
              stageWidth={Math.min(stageWidth, 380)}
              stageHeight={stageHeight}
            />
          ) : (
            <Animated.View
              style={[
                styles.reviewWrapper,
                {
                  width: stageWidth,
                  opacity: reviewFadeAnim,
                  transform: [{ translateY: reviewTranslateY }, { scale: reviewScaleAnim }],
                },
              ]}
            >
              {/* Stage Progress Bar + Live Dual-Tone Summary Pill */}
              <View style={styles.stageBar}>
                <View style={styles.stagePillsRow}>
                  {stageItems.map((st, idx) => (
                    <React.Fragment key={st.key}>
                      <View
                        style={[
                          styles.stagePill,
                          {
                            backgroundColor: colors.accentLight,
                            borderColor: colors.accent,
                          },
                        ]}
                      >
                        <CheckCircle2 size={11} color={colors.accent} />
                        <Text
                          numberOfLines={1}
                          style={[styles.stagePillText, { color: colors.accent }]}
                        >
                          {st.label}
                        </Text>
                      </View>
                      {idx < stageItems.length - 1 && (
                        <View
                          style={[styles.stageConnector, { backgroundColor: colors.accent }]}
                        />
                      )}
                    </React.Fragment>
                  ))}
                </View>

                <Animated.View
                  testID="scanning-hud-summary-pill"
                  style={[
                    styles.dualBadgePill,
                    { transform: [{ scale: badgePulseAnim }] },
                    isWeb
                      ? ({ boxShadow: '0 0 18px rgba(255, 90, 31, 0.30)' } as any)
                      : {
                          shadowColor: colors.accent,
                          shadowOffset: { width: 0, height: 2 },
                          shadowOpacity: 0.28,
                          shadowRadius: 8,
                          elevation: 4,
                        },
                  ]}
                >
                  <View style={[styles.dualBadgeAmt, { backgroundColor: colors.accent }]}>
                    <Text style={styles.dualBadgeAmtText}>
                      {formatCurrencyAmount(liveTotal, currency)}
                    </Text>
                  </View>
                  <View style={[styles.dualBadgeMeta, { backgroundColor: colors.accentSoft }]}>
                    <Text style={[styles.dualBadgeMetaText, { color: colors.accentSoftInk }]}>
                      {totalItemsCount}{' '}
                      {totalItemsCount === 1 ? t('itemSingular') : t('itemsPlural')}
                    </Text>
                  </View>
                </Animated.View>
              </View>

              {/* Inline Interactive Digitized Receipt Card */}
              <View
                style={[
                  styles.reviewCard,
                  {
                    width: stageWidth,
                    backgroundColor: digitalSurface,
                    borderColor: cardBorder,
                  },
                  isWeb
                    ? ({
                        boxShadow: isDark
                          ? '0 20px 50px rgba(0, 0, 0, 0.55)'
                          : '0 16px 42px rgba(26, 17, 12, 0.14)',
                      } as any)
                    : {
                        shadowColor: '#000000',
                        shadowOffset: { width: 0, height: 12 },
                        shadowOpacity: isDark ? 0.5 : 0.14,
                        shadowRadius: 20,
                        elevation: 10,
                      },
                ]}
              >
                {/* Two-tier Anchored Header: Brand + SPLIT button row, then full-width Merchant Name */}
                <View style={styles.reviewHeader}>
                  <View style={styles.reviewHeaderTopRow}>
                    <View style={styles.reviewHeaderLeft}>
                      <QuotaLogo variant="badge" size={22} />
                      <Text
                        numberOfLines={1}
                        style={[styles.reviewBrandLabel, { color: colors.textSecondary }]}
                      >
                        Quota Pay
                      </Text>
                    </View>

                    <Animated.View style={[styles.splitBtnWrap, { transform: [{ scale: splitBtnScaleAnim }] }]}>
                      <TouchableOpacity
                        testID="scanning-hud-split-btn"
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel={t('ocrStageSplit')}
                        onPressIn={() => {
                          if (reduceMotion) return;
                          Animated.timing(splitBtnScaleAnim, {
                            toValue: 0.94,
                            duration: 90,
                            useNativeDriver: useNative,
                          }).start();
                        }}
                        onPressOut={() => {
                          if (reduceMotion) return;
                          Animated.spring(splitBtnScaleAnim, {
                            toValue: 1,
                            damping: 18,
                            stiffness: 280,
                            useNativeDriver: useNative,
                          }).start();
                        }}
                        onPress={handleProceedSplit}
                        style={[
                          styles.splitBadgeBtn,
                          { backgroundColor: colors.accent },
                          isWeb
                            ? ({ boxShadow: '0 4px 14px rgba(255, 90, 31, 0.36)' } as any)
                            : {
                                shadowColor: colors.accent,
                                shadowOffset: { width: 0, height: 3 },
                                shadowOpacity: 0.35,
                                shadowRadius: 8,
                                elevation: 5,
                              },
                        ]}
                      >
                        <Text style={styles.splitBadgeBtnText} numberOfLines={1}>
                          {t('ocrStageSplit')}
                        </Text>
                        <ArrowRight size={13} color="#FFFFFF" strokeWidth={2.8} />
                      </TouchableOpacity>
                    </Animated.View>
                  </View>

                  <View style={styles.reviewMerchantRow}>
                    <Text
                      testID="scanning-hud-merchant-name"
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={[
                        styles.reviewMerchantName,
                        { color: colors.textPrimary },
                        isWeb ? ({ overflowWrap: 'break-word' } as any) : undefined,
                      ]}
                    >
                      {parsedBill?.restaurantName?.trim() || t('ocrReceiptFallbackMerchant')}
                    </Text>
                  </View>
                </View>

                <DashedDivider color={colors.border} />

                {/* Smoothly Scrollable Items Window */}
                <ScrollView
                  ref={itemsScrollRef}
                  style={[styles.itemsScrollWindow, { maxHeight: itemsWindowMaxHeight }]}
                  contentContainerStyle={styles.itemsScrollContent}
                  showsVerticalScrollIndicator
                  indicatorStyle={isDark ? 'white' : 'black'}
                  nestedScrollEnabled
                >
                  {nonCopertoItems.map((item) => (
                    <AnimatedReceiptRow
                      key={item.id}
                      item={item}
                      currency={currency}
                      reduceMotion={reduceMotion}
                      useNative={useNative}
                      textPrimary={colors.textPrimary}
                      textTertiary={colors.textTertiary}
                      accent={colors.accent}
                      accentLight={colors.accentLight}
                      isDark={isDark}
                    />
                  ))}
                </ScrollView>

                {/* Embedded "+ Add Missing Item" Button (between list & Total) */}
                <TouchableOpacity
                  testID="scanning-hud-add-missing-item-btn"
                  activeOpacity={0.78}
                  accessibilityRole="button"
                  accessibilityLabel={t('addItemModalTitle')}
                  onPress={openAddItemModal}
                  style={[
                    styles.addMissingItemBtn,
                    {
                      borderColor: isDark
                        ? 'rgba(255, 107, 44, 0.45)'
                        : 'rgba(255, 90, 31, 0.35)',
                      backgroundColor: isDark
                        ? 'rgba(255, 107, 44, 0.08)'
                        : 'rgba(255, 90, 31, 0.05)',
                    },
                  ]}
                >
                  <PlusCircle size={15} color={colors.accent} strokeWidth={2.4} />
                  <Text style={[styles.addMissingItemBtnText, { color: colors.accent }]}>
                    {t('addItemModalTitle')}
                  </Text>
                </TouchableOpacity>

                <DashedDivider color={colors.border} />

                {/* Anchored Totals Footer */}
                <View style={styles.reviewFooter}>
                  {hasSubtotal && (
                    <View style={styles.reviewSubRow}>
                      <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                        {t('subtotal')}
                      </Text>
                      <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                        {formatCurrencyAmount(liveSubtotal, currency)}
                      </Text>
                    </View>
                  )}
                  {hasCoperto && (
                    <View style={styles.reviewSubRow}>
                      <Text
                        numberOfLines={1}
                        style={[styles.reviewSubLabel, { color: colors.textSecondary }]}
                      >
                        {t('copertoRow')}
                      </Text>
                      <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                        {formatCurrencyAmount(liveCopertoTotal, currency)}
                      </Text>
                    </View>
                  )}
                  {hasServiceFee && parsedBill?.serviceFee !== undefined && (
                    <View style={styles.reviewSubRow}>
                      <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                        Service
                      </Text>
                      <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                        {formatCurrencyAmount(parsedBill.serviceFee, currency)}
                      </Text>
                    </View>
                  )}
                  {hasVat && parsedBill?.vatAmount !== undefined && (
                    <View style={styles.reviewSubRow}>
                      <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                        {t('vat')}
                      </Text>
                      <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                        {formatCurrencyAmount(parsedBill.vatAmount, currency)}
                      </Text>
                    </View>
                  )}

                  <View style={styles.reviewTotalRow}>
                    <Text style={[styles.reviewTotalLabel, { color: colors.textPrimary }]}>
                      {t('totalLabel')}
                    </Text>
                    <Text
                      testID="scanning-hud-total-amount"
                      style={[styles.reviewTotalVal, { color: colors.accent }]}
                    >
                      {formatCurrencyAmount(liveTotal, currency)}
                    </Text>
                  </View>
                </View>
              </View>
            </Animated.View>
          )}
        </Animated.View>

        {/* Footer Subtitle */}
        <View style={styles.footerSection}>
          <Text style={[styles.footerExplanation, { color: colors.textSecondary }]}>
            {isReviewStage ? t('verificationSubtitle') : t('processingExplanation')}
          </Text>
        </View>
      </Animated.View>

      {/* Centered Floating "Add Missing Item" Modal (matches Edit Details style) */}
      <FloatingBottomModal
        visible={isAddItemModalOpen}
        onClose={closeAddItemModal}
        maxWidth={420}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.addModalScroll}
        >
          <View style={styles.addModalHeader}>
            <View style={styles.addModalTitleRow}>
              <PlusCircle size={20} color={colors.accent} />
              <Text style={[styles.addModalTitle, { color: colors.textPrimary }]}>
                {t('addItemModalTitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={closeAddItemModal}
              style={[styles.addModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
              accessibilityRole="button"
              accessibilityLabel={t('cancel')}
            >
              <X size={17} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.formGroup}>
            <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
              {t('itemNameLabel')}
            </Text>
            <TextInput
              testID="scanning-hud-add-item-name"
              value={newItemName}
              onChangeText={(txt) => {
                setNewItemName(txt);
                if (addItemError) setAddItemError(null);
              }}
              placeholder={t('itemNamePlaceholder')}
              placeholderTextColor={colors.textTertiary}
              autoFocus
              returnKeyType="next"
              style={[
                styles.formInput,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          <View style={styles.formRowTwoCol}>
            <View style={[styles.formGroup, { flex: 1 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('itemQuantityLabel')}
              </Text>
              <View
                style={[
                  styles.stepperContainer,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setNewItemQuantity((q) => Math.max(1, q - 1));
                  }}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                  accessibilityLabel="Decrease quantity"
                >
                  <Minus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text
                  testID="scanning-hud-add-item-qty"
                  style={[styles.stepperValue, { color: colors.textPrimary }]}
                >
                  {newItemQuantity}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setNewItemQuantity((q) => q + 1);
                  }}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                  accessibilityLabel="Increase quantity"
                >
                  <Plus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={[styles.formGroup, { flex: 1.25 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('itemPriceLabel')}
              </Text>
              <TextInput
                testID="scanning-hud-add-item-price"
                value={newItemPrice}
                onChangeText={(txt) => {
                  setNewItemPrice(txt);
                  if (addItemError) setAddItemError(null);
                }}
                placeholder="14.50"
                placeholderTextColor={colors.textTertiary}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={handleConfirmAddItem}
                style={[
                  styles.formInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>
          </View>

          <TouchableOpacity
            activeOpacity={0.78}
            onPress={() => {
              lightImpact();
              setNewItemIsCoperto((prev) => !prev);
            }}
            style={[
              styles.copertoToggleRow,
              {
                backgroundColor: newItemIsCoperto ? colors.accentLight : colors.surfaceElevated,
                borderColor: newItemIsCoperto ? colors.accent : colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.checkboxCircle,
                {
                  backgroundColor: newItemIsCoperto ? colors.accent : 'transparent',
                  borderColor: newItemIsCoperto ? colors.accent : colors.textTertiary,
                },
              ]}
            >
              {newItemIsCoperto && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
            </View>
            <Text style={[styles.copertoToggleLabel, { color: colors.textPrimary }]}>
              {t('isCopertoLabel')}
            </Text>
          </TouchableOpacity>

          {addItemError ? (
            <Text style={[styles.inlineErrorText, { color: colors.crimson }]}>
              {addItemError}
            </Text>
          ) : null}

          <View style={styles.addModalActions}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={closeAddItemModal}
              style={[
                styles.addModalCancelBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.addModalCancelText, { color: colors.textPrimary }]}>
                {t('cancel')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="scanning-hud-add-item-submit"
              activeOpacity={0.85}
              onPress={handleConfirmAddItem}
              style={[styles.addModalSubmitBtn, { backgroundColor: colors.accent }]}
            >
              <PlusCircle size={16} color="#FFFFFF" strokeWidth={2.4} />
              <Text style={styles.addModalSubmitText} numberOfLines={1}>
                {t('addItemBtn')}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </FloatingBottomModal>
    </Modal>
  );
};

const styles = StyleSheet.create({
  fullscreenBackdrop: {
    flex: 1,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Platform.OS === 'web' ? 24 : 54,
    paddingBottom: Platform.OS === 'web' ? 24 : 36,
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
    paddingVertical: SPACING.sm,
  },
  footerSection: {
    maxWidth: 340,
    alignItems: 'center',
    marginTop: SPACING.xs,
  },
  footerExplanation: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  reviewWrapper: {
    alignItems: 'center',
    gap: 14,
  },
  stageBar: {
    width: '100%',
    alignItems: 'center',
    gap: 10,
  },
  stagePillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  stagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  stagePillText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  stageConnector: {
    width: 14,
    height: 1.5,
    borderRadius: 1,
  },
  dualBadgePill: {
    height: 28,
    borderRadius: RADIUS.full,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  dualBadgeAmt: {
    paddingHorizontal: 13,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dualBadgeAmtText: {
    fontFamily: FONT_FAMILIES.mono,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dualBadgeMeta: {
    paddingHorizontal: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dualBadgeMetaText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 11.5,
    fontWeight: '600',
  },
  reviewCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 12,
  },
  reviewHeader: {
    gap: 8,
  },
  reviewHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  reviewHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  reviewBrandLabel: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
  splitBtnWrap: {
    flexShrink: 0,
  },
  reviewMerchantRow: {
    width: '100%',
    minWidth: 0,
  },
  reviewMerchantName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
    minWidth: 0,
  },
  splitBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  splitBadgeBtnText: {
    fontFamily: FONT_FAMILIES.sans,
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  itemsScrollWindow: {
    width: '100%',
  },
  itemsScrollContent: {
    gap: 9,
    paddingVertical: 2,
    paddingRight: 4,
  },
  reviewItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  reviewItemNameWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  reviewItemName: {
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
  reviewItemQty: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12.5,
    fontWeight: '600',
  },
  reviewItemPrice: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    paddingTop: 1,
  },
  copertoMiniTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.sm,
  },
  copertoMiniTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  addMissingItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addMissingItemBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  reviewFooter: {
    gap: 5,
    paddingTop: 2,
  },
  reviewSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  reviewSubLabel: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  reviewSubVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  reviewTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 4,
  },
  reviewTotalLabel: {
    fontSize: 15,
    fontWeight: '800',
  },
  reviewTotalVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 23,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  // Add Missing Item centered modal styles
  addModalScroll: {
    flexShrink: 1,
  },
  addModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  addModalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  addModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    flexShrink: 1,
  },
  addModalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formGroup: {
    marginBottom: SPACING.md,
  },
  formLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  formInput: {
    height: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 15,
  },
  formRowTwoCol: {
    flexDirection: 'row',
    gap: SPACING.sm,
    alignItems: 'flex-start',
  },
  stepperContainer: {
    height: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 15,
    fontWeight: '700',
    minWidth: 24,
    textAlign: 'center',
  },
  copertoToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  checkboxCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copertoToggleLabel: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  inlineErrorText: {
    fontSize: 12.5,
    fontWeight: '600',
    marginBottom: SPACING.md,
  },
  addModalActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  addModalCancelBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  addModalCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  addModalSubmitBtn: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
  },
  addModalSubmitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
  },
});
