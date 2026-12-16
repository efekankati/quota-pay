import React, { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { ShieldCheck, X } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useConsentStore } from '../../store/useConsentStore';
import { getThemeColors, RADIUS, SHADOWS, SPACING } from '../../config/theme';

export type LegalPageTarget = 'privacy' | 'terms' | 'cookies' | 'refunds' | 'legal';

interface CookieConsentBannerProps {
  onOpenLegal: (page: LegalPageTarget) => void;
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({ onOpenLegal }) => {
  const { colors: storeColors, mode, isChristmasActive } = useThemeStore();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const colors = isChristmasActive
    ? getThemeColors('dark', 'christmas')
    : isAuthenticated
    ? storeColors
    : getThemeColors(mode, 'amber');
  const { t } = useLanguageStore();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const {
    hasDecided,
    preferencesAllowed,
    paymentSdksAllowed,
    isModalOpen,
    acceptAll,
    rejectAll,
    saveCustom,
    openPreferences,
    closePreferences,
  } = useConsentStore();

  const [draftPreferences, setDraftPreferences] = useState(preferencesAllowed);
  const [draftPaymentSdks, setDraftPaymentSdks] = useState(paymentSdksAllowed);

  useEffect(() => {
    setDraftPreferences(preferencesAllowed);
    setDraftPaymentSdks(paymentSdksAllowed);
  }, [preferencesAllowed, paymentSdksAllowed, isModalOpen]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePreferences();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, closePreferences]);

  if (Platform.OS !== 'web') {
    return null;
  }

  if (hasDecided && !isModalOpen) {
    return null;
  }

  const webRegionProps =
    Platform.OS === 'web'
      ? ({ role: 'dialog', 'aria-modal': isModalOpen ? 'true' : 'false', 'aria-labelledby': 'cookie-consent-title' } as any)
      : {};

