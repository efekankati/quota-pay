import React, { useEffect } from 'react';
import {
  Modal,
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
import { useAlertStore, AlertButton } from '../../store/useAlertStore';
import { useThemeStore } from '../../store/useThemeStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

export const CustomAlertModal: React.FC = () => {
  const { isVisible, options, hideAlert } = useAlertStore();
  const { colors, shadows, mode } = useThemeStore();
  const { lightImpact } = useHaptics();
  const { width } = useWindowDimensions();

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

  if (!isVisible || !options) return null;

  const handleButtonPress = (btn: AlertButton) => {
    lightImpact();
    hideAlert();
    if (btn.onPress) {
      setTimeout(() => {
        btn.onPress?.();
      }, 100);
    }
  };

  const renderIcon = () => {
    const titleStr = typeof options?.title === 'string' ? options.title : '';
    const iconType =
      options?.icon ||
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
      iconColor = colors.crimson;
      bgColor = colors.crimsonLight;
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

  const buttons = options?.buttons && options.buttons.length > 0 ? options.buttons : [{ text: 'OK' }];

  return (
    <Modal
      visible={isVisible}
      transparent
      animationType="fade"
      onRequestClose={hideAlert}
    >
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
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
        <View
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'alert-modal-title' } as any)
            : {})}
          style={[
            styles.alertCard,
            {
              width: Math.min(width * 0.88, 380),
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          {/* Animated Icon Circle */}
          <View style={styles.iconContainer} accessibilityElementsHidden={true}>{renderIcon()}</View>

          {/* Title & Message */}
          <Text
            nativeID="alert-modal-title"
            testID="alert-modal-title"
            accessibilityRole="header"
            style={[styles.title, { color: colors.textPrimary }]}
          >
            {options?.title || ''}
          </Text>

          {options?.message ? (
            <Text testID="alert-modal-message" style={[styles.message, { color: colors.textSecondary }]}>
              {options.message}
            </Text>
          ) : null}

          {/* Buttons */}
          <View style={[styles.buttonContainer, buttons.length > 1 && styles.buttonRow]}>
            {buttons.map((btn, index) => {
              const isCancel = btn.style === 'cancel';
              const isDestructive = btn.style === 'destructive';
              const isPrimary = !isCancel && !isDestructive && (index === buttons.length - 1 || buttons.length === 1);
              const primaryTextColor = '#FFFFFF';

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
                    buttons.length > 1 && { flex: 1 },
                    isDestructive
                      ? [styles.destructiveBtn, { backgroundColor: colors.crimson, borderColor: colors.crimson }]
                      : isPrimary
                      ? [styles.primaryBtn, shadows.glowAccent, { backgroundColor: colors.accent }]
                      : [styles.secondaryBtn, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }],
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[
                      styles.buttonText,
                      isDestructive
                        ? { color: '#FFFFFF', fontWeight: '800' }
                        : isPrimary
                        ? { color: primaryTextColor, fontWeight: '800' }
                        : { color: colors.textPrimary, fontWeight: '600' },
                    ]}
                  >
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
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
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
});
