import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Share, X } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { SPACING } from '../../config/theme';

const DISMISS_STORAGE_KEY = 'quota_ios_pwa_banner_dismissed';

const TRANSACTIONAL_WEB_PATH_PREFIXES = [
  '/bill',
  '/claim',
  '/pay',
  '/s/',
  '/join',
  '/scan',
  '/verify-bill',
  '/itemizer',
  '/new-bill',
];

function isTransactionalRoute(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const path = (window.location?.pathname || '').toLowerCase();
  const search = (window.location?.search || '').toLowerCase();
  if (
    search.includes('bill=') ||
    search.includes('claim=') ||
    search.includes('split=')
  ) {
    return true;
  }
  return TRANSACTIONAL_WEB_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function isIosSafariBrowser(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS|Chrome/.test(ua);
  if (!isIos || !isSafari) return false;

  const isStandalone =
    (window.navigator as any).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)')?.matches === true;

  return !isStandalone;
}

export const IosPwaInstallBanner: React.FC = () => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!isIosSafariBrowser() || isTransactionalRoute()) return;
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
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.surfaceElevated,
          borderBottomColor: colors.borderSubtle,
        },
      ]}
    >
      <View style={styles.pill}>
        <View style={[styles.iconBadge, { backgroundColor: colors.accentLight }]}>
          <Share size={14} color={colors.accent} strokeWidth={2.4} />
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
          style={[styles.closeBtn, { backgroundColor: colors.surface }]}
        >
          <X size={14} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xs + 2,
    borderBottomWidth: 1,
    flexShrink: 0,
    ...(Platform.OS === 'web'
      ? ({
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 6px)',
        } as any)
      : { paddingTop: SPACING.xs }),
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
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
