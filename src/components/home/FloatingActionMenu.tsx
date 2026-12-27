import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Animated,
  Platform,
  Easing,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { Plus, Camera, Image as ImageIcon, Utensils } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { RADIUS, SHADOWS } from '../../config/theme';

const FAB_HEIGHT = 44;
const FAB_BOTTOM = 16;
export const HOME_FAB_CLEARANCE = FAB_HEIGHT + FAB_BOTTOM;

interface FloatingActionMenuProps {
  onCameraPress: () => void;
  onGalleryPress: () => void;
  onManualPress: () => void;
}

export const FloatingActionMenu: React.FC<FloatingActionMenuProps> = ({
  onCameraPress,
  onGalleryPress,
  onManualPress,
}) => {
  const { colors, mode } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact, mediumImpact } = useHaptics();
  const { isWideWeb } = useResponsiveLayout();

  const [isOpen, setIsOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isFabHovered, setIsFabHovered] = useState(false);
  const animation = useRef(new Animated.Value(0)).current;

  const openMenu = () => {
    mediumImpact();
    animation.stopAnimation();
    setIsMounted(true);
    setIsOpen(true);
    Animated.spring(animation, {
      toValue: 1,
      friction: 7.5,
      tension: 56,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const closeMenu = (callback?: () => void) => {
    if (isOpen || isMounted) {
      lightImpact();
      animation.stopAnimation();
      setIsOpen(false);
      // Smooth 170ms ease-out retract with zero oscillation or flicker
      Animated.timing(animation, {
        toValue: 0,
        duration: 170,
        easing: Easing.bezier(0.25, 0.1, 0.25, 1),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          setIsMounted(false);
        }
        callback?.();
      });
    } else if (callback) {
      callback();
    }
  };

  const toggleMenu = () => {
    if (isOpen) {
      closeMenu();
    } else {
      openMenu();
    }
  };

  const handleAction = (actionCallback: () => void) => {
    try {
      actionCallback();
    } catch (err) {
      console.error('Error executing floating action:', err);
    }
    closeMenu();
  };

  // Clamped interpolations with GPU-friendly ranges
  const rotation = animation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '45deg'],
    extrapolate: 'clamp',
  });

  const overlayOpacity = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Action items translation: rise smoothly from above the compact pill and retract cleanly
  const cameraTranslateY = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [12, -168],
    extrapolate: 'clamp',
  });
  const galleryTranslateY = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [8, -112],
    extrapolate: 'clamp',
  });
  const manualTranslateY = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [4, -56],
    extrapolate: 'clamp',
  });

  const actionScale = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [0.8, 1],
    extrapolate: 'clamp',
  });

  const actionOpacity = animation.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 0.55, 1],
    extrapolate: 'clamp',
  });

  return (
    <>
      {/* Blurred Backdrop Overlay */}
      {isMounted && (
        <Animated.View
          pointerEvents={isOpen ? 'auto' : 'none'}
          style={[
            styles.backdrop,
            { opacity: overlayOpacity },
            Platform.OS === 'web' && ({
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              willChange: 'opacity',
              transform: 'translateZ(0)',
            } as any),
          ]}
        >
          {Platform.OS !== 'web' && (
            <BlurView
              intensity={mode === 'dark' ? 75 : 68}
              tint={mode === 'dark' ? 'dark' : 'light'}
              experimentalBlurMethod="dimezisBlurView"
              style={StyleSheet.absoluteFill}
            />
          )}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: mode === 'dark' ? colors.overlay : colors.background,
                opacity: Platform.OS === 'web'
                  ? (mode === 'dark' ? 0.82 : 0.72)
                  : (mode === 'dark' ? 0.68 : 0.62),
              },
            ]}
          />
          <TouchableOpacity
            activeOpacity={1}
            onPress={() => closeMenu()}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      )}

      {/* Floating Container (Positioned right above bottom navigation profile button) */}
      <View
        style={[
          styles.container,
          Platform.OS === 'web' &&
            isWideWeb &&
            ({ bottom: 28, right: 28 } as any),
        ]}
        pointerEvents="box-none"
      >
        {/* Floating Action 1: Camera Scanner */}
        {isMounted && (
          <Animated.View
            needsOffscreenAlphaCompositing={Platform.OS === 'android'}
            shouldRasterizeIOS={Platform.OS === 'ios'}
            pointerEvents={isOpen ? 'auto' : 'none'}
            style={[
              styles.actionRow,
              {
                opacity: actionOpacity,
                transform: [
                  { translateY: cameraTranslateY },
                  { scale: actionScale },
                ],
              },
              Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : undefined,
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => handleAction(onCameraPress)}
              style={[
                styles.actionLabelPill,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[styles.actionLabelText, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {t('fabCamera')}
              </Text>
            </TouchableOpacity>

            <View style={styles.actionBtnSlot}>
              <TouchableOpacity
                testID="fab-camera-btn"
                activeOpacity={0.85}
                onPress={() => handleAction(onCameraPress)}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <Camera size={22} color={colors.accent} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        {/* Floating Action 2: Gallery Picker */}
        {isMounted && (
          <Animated.View
            needsOffscreenAlphaCompositing={Platform.OS === 'android'}
            shouldRasterizeIOS={Platform.OS === 'ios'}
            pointerEvents={isOpen ? 'auto' : 'none'}
            style={[
              styles.actionRow,
              {
                opacity: actionOpacity,
                transform: [
                  { translateY: galleryTranslateY },
                  { scale: actionScale },
                ],
              },
              Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : undefined,
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => handleAction(onGalleryPress)}
              style={[
                styles.actionLabelPill,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[styles.actionLabelText, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {t('fabGallery')}
              </Text>
            </TouchableOpacity>

            <View style={styles.actionBtnSlot}>
              <TouchableOpacity
                testID="fab-gallery-btn"
                activeOpacity={0.85}
                onPress={() => handleAction(onGalleryPress)}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <ImageIcon size={22} color={colors.accent} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        {/* Floating Action 3: Manual Bill Creation */}
        {isMounted && (
          <Animated.View
            needsOffscreenAlphaCompositing={Platform.OS === 'android'}
            shouldRasterizeIOS={Platform.OS === 'ios'}
            pointerEvents={isOpen ? 'auto' : 'none'}
            style={[
              styles.actionRow,
              {
                opacity: actionOpacity,
                transform: [
                  { translateY: manualTranslateY },
                  { scale: actionScale },
                ],
              },
              Platform.OS === 'web' ? ({ isolation: 'isolate' } as any) : undefined,
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => handleAction(onManualPress)}
              style={[
                styles.actionLabelPill,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[styles.actionLabelText, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {t('fabManual')}
              </Text>
            </TouchableOpacity>

            <View style={styles.actionBtnSlot}>
              <TouchableOpacity
                testID="fab-manual-btn"
                activeOpacity={0.85}
                onPress={() => handleAction(onManualPress)}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <Utensils size={20} color={colors.accent} strokeWidth={2.4} />
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        {/* Main Compact Pill Trigger Button (+ New Bill) */}
        <Pressable
          testID="fab-trigger"
          onPress={toggleMenu}
          onHoverIn={() => setIsFabHovered(true)}
          onHoverOut={() => setIsFabHovered(false)}
          style={({ pressed }) => [
            styles.fabTrigger,
            isWideWeb && styles.fabTriggerDesktop,
            {
              backgroundColor: colors.accent,
              shadowColor: colors.accent,
              shadowOpacity: mode === 'dark' ? 0.42 : 0.28,
            },
            Platform.OS === 'web'
              ? ({
                  transition:
                    'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, box-shadow 180ms ease',
                  cursor: 'pointer',
                } as any)
              : undefined,
            pressed
              ? { transform: [{ scale: 0.96 }], opacity: 0.92 }
              : isFabHovered && Platform.OS === 'web'
              ? { transform: [{ translateY: -2 }, { scale: 1.02 }] }
              : undefined,
          ]}
          accessibilityRole="button"
          accessibilityLabel={isOpen ? t('close') : t('newBill')}
        >
          <Animated.View style={{ transform: [{ rotate: rotation }] }}>
            <Plus
              size={18}
              color={colors.onAccent || '#FFFFFF'}
              strokeWidth={2.7}
            />
          </Animated.View>
          <Text
            numberOfLines={1}
            style={[
              styles.fabTriggerText,
              { color: colors.onAccent || '#FFFFFF' },
            ]}
          >
            {t('newBill')}
          </Text>
        </Pressable>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 90,
    ...(Platform.OS === 'web' ? ({ position: 'fixed' } as any) : {}),
  },
  container: {
    position: 'absolute',
    bottom: FAB_BOTTOM,
    right: 16,
    width: 280,
    height: 240,
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    zIndex: 95,
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          bottom: 'calc(78px + max(12px, env(safe-area-inset-bottom) * 0.6))',
          right: 16,
          zIndex: 95,
        } as any)
      : {}),
  },
  fabTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: FAB_HEIGHT,
    paddingHorizontal: 15,
    borderRadius: RADIUS.full,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 7,
  },
  fabTriggerDesktop: {
    height: 46,
    paddingHorizontal: 17,
  },
  fabTriggerText: {
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: -0.1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  actionRow: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    minWidth: 220,
    ...(Platform.OS === 'web' ? ({
      willChange: 'transform, opacity',
    } as any) : {}),
  },
  actionBtnSlot: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionLabelPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    ...SHADOWS.card,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  actionLabelText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.2,
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  actionBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    ...SHADOWS.floating,
  },
});
