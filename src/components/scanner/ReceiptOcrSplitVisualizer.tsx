import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { AlertCircle, CheckCircle2, RotateCcw } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { FONT_FAMILIES, RADIUS, SPACING } from '../../config/theme';
import { QuotaLogo } from '../common/QuotaLogo';
import type { BillDiscount, ReceiptCategory } from '../../types/bill';
import type { ScanPipelineStage } from '../../utils/scanLifecycle';

export interface ParsedOcrLinePreview {
  id: string;
  name: string;
  quantity: number;
  totalPrice: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  isCoperto?: boolean;
}

export interface ParsedOcrBillSummary {
  restaurantName?: string;
  receiptCategory?: ReceiptCategory;
  currency?: string;
  total: number;
  subtotal?: number;
  vatAmount?: number;
  serviceFee?: number;
  copertoTotal?: number;
  discountTotal?: number;
  billDiscounts?: BillDiscount[];
  items: ParsedOcrLinePreview[];
}

export type OcrVisualPhase = 'scan' | 'items' | 'split' | 'complete' | 'error';

interface ReceiptOcrSplitVisualizerProps {
  receiptImageUri?: string | null;
  parsedBill?: ParsedOcrBillSummary | null;
  isComplete?: boolean;
  errorMessage?: string | null;
  scanStage?: ScanPipelineStage;
  isRetrying?: boolean;
  onRevealComplete?: () => void;
  onSkipHold?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  stageWidth?: number;
  stageHeight?: number;
}

const MIN_SCAN_FLOOR_MS = 450;
const REVEAL_SWEEP_MS = 920;
const COMPLETION_HOLD_MS = 620;
const BEAM_OVERHANG = 16;
import { formatCurrency } from '../../utils/formatCurrency';

const TRAIL_WIDTH = 38;

function formatCurrencyAmount(amount: number, currency = 'EUR'): string {
  return formatCurrency(amount, currency);
}

