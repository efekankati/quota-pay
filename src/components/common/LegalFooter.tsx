import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { getThemeColors, EffectiveThemePalette } from '../../config/theme';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useConsentStore } from '../../store/useConsentStore';
import { TranslationKey } from '../../i18n/translations';
import { LegalPageTarget } from './CookieConsentBanner';

export interface LegalPolicyItem {
  key: LegalPageTarget;
  labelKey: TranslationKey;
  fallbackLabel: string;
  accessibilityFallback: string;
  href?: string;
}

export const LEGAL_POLICY_ITEMS: LegalPolicyItem[] = [
  {
    key: 'privacy',
    labelKey: 'legal_privacy',
    fallbackLabel: 'Privacy Policy',
    accessibilityFallback: 'Privacy Policy',
    href: '/privacy',
  },
  {
    key: 'terms',
    labelKey: 'legal_terms',
    fallbackLabel: 'Terms & Conditions',
    accessibilityFallback: 'Terms & Conditions',
    href: '/terms',
  },
  {
    key: 'cookies',
    labelKey: 'legal_cookies',
    fallbackLabel: 'Cookie Policy',
    accessibilityFallback: 'Cookie Policy',
  },
  {
    key: 'refunds',
    labelKey: 'legal_refunds',
    fallbackLabel: 'Refunds',
    accessibilityFallback: 'Refund & Cancellation',
  },
  {
    key: 'legal',
    labelKey: 'legal_notice',
    fallbackLabel: 'Legal Notice & Contact',
    accessibilityFallback: 'Legal Notice & Contact',
  },
];

export const LEGAL_FOOTER_COPYRIGHT_LINE = `© ${new Date().getFullYear()} Quota Pay · support@quotapay.me`;

interface LegalFooterProps {
  onOpenLegal: (page: LegalPageTarget) => void;
  compact?: boolean;
  guest?: boolean;
  palette?: EffectiveThemePalette;
}

export const LegalFooter: React.FC<LegalFooterProps> = ({
  onOpenLegal,
  compact = false,
  guest = false,
  palette,
}) => {
  const { colors: storeColors, mode } = useThemeStore();
  const colors = palette ? getThemeColors(mode, palette) : storeColors;
  const { t } = useLanguageStore();
  const { openPreferences } = useConsentStore();

  const guestLink = guest && Platform.OS === 'web' && {
    fontWeight: '400' as const,
    textDecorationColor: colors.border,
    lineHeight: 18,
    textAlign: 'center' as const,
  };

  const webFooterProps =
    Platform.OS === 'web'
      ? ({ role: 'contentinfo', 'aria-label': t('legal_footer_aria') } as any)
      : {};

  return (
    <View
      {...webFooterProps}
      style={[
        styles.footer,
        compact && styles.footerCompact,
        { borderTopColor: colors.borderSubtle, backgroundColor: colors.background },
      ]}
    >
      <View style={styles.linksRow}>
        {LEGAL_POLICY_ITEMS.map((item) => (
          <TouchableOpacity
            key={item.key}
            onPress={(e: any) => {
              e?.preventDefault?.();
              onOpenLegal(item.key);
            }}
            accessibilityRole="link"
            {...(Platform.OS === 'web' && item.href ? ({ href: item.href } as any) : {})}
            accessibilityLabel={t(item.labelKey, item.accessibilityFallback)}
            style={styles.linkBtn}
          >
            <Text style={[styles.linkText, guestLink, { color: guestLink ? colors.textTertiary : colors.textSecondary }]}>
              {t(item.labelKey, item.fallbackLabel)}
            </Text>
          </TouchableOpacity>
        ))}

        {Platform.OS === 'web' && (
          <TouchableOpacity
            onPress={openPreferences}
            accessibilityRole="button"
            accessibilityLabel={t('cookie_preferences_btn')}
            style={styles.linkBtn}
          >
            <Text style={[styles.linkText, guestLink, { color: guestLink ? colors.accentSoftInk : colors.accent }]}>
              {t('cookie_preferences_btn')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={[styles.metaText, { color: colors.textTertiary }]}>
        {LEGAL_FOOTER_COPYRIGHT_LINE}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  footer: {
    marginTop: 24,
    paddingTop: 18,
    paddingBottom: 24,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    alignItems: 'center',
    gap: 10,
  },
  footerCompact: {
    marginTop: 16,
    paddingTop: 14,
    paddingBottom: 18,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  linkBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  linkText: {
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  metaText: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: 680,
  },
});
