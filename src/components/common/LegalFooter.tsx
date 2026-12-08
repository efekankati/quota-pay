import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useConsentStore } from '../../store/useConsentStore';
import { LegalPageTarget } from './CookieConsentBanner';

interface LegalFooterProps {
  onOpenLegal: (page: LegalPageTarget) => void;
  compact?: boolean;
}

export const LegalFooter: React.FC<LegalFooterProps> = ({ onOpenLegal, compact = false }) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { openPreferences } = useConsentStore();

  const webFooterProps =
    Platform.OS === 'web'
      ? ({ role: 'contentinfo', 'aria-label': t('legal_footer_aria', 'Legal and Business Information') } as any)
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
        <TouchableOpacity
          onPress={() => onOpenLegal('privacy')}
          accessibilityRole="link"
          {...(Platform.OS === 'web'
            ? ({
                href: '/privacy',
                hrefAttrs: {
                  onClick: (e: any) => {
                    e?.preventDefault?.();
                    onOpenLegal('privacy');
                  },
                },
              } as any)
            : {})}
          accessibilityLabel={t('legal_privacy', 'Privacy Policy')}
          style={styles.linkBtn}
        >
          <Text style={[styles.linkText, { color: colors.textSecondary }]}>
            {t('legal_privacy', 'Privacy Policy')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => onOpenLegal('terms')}
          accessibilityRole="link"
          {...(Platform.OS === 'web'
            ? ({
                href: '/terms',
                hrefAttrs: {
                  onClick: (e: any) => {
                    e?.preventDefault?.();
                    onOpenLegal('terms');
                  },
                },
              } as any)
            : {})}
          accessibilityLabel={t('legal_terms', 'Terms & Conditions')}
          style={styles.linkBtn}
        >
          <Text style={[styles.linkText, { color: colors.textSecondary }]}>
            {t('legal_terms', 'Terms & Conditions')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => onOpenLegal('cookies')}
          accessibilityRole="link"
          accessibilityLabel={t('legal_cookies', 'Cookie Policy')}
          style={styles.linkBtn}
        >
          <Text style={[styles.linkText, { color: colors.textSecondary }]}>
            {t('legal_cookies', 'Cookie Policy')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => onOpenLegal('refunds')}
          accessibilityRole="link"
          accessibilityLabel={t('legal_refunds', 'Refund & Cancellation')}
          style={styles.linkBtn}
        >
          <Text style={[styles.linkText, { color: colors.textSecondary }]}>
            {t('legal_refunds', 'Refunds')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => onOpenLegal('legal')}
          accessibilityRole="link"
          accessibilityLabel={t('legal_notice', 'Legal Notice & Contact')}
          style={styles.linkBtn}
        >
          <Text style={[styles.linkText, { color: colors.textSecondary }]}>
            {t('legal_notice', 'Legal Notice & Contact')}
          </Text>
        </TouchableOpacity>

        {Platform.OS === 'web' && (
          <TouchableOpacity
            onPress={openPreferences}
            accessibilityRole="button"
            accessibilityLabel={t('cookie_preferences_btn', 'Cookie Preferences')}
            style={styles.linkBtn}
          >
            <Text style={[styles.linkText, { color: colors.blue }]}>
              {t('cookie_preferences_btn', 'Cookie Preferences')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={[styles.metaText, { color: colors.textTertiary }]}>
        © {new Date().getFullYear()} Quota Pay · [TODO: LEGAL_ENTITY_NAME] · P.IVA [TODO: VAT_OR_TAX_ID] ·{' '}
        [TODO: REGISTERED_ADDRESS] · [TODO: SUPPORT_EMAIL]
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
