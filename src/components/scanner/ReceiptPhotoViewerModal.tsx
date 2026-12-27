import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { FileText, Minus, Plus, RotateCcw, X } from 'lucide-react-native';
import { FloatingBottomModal } from '../common/FloatingBottomModal';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { FONT_FAMILIES, RADIUS, SPACING } from '../../config/theme';
import { useReceiptBlobUrl } from '../../utils/imageMemoryManager';

interface ReceiptPhotoViewerModalProps {
  visible: boolean;
  onClose: () => void;
  imageUrl?: string | null;
  aspectRatio?: number;
  title?: string;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_STEP = 0.5;
const DOUBLE_TAP_DELAY_MS = 280;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getTouchDistance(touches: ReadonlyArray<{ pageX: number; pageY: number }>): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

export const ReceiptPhotoViewerModal: React.FC<ReceiptPhotoViewerModalProps> = ({
  visible,
  onClose,
  imageUrl,
  aspectRatio,
  title,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { height: windowHeight } = useWindowDimensions();
  const resolvedUrl = useReceiptBlobUrl(imageUrl || undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const translateXAnim = useRef(new Animated.Value(0)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;

  const scaleRef = useRef(1);
  const translateXRef = useRef(0);
  const translateYRef = useRef(0);
  const frameSizeRef = useRef({ width: 320, height: 380 });

  // Gesture tracking refs
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const panStartXRef = useRef(0);
  const panStartYRef = useRef(0);
  const lastTapRef = useRef(0);
  const isPinchingRef = useRef(false);

  const clampPan = useCallback((x: number, y: number, scale: number) => {
    const maxX = Math.max(0, (frameSizeRef.current.width * (scale - 1)) / 2);
    const maxY = Math.max(0, (frameSizeRef.current.height * (scale - 1)) / 2);
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY),
    };
  }, []);

  const setTransformImmediate = useCallback(
    (nextScale: number, nextX: number, nextY: number) => {
      const s = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      const { x, y } = clampPan(nextX, nextY, s);
      scaleRef.current = s;
      translateXRef.current = x;
      translateYRef.current = y;
      scaleAnim.setValue(s);
      translateXAnim.setValue(x);
      translateYAnim.setValue(y);
      setZoomPercent(Math.round(s * 100));
    },
    [clampPan, scaleAnim, translateXAnim, translateYAnim]
  );

  const animateTo = useCallback(
    (nextScale: number, nextX = translateXRef.current, nextY = translateYRef.current) => {
      const s = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      const clamped = s <= 1.01 ? { x: 0, y: 0 } : clampPan(nextX, nextY, s);
      const useNative = Platform.OS !== 'web';
      scaleRef.current = s;
      translateXRef.current = clamped.x;
      translateYRef.current = clamped.y;
      setZoomPercent(Math.round(s * 100));

      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: s,
          useNativeDriver: useNative,
          friction: 7,
          tension: 90,
        }),
        Animated.spring(translateXAnim, {
          toValue: clamped.x,
          useNativeDriver: useNative,
          friction: 7,
          tension: 90,
        }),
        Animated.spring(translateYAnim, {
          toValue: clamped.y,
          useNativeDriver: useNative,
          friction: 7,
          tension: 90,
        }),
      ]).start();
    },
    [clampPan, scaleAnim, translateXAnim, translateYAnim]
  );

  const handleReset = useCallback(() => {
    animateTo(1, 0, 0);
  }, [animateTo]);

  const handleZoomIn = useCallback(() => {
    animateTo(scaleRef.current + ZOOM_STEP);
  }, [animateTo]);

  const handleZoomOut = useCallback(() => {
    const next = scaleRef.current - ZOOM_STEP;
    animateTo(next <= 1.05 ? 1 : next);
  }, [animateTo]);

  // A failed request unmounts Image, so its onLoadStart cannot reset the next attempt.
  useEffect(() => {
    if (visible) setHasError(false);
  }, [visible, resolvedUrl]);

  // Reset zoom cleanly when closed or image changes
  useEffect(() => {
    if (!visible) {
      setTransformImmediate(1, 0, 0);
    }
  }, [visible, imageUrl, setTransformImmediate]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        if (gestureState.numberActiveTouches >= 2) return true;
        return scaleRef.current > 1.01 && (Math.abs(gestureState.dx) > 2 || Math.abs(gestureState.dy) > 2);
      },
      onPanResponderGrant: (evt) => {
        const touches = evt.nativeEvent.touches || [];
        if (touches.length >= 2) {
          isPinchingRef.current = true;
          pinchStartDistRef.current = getTouchDistance(touches);
          pinchStartScaleRef.current = scaleRef.current;
          return;
        }
        isPinchingRef.current = false;
        panStartXRef.current = translateXRef.current;
        panStartYRef.current = translateYRef.current;
      },
      onPanResponderMove: (evt, gestureState) => {
        const touches = evt.nativeEvent.touches || [];
        if (touches.length >= 2) {
          const dist = getTouchDistance(touches);
          if (!isPinchingRef.current || !pinchStartDistRef.current) {
            isPinchingRef.current = true;
            pinchStartDistRef.current = dist;
            pinchStartScaleRef.current = scaleRef.current;
            return;
          }
          const ratio = dist / Math.max(pinchStartDistRef.current, 1);
          const nextScale = clamp(pinchStartScaleRef.current * ratio, MIN_SCALE, MAX_SCALE);
          setTransformImmediate(nextScale, translateXRef.current, translateYRef.current);
          return;
        }

        if (isPinchingRef.current) {
          return;
        }

        if (scaleRef.current > 1.01) {
          setTransformImmediate(
            scaleRef.current,
            panStartXRef.current + gestureState.dx,
            panStartYRef.current + gestureState.dy
          );
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (isPinchingRef.current) {
          isPinchingRef.current = false;
          pinchStartDistRef.current = null;
          if (scaleRef.current <= 1.05) {
            animateTo(1, 0, 0);
          }
          return;
        }

        // Detect quick double-tap to toggle zoom
        const isTap = Math.abs(gestureState.dx) < 6 && Math.abs(gestureState.dy) < 6;
        if (isTap) {
          const now = Date.now();
          if (now - lastTapRef.current < DOUBLE_TAP_DELAY_MS) {
            lastTapRef.current = 0;
            if (scaleRef.current > 1.1) {
              animateTo(1, 0, 0);
            } else {
              animateTo(DOUBLE_TAP_SCALE, 0, 0);
            }
          } else {
            lastTapRef.current = now;
          }
        }
      },
      onPanResponderTerminate: () => {
        isPinchingRef.current = false;
        pinchStartDistRef.current = null;
      },
    })
  ).current;

  // Web mouse-wheel zoom handler
  const handleWheel = useCallback(
    (evt: any) => {
      if (Platform.OS !== 'web') return;
      const deltaY = evt?.nativeEvent?.deltaY ?? evt?.deltaY ?? 0;
      if (!deltaY) return;
      evt?.preventDefault?.();
      evt?.stopPropagation?.();
      const factor = deltaY < 0 ? 1.15 : 0.87;
      const next = clamp(scaleRef.current * factor, MIN_SCALE, MAX_SCALE);
      setTransformImmediate(next, next <= 1.01 ? 0 : translateXRef.current, next <= 1.01 ? 0 : translateYRef.current);
    },
    [setTransformImmediate]
  );

  const maxImgHeight = Math.max(260, Math.min(560, Math.round(windowHeight * 0.68)));
  const safeRatio =
    typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 5
      ? aspectRatio
      : undefined;

  const canZoomOut = zoomPercent > 101;
  const canZoomIn = zoomPercent < MAX_SCALE * 100 - 1;

  return (
    <FloatingBottomModal visible={visible} onClose={onClose} maxWidth={520}>
      <View style={styles.headerRow}>
        <View style={styles.titleCluster}>
          <View style={[styles.iconBadge, { backgroundColor: colors.accentLight }]}>
            <FileText size={16} color={colors.accent} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.titleText, { color: colors.textPrimary }]}
          >
            {title || t('billPhotoTitle')}
          </Text>
        </View>
        <TouchableOpacity
          testID="receipt-viewer-close-btn"
          onPress={onClose}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[
            styles.closeBtn,
            { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
          ]}
          accessibilityLabel={t('close')}
        >
          <X size={16} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <View
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 0 && height > 0) {
            frameSizeRef.current = { width, height };
          }
        }}
        {...(Platform.OS === 'web' ? ({ onWheel: handleWheel } as any) : {})}
        style={[
          styles.imageFrame,
          {
            backgroundColor: colors.background,
            borderColor: colors.borderSubtle,
            maxHeight: maxImgHeight,
          },
          Platform.OS === 'web'
            ? ({
                cursor: zoomPercent > 101 ? 'grab' : 'zoom-in',
                userSelect: 'none',
                touchAction: 'none',
              } as any)
            : undefined,
        ]}
      >
        {resolvedUrl && !hasError ? (
          <>
            <Animated.View
              {...panResponder.panHandlers}
              style={[
                styles.zoomSurface,
                {
                  transform: [
                    { translateX: translateXAnim },
                    { translateY: translateYAnim },
                    { scale: scaleAnim },
                  ],
                },
              ]}
            >
              <Image
                source={{ uri: resolvedUrl }}
                style={[
                  styles.receiptImage,
                  safeRatio
                    ? { aspectRatio: safeRatio, maxHeight: maxImgHeight - 8 }
                    : { height: Math.min(440, maxImgHeight - 8) },
                ]}
                resizeMode="contain"
                onLoadStart={() => {
                  setHasError(false);
                  setIsLoading(true);
                }}
                onLoadEnd={() => setIsLoading(false)}
                onError={() => {
                  setIsLoading(false);
                  setHasError(true);
                }}
              />
            </Animated.View>

            {isLoading && (
              <View style={styles.loadingOverlay} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            )}

            {/* Compact Zoom Controls Pill */}
            <View
              style={[
                styles.zoomBar,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <TouchableOpacity
                testID="receipt-viewer-zoom-out-btn"
                onPress={handleZoomOut}
                disabled={!canZoomOut}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.zoomBtn, !canZoomOut && { opacity: 0.38 }]}
                accessibilityRole="button"
                accessibilityLabel={t('zoomLess')}
              >
                <Minus size={14} color={colors.textPrimary} />
              </TouchableOpacity>

              <TouchableOpacity
                testID="receipt-viewer-zoom-reset-btn"
                onPress={handleReset}
                disabled={!canZoomOut}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                style={styles.zoomPercentBtn}
                accessibilityRole="button"
                accessibilityLabel={t('zoomOriginal')}
              >
                <Text style={[styles.zoomPercentText, { color: colors.textPrimary }]}>
                  {zoomPercent}%
                </Text>
                {canZoomOut && <RotateCcw size={11} color={colors.textMuted} />}
              </TouchableOpacity>

              <TouchableOpacity
                testID="receipt-viewer-zoom-in-btn"
                onPress={handleZoomIn}
                disabled={!canZoomIn}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={[styles.zoomBtn, !canZoomIn && { opacity: 0.38 }]}
                accessibilityRole="button"
                accessibilityLabel={t('zoomMore')}
              >
                <Plus size={14} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <View style={styles.fallbackBox}>
            <FileText size={28} color={colors.textMuted} />
            <Text style={[styles.fallbackText, { color: colors.textSecondary }]}>
              {hasError ? t('selectImageFailed') : t('noReceiptImage')}
            </Text>
          </View>
        )}
      </View>
    </FloatingBottomModal>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: SPACING.md,
  },
  titleCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  titleText: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  imageFrame: {
    width: '100%',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  zoomSurface: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptImage: {
    width: '100%',
    borderRadius: RADIUS.md,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomBar: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    opacity: 0.94,
  },
  zoomBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomPercentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    minWidth: 54,
    justifyContent: 'center',
  },
  zoomPercentText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  fallbackBox: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  fallbackText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
