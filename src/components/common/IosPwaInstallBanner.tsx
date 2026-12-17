import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Share, X } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

const DISMISS_STORAGE_KEY = 'quota_ios_pwa_banner_dismissed';

function isIosSafariBrowser(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS|Chrome/.test(ua);
  if (!isIos || !isSafari) return false;

  const isStandalone =
    Boolean((window.navigator as any).standalone) ||
    Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches);

  return !isStandalone;
}

export const IosPwaInstallBanner: React.FC = () => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isIosSafariBrowser()) return;
    try {
      const dismissed = window.localStorage?.getItem(DISMISS_STORAGE_KEY);
      if (dismissed === '1') return;
    } catch {
      // ignore storage errors
    }
    setVisible(true);
  }, []);

  if (!visible) return null;

  const handleDismiss = () => {
    setVisible(false);
    try {
      window.localStorage?.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <View
      testID="ios-pwa-install-banner"
      pointerEvents="box-none"
      style={styles.wrapper}
    >
      <View
        style={[
          styles.pill,
          SHADOWS.floating,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: colors.accentLight }]}>
          <Share size={15} color={colors.accent} strokeWidth={2.4} />
        </View>
        <Text
          style={[styles.text, { color: colors.textPrimary }]}
          numberOfLines={2}
        >
          {t(
            'iosPwaInstallPrompt',
            "Install QuotaPay: tap Share ↑ then 'Add to Home Screen'"
          )}
        </Text>
        <TouchableOpacity
          testID="ios-pwa-install-dismiss"
          onPress={handleDismiss}
          accessibilityRole="button"
          accessibilityLabel={t('close', 'Close')}
          style={[styles.closeBtn, { backgroundColor: colors.surfaceElevated }]}
        >
          <X size={14} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    bottom: SPACING.md,
    alignItems: 'center',
    zIndex: 40,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    maxWidth: 420,
    width: '100%',
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  text: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  closeBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
