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

export interface ParsedOcrLinePreview {
  id: string;
  name: string;
  quantity: number;
  totalPrice: number;
  isCoperto?: boolean;
}

export interface ParsedOcrBillSummary {
  restaurantName?: string;
  currency?: string;
  total: number;
  copertoTotal?: number;
  items: ParsedOcrLinePreview[];
}

export type OcrVisualPhase = 'scan' | 'items' | 'split' | 'complete' | 'error';

interface ReceiptOcrSplitVisualizerProps {
  receiptImageUri?: string | null;
  parsedBill?: ParsedOcrBillSummary | null;
  isComplete?: boolean;
  errorMessage?: string | null;
  onRevealComplete?: () => void;
  onSkipHold?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  stageWidth?: number;
  stageHeight?: number;
}

const MAX_PREVIEW_ITEMS = 6;
const MIN_SCAN_FLOOR_MS = 480;
const REVEAL_SWEEP_MS = 920;
const COMPLETION_HOLD_MS = 600;

function formatCurrencyAmount(amount: number, currency = 'EUR'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const code = (currency || 'EUR').toUpperCase();
  const symbol =
    code === 'EUR' ? '€' : code === 'USD' ? '$' : code === 'GBP' ? '£' : code === 'TRY' ? '₺' : `${code} `;
  return `${symbol}${safe.toFixed(2)}`;
}

/**
 * Reusable Live OCR Split Visualizer (Web + iOS + Android).
 * - Phase 1 (Scan/Items): Displays the user's real receipt photo with a continuous GPU-accelerated
 *   vertical accent beam sweeping across it while OCR runs (400ms–12s+).
 * - Phase 2 (Split Reveal): Once real parsed data resolves, performs one decisive eased sweep
 *   that wipes away the raw receipt photo and unveils the actual digitized bill underneath.
 * - Phase 3 (Complete): Brief satisfaction hold (~600ms) with tap-to-skip straight into verification.
 */
