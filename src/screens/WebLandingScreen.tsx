import React from 'react';
import {
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Receipt, Users, Share2, ShieldCheck } from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { RADIUS, SPACING, TYPOGRAPHY } from '../config/theme';

interface WebLandingScreenProps {
  onSignIn: () => void;
  onOpenLegal: (page: LegalPageTarget) => void;
}

const FEATURES = [
  {
    id: 'ocr',
    title: '1. Scan Any Restaurant Receipt',
    description:
      'Upload or photograph a restaurant receipt and let AI OCR extract every dish, quantity, price, and tax line automatically.',
    Icon: Receipt,
  },
  {
    id: 'coperto',
    title: '2. Split Dishes & Italian Coperto',
    description:
      'Assign items to individual diners and split Italian coperto, service charges, and VAT fairly with zero manual math.',
    Icon: Users,
  },
  {
    id: 'share',
    title: '3. Share a Live Table Link',
    description:
      'Send one link to friends at the table so everyone can review their items and settle their exact share.',
    Icon: Share2,
  },
  {
    id: 'google',
    title: '4. Optional Google Sign-In',
    description:
      'Sign in with Google strictly for account authentication and syncing your saved bill-splitting sessions across devices.',
    Icon: ShieldCheck,
  },
] as const;

export const WebLandingScreen: React.FC<WebLandingScreenProps> = ({
  onSignIn,
  onOpenLegal,
}) => {
  const { colors } = useThemeStore();

  const webLinkProps = (href: string, target: LegalPageTarget) =>
    Platform.OS === 'web'
      ? ({
          href,
          hrefAttrs: {
            onClick: (e: any) => {
              e?.preventDefault?.();
              onOpenLegal(target);
            },
          },
        } as any)
      : {};

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Navigation Bar */}
      <View
        {...(Platform.OS === 'web' ? ({ role: 'banner' } as any) : {})}
        style={[
          styles.topBar,
          { backgroundColor: colors.surface, borderBottomColor: colors.border },
        ]}
      >
        <View style={styles.topBarInner}>
          <View style={styles.brandRow}>
            <Image
              source={require('../../assets/quota-logo.png')}
              style={styles.brandLogo}
              resizeMode="contain"
              accessibilityLabel="Quota Pay"
            />
            <Text style={[styles.brandName, { color: colors.textPrimary }]}>
              Quota Pay
            </Text>
          </View>

          <View style={styles.navActions}>
            <TouchableOpacity
              accessibilityRole="link"
              {...webLinkProps('https://quotapay.me/privacy/', 'privacy')}
              onPress={() => onOpenLegal('privacy')}
              style={styles.navLink}
            >
              <Text style={[styles.navLinkText, { color: colors.textSecondary }]}>
                Privacy Policy
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="link"
              {...webLinkProps('https://quotapay.me/terms/', 'terms')}
              onPress={() => onOpenLegal('terms')}
              style={styles.navLink}
            >
              <Text style={[styles.navLinkText, { color: colors.textSecondary }]}>
                Terms
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="landing-signin-btn"
              accessibilityRole="button"
              accessibilityLabel="Sign In"
              onPress={onSignIn}
              style={[styles.signInBtn, { backgroundColor: colors.accent }]}
            >
              <Text style={styles.signInBtnText}>Sign In</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.maxWidthWrap}>
          {/* Hero Section */}
          <View
            style={[
              styles.heroCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text
              accessibilityRole="header"
              style={[styles.heroHeadline, { color: colors.textPrimary }]}
            >
              Quota Pay — Smart Restaurant Receipt Splitting
            </Text>
            <Text style={[styles.heroDescription, { color: colors.textSecondary }]}>
              Quota Pay helps groups scan restaurant receipts with OCR, split dinner
              bills fairly item by item (including Italian coperto and tax), and share
              live table links so everyone pays only what they ordered.
            </Text>
            <TouchableOpacity
              testID="landing-get-started-btn"
              accessibilityRole="button"
              accessibilityLabel="Sign In / Get Started"
              onPress={onSignIn}
              style={[styles.primaryCta, { backgroundColor: colors.accent }]}
            >
              <Text style={styles.primaryCtaText}>Sign In / Get Started</Text>
            </TouchableOpacity>
          </View>

          {/* Features / How It Works Section */}
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              How Quota Pay Works
            </Text>
          </View>

          <View style={styles.featuresGrid}>
            {FEATURES.map(({ id, title, description, Icon }) => (
              <View
                key={id}
                style={[
                  styles.featureCard,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View
                  style={[
                    styles.featureIconWrap,
                    { backgroundColor: colors.accentLight, borderColor: colors.accent },
                  ]}
                >
                  <Icon size={20} color={colors.accent} />
                </View>
                <Text style={[styles.featureTitle, { color: colors.textPrimary }]}>
                  {title}
                </Text>
                <Text style={[styles.featureDesc, { color: colors.textSecondary }]}>
                  {description}
                </Text>
              </View>
            ))}
          </View>

          {/* Footer */}
          <View
            {...(Platform.OS === 'web'
              ? ({ role: 'contentinfo', 'aria-label': 'Legal and Contact Information' } as any)
              : {})}
            style={[styles.footer, { borderTopColor: colors.borderSubtle }]}
          >
            <View style={styles.footerLinksRow}>
              <TouchableOpacity
                accessibilityRole="link"
                {...webLinkProps('https://quotapay.me/privacy/', 'privacy')}
                onPress={() => onOpenLegal('privacy')}
                style={styles.footerLinkBtn}
              >
                <Text style={[styles.footerLinkText, { color: colors.textSecondary }]}>
                  Privacy Policy
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="link"
                {...webLinkProps('https://quotapay.me/terms/', 'terms')}
                onPress={() => onOpenLegal('terms')}
                style={styles.footerLinkBtn}
              >
                <Text style={[styles.footerLinkText, { color: colors.textSecondary }]}>
                  Terms of Service
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={[styles.footerMeta, { color: colors.textTertiary }]}>
              © {new Date().getFullYear()} Quota Pay · support@quotapay.me
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    borderBottomWidth: 1,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.lg,
  },
  topBarInner: {
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandLogo: {
    width: 32,
    height: 32,
  },
  brandName: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  navActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    flexWrap: 'wrap',
  },
  navLink: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  navLinkText: {
    fontSize: 13,
    fontWeight: '600',
  },
  signInBtn: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
  },
  signInBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.xxxl,
  },
  maxWidthWrap: {
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  heroCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
    marginBottom: SPACING.xl,
  },
  heroHeadline: {
    ...TYPOGRAPHY.titleLarge,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '900',
    textAlign: 'center',
    marginBottom: SPACING.sm,
  },
  heroDescription: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    maxWidth: 640,
    marginBottom: SPACING.lg,
  },
  primaryCta: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: 14,
    borderRadius: RADIUS.lg,
  },
  primaryCtaText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '800',
  },
  sectionHeader: {
    marginBottom: SPACING.md,
  },
  sectionTitle: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
  },
  featuresGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    marginBottom: SPACING.xl,
  },
  featureCard: {
    flexGrow: 1,
    flexBasis: 260,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: 8,
  },
  featureIconWrap: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  featureTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  featureDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  footer: {
    marginTop: SPACING.md,
    paddingTop: SPACING.lg,
    borderTopWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  footerLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.lg,
    flexWrap: 'wrap',
  },
  footerLinkBtn: {
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  footerLinkText: {
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  footerMeta: {
    fontSize: 12,
    textAlign: 'center',
  },
});
