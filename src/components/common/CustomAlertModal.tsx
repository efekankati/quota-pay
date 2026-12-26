import { useLanguageStore } from '../../store/useLanguageStore';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  ScrollView,
  Platform,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Info,
  Link,
  Trash2,
  Zap,
} from 'lucide-react-native';
import { useAlertStore, AlertButton, AlertOptions } from '../../store/useAlertStore';
import { useThemeStore } from '../../store/useThemeStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

export const CustomAlertModal: React.FC = () => {
  const { t } = useLanguageStore();
  const { isVisible, options, hideAlert } = useAlertStore();
  const { colors, shadows, mode, isChristmasActive } = useThemeStore();
  const { lightImpact } = useHaptics();
  const { width } = useWindowDimensions();

  const [isRendered, setIsRendered] = useState(isVisible && Boolean(options));
  const [cachedOptions, setCachedOptions] = useState<AlertOptions | null>(options);
  const isRenderedRef = useRef(isVisible && Boolean(options));
  const anim = useRef(new Animated.Value(0)).current;
  const pendingActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (isVisible && options) {
      pendingActionRef.current = null;
      setCachedOptions(options);
      isRenderedRef.current = true;
      setIsRendered(true);
      anim.stopAnimation();
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        friction: 8,
        tension: 90,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    } else if (isRenderedRef.current) {
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: 150,
        easing: Easing.bezier(0.32, 0, 0.67, 0),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          isRenderedRef.current = false;
          setIsRendered(false);
          setCachedOptions(null);
          const action = pendingActionRef.current;
          pendingActionRef.current = null;
          if (action) {
            action();
          }
        }
      });
    }
  }, [isVisible, options, anim]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        hideAlert();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVisible, hideAlert]);

  const activeOptions = isVisible && options ? options : cachedOptions;
  if (!isRendered || !activeOptions) return null;

  const destructiveColor = isChristmasActive ? colors.accent : colors.danger;
  const destructiveBg = isChristmasActive ? colors.accentLight : colors.dangerLight;
  const useSolidDestructiveBtn = isChristmasActive || mode === 'light';

  const handleButtonPress = (btn: AlertButton) => {
    lightImpact();
    pendingActionRef.current = btn.onPress || null;
    hideAlert();
  };

  const renderIcon = () => {
    const titleStr = typeof activeOptions?.title === 'string' ? activeOptions.title : '';
    const iconType =
      activeOptions?.icon ||
      (titleStr.includes('✅') || titleStr.includes('🎉')
        ? 'success'
        : titleStr.includes('⚡')
        ? 'zap'
        : 'info');

    let IconComp = Info;
    let iconColor = colors.accent;
    let bgColor = colors.accentLight;

    if (iconType === 'success') {
      IconComp = CheckCircle2;
      iconColor = colors.accent;
      bgColor = colors.accentLight;
    } else if (iconType === 'warning') {
      IconComp = AlertCircle;
      iconColor = colors.amber;
      bgColor = colors.amberLight;
    } else if (iconType === 'danger') {
      IconComp = Trash2;
      iconColor = destructiveColor;
      bgColor = destructiveBg;
    } else if (iconType === 'zap') {
      IconComp = Zap;
      iconColor = colors.accent;
      bgColor = colors.accentLight;
    } else if (iconType === 'receipt') {
      IconComp = FileText;
      iconColor = colors.accent;
      bgColor = colors.accentLight;
    } else if (iconType === 'link') {
      IconComp = Link;
      iconColor = colors.blue;
      bgColor = colors.blueLight;
    }

    return (
      <View style={[styles.iconCircle, { backgroundColor: bgColor, borderColor: iconColor }]}>
        <IconComp size={28} color={iconColor} strokeWidth={2.5} />
      </View>
    );
  };

  const buttons =
    activeOptions?.buttons && activeOptions.buttons.length > 0
      ? activeOptions.buttons
      : [{ text: t('acknowledge') }];

  const inlineActions = buttons.length === 2 && width >= 400 && buttons.every(btn => btn.text.length <= 14);

  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const cardOpacity = anim.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0, 0.75, 1],
    extrapolate: 'clamp',
  });

  const cardScale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.92, 1],
    extrapolate: 'clamp',
  });

  const cardTranslateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [10, 0],
    extrapolate: 'clamp',
  });

  return (
    <Modal
      visible={isRendered}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={hideAlert}
    >
      <Animated.View
        style={[
          styles.backdrop,
          { backgroundColor: colors.overlay, opacity: backdropOpacity },
          Platform.OS === 'web' && ({
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
            willChange: 'opacity',
          } as any),
        ]}
      >
        {/* Full-screen backdrop touch dismiss */}
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={() => {
            if (buttons.length === 1 && buttons[0]?.onPress) {
              handleButtonPress(buttons[0]);
            } else {
              hideAlert();
            }
          }}
        />

        {/* Modal Card Content */}
        <Animated.View
          needsOffscreenAlphaCompositing={Platform.OS === 'android'}
          shouldRasterizeIOS={Platform.OS === 'ios'}
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'alert-modal-title' } as any)
            : {})}
          style={[
            styles.alertCard,
            shadows.modal,
            {
              width: Math.min(width * 0.88, 380),
              backgroundColor: colors.surface,
              borderColor: colors.border,
              opacity: cardOpacity,
              transform: [{ translateY: cardTranslateY }, { scale: cardScale }],
            },
            Platform.OS === 'web'
              ? ({ willChange: 'transform, opacity' } as any)
              : undefined,
          ]}
        >
          <ScrollView style={{ width: '100%', flexGrow: 0 }} contentContainerStyle={{ alignItems: 'center' }}>
            {/* Icon Circle */}
            <View style={styles.iconContainer} accessibilityElementsHidden={true}>
              {renderIcon()}
            </View>

            {/* Title & Message */}
            <Text
              nativeID="alert-modal-title"
              testID="alert-modal-title"
              accessibilityRole="header"
              style={[styles.title, { color: colors.textPrimary }]}
            >
              {activeOptions?.title || ''}
            </Text>

            {activeOptions?.message ? (
              <Text testID="alert-modal-message" style={[styles.message, { color: colors.textSecondary }]}>
                {activeOptions.message}
              </Text>
            ) : null}

            {/* Buttons */}
            <View style={[styles.buttonContainer, inlineActions && styles.buttonRow]}>
              {buttons.map((btn, index) => {
                const isCancel = btn.style === 'cancel';
                const isDestructive = btn.style === 'destructive';
                const isPrimary = !isCancel && !isDestructive && (index === buttons.length - 1 || buttons.length === 1);

                return (
                  <TouchableOpacity
                    key={`${btn.text}_${index}`}
                    testID={`alert-modal-btn-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={btn.text}
                    activeOpacity={0.8}
                    onPress={() => handleButtonPress(btn)}
                    style={[
                      styles.button,
                      inlineActions && { flex: 1 },
                      isDestructive
                        ? [
                            styles.destructiveBtn,
                            useSolidDestructiveBtn
                              ? {
                                  backgroundColor: destructiveColor,
                                  borderColor: destructiveColor,
                                  ...(isChristmasActive ? shadows.glowAccent : {}),
                                }
                              : {
                                  backgroundColor: destructiveBg,
                                  borderColor: destructiveColor,
                                },
                          ]
                        : isPrimary
                        ? [styles.primaryBtn, shadows.glowAccent, { backgroundColor: colors.accent }]
                        : [styles.secondaryBtn, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }],
                    ]}
                  >
                    <Text
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[
                        styles.buttonText,
                        isDestructive
                          ? {
                              color: useSolidDestructiveBtn ? colors.onAccent : destructiveColor,
                              fontWeight: '800',
                            }
                          : isPrimary
                          ? { color: colors.onAccent, fontWeight: '800' }
                          : { color: colors.textPrimary, fontWeight: '600' },
                      ]}
                    >
                      {btn.text}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
  },
  alertCard: {
    maxHeight: '90%',
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    padding: SPACING.xl,
    alignItems: 'center',
    ...SHADOWS.modal,
  },
  iconContainer: {
    marginBottom: SPACING.md,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  title: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: SPACING.xs + 2,
    letterSpacing: -0.3,
  },
  message: {
    ...TYPOGRAPHY.bodyMedium,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: SPACING.xl,
  },
  buttonContainer: {
    width: '100%',
    gap: SPACING.sm,
  },
  buttonRow: {
    flexDirection: 'row',
  },
  button: {
    minHeight: 46,
    paddingVertical: 10,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  primaryBtn: {},
  secondaryBtn: {
    borderWidth: 1,
  },
  destructiveBtn: {
    borderWidth: 1,
  },
  buttonText: {
    fontSize: 14,
    flexShrink: 1,
    textAlign: 'center',
  },
});