export const ReceiptOcrSplitVisualizer: React.FC<ReceiptOcrSplitVisualizerProps> = ({
  receiptImageUri,
  parsedBill,
  isComplete = false,
  errorMessage = null,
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

  const [reduceMotion, setReduceMotion] = useState(false);
  const [phase, setPhase] = useState<OcrVisualPhase>('scan');
  const mountTimeRef = useRef<number>(Date.now());
  const hasTriggeredRevealRef = useRef<boolean>(false);
  const beamProgressRef = useRef<number>(0);

  // Split position: 0 = full raw photo visible (beam at left), 1 = full digital bill unveiled (beam at right)
  const splitAnim = useRef(new Animated.Value(0)).current;
  const beamGlowAnim = useRef(new Animated.Value(0.85)).current;
  const calmFadeAnim = useRef(new Animated.Value(1)).current;
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRevealCompleteRef = useRef(onRevealComplete);
  onRevealCompleteRef.current = onRevealComplete;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => setReduceMotion(Boolean(enabled)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const id = splitAnim.addListener(({ value }) => {
      beamProgressRef.current = value;
    });
    return () => {
      splitAnim.removeListener(id);
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
      if (floorTimerRef.current) clearTimeout(floorTimerRef.current);
      splitAnim.stopAnimation();
      beamGlowAnim.stopAnimation();
      calmFadeAnim.stopAnimation();
    };
  }, [splitAnim, beamGlowAnim, calmFadeAnim]);

  // Phase 1: continuous scanning loop while OCR is in-flight
  useEffect(() => {
    if (errorMessage) {
      splitAnim.stopAnimation();
      beamGlowAnim.stopAnimation();
      setPhase('error');
      return;
    }

    if (isComplete || hasTriggeredRevealRef.current) {
      return;
    }

    mountTimeRef.current = Date.now();
    hasTriggeredRevealRef.current = false;
    setPhase('scan');
    calmFadeAnim.setValue(1);

    itemsTimerRef.current = setTimeout(() => {
      setPhase((prev) => (prev === 'scan' ? 'items' : prev));
    }, 680);

    if (reduceMotion) {
      const pulse = Animated.loop(
        Animated.sequence([
          Animated.timing(beamGlowAnim, {
            toValue: 0.45,
            duration: 900,
            useNativeDriver: Platform.OS !== 'web',
          }),
          Animated.timing(beamGlowAnim, {
            toValue: 1,
            duration: 900,
            useNativeDriver: Platform.OS !== 'web',
          }),
        ])
      );
      pulse.start();
      return () => {
        pulse.stop();
        if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
      };
    }

    // Smooth continuous back-and-forth laser sweep keeping the stage alive for 1s–15s+
    const sweepLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(splitAnim, {
          toValue: 0.72,
          duration: 1350,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(splitAnim, {
          toValue: 0.14,
          duration: 1250,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    const glowLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(beamGlowAnim, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(beamGlowAnim, {
          toValue: 0.65,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    sweepLoop.start();
    glowLoop.start();

    return () => {
      sweepLoop.stop();
      glowLoop.stop();
      if (itemsTimerRef.current) clearTimeout(itemsTimerRef.current);
    };
  }, [errorMessage, isComplete, reduceMotion, splitAnim, beamGlowAnim, calmFadeAnim]);

  // Phase 2 & 3: decisive split-reveal sweep on real OCR completion
  useEffect(() => {
    if (!isComplete || errorMessage || hasTriggeredRevealRef.current) {
      return;
    }

    const elapsed = Date.now() - mountTimeRef.current;
    const waitMs = Math.max(0, MIN_SCAN_FLOOR_MS - elapsed);

    floorTimerRef.current = setTimeout(() => {
      hasTriggeredRevealRef.current = true;
      setPhase('split');
      splitAnim.stopAnimation();
      beamGlowAnim.stopAnimation();

      if (reduceMotion) {
        Animated.timing(calmFadeAnim, {
          toValue: 0,
          duration: 360,
          easing: Easing.out(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }).start(() => {
          setPhase('complete');
          holdTimerRef.current = setTimeout(() => {
            onRevealCompleteRef.current?.();
          }, COMPLETION_HOLD_MS);
        });
        return;
      }

      Animated.timing(splitAnim, {
        toValue: 1,
        duration: REVEAL_SWEEP_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (!finished) return;
        setPhase('complete');
        holdTimerRef.current = setTimeout(() => {
          onRevealCompleteRef.current?.();
        }, COMPLETION_HOLD_MS);
      });
    }, waitMs);

    return () => {
      if (floorTimerRef.current) clearTimeout(floorTimerRef.current);
    };
  }, [isComplete, errorMessage, reduceMotion, splitAnim, beamGlowAnim, calmFadeAnim]);

  // Derived GPU-only clip-wipe transforms (zero width/left layout thrashing!)
  const beamTranslateX = splitAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, stageWidth],
    extrapolate: 'clamp',
  });

  // Inverse translate hides the left side of the raw receipt while keeping the image stationary
  const inverseTranslateX = splitAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -stageWidth],
    extrapolate: 'clamp',
  });

  const nonCopertoItems = useMemo(
    () => (parsedBill?.items || []).filter((it) => !it.isCoperto),
    [parsedBill?.items]
  );
  const visibleItems = useMemo(
    () => nonCopertoItems.slice(0, MAX_PREVIEW_ITEMS),
    [nonCopertoItems]
  );
  const hiddenItemCount = Math.max(0, nonCopertoItems.length - MAX_PREVIEW_ITEMS);
  const currency = parsedBill?.currency || 'EUR';
  const totalItemsCount = parsedBill?.items?.length || 0;

  const viewfinderBg = isDark ? '#120E0C' : '#1E1A18';
  const cardBorder = errorMessage ? colors.crimson : colors.border;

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
    if (phase === 'error') return false;
    if (phase === 'complete') return false;
    return phase === k;
  };

  const statusText =
    phase === 'error'
      ? t('aiErrorTitle')
      : phase === 'complete'
      ? t('ocrStatusReady')
      : phase === 'split' || phase === 'items'
      ? t('ocrStatusExtracting')
      : t('ocrStatusScanning');

  return (
    <View style={[styles.wrapper, { width: stageWidth }]}>
      {/* Compact Stage Pills + Live Summary Pill */}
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

        <View
          style={[
            styles.summaryPill,
            {
              backgroundColor: colors.surface,
              borderColor: parsedBill && !errorMessage ? colors.accent : colors.border,
            },
          ]}
        >
          {parsedBill && !errorMessage ? (
            <>
              <Text style={[styles.summaryTotal, { color: colors.textPrimary }]}>
                {formatCurrencyAmount(parsedBill.total, currency)}
              </Text>
              <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />
              <Text style={[styles.summaryMeta, { color: colors.accent }]}>
                {totalItemsCount}{' '}
                {totalItemsCount === 1 ? t('itemSingular') : t('itemsPlural')}
              </Text>
            </>
          ) : (
            <Text numberOfLines={1} style={[styles.summaryStatus, { color: colors.textSecondary }]}>
              {statusText}
            </Text>
          )}
        </View>
      </View>

      {/* Main Split-Reveal Stage Card */}
      <Pressable
        disabled={phase !== 'complete' || !onSkipHold}
        onPress={onSkipHold}
        style={[
          styles.stageCard,
          {
            width: stageWidth,
            height: stageHeight,
            backgroundColor: colors.surface,
            borderColor: cardBorder,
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
            {/* UNDERLAY: Real Digitized Bill Card */}
            <View style={[styles.digitalLayer, { backgroundColor: colors.surface }]}>
              <View style={[styles.digitalHeader, { borderBottomColor: colors.borderSubtle }]}>
                <View style={styles.digitalMerchantRow}>
                  <QuotaLogo variant="badge" size={22} />
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.digitalMerchantName, { color: colors.textPrimary }]}
                  >
                    {parsedBill?.restaurantName?.trim() || t('ocrReceiptFallbackMerchant')}
                  </Text>
                </View>
                <Text style={[styles.digitalTag, { color: colors.accent }]}>
                  {t('ocrStageSplit')}
                </Text>
              </View>

              <View style={styles.digitalItemsList}>
                {visibleItems.length > 0 ? (
                  visibleItems.map((item) => (
                    <View key={item.id} style={styles.digitalItemRow}>
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="tail"
                        style={[styles.digitalItemName, { color: colors.textPrimary }]}
                      >
                        {item.quantity > 1 ? `${item.quantity}× ` : ''}
                        {item.name}
                      </Text>
                      <Text style={[styles.digitalItemPrice, { color: colors.textPrimary }]}>
                        {formatCurrencyAmount(item.totalPrice, currency)}
                      </Text>
                    </View>
                  ))
                ) : (
                  // Subtle skeleton rows while real OCR payload is still in-flight
                  [0, 1, 2, 3].map((idx) => (
                    <View key={idx} style={styles.digitalItemRow}>
                      <View
                        style={[
                          styles.skeletonBar,
                          {
                            width: idx % 2 === 0 ? '62%' : '48%',
                            backgroundColor: colors.surfaceElevated,
                          },
                        ]}
                      />
                      <View
                        style={[
                          styles.skeletonBar,
                          { width: 46, backgroundColor: colors.surfaceElevated },
                        ]}
                      />
                    </View>
                  ))
                )}

                {hiddenItemCount > 0 && (
                  <View
                    style={[
                      styles.moreItemsPill,
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <Text style={[styles.moreItemsText, { color: colors.textSecondary }]}>
                      {t('ocrMoreItems', { count: hiddenItemCount })}
                    </Text>
                  </View>
                )}
              </View>

              <View style={[styles.digitalFooter, { borderTopColor: colors.border }]}>
                {parsedBill?.copertoTotal && parsedBill.copertoTotal > 0 ? (
                  <View style={styles.digitalSubRow}>
                    <Text style={[styles.digitalSubLabel, { color: colors.textSecondary }]}>
                      {t('copertoRow')}
                    </Text>
                    <Text style={[styles.digitalSubVal, { color: colors.textSecondary }]}>
                      {formatCurrencyAmount(parsedBill.copertoTotal, currency)}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.digitalTotalRow}>
                  <Text style={[styles.digitalTotalLabel, { color: colors.textPrimary }]}>
                    {t('totalLabel')}
                  </Text>
                  <Text style={[styles.digitalTotalVal, { color: colors.accent }]}>
                    {parsedBill
                      ? formatCurrencyAmount(parsedBill.total, currency)
                      : '—'}
                  </Text>
                </View>
              </View>
            </View>

            {/* OVERLAY: Raw Receipt Photo Viewfinder (GPU-clipped from left -> right) */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.rawClipContainer,
                {
                  width: stageWidth,
                  height: stageHeight,
                  opacity: reduceMotion ? calmFadeAnim : 1,
                  transform: reduceMotion ? [] : [{ translateX: beamTranslateX }],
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
                    transform: reduceMotion ? [] : [{ translateX: inverseTranslateX }],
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

                {/* Corner Brackets */}
                <View style={[styles.bracket, styles.bTL, { borderColor: colors.accent }]} />
                <View style={[styles.bracket, styles.bTR, { borderColor: colors.accent }]} />
                <View style={[styles.bracket, styles.bBL, { borderColor: colors.accent }]} />
                <View style={[styles.bracket, styles.bBR, { borderColor: colors.accent }]} />
              </Animated.View>
            </Animated.View>

            {/* Glowing Vertical Split Beam */}
            {!reduceMotion && phase !== 'complete' && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.laserBeam,
                  {
                    height: stageHeight,
                    opacity: beamGlowAnim,
                    transform: [{ translateX: beamTranslateX }],
                  },
                ]}
              >
                <View
                  style={[
                    styles.laserGlowTrail,
                    { backgroundColor: colors.accentLight },
                  ]}
                />
                <View
                  style={[
                    styles.laserCore,
                    { backgroundColor: colors.accent },
                    Platform.OS === 'web'
                      ? ({ boxShadow: `0 0 18px 3px ${colors.accent}` } as any)
                      : {
                          shadowColor: colors.accent,
                          shadowOffset: { width: 0, height: 0 },
                          shadowOpacity: 0.95,
                          shadowRadius: 12,
                          elevation: 10,
                        },
                  ]}
                />
              </Animated.View>
            )}
          </>
        )}
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    gap: 12,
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
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  summaryTotal: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  summaryDivider: {
    width: 1,
    height: 14,
  },
  summaryMeta: {
    fontSize: 12,
    fontWeight: '700',
  },
  summaryStatus: {
    fontSize: 12.5,
    fontWeight: '600',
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
    padding: SPACING.lg,
    justifyContent: 'space-between',
  },
  digitalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  digitalMerchantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  digitalMerchantName: {
    fontSize: 15,
    fontWeight: '800',
    flexShrink: 1,
  },
  digitalTag: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  digitalItemsList: {
    flex: 1,
    paddingVertical: 12,
    gap: 10,
    justifyContent: 'flex-start',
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
  digitalItemPrice: {
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  skeletonBar: {
    height: 12,
    borderRadius: 6,
  },
  moreItemsPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    marginTop: 2,
  },
  moreItemsText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  digitalFooter: {
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 4,
  },
  digitalSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  digitalSubLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  digitalSubVal: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  digitalTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  digitalTotalLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  digitalTotalVal: {
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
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
    top: 0,
    left: -2,
    width: 4,
    alignItems: 'center',
    zIndex: 8,
  },
  laserGlowTrail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 2,
    width: 34,
  },
  laserCore: {
    width: 4,
    height: '100%',
    borderRadius: 2,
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