/**
 * Reusable Live OCR Split Visualizer (Web + iOS + Android).
 *
 * 2-Phase Choreography:
 * - Phase 1 (Scan / Items): Keeps the real receipt photo 100% visible inside the dark
 *   viewfinder tray with a layered orange laser beam sweeping smoothly back and forth.
 *   No dark skeleton wiping obscures the photo while OCR is in-flight.
 * - Phase 2 (Split Reveal): Once real OCR data returns, the beam smoothly glides to the
 *   origin edge (if mid-sweep) and executes ONE unbroken 0% → 100% eased reveal sweep
 *   that wipes away the photo to unveil the digitized receipt card underneath.
 * - Phase 3 (Complete): Brief confirmation hold (~620ms) with tap-to-advance into Verify Receipt.
 */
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
      {Array.from({ length: 48 }).map((_, idx) => (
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

export const ReceiptOcrSplitVisualizer: React.FC<ReceiptOcrSplitVisualizerProps> = ({
  receiptImageUri,
  parsedBill,
  isComplete = false,
  errorMessage = null,
  scanStage,
  isRetrying = false,
  onRevealComplete,
  onSkipHold,
  onRetry,
  onCancel,
  stageWidth = 320,
  stageHeight = 360,
}) => {
  const { colors, mode } = useThemeStore();
  const { t } = useLanguageStore();
  const isDark = mode === 'dark';
  const isWeb = Platform.OS === 'web';
  const useNative = !isWeb;

  const [reduceMotion, setReduceMotion] = useState(false);
  const [phase, setPhase] = useState<OcrVisualPhase>('scan');
  const mountTimeRef = useRef<number>(Date.now());
  const hasTriggeredRevealRef = useRef<boolean>(false);
  const laserPosRef = useRef<number>(0);

  // Separate GPU-driven tracks:
  // - laserAnim: moves the optical orange laser beam across [0..1]
  // - revealAnim: moves the photo-wipe curtain across [0..1] (stays at 0 during Phase 1!)
  // - trailDirAnim: +1 when sweeping right (trail on left), 0 when sweeping left (trail on right)
  const laserAnim = useRef(new Animated.Value(0)).current;
  const revealAnim = useRef(new Animated.Value(0)).current;
  const trailDirAnim = useRef(new Animated.Value(1)).current;
  const beamOpacityAnim = useRef(new Animated.Value(0.95)).current;
  const calmFadeAnim = useRef(new Animated.Value(1)).current;

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sweepLoopActiveRef = useRef<boolean>(false);
  const onRevealCompleteRef = useRef(onRevealComplete);
  onRevealCompleteRef.current = onRevealComplete;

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
    const id = laserAnim.addListener(({ value }) => {
      laserPosRef.current = value;
    });
    return () => {
      laserAnim.removeListener(id);
      sweepLoopActiveRef.current = false;
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
      if (floorTimerRef.current) clearTimeout(floorTimerRef.current);
      laserAnim.stopAnimation();
      revealAnim.stopAnimation();
      trailDirAnim.stopAnimation();
      beamOpacityAnim.stopAnimation();
      calmFadeAnim.stopAnimation();
    };
  }, [laserAnim, revealAnim, trailDirAnim, beamOpacityAnim, calmFadeAnim]);

  // Phase 1: keep photo fully visible, sweep ONLY the glowing orange laser beam back & forth
  useEffect(() => {
    if (errorMessage) {
      sweepLoopActiveRef.current = false;
      laserAnim.stopAnimation();
      revealAnim.stopAnimation();
      beamOpacityAnim.stopAnimation();
      setPhase('error');
      return;
    }

    if (isComplete || hasTriggeredRevealRef.current) {
      return;
    }

    mountTimeRef.current = Date.now();
    hasTriggeredRevealRef.current = false;
    sweepLoopActiveRef.current = true;
    setPhase('scan');
    revealAnim.setValue(0);
    calmFadeAnim.setValue(1);
    beamOpacityAnim.setValue(0.95);

    itemsTimerRef.current = setTimeout(() => {
      setPhase((prev) => (prev === 'scan' ? 'items' : prev));
    }, 680);

    if (reduceMotion) {
      laserAnim.setValue(0.5);
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(beamOpacityAnim, {
            toValue: 0.4,
            duration: 900,
            useNativeDriver: useNative,
          }),
          Animated.timing(beamOpacityAnim, {
            toValue: 0.95,
            duration: 900,
            useNativeDriver: useNative,
          }),
        ])
      );
      pulse.start();
      return () => {
        sweepLoopActiveRef.current = false;
        pulse.stop();
        if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
      };
    }

    laserAnim.setValue(0.06);
    trailDirAnim.setValue(1);

    // Direction-aware ping-pong sweep so the optical wash always trails behind the beam
    const runSweepPass = (toRight: boolean) => {
      if (!sweepLoopActiveRef.current) return;
      Animated.timing(trailDirAnim, {
        toValue: toRight ? 1 : 0,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: useNative,
      }).start();

      Animated.timing(laserAnim, {
        toValue: toRight ? 0.92 : 0.08,
        duration: toRight ? 1320 : 1240,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: useNative,
      }).start(({ finished }) => {
        if (finished && sweepLoopActiveRef.current) {
          runSweepPass(!toRight);
        }
      });
    };
    runSweepPass(true);

    const glowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(beamOpacityAnim, {
          toValue: 1,
          duration: 680,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: useNative,
        }),
        Animated.timing(beamOpacityAnim, {
          toValue: 0.72,
          duration: 680,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: useNative,
        }),
      ])
    );
    glowLoop.start();

    return () => {
      sweepLoopActiveRef.current = false;
      laserAnim.stopAnimation();
      glowLoop.stop();
      if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
    };
  }, [
    errorMessage,
    isComplete,
    reduceMotion,
    useNative,
    laserAnim,
    revealAnim,
    trailDirAnim,
    beamOpacityAnim,
    calmFadeAnim,
  ]);

  // Phase 2 & 3: smooth return-to-origin (if mid-sweep) → ONE unbroken 0% → 100% reveal sweep
  useEffect(() => {
    if (!isComplete || errorMessage || hasTriggeredRevealRef.current) {
      return;
    }

    const elapsed = Date.now() - mountTimeRef.current;
    const waitMs = Math.max(0, MIN_SCAN_FLOOR_MS - elapsed);

    floorTimerRef.current = setTimeout(() => {
      hasTriggeredRevealRef.current = true;
      sweepLoopActiveRef.current = false;
      laserAnim.stopAnimation();
      beamOpacityAnim.stopAnimation();
      setPhase('split');

      if (reduceMotion) {
        revealAnim.setValue(0);
        Animated.timing(calmFadeAnim, {
          toValue: 0,
          duration: 380,
          easing: Easing.out(Easing.ease),
          useNativeDriver: useNative,
        }).start(({ finished }) => {
          if (!finished) return;
          setPhase('complete');
          holdTimerRef.current = setTimeout(() => {
            onRevealCompleteRef.current?.();
          }, COMPLETION_HOLD_MS);
        });
        return;
      }

      const startRevealFromOrigin = () => {
        revealAnim.setValue(0);
        laserAnim.setValue(0);
        trailDirAnim.setValue(1);
        beamOpacityAnim.setValue(1);

        Animated.parallel([
          Animated.timing(revealAnim, {
            toValue: 1,
            duration: REVEAL_SWEEP_MS,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: useNative,
          }),
          Animated.timing(laserAnim, {
            toValue: 1,
            duration: REVEAL_SWEEP_MS,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: useNative,
          }),
        ]).start(({ finished }) => {
          if (!finished) return;
          Animated.timing(beamOpacityAnim, {
            toValue: 0,
            duration: 180,
            useNativeDriver: useNative,
          }).start();
          setPhase('complete');
          holdTimerRef.current = setTimeout(() => {
            onRevealCompleteRef.current?.();
          }, COMPLETION_HOLD_MS);
        });
      };

      const currentPos = Math.max(0, Math.min(1, laserPosRef.current));
      if (currentPos > 0.08) {
        // Glide laser only back to left edge so the real photo stays intact with zero snap
        const returnDuration = Math.max(140, Math.round(currentPos * 260));
        Animated.parallel([
          Animated.timing(trailDirAnim, {
            toValue: 0,
            duration: 120,
            useNativeDriver: useNative,
          }),
          Animated.timing(laserAnim, {
            toValue: 0,
            duration: returnDuration,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
        ]).start(({ finished }) => {
          if (finished) startRevealFromOrigin();
        });
      } else {
        startRevealFromOrigin();
      }
    }, waitMs);

    return () => {
      if (floorTimerRef.current) clearTimeout(floorTimerRef.current);
    };
  }, [
    isComplete,
    errorMessage,
    reduceMotion,
    useNative,
    laserAnim,
    revealAnim,
    trailDirAnim,
    beamOpacityAnim,
    calmFadeAnim,
  ]);

  // GPU-only transforms (zero layout thrashing)
  const beamTranslateX = laserAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, stageWidth],
    extrapolate: 'clamp',
  });

  const curtainTranslateX = revealAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, stageWidth],
    extrapolate: 'clamp',
  });

  const inverseCurtainTranslateX = revealAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -stageWidth],
    extrapolate: 'clamp',
  });

  const leftTrailOpacity = trailDirAnim;
  const rightTrailOpacity = trailDirAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const maxPreviewItems = stageHeight < 330 ? 4 : 6;
  const nonCopertoItems = useMemo(
    () => (parsedBill?.items || []).filter((it) => !it.isCoperto),
    [parsedBill?.items]
  );
  const visibleItems = useMemo(
    () => nonCopertoItems.slice(0, maxPreviewItems),
    [nonCopertoItems, maxPreviewItems]
  );
  const hiddenItemCount = Math.max(0, nonCopertoItems.length - maxPreviewItems);
  const currency = parsedBill?.currency || 'EUR';
  const totalItemsCount = parsedBill?.items?.length || 0;

  const isRestaurantReceipt =
    !parsedBill?.receiptCategory || parsedBill.receiptCategory === 'restaurant';
  const hasCoperto = Boolean(
    isRestaurantReceipt && parsedBill?.copertoTotal && parsedBill.copertoTotal > 0
  );
  const hasServiceFee = Boolean(parsedBill?.serviceFee && parsedBill.serviceFee > 0);
  const hasVat = Boolean(parsedBill?.vatAmount && parsedBill.vatAmount > 0);
  const hasSubtotal = Boolean(
    parsedBill?.subtotal &&
      parsedBill.subtotal > 0 &&
      (hasCoperto || hasServiceFee || hasVat || Math.abs(parsedBill.subtotal - parsedBill.total) > 0.01)
  );

  const viewfinderBg = isDark ? '#120D0A' : '#1B1512';
  const digitalSurface = isDark ? colors.surfaceElevated : '#FFFFFF';
  const cardBorder = errorMessage
    ? colors.crimson
    : phase === 'split' || phase === 'complete'
    ? isDark
      ? 'rgba(255, 107, 44, 0.38)'
      : 'rgba(255, 90, 31, 0.28)'
    : colors.border;

  const stageItems: Array<{ key: 'scan' | 'items' | 'split'; label: string }> = [
    { key: 'scan', label: t('ocrStageScan') },
    { key: 'items', label: t('ocrStageItems') },
    { key: 'split', label: t('ocrStageSplit') },
  ];

  const isStageCompleted = (k: 'scan' | 'items' | 'split'): boolean => {
    if (phase === 'complete') return true;
    if (phase === 'split') return k === 'scan' || k === 'items';
    if (phase === 'items') return k === 'scan';
    return false;
  };
  const isStageActive = (k: 'scan' | 'items' | 'split'): boolean => {
    if (phase === 'error' || phase === 'complete') return false;
    return phase === k;
  };

  const statusText = (() => {
    if (phase === 'error' || errorMessage) return t('aiErrorTitle');
    if (phase === 'complete') return t('ocrStatusReady');
    if (isRetrying) return t('ocrStatusRetrying', 'Connection hiccup — retrying…');
    if (scanStage === 'preparing') return t('ocrStatusPreparing', 'Preparing photo…');
    if (scanStage === 'uploading') return t('ocrStatusUploading', 'Uploading receipt…');
    if (scanStage === 'reconciling') return t('ocrStatusReconciling', 'Verifying totals…');
    if (scanStage === 'analyzing') return t('ocrStatusExtracting');
    if (phase === 'split' || phase === 'items') return t('ocrStatusExtracting');
    return t('ocrStatusScanning');
  })();

  const showDualToneBadge = Boolean(parsedBill && !errorMessage && (phase === 'split' || phase === 'complete'));

  // Landing-page-inspired directional scan-light gradient wash
  const renderTrail = (side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const animOpacity = isLeft ? leftTrailOpacity : rightTrailOpacity;

    if (isWeb) {
      const gradient = isLeft
        ? 'linear-gradient(270deg, rgba(255, 110, 50, 0.46) 0%, rgba(255, 110, 50, 0.26) 28%, rgba(255, 110, 50, 0.08) 65%, rgba(255, 110, 50, 0) 100%)'
        : 'linear-gradient(90deg, rgba(255, 110, 50, 0.46) 0%, rgba(255, 110, 50, 0.26) 28%, rgba(255, 110, 50, 0.08) 65%, rgba(255, 110, 50, 0) 100%)';
      return (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.laserTrailBase,
            isLeft ? styles.laserTrailLeft : styles.laserTrailRight,
            { opacity: animOpacity },
            {
              backgroundImage: gradient,
              filter: 'blur(4px)',
            } as any,
          ]}
        />
      );
    }

    // Native multi-band soft optical falloff
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.laserTrailBase,
          isLeft ? styles.laserTrailLeft : styles.laserTrailRight,
          { opacity: animOpacity, flexDirection: isLeft ? 'row-reverse' : 'row' },
        ]}
      >
        <View style={{ width: 6, height: '100%', backgroundColor: 'rgba(255, 107, 44, 0.34)' }} />
        <View style={{ width: 10, height: '100%', backgroundColor: 'rgba(255, 107, 44, 0.19)' }} />
        <View style={{ width: 12, height: '100%', backgroundColor: 'rgba(255, 107, 44, 0.09)' }} />
        <View style={{ width: 10, height: '100%', backgroundColor: 'rgba(255, 107, 44, 0.03)' }} />
      </Animated.View>
    );
  };

  return (
    <View style={[styles.wrapper, { width: stageWidth }]}>
      {/* Compact Stage Pills + Landing-Page Dual-Tone Summary Pill */}
      <View style={styles.stageBar}>
        <View style={styles.stagePillsRow}>
          {stageItems.map((st, idx) => {
            const done = isStageCompleted(st.key);
            const active = isStageActive(st.key);
            return (
              <React.Fragment key={st.key}>
                <View
                  style={[
                    styles.stagePill,
                    {
                      backgroundColor: done || active ? colors.accentLight : colors.surfaceElevated,
                      borderColor: done || active ? colors.accent : colors.border,
                    },
                  ]}
                >
                  {done && <CheckCircle2 size={11} color={colors.accent} />}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.stagePillText,
                      { color: done || active ? colors.accent : colors.textTertiary },
                    ]}
                  >
                    {st.label}
                  </Text>
                </View>
                {idx < stageItems.length - 1 && (
                  <View
                    style={[
                      styles.stageConnector,
                      { backgroundColor: done ? colors.accent : colors.borderSubtle },
                    ]}
                  />
                )}
              </React.Fragment>
            );
          })}
        </View>

        {showDualToneBadge && parsedBill ? (
          <View
            style={[
              styles.dualBadgePill,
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
                {formatCurrencyAmount(parsedBill.total, currency)}
              </Text>
            </View>
            <View style={[styles.dualBadgeMeta, { backgroundColor: colors.accentSoft }]}>
              <Text style={[styles.dualBadgeMetaText, { color: colors.accentSoftInk }]}>
                {totalItemsCount} {totalItemsCount === 1 ? t('itemSingular') : t('itemsPlural')}
              </Text>
            </View>
          </View>
        ) : (
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: errorMessage ? colors.crimson : colors.accent },
              ]}
            />
            <Text numberOfLines={1} style={[styles.statusText, { color: colors.textSecondary }]}>
              {statusText}
            </Text>
          </View>
        )}
      </View>

      {/* Outer Frame: overflow visible so the glowing laser beam extends above & below the card */}
      <View style={[styles.stageFrame, { width: stageWidth, height: stageHeight }]}>
        {/* Inner Clipped Stage Card */}
        <Pressable
          disabled={phase !== 'complete' || !onSkipHold}
          onPress={onSkipHold}
          style={[
            styles.stageCard,
            {
              width: stageWidth,
              height: stageHeight,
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
          {errorMessage ? (
            <View style={[styles.errorCardBody, { backgroundColor: colors.surface }]}>
              <View style={[styles.errorIconCircle, { backgroundColor: colors.crimsonLight }]}>
                <AlertCircle size={26} color={colors.crimson} />
              </View>
              <Text style={[styles.errorTitle, { color: colors.textPrimary }]}>
                {t('aiErrorTitle')}
              </Text>
              <Text style={[styles.errorDesc, { color: colors.textSecondary }]}>
                {errorMessage}
              </Text>
              <View style={styles.errorActions}>
                {onRetry && (
                  <TouchableOpacity
                    activeOpacity={0.82}
                    onPress={onRetry}
                    style={[styles.errorPrimaryBtn, { backgroundColor: colors.accent }]}
                  >
                    <RotateCcw size={15} color="#FFFFFF" />
                    <Text style={styles.errorPrimaryBtnText}>{t('ocrRetryBtn')}</Text>
                  </TouchableOpacity>
                )}
                {onCancel && (
                  <TouchableOpacity
                    activeOpacity={0.82}
                    onPress={onCancel}
                    style={[
                      styles.errorSecondaryBtn,
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.errorSecondaryBtnText, { color: colors.textPrimary }]}>
                      {t('cancel')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : (
            <>
              {/* UNDERLAY: Crisp Digitized Receipt Card (only unveiled during Phase 2!) */}
              <View style={[styles.digitalLayer, { backgroundColor: digitalSurface }]}>
                <View style={styles.receiptInner}>
                  {/* Merchant Header (no duplicate SPLIT badge) */}
                  <View style={styles.digitalHeader}>
                    <QuotaLogo variant="badge" size={22} />
                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[styles.digitalMerchantName, { color: colors.textPrimary }]}
                    >
                      {parsedBill?.restaurantName?.trim() || t('ocrReceiptFallbackMerchant')}
                    </Text>
                  </View>
                  <DashedDivider color={colors.border} />

                  {/* Line Items */}
                  <View style={styles.digitalItemsList}>
                    {visibleItems.map((item) => (
                      <View key={item.id} style={styles.digitalItemRow}>
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          style={[styles.digitalItemName, { color: colors.textPrimary }]}
                        >
                          {item.quantity > 1 ? (
                            <Text style={[styles.digitalItemQty, { color: colors.textTertiary }]}>
                              {item.quantity}×{' '}
                            </Text>
                          ) : null}
                          {item.name}
                        </Text>
                        <Text style={[styles.digitalItemPrice, { color: colors.textPrimary }]}>
                          {formatCurrencyAmount(item.totalPrice, currency)}
                        </Text>
                      </View>
                    ))}

                    {hiddenItemCount > 0 && (
                      <View
                        style={[
                          styles.moreItemsPill,
                          {
                            backgroundColor: isDark ? colors.surface : colors.surfaceElevated,
                            borderColor: colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text style={[styles.moreItemsText, { color: colors.textSecondary }]}>
                          {t('ocrMoreItems', { count: hiddenItemCount })}
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* Totals Block separated by dashed divider */}
                  <DashedDivider color={colors.border} />
                  <View style={styles.digitalFooter}>
                    {hasSubtotal && parsedBill?.subtotal !== undefined && (
                      <View style={styles.digitalSubRow}>
                        <Text style={[styles.digitalSubLabel, { color: colors.textSecondary }]}>
                          {t('subtotal')}
                        </Text>
                        <Text style={[styles.digitalSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(parsedBill.subtotal, currency)}
                        </Text>
                      </View>
                    )}
                    {hasCoperto && parsedBill?.copertoTotal !== undefined && (
                      <View style={styles.digitalSubRow}>
                        <Text
                          numberOfLines={1}
                          style={[styles.digitalSubLabel, { color: colors.textSecondary }]}
                        >
                          {t('copertoRow')}
                        </Text>
                        <Text style={[styles.digitalSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(parsedBill.copertoTotal, currency)}
                        </Text>
                      </View>
                    )}
                    {hasServiceFee && parsedBill?.serviceFee !== undefined && (
                      <View style={styles.digitalSubRow}>
                        <Text style={[styles.digitalSubLabel, { color: colors.textSecondary }]}>
                          {t('serviceFeeLabel')}
                        </Text>
                        <Text style={[styles.digitalSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(parsedBill.serviceFee, currency)}
                        </Text>
                      </View>
                    )}
                    {hasVat && parsedBill?.vatAmount !== undefined && (
                      <View style={styles.digitalSubRow}>
                        <Text style={[styles.digitalSubLabel, { color: colors.textSecondary }]}>
                          {t('vat')}
                        </Text>
                        <Text style={[styles.digitalSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(parsedBill.vatAmount, currency)}
                        </Text>
                      </View>
                    )}

                    {Boolean(parsedBill?.discountTotal && parsedBill.discountTotal > 0) && (
                      <View style={styles.digitalSubRow}>
                        <Text style={[styles.digitalSubLabel, { color: colors.accent }]}>
                          {t('discountRow')}
                        </Text>
                        <Text style={[styles.digitalSubVal, { color: colors.accent }]}>
                          -{formatCurrencyAmount(parsedBill!.discountTotal!, currency)}
                        </Text>
                      </View>
                    )}

                    <View style={styles.digitalTotalRow}>
                      <Text style={[styles.digitalTotalLabel, { color: colors.textPrimary }]}>
                        {t('totalLabel')}
                      </Text>
                      <Text style={[styles.digitalTotalVal, { color: colors.accent }]}>
                        {parsedBill ? formatCurrencyAmount(parsedBill.total, currency) : '—'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* OVERLAY: Real Receipt Photo in dark viewfinder (stays 100% intact during Phase 1!) */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.rawClipContainer,
                  {
                    width: stageWidth,
                    height: stageHeight,
                    opacity: reduceMotion ? calmFadeAnim : 1,
                    transform: reduceMotion ? [] : [{ translateX: curtainTranslateX }],
                  },
                ]}
              >
                <Animated.View
                  style={[
                    styles.rawImageInner,
                    {
                      width: stageWidth,
                      height: stageHeight,
                      backgroundColor: viewfinderBg,
                      transform: reduceMotion ? [] : [{ translateX: inverseCurtainTranslateX }],
                    },
                  ]}
                >
                  {receiptImageUri ? (
                    <Image
                      source={{ uri: receiptImageUri }}
                      style={styles.receiptPhoto}
                      resizeMode="contain"
                    />
                  ) : (
                    <View style={styles.emptyViewfinder}>
                      <QuotaLogo variant="badge" size={44} />
                    </View>
                  )}

                  {/* Subtle dark vignette recess so laser & revealed receipt pop with crisp contrast */}
                  <View
                    pointerEvents="none"
                    style={[
                      styles.photoVignette,
                      isWeb
                        ? ({
                            backgroundImage:
                              'radial-gradient(ellipse at center, rgba(18,13,10,0) 52%, rgba(12,8,6,0.48) 100%)',
                          } as any)
                        : {
                            backgroundColor: 'rgba(12, 8, 6, 0.14)',
                          },
                    ]}
                  />

                  {/* Corner Brackets */}
                  <View style={[styles.bracket, styles.bTL, { borderColor: colors.accent }]} />
                  <View style={[styles.bracket, styles.bTR, { borderColor: colors.accent }]} />
                  <View style={[styles.bracket, styles.bBL, { borderColor: colors.accent }]} />
                  <View style={[styles.bracket, styles.bBR, { borderColor: colors.accent }]} />
                </Animated.View>
              </Animated.View>
            </>
          )}
        </Pressable>

        {/* Unclipped Layered Glowing Orange Laser Beam (extends above & below receipt card) */}
        {!errorMessage && !reduceMotion && phase !== 'complete' && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.laserBeam,
              {
                top: -BEAM_OVERHANG,
                height: stageHeight + BEAM_OVERHANG * 2,
                opacity: beamOpacityAnim,
                transform: [{ translateX: beamTranslateX }],
              },
            ]}
          >
            {/* Soft directional trailing scan-light wash */}
            {renderTrail('left')}
            {renderTrail('right')}

            {/* Ambient outer bloom halo (native parity) */}
            {!isWeb && (
              <>
                <View style={styles.nativeHaloOuter} />
                <View style={styles.nativeHaloInner} />
              </>
            )}

            {/* High-contrast glowing orange core bar */}
            <View
              style={[
                styles.laserCore,
                isWeb
                  ? ({
                      backgroundImage:
                        'linear-gradient(180deg, rgba(255, 138, 77, 0.85) 0%, #ff7433 6%, #FF5A1F 16%, #FF5A1F 84%, #ff7433 94%, rgba(255, 138, 77, 0.85) 100%)',
                      boxShadow:
                        '0 0 10px 2px rgba(255, 90, 31, 0.85), 0 0 34px 10px rgba(255, 90, 31, 0.38)',
                    } as any)
                  : {
                      backgroundColor: colors.accent,
                      shadowColor: colors.accent,
                      shadowOffset: { width: 0, height: 0 },
                      shadowOpacity: 0.95,
                      shadowRadius: 14,
                      elevation: 12,
                    },
              ]}
            >
              {/* Subtle bright inner filament */}
              <View style={styles.laserFilament} />
            </View>
          </Animated.View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    gap: 16,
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
  statusPill: {
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 13,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  stageFrame: {
    position: 'relative',
    overflow: 'visible',
  },
  stageCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    overflow: 'hidden',
    position: 'relative',
  },
  digitalLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingVertical: 18,
    justifyContent: 'center',
  },
  receiptInner: {
    width: '100%',
    maxHeight: '100%',
    justifyContent: 'center',
    gap: 12,
  },
  digitalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingBottom: 2,
  },
  digitalMerchantName: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: -0.2,
    flex: 1,
    minWidth: 0,
  },
  digitalItemsList: {
    gap: 9,
    paddingVertical: 2,
  },
  digitalItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  digitalItemName: {
    fontSize: 13.5,
    fontWeight: '500',
    flex: 1,
    minWidth: 0,
  },
  digitalItemQty: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12.5,
    fontWeight: '600',
  },
  digitalItemPrice: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  moreItemsPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    marginTop: 2,
  },
  moreItemsText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  digitalFooter: {
    paddingTop: 2,
    gap: 5,
  },
  digitalSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  digitalSubLabel: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  digitalSubVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  digitalTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 4,
  },
  digitalTotalLabel: {
    fontSize: 14.5,
    fontWeight: '800',
  },
  digitalTotalVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  rawClipContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    overflow: 'hidden',
  },
  rawImageInner: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  receiptPhoto: {
    width: '100%',
    height: '100%',
    borderRadius: 8,
  },
  photoVignette: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  emptyViewfinder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bracket: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderWidth: 2.5,
  },
  bTL: { top: 14, left: 14, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 6 },
  bTR: { top: 14, right: 14, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 6 },
  bBL: { bottom: 14, left: 14, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 6 },
  bBR: { bottom: 14, right: 14, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 6 },
  laserBeam: {
    position: 'absolute',
    left: -2,
    width: 4,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  laserTrailBase: {
    position: 'absolute',
    top: BEAM_OVERHANG + 8,
    bottom: BEAM_OVERHANG + 8,
    width: TRAIL_WIDTH,
  },
  laserTrailLeft: {
    right: 2,
  },
  laserTrailRight: {
    left: 2,
  },
  nativeHaloOuter: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    width: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 90, 31, 0.14)',
  },
  nativeHaloInner: {
    position: 'absolute',
    top: 2,
    bottom: 2,
    width: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 110, 50, 0.32)',
  },
  laserCore: {
    width: 4,
    height: '100%',
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laserFilament: {
    width: 1.5,
    height: '92%',
    borderRadius: 1,
    backgroundColor: 'rgba(255, 232, 214, 0.72)',
  },
  errorCardBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
    gap: 10,
  },
  errorIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  errorDesc: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  errorPrimaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  errorPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  errorSecondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  errorSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
