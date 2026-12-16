import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface ActionTooltipProps {
  label: string;
  children: React.ReactNode;
  placement?: 'top' | 'bottom';
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
}

/**
 * Cross-platform lightweight tooltip wrapper:
 * - Web: shows on hover (~200ms delay) and keyboard focus, clamped to viewport edges.
 * - Mobile (iOS/Android): shows on press-and-hold (~450ms) and auto-dismisses after ~1.8s
 *   without intercepting child tap handlers.
 */
export const ActionTooltip: React.FC<ActionTooltipProps> = ({
  label,
  children,
  placement = 'top',
  style,
  disabled = false,
}) => {
  const { colors } = useThemeStore();
  const [visible, setVisible] = useState(false);
  const [webPos, setWebPos] = useState<{
    left: number;
    top: number;
    resolvedPlacement: 'top' | 'bottom';
  } | null>(null);

  const wrapperRef = useRef<View>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  useEffect(() => clearTimers, []);

  const computeWebPosition = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const node = wrapperRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.getBoundingClientRect !== 'function') return;

    const rect = node.getBoundingClientRect();
    const estimatedWidth = Math.min(240, Math.max(72, label.length * 7.2 + 24));
    const margin = 10;
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      margin + estimatedWidth / 2,
      Math.min(window.innerWidth - margin - estimatedWidth / 2, centerX)
    );

    const preferTop = placement === 'top';
    const hasSpaceTop = rect.top > 48;
    const hasSpaceBottom = window.innerHeight - rect.bottom > 48;
    const resolvedPlacement: 'top' | 'bottom' =
      preferTop && !hasSpaceTop && hasSpaceBottom
        ? 'bottom'
        : !preferTop && !hasSpaceBottom && hasSpaceTop
          ? 'top'
          : placement;

    const top =
      resolvedPlacement === 'top' ? rect.top - 8 : rect.bottom + 8;

    setWebPos({ left: clampedLeft, top, resolvedPlacement });
  };

  const handleWebShow = (delayMs: number) => {
    if (disabled || !label) return;
    clearTimers();
    showTimerRef.current = setTimeout(() => {
      computeWebPosition();
      setVisible(true);
    }, delayMs);
  };

  const handleHide = () => {
    clearTimers();
    setVisible(false);
  };

  const handleNativeTouchStart = () => {
    if (disabled || !label) return;
    clearTimers();
    showTimerRef.current = setTimeout(() => {
      setVisible(true);
      hideTimerRef.current = setTimeout(() => {
        setVisible(false);
      }, 1800);
    }, 450);
  };

  const handleNativeTouchEnd = () => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (visible) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setVisible(false), 900);
    }
  };

  const webHandlers =
    Platform.OS === 'web'
      ? ({
          onMouseEnter: () => handleWebShow(200),
          onMouseLeave: handleHide,
          onFocus: () => handleWebShow(80),
          onBlur: handleHide,
        } as any)
      : {
          onTouchStart: handleNativeTouchStart,
          onTouchEnd: handleNativeTouchEnd,
          onTouchCancel: handleHide,
          onTouchMove: handleHide,
        };

  const tooltipNode =
    visible && label ? (
      <View
        pointerEvents="none"
        style={[
          styles.tooltipBase,
          SHADOWS.floating,
          {
            backgroundColor: colors.surfaceElevated,
            borderColor: colors.border,
          },
          Platform.OS === 'web' && webPos
            ? ({
                position: 'fixed',
                left: webPos.left,
                top: webPos.top,
                zIndex: 99999,
                transform:
                  webPos.resolvedPlacement === 'top'
                    ? 'translate(-50%, -100%)'
                    : 'translate(-50%, 0%)',
              } as any)
            : placement === 'top'
              ? styles.nativeTop
              : styles.nativeBottom,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.tooltipText, { color: colors.textPrimary }]}
        >
          {label}
        </Text>
      </View>
    ) : null;

  let renderedTooltip: React.ReactNode = tooltipNode;
  if (Platform.OS === 'web' && tooltipNode && typeof document !== 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const ReactDOM = require('react-dom');
      if (typeof ReactDOM?.createPortal === 'function') {
        renderedTooltip = ReactDOM.createPortal(tooltipNode, document.body);
      }
    } catch {
      renderedTooltip = tooltipNode;
    }
  }

  return (
    <View ref={wrapperRef} style={[styles.wrapper, style]} {...webHandlers}>
      {children}
      {renderedTooltip}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
  },
  tooltipBase: {
    position: 'absolute',
    zIndex: 9999,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    maxWidth: 240,
  },
  nativeTop: {
    bottom: '100%',
    marginBottom: 6,
    alignSelf: 'center',
  },
  nativeBottom: {
    top: '100%',
    marginTop: 6,
    alignSelf: 'center',
  },
  tooltipText: {
    fontFamily: FONT_FAMILIES.sansMedium,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
});