  if (isModalOpen) {
    return (
      <View style={[styles.modalBackdrop, { backgroundColor: colors.overlay }]}>
        <View
          {...webRegionProps}
          style={[
            styles.modalCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.modalHeader}>
            <View style={styles.titleRow}>
              <ShieldCheck size={20} color={colors.accent} aria-hidden={true} />
              <Text
                nativeID="cookie-consent-title"
                accessibilityRole="header"
                style={[styles.modalTitle, { color: colors.textPrimary }]}
              >
                {t('cookie_customize_title', 'Cookie & Storage Preferences')}
              </Text>
            </View>
            {hasDecided && (
              <TouchableOpacity
                onPress={closePreferences}
                accessibilityRole="button"
                accessibilityLabel={t('close', 'Close')}
                style={[styles.closeButton, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}
              >
                <X size={18} color={colors.textPrimary} aria-hidden={true} />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {t(
                'cookie_customize_desc',
                'Quota Pay sets strictly necessary storage for authentication, security, and active bill splitting. You can choose whether to allow optional preference storage and third-party payment SDK preloading.'
              )}
            </Text>

            <View style={[styles.categoryRow, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
              <View style={styles.categoryTextWrap}>
                <Text style={[styles.categoryTitle, { color: colors.textPrimary }]}>
                  {t('cookie_cat_necessary', 'Strictly Necessary Storage')}
                </Text>
                <Text style={[styles.categoryDesc, { color: colors.textSecondary }]}>
                  {t(
                    'cookie_cat_necessary_desc',
                    'Required for sign-in sessions, account recovery cache, guest split state, and OTA runtime metadata. Always active.'
                  )}
                </Text>
              </View>
              <Text style={[styles.alwaysOnLabel, { color: colors.accent }]}>
                {t('cookie_always_active', 'Always On')}
              </Text>
            </View>

            <View style={[styles.categoryRow, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
              <View style={styles.categoryTextWrap}>
                <Text style={[styles.categoryTitle, { color: colors.textPrimary }]}>
                  {t('cookie_cat_preferences', 'Preferences (Theme & Language)')}
                </Text>
                <Text style={[styles.categoryDesc, { color: colors.textSecondary }]}>
                  {t(
                    'cookie_cat_preferences_desc',
                    'Remembers your chosen interface language and dark/light theme across browser visits.'
                  )}
                </Text>
              </View>
              <Switch
                value={draftPreferences}
                onValueChange={setDraftPreferences}
                accessibilityLabel={t('cookie_cat_preferences', 'Preferences (Theme & Language)')}
                trackColor={{ false: colors.surfaceMuted, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View style={[styles.categoryRow, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
              <View style={styles.categoryTextWrap}>
                <Text style={[styles.categoryTitle, { color: colors.textPrimary }]}>
                  {t('cookie_cat_payment', 'Third-Party Payment SDK (Stripe)')}
                </Text>
                <Text style={[styles.categoryDesc, { color: colors.textSecondary }]}>
                  {t(
                    'cookie_cat_payment_desc',
                    'Allows Stripe.js fraud-prevention cookies during card/wallet checkout. Loaded only when you open a card checkout screen.'
                  )}
                </Text>
              </View>
              <Switch
                value={draftPaymentSdks}
                onValueChange={setDraftPaymentSdks}
                accessibilityLabel={t('cookie_cat_payment', 'Third-Party Payment SDK (Stripe)')}
                trackColor={{ false: colors.surfaceMuted, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View style={styles.policyLinksRow}>
              <Pressable
                onPress={() => {
                  closePreferences();
                  onOpenLegal('cookies');
                }}
                accessibilityRole="link"
              >
                <Text style={[styles.policyLink, { color: colors.accent }]}>
                  {t('legal_cookies_link', 'Read Cookie Policy')}
                </Text>
              </Pressable>
              <Text style={{ color: colors.textTertiary }}>•</Text>
              <Pressable
                onPress={() => {
                  closePreferences();
                  onOpenLegal('privacy');
                }}
                accessibilityRole="link"
              >
                <Text style={[styles.policyLink, { color: colors.accent }]}>
                  {t('legal_privacy_link', 'Read Privacy Policy')}
                </Text>
              </Pressable>
            </View>
          </ScrollView>

          <View style={styles.equalButtonsRow}>
            <TouchableOpacity
              testID="cookie-modal-reject-all"
              onPress={rejectAll}
              accessibilityRole="button"
              style={[styles.equalBtn, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
            >
              <Text numberOfLines={1} style={[styles.equalBtnText, { color: colors.textPrimary }]}>
                {t('cookie_reject_all', 'Reject All')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="cookie-modal-save"
              onPress={() =>
                saveCustom({
                  preferencesAllowed: draftPreferences,
                  paymentSdksAllowed: draftPaymentSdks,
                })
              }
              accessibilityRole="button"
              style={[styles.equalBtn, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
            >
              <Text numberOfLines={1} style={[styles.equalBtnText, { color: colors.textPrimary }]}>
                {t('cookie_save_preferences', 'Save Choices')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="cookie-modal-accept-all"
              onPress={acceptAll}
              accessibilityRole="button"
              style={[styles.equalBtn, { borderColor: colors.accent, backgroundColor: colors.surfaceElevated }]}
            >
              <Text numberOfLines={1} style={[styles.equalBtnText, { color: colors.textPrimary }]}>
                {t('cookie_accept_all', 'Accept All')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      {...webRegionProps}
      testID="cookie-consent-banner"
      style={[
        styles.bannerContainer,
        isWide && styles.bannerContainerWide,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          ...(Platform.OS === 'web'
            ? ({ boxShadow: `0 12px 32px ${colors.shadowTinted}` } as any)
            : {}),
        },
      ]}
    >
      <View style={[styles.bannerContent, isWide && styles.bannerContentWide]}>
        <View style={styles.titleRow}>
          <ShieldCheck size={16} color={colors.accent} aria-hidden={true} />
          <Text
            nativeID="cookie-consent-title"
            accessibilityRole="header"
            style={[styles.bannerTitle, { color: colors.textPrimary }]}
          >
            {t('cookie_banner_title', 'Privacy & Cookies')}
          </Text>
        </View>
        <Text style={[styles.bannerText, { color: colors.textSecondary }]}>
          {t(
            'cookie_banner_desc_short',
            'We use essential cookies for sign-in and bill splitting. Optional preferences and payment SDKs require your choice.'
          )}{' '}
          <Text
            accessibilityRole="link"
            onPress={() => onOpenLegal('cookies')}
            style={[styles.inlineLink, { color: colors.accent }]}
          >
            {t('legal_cookies', 'Cookie Policy')}
          </Text>
          {' · '}
          <Text
            accessibilityRole="link"
            onPress={() => onOpenLegal('privacy')}
            style={[styles.inlineLink, { color: colors.accent }]}
          >
            {t('legal_privacy', 'Privacy Policy')}
          </Text>
        </Text>
      </View>

      <View style={[styles.barButtonsRow, isWide && styles.barButtonsRowWide]}>
        <TouchableOpacity
          testID="cookie-customize"
          onPress={openPreferences}
          accessibilityRole="button"
          style={[
            styles.barBtn,
            styles.barBtnGhost,
            { borderColor: colors.border, backgroundColor: 'transparent' },
          ]}
        >
          <Text numberOfLines={1} style={[styles.barBtnText, { color: colors.textSecondary }]}>
            {t('cookie_customize', 'Customize')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          testID="cookie-reject-all"
          onPress={rejectAll}
          accessibilityRole="button"
          style={[
            styles.barBtn,
            { borderColor: colors.border, backgroundColor: colors.surfaceElevated },
          ]}
        >
          <Text numberOfLines={1} style={[styles.barBtnText, { color: colors.textPrimary }]}>
            {t('cookie_essential_only', 'Essential Only')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          testID="cookie-accept-all"
          onPress={acceptAll}
          accessibilityRole="button"
          style={[
            styles.barBtn,
            { borderColor: colors.accent, backgroundColor: colors.accent },
          ]}
        >
          <Text numberOfLines={1} style={[styles.barBtnText, { color: colors.onAccent || '#FFFFFF' }]}>
            {t('cookie_accept_all', 'Accept All')}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bannerContainer: {
    position: 'fixed' as any,
    bottom: 16,
    left: 16,
    right: 16,
    maxWidth: 960,
    alignSelf: 'center',
    marginHorizontal: 'auto' as any,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    zIndex: 9999,
    gap: 12,
    ...SHADOWS.floating,
  },
  bannerContainerWide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 20,
    gap: 20,
  },
  bannerContent: {
    gap: 4,
  },
  bannerContentWide: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bannerTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  bannerText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  inlineLink: {
    textDecorationLine: 'underline',
    fontWeight: '600',
  },
  barButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  barButtonsRowWide: {
    flexWrap: 'nowrap',
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
  },
  barBtn: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barBtnGhost: {
    borderRadius: 999,
  },
  barBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  equalButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  equalBtn: {
    flex: 1,
    minWidth: 110,
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  equalBtnText: {
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  modalBackdrop: {
    position: 'fixed' as any,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10000,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '88%',
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    flexGrow: 0,
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  categoryTextWrap: {
    flex: 1,
    gap: 4,
  },
  categoryTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  categoryDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  alwaysOnLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  policyLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
    marginBottom: 8,
  },
  policyLink: {
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
});
