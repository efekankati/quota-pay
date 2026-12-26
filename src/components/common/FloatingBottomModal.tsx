import { useLanguageStore } from '../../store/useLanguageStore';
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  Modal,
  Animated,
  TouchableOpacity,
  Platform,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  useWindowDimensions,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeStore } from '../../store/useThemeStore';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface FloatingBottomModalProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: number;
  /** Enable for forms without their own scroll container. */
  scrollable?: boolean;
}

/**
 * Centered Floating Dialog Modal (matches the Edit Details visual style).
 *
 * Kept under the `FloatingBottomModal` export name for 100% API compatibility
 * with existing callers across the app:
 * - Centered floating dialog card with rounded corners, border, padding, and modal shadow
 * - Dark frosted backdrop with tap-to-dismiss and Escape key support on web
 * - Smooth fade + scale spring entrance (and crisp ease-in exit) on the GPU
 * - Wrapped in KeyboardAvoidingView with live keyboard height padding so the mobile
 *   keyboard never covers inputs or submit buttons
 */
export const FloatingBottomModal: React.FC<FloatingBottomModalProps> = ({
  visible,
  onClose,
  children,
  maxWidth = 420,
  scrollable = false,
}) => {
  const { t } = useLanguageStore();
  const { colors, mode } = useThemeStore();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [isRendered, setIsRendered] = useState(visible);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [overlayHeight, setOverlayHeight] = useState(windowHeight);
  const anim = useRef(new Animated.Value(0)).current;
  const useNative = Platform.OS !== 'web';

  useEffect(() => {
    setOverlayHeight((prev) => (prev > 0 ? Math.min(prev, windowHeight) : windowHeight));
  }, [windowHeight]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        Keyboard.dismiss();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, onClose]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const onKeyboardShow = (e: any) => {
      const kbHeight = e?.endCoordinates?.height || 0;
      if (Platform.OS !== 'web') {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      setKeyboardHeight(kbHeight);
    };

    const onKeyboardHide = () => {
      if (Platform.OS !== 'web') {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      setKeyboardHeight(0);
    };

    const showSub = Keyboard.addListener(showEvent, onKeyboardShow);
    const hideSub = Keyboard.addListener(hideEvent, onKeyboardHide);

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setIsRendered(true);
      anim.stopAnimation();
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        damping: 22,
        stiffness: 260,
        mass: 0.9,
        useNativeDriver: useNative,
      }).start();
    } else if (isRendered) {
      setKeyboardHeight(0);
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: 160,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }).start(({ finished }) => {
        if (finished) {
          setIsRendered(false);
        }
      });
    }
  }, [visible, isRendered, anim, useNative]);

  if (!isRendered) return null;

  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const cardScale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1],
    extrapolate: 'clamp',
  });

  const cardTranslateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [12, 0],
    extrapolate: 'clamp',
  });

  const cardOpacity = anim.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 0.72, 1],
    extrapolate: 'clamp',
  });

  // Account for Android window resize when the software keyboard opens so we never double-shift
  const windowShrink = Math.max(0, windowHeight - overlayHeight);
  const effectiveKeyboardShift =
    Platform.OS === 'ios' ? 0 : Math.max(0, keyboardHeight - windowShrink);
  const verticalPadTop = keyboardHeight > 0 ? (Platform.OS === 'ios' ? 40 : 20) : SPACING.xl;
  const verticalPadBottom =
    keyboardHeight > 0
      ? effectiveKeyboardShift + SPACING.md
      : Platform.OS === 'web'
        ? SPACING.xl
        : Math.max(SPACING.xl, insets.bottom + SPACING.md);
  const availableCardMaxHeight =
    keyboardHeight > 0
      ? Math.max(240, windowHeight - keyboardHeight - (Platform.OS === 'ios' ? 68 : 44))
      : Math.round(windowHeight * 0.88);

  return (
    <Modal
      visible={isRendered}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.overlay,
          {
            paddingTop: verticalPadTop,
            paddingBottom: verticalPadBottom,
          },
        ]}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) setOverlayHeight(h);
        }}
      >
        {/* Animated Dark Frosted Backdrop */}
        <Animated.View
          style={[
            styles.backdrop,
            { opacity: backdropOpacity },
            Platform.OS === 'web'
              ? ({
                  backgroundColor: colors.overlay,
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)',
                  willChange: 'opacity',
                  transform: 'translateZ(0)',
                } as any)
              : undefined,
          ]}
        >
          {Platform.OS !== 'web' && (
            <>
              <BlurView
                intensity={mode === 'dark' ? 75 : 68}
                tint={mode === 'dark' ? 'dark' : 'light'}
                experimentalBlurMethod="dimezisBlurView"
                style={StyleSheet.absoluteFill}
              />
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundColor: colors.overlay,
                    opacity: 0.72,
                  },
                ]}
              />
            </>
          )}
          <TouchableOpacity
            style={styles.backdropTouch}
            activeOpacity={1}
            accessibilityRole="button"
            accessibilityLabel={t('close')}
            onPress={() => {
              Keyboard.dismiss();
              onClose();
            }}
          />
        </Animated.View>

        {/* Centered Floating Dialog Card (Edit Details visual style) */}
        <Animated.View
          needsOffscreenAlphaCompositing={Platform.OS === 'android'}
          shouldRasterizeIOS={Platform.OS === 'ios'}
          {...(Platform.OS === 'web' ? ({ role: 'dialog', 'aria-modal': 'true' } as any) : {})}
          style={[
            styles.floatingCard,
            SHADOWS.modal,
            {
              maxWidth,
              maxHeight: availableCardMaxHeight,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              opacity: cardOpacity,
              transform: [
                { translateY: cardTranslateY },
                { scale: cardScale },
              ],
            },
            Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : undefined,
          ]}
        >
          {scrollable ? (
            <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
              {children}
            </ScrollView>
          ) : children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xl,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  backdropTouch: {
    flex: 1,
  },
  floatingCard: {
    width: '100%',
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    padding: SPACING.xl,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          willChange: 'transform, opacity',
          transform: 'translateZ(0)',
        } as any)
      : {}),
  },
});
