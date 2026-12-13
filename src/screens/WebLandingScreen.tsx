import React, { useRef, useState } from 'react';
import {
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Receipt,
  Users,
  Share2,
  ShieldCheck,
  UtensilsCrossed,
  Sparkles,
  ArrowRight,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { FONT_FAMILIES, RADIUS, SPACING, TYPOGRAPHY } from '../config/theme';

interface WebLandingScreenProps {
  onSignIn: () => void;
  onOpenLegal: (page: LegalPageTarget) => void;
}

const STEPS = [
  {
    step: '01',
    title: 'Scan',
    description:
      'Snap or upload any restaurant receipt and let AI OCR extract every dish, quantity, price, and tax line.',
    Icon: Receipt,
  },
  {
    step: '02',
    title: 'Split',
    description:
      'Assign dishes to friends and divide Italian coperto, service charges, and VAT fairly without mental math.',
    Icon: Users,
  },
  {
    step: '03',
    title: 'Settle',
    description:
      'Share a live table link so every diner sees their exact total and settles up immediately.',
    Icon: Share2,
  },
] as const;

const PREVIEW_ITEMS = [
  { name: 'Tagliatelle al Tartufo', price: '€24.00', isCoperto: false },
  { name: 'Bistecca alla Fiorentina', price: '€34.00', isCoperto: false },
  { name: 'Vino della Casa (1L)', price: '€11.80', isCoperto: false },
  { name: 'Coperto (×3)', price: '€9.00', isCoperto: true },
] as const;

const PREVIEW_DINERS = [
  { initials: 'EF', settled: true },
  { initials: 'IL', settled: true },
  { initials: 'MA', settled: false },
] as const;

export const WebLandingScreen: React.FC<WebLandingScreenProps> = ({
  onSignIn,
  onOpenLegal,
}) => {
  const { colors, mode } = useThemeStore();
  const isDark = mode === 'dark';
  const accentFg = isDark ? '#140C08' : '#FFFFFF';
  const accentBorder = isDark ? 'rgba(255, 107, 44, 0.35)' : 'rgba(255, 90, 31, 0.28)';
  const { width } = useWindowDimensions();
  const isDesktop = width >= 820;

  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [howItWorksY, setHowItWorksY] = useState<number>(0);

  const scrollToHowItWorks = () => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(0, howItWorksY - 84),
      animated: true,
    });
  };

  const webLinkProps = (href: string) =>
    Platform.OS === 'web' ? ({ href } as any) : {};

  const handleLegalPress = (e: any, target: LegalPageTarget) => {
    e?.preventDefault?.();
    onOpenLegal(target);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        stickyHeaderIndices={[0]}
      >
        {/* Sticky Frosted-Glass Top Navigation */}
        <View
          {...(Platform.OS === 'web' ? ({ role: 'banner' } as any) : {})}
          style={[
            styles.topBar,
            {
              borderBottomColor: isDark
                ? 'rgba(128, 205, 163, 0.16)'
                : colors.borderSubtle,
            },
            Platform.OS === 'web'
              ? ({
                  position: 'sticky',
                  top: 0,
                  zIndex: 50,
                  backgroundColor: isDark
                    ? 'rgba(6, 36, 21, 0.85)'
                    : 'rgba(248, 250, 252, 0.86)',
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)',
                } as any)
              : { backgroundColor: colors.surface },
          ]}
        >
          <View style={styles.topBarInner}>
            <View style={styles.brandRow}>
              <Image
                source={require('../../assets/quota-mark.png')}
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
                accessibilityRole="button"
                accessibilityLabel="How it works"
                onPress={scrollToHowItWorks}
                style={styles.navLink}
              >
                <Text style={[styles.navLinkText, { color: colors.textSecondary }]}>
                  How it works
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="link"
                {...webLinkProps('/privacy')}
                onPress={(e) => handleLegalPress(e, 'privacy')}
                style={styles.navLink}
              >
                <Text style={[styles.navLinkText, { color: colors.textSecondary }]}>
                  Privacy Policy
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                accessibilityRole="link"
                {...webLinkProps('/terms')}
                onPress={(e) => handleLegalPress(e, 'terms')}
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
                <Text style={[styles.signInBtnText, { color: accentFg }]}>Sign In</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        <View style={styles.mainBody}>
          <View style={styles.maxWidthWrap}>
            {/* Split-Column Hero */}
            <View
              style={[
                styles.heroSection,
                isDesktop ? styles.heroRowDesktop : styles.heroColMobile,
              ]}
            >
              {/* Left Column: Typography & CTAs */}
              <View style={[styles.heroLeft, isDesktop && styles.heroLeftDesktop]}>
                <View
                  style={[
                    styles.heroPill,
                    { backgroundColor: colors.accentLight, borderColor: accentBorder },
                  ]}
                >
                  <Sparkles size={13} color={colors.accent} aria-hidden={true} />
                  <Text style={[styles.heroPillText, { color: colors.accent }]}>
                    AI Receipt OCR · Built for Group Dinners
                  </Text>
                </View>

                <Text
                  accessibilityRole="header"
                  style={[
                    styles.heroHeadline,
                    isDesktop && styles.heroHeadlineDesktop,
                    { color: colors.textPrimary },
                  ]}
                >
                  Split restaurant bills fairly, down to the coperto.
                </Text>

                <Text style={[styles.heroSubtitle, { color: colors.textSecondary }]}>
                  Quota Pay scans restaurant receipts with AI OCR, splits dishes and
                  Italian coperto accurately, and shares a live table link so everyone
                  settles their exact share.
                </Text>

                <View style={styles.heroActions}>
                  <TouchableOpacity
                    testID="landing-get-started-btn"
                    accessibilityRole="button"
                    accessibilityLabel="Get Started"
                    onPress={onSignIn}
                    style={[styles.primaryCta, { backgroundColor: colors.accent }]}
                  >
                    <Text style={[styles.primaryCtaText, { color: accentFg }]}>Get Started</Text>
                    <ArrowRight size={16} color={accentFg} strokeWidth={2.5} aria-hidden={true} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="How it works"
                    onPress={scrollToHowItWorks}
                    style={[
                      styles.secondaryCta,
                      {
                        backgroundColor: isDark
                          ? 'rgba(128, 205, 163, 0.08)'
                          : colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.secondaryCtaText, { color: colors.textPrimary }]}>
                      How it works
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Right Column: High-DPI App Preview Card */}
              <View style={[styles.heroRight, isDesktop && styles.heroRightDesktop]}>
                <View
                  pointerEvents="none"
                  style={[
                    styles.ambientGlow,
                    Platform.OS === 'web'
                      ? ({
                          backgroundImage: isDark
                            ? 'radial-gradient(circle, rgba(255, 90, 31, 0.18) 0%, rgba(255, 90, 31, 0) 70%)'
                            : 'radial-gradient(circle, rgba(255, 90, 31, 0.10) 0%, rgba(255, 90, 31, 0) 70%)',
                        } as any)
                      : {
                          backgroundColor: isDark
                            ? 'rgba(255, 90, 31, 0.10)'
                            : 'rgba(255, 90, 31, 0.06)',
                        },
                  ]}
                />

                <View
                  style={[
                    styles.previewCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      shadowOpacity: isDark ? 0.35 : 0.1,
                    },
                  ]}
                >
                  {/* Preview Header */}
                  <View style={styles.previewTopRow}>
                    <View style={styles.previewRestaurantRow}>
                      <View
                        style={[
                          styles.previewIconBox,
                          { backgroundColor: colors.accentLight },
                        ]}
                      >
                        <UtensilsCrossed size={16} color={colors.accent} aria-hidden={true} />
                      </View>
                      <View>
                        <Text style={[styles.previewRestaurantName, { color: colors.textPrimary }]}>
                          Trattoria Da Mario
                        </Text>
                        <Text style={[styles.previewMetaText, { color: colors.textSecondary }]}>
                          Table for 3 · Itemized split
                        </Text>
                      </View>
                    </View>

                    <View style={styles.previewPriceArea}>
                      <Text style={[styles.previewTotal, { color: colors.textPrimary }]}>
                        €78.80
                      </Text>
                      <View
                        style={[
                          styles.statusBadge,
                          { backgroundColor: colors.coralLight },
                        ]}
                      >
                        <Text style={[styles.statusBadgeText, { color: colors.coral }]}>
                          IN PROGRESS
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={[styles.previewDivider, { backgroundColor: colors.borderSubtle }]} />

                  {/* Itemized Rows */}
                  <View style={styles.previewItemsList}>
                    {PREVIEW_ITEMS.map((item) => (
                      <View key={item.name} style={styles.previewItemRow}>
                        <View style={styles.previewItemLeft}>
                          <Text
                            style={[styles.previewItemName, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {item.name}
                          </Text>
                          {item.isCoperto && (
                            <View
                              style={[
                                styles.copertoTag,
                                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                              ]}
                            >
                              <Text style={[styles.copertoTagText, { color: colors.textSecondary }]}>
                                COPERTO
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text style={[styles.previewItemPrice, { color: colors.textSecondary }]}>
                          {item.price}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <View style={[styles.previewDivider, { backgroundColor: colors.borderSubtle }]} />

                  {/* Diner Pills & Settled Progress */}
                  <View style={styles.previewProgressHeader}>
                    <View style={styles.dinersRow}>
                      {PREVIEW_DINERS.map((diner) => (
                        <View
                          key={diner.initials}
                          style={[
                            styles.dinerPill,
                            {
                              backgroundColor: diner.settled
                                ? colors.accentLight
                                : colors.surfaceElevated,
                              borderColor: diner.settled ? colors.accent : colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.dinerInitials,
                              { color: diner.settled ? colors.accent : colors.textSecondary },
                            ]}
                          >
                            {diner.initials}
                          </Text>
                        </View>
                      ))}
                    </View>

                    <Text style={[styles.settledLabel, { color: colors.textSecondary }]}>
                      2 of 3 settled
                    </Text>
                  </View>

                  <View style={[styles.progressTrack, { backgroundColor: colors.surfaceElevated }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { backgroundColor: colors.accent, width: '67%' },
                      ]}
                    />
                  </View>

                  {/* Scanned Latency Mini-Pill */}
                  <View style={styles.scanPillRow}>
                    <View
                      style={[
                        styles.scanMiniPill,
                        { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                      ]}
                    >
                      <Sparkles size={12} color={colors.accent} aria-hidden={true} />
                      <Text style={[styles.scanMiniPillText, { color: colors.textSecondary }]}>
                        Receipt scanned in 2.4s
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </View>

            {/* Balanced 3-Step Grid */}
            <View
              onLayout={(e) => setHowItWorksY(e.nativeEvent.layout.y)}
              style={styles.howItWorksSection}
            >
              <Text style={[styles.sectionEyebrow, { color: colors.coral }]}>
                HOW QUOTA PAY WORKS
              </Text>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                From paper receipt to settled shares in three steps
              </Text>

              <View
                style={[
                  styles.stepsGrid,
                  isDesktop ? styles.stepsGridDesktop : styles.stepsGridMobile,
                ]}
              >
                {STEPS.map(({ step, title, description, Icon }) => (
                  <View
                    key={step}
                    style={[
                      styles.stepCard,
                      isDesktop && styles.stepCardDesktop,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.stepTopRow}>
                      <View
                        style={[
                          styles.stepIconWrap,
                          { backgroundColor: colors.accentLight, borderColor: accentBorder },
                        ]}
                      >
                        <Icon size={18} color={colors.accent} aria-hidden={true} />
                      </View>
                      <Text style={[styles.stepNumber, { color: colors.textTertiary }]}>
                        {step}
                      </Text>
                    </View>
                    <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>
                      {title}
                    </Text>
                    <Text style={[styles.stepDesc, { color: colors.textSecondary }]}>
                      {description}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            {/* Compact 1-Row Privacy & Trust Banner */}
            <View
              style={[
                styles.trustBanner,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.trustBannerLeft}>
                <View
                  style={[
                    styles.trustIconWrap,
                    { backgroundColor: colors.accentLight },
                  ]}
                >
                  <ShieldCheck size={16} color={colors.accent} aria-hidden={true} />
                </View>
                <Text style={[styles.trustBannerText, { color: colors.textSecondary }]}>
                  <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                    Optional Google Sign-In:
                  </Text>{' '}
                  used strictly for account authentication and syncing saved sessions—never sold or shared with advertisers. Quota Pay is strictly a restaurant receipt bill-splitting tool. It does not generate, alter, or process images of people, and it does not use Google APIs for AI-generated Non-Consensual Intimate Imagery (AI NCII) or AI/ML model training.
                </Text>
              </View>

              <TouchableOpacity
                accessibilityRole="link"
                {...webLinkProps('/privacy')}
                onPress={(e) => handleLegalPress(e, 'privacy')}
                style={styles.trustLinkBtn}
              >
                <Text style={[styles.trustLinkText, { color: colors.accent }]}>
                  Privacy Policy →
                </Text>
              </TouchableOpacity>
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
                  {...webLinkProps('/privacy')}
                  onPress={(e) => handleLegalPress(e, 'privacy')}
                  style={styles.footerLinkBtn}
                >
                  <Text style={[styles.footerLinkText, { color: colors.textSecondary }]}>
                    Privacy Policy
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  accessibilityRole="link"
                  {...webLinkProps('/terms')}
                  onPress={(e) => handleLegalPress(e, 'terms')}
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
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: SPACING.xxxl,
  },
  topBar: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.07)',
    paddingVertical: SPACING.sm + 2,
    paddingHorizontal: SPACING.lg,
  },
  topBarInner: {
    maxWidth: 1040,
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
    width: 34,
    height: 34,
  },
  brandName: {
    fontSize: 17,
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
    paddingHorizontal: SPACING.md + 2,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
  },
  signInBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  mainBody: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xxl,
  },
  maxWidthWrap: {
    maxWidth: 1040,
    width: '100%',
    alignSelf: 'center',
  },
  heroSection: {
    marginBottom: SPACING.xxxl,
    gap: SPACING.xl,
  },
  heroRowDesktop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.xxl,
  },
  heroColMobile: {
    flexDirection: 'column',
  },
  heroLeft: {
    alignItems: 'flex-start',
  },
  heroLeftDesktop: {
    flex: 1.1,
    paddingRight: SPACING.md,
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  heroPillText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 11.5,
    fontWeight: '500',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  heroHeadline: {
    fontFamily: FONT_FAMILIES.serif,
    fontSize: 34,
    lineHeight: 38,
    fontWeight: '400',
    letterSpacing: -0.8,
    marginBottom: SPACING.md,
  },
  heroHeadlineDesktop: {
    fontSize: 44,
    lineHeight: 48,
  },
  heroSubtitle: {
    fontSize: 15,
    lineHeight: 23,
    maxWidth: 520,
    marginBottom: SPACING.xl,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACING.md,
  },
  primaryCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.xl,
    paddingVertical: 13,
    borderRadius: RADIUS.full,
  },
  primaryCtaText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryCta: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 13,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  secondaryCtaText: {
    fontSize: 14,
    fontWeight: '700',
  },
  heroRight: {
    position: 'relative',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRightDesktop: {
    flex: 0.95,
  },
  ambientGlow: {
    position: 'absolute',
    width: 360,
    height: 360,
    borderRadius: 180,
    top: -28,
    right: -20,
  },
  previewCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.35,
    shadowRadius: 24,
    elevation: 8,
  },
  previewTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  previewRestaurantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  previewIconBox: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewRestaurantName: {
    fontSize: 15,
    fontWeight: '800',
  },
  previewMetaText: {
    fontSize: 12,
    marginTop: 1,
  },
  previewPriceArea: {
    alignItems: 'flex-end',
    gap: 4,
  },
  previewTotal: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  previewDivider: {
    height: 1,
    marginVertical: SPACING.md,
  },
  previewItemsList: {
    gap: 10,
  },
  previewItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  previewItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  previewItemName: {
    fontSize: 13,
    fontWeight: '600',
  },
  copertoTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  copertoTagText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  previewItemPrice: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  previewProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  dinersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dinerPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dinerInitials: {
    fontSize: 11,
    fontWeight: '800',
  },
  settledLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  scanPillRow: {
    marginTop: SPACING.md,
    alignItems: 'flex-end',
  },
  scanMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  scanMiniPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  howItWorksSection: {
    marginBottom: SPACING.xl,
  },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginBottom: 4,
  },
  sectionTitle: {
    ...TYPOGRAPHY.titleLarge,
    fontWeight: '800',
    marginBottom: SPACING.lg,
  },
  stepsGrid: {
    gap: SPACING.md,
  },
  stepsGridDesktop: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  stepsGridMobile: {
    flexDirection: 'column',
  },
  stepCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: 8,
  },
  stepCardDesktop: {
    flex: 1,
  },
  stepTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  stepIconWrap: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumber: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  stepTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  stepDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  trustBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.xl,
  },
  trustBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 240,
  },
  trustIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trustBannerText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  trustLinkBtn: {
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  trustLinkText: {
    fontSize: 13,
    fontWeight: '700',
  },
  footer: {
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
