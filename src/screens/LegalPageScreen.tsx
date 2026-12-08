import React from 'react';
import {
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { useConsentStore } from '../store/useConsentStore';
import { Header } from '../components/common/Header';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';

interface LegalPageScreenProps {
  page: LegalPageTarget;
  onBack: () => void;
  onSelectPage: (page: LegalPageTarget) => void;
}

interface PolicySection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

const getLegalContent = (
  page: LegalPageTarget
): {
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: PolicySection[];
} => {
  switch (page) {
    case 'privacy':
      return {
        title: 'Privacy Policy (GDPR / Italian Privacy Code)',
        subtitle: 'How Quota Pay collects, processes, shares, and retains your personal data.',
        lastUpdated: 'Last updated: [TODO: EFFECTIVE_DATE]',
        sections: [
          {
            heading: 'Google User Data & OAuth Disclosure',
            paragraphs: [
              'When you choose to sign in with Google on Quota Pay, our application accesses and processes Google user data strictly as described below:',
            ],
            bullets: [
              'Data Accessed: Quota Pay requests only basic non-sensitive Google OAuth scopes: your Google account email, profile (display name and profile picture), and openid identifier.',
              'How Data Is Used: Strictly for user authentication, account creation, and displaying your name and avatar inside shared bill-splitting sessions.',
              'Data Storage & Sharing: Stored securely in Supabase; never sold or shared with third-party advertisers; receipt images are processed solely for OCR line-item extraction and not used for unrelated purposes.',
              'Data Retention & Deletion: Retained while your account is active; you may request account and data deletion at any time via in-app Profile settings or by emailing support@quotapay.me.',
              'Google API Services User Data Policy: Quota Pay’s use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.',
            ],
          },
          {
            heading: '1. Data Controller & Contact Information',
            paragraphs: [
              'The Data Controller responsible for personal data processed through Quota Pay (quotapay.me and companion mobile apps) is [TODO: LEGAL_ENTITY_NAME] ([TODO: LEGAL_FORM_E_G_SRL]), with registered office at [TODO: REGISTERED_ADDRESS], VAT / Tax ID: [TODO: VAT_OR_TAX_ID].',
              'Contact email: [TODO: SUPPORT_EMAIL] · Certified Email (PEC): [TODO: PEC_EMAIL] · Data Protection Officer (if appointed): [TODO: DPO_EMAIL].',
            ],
          },
          {
            heading: '2. Personal Data Actually Collected by the Application',
            paragraphs: [
              'Based on the technical behavior of Quota Pay, we process only the categories of data entered or triggered by your use of the service:',
            ],
            bullets: [
              'Account & Profile Data: Full name, email address, password credentials (managed via Supabase Auth), optional phone number, and optional user-selected avatar.',
              'Payout & Payment Metadata: Optional organizer IBAN and Satispay tag entered in your profile or bill setup so participants know where to settle shares; payment method selected, split amount, and participant payment status.',
              'Receipt & Bill Data: Receipt/invoice images uploaded by you for OCR extraction, plus extracted merchant name, currency, dates, tax/line items, and participant names added to a split.',
              'Technical, Session & Preference Data: Authentication session tokens (quota_auth_v3_storage, quota_session_v3_cookie, sb-*-auth-token), encrypted local account cache (quota_accounts_vault_v3), active bill state (quota_bills_storage, quota_guest_session_<billId>), OTA update metadata (quota_ota_runtime_meta_v1), and browser language/theme settings.',
            ],
          },
          {
            heading: '3. Purposes & Lawful Bases (GDPR Art. 6)',
            paragraphs: [
              'We process your personal data strictly under the following lawful bases:',
            ],
            bullets: [
              'Performance of a Contract (Art. 6(1)(b)): Creating your account, parsing uploaded receipts, generating split links, synchronizing bill state, and facilitating checkout instructions.',
              'Compliance with Legal Obligations (Art. 6(1)(c)): Accounting, tax, anti-fraud, or mandatory regulatory requests applicable to [TODO: LEGAL_ENTITY_NAME].',
              'Legitimate Interests (Art. 6(1)(f)): Protecting account security, preventing abuse, validating IBAN checksums locally, and maintaining runtime reliability.',
              'Consent (Art. 6(1)(a)): Storing optional interface preferences and preloading third-party payment SDKs (Stripe.js) on web browsers where required.',
            ],
          },
          {
            heading: '4. Third-Party Sub-Processors & International Transfers',
            paragraphs: [
              'Quota Pay does NOT embed advertising trackers, Google Analytics, Meta Pixel, or external font CDNs. We transmit data only to the service providers strictly needed for app features:',
            ],
            bullets: [
              'Cloudflare Workers & Edge Hosting: Serves the web application and API edge proxy (quotapay.me / api.quotapay.me).',
              'Supabase (Authentication & Database): Stores user authentication credentials and synchronized bill/participant records.',
              'Google Gemini AI API (via Quota Pay Backend Proxy): Processes user-uploaded receipt images on demand to extract structured receipt line items.',
              'Stripe (Payment Checkout SDK — loaded lazily at checkout): Handles card/digital wallet checkout sessions and Stripe fraud signals when you initiate card payment.',
              'Satispay / External Messaging Links (WhatsApp, Telegram): External deep links or share URLs opened only when explicitly clicked by the user.',
              'Expo Updates (Native Mobile): Delivers over-the-air runtime bundle updates on Android/iOS.',
              'International Transfers: Where any sub-processor transfers data outside the EEA, transfers rely on EU Standard Contractual Clauses (SCCs) or applicable adequacy decisions (such as the EU-U.S. Data Privacy Framework where certified). [TODO: VERIFY_DPA_AND_DATA_RESIDENCY_WITH_PROVIDERS].',
            ],
          },
          {
            heading: '5. Data Retention Periods',
            paragraphs: [
              'Account and bill records remain stored while your account is active and for [TODO: RETENTION_PERIOD_DAYS_OR_MONTHS] after deletion request, unless longer retention is required by Italian/EU civil or tax law. Browser authentication cookies expire after 365 days or upon sign-out. Guest tab state in sessionStorage clears when you close the browser tab.',
            ],
          },
          {
            heading: '6. Your Rights under GDPR & Right to Lodge a Complaint',
            paragraphs: [
              'Under Articles 15–22 of Regulation (EU) 2016/679 (GDPR), you have the right to request access to your personal data, rectification of inaccurate data, erasure ("right to be forgotten"), restriction of processing, data portability, objection to processing, and withdrawal of consent at any time.',
              'To exercise these rights, write to [TODO: SUPPORT_EMAIL] or [TODO: DPO_EMAIL]. You also have the right to lodge a complaint with the Italian Data Protection Authority (Garante per la protezione dei dati personali, Piazza Venezia 11, 00187 Roma, www.garanteprivacy.it) or your local EU supervisory authority.',
            ],
          },
        ],
      };

    case 'terms':
      return {
        title: 'Terms & Conditions of Service',
        subtitle: 'Rules governing access to Quota Pay and split-bill tools.',
        lastUpdated: 'Last updated: [TODO: EFFECTIVE_DATE]',
        sections: [
          {
            heading: '1. Service Scope & Operator Information',
            paragraphs: [
              'Quota Pay is operated by [TODO: LEGAL_ENTITY_NAME], registered at [TODO: REGISTERED_ADDRESS], VAT / Tax ID [TODO: VAT_OR_TAX_ID] ("Operator"). Quota Pay provides digital tools to scan receipts, divide expenses among participants, generate shareable split links, and display payment options.',
            ],
          },
          {
            heading: '2. Payment Facilitation & No Banking License Notice',
            paragraphs: [
              'Unless expressly stated otherwise, Quota Pay is not a bank, credit institution, or electronic money issuer. Peer-to-peer SEPA IBAN transfers and Satispay redirects occur directly between participants and organizers outside Quota Pay’s custody. Card and wallet transactions processed via Stripe are subject to Stripe’s terms and merchant onboarding requirements ([TODO: CONFIRM_STRIPE_CONNECT_OR_MERCHANT_OF_RECORD_ROLE]).',
            ],
          },
          {
            heading: '3. AI Receipt Scanning (OCR) Accuracy Disclaimer',
            paragraphs: [
              'Quota Pay uses automated artificial intelligence models to extract merchant names, totals, taxes, and line items from receipt photos. Automated OCR outputs are provided purely as a convenience aid and may contain errors, misread digits, or omitted discounts.',
              'You remain solely responsible for inspecting, verifying, and correcting all parsed amounts, currencies, and participant allocations before sharing a split or making any payment.',
            ],
          },
          {
            heading: '4. Account & Guest Responsibilities',
            paragraphs: [
              'You must provide accurate information when creating an account, keep your credentials confidential, and ensure you have permission before uploading receipts containing third-party personal data or sharing participant names/payment details.',
              'You agree not to use Quota Pay for unlawful transactions, fraudulent claims, money laundering, or automated scraping/abuse of our APIs.',
            ],
          },
          {
            heading: '5. Intellectual Property & Limitation of Liability',
            paragraphs: [
              'All Quota Pay software, interface components, and branding remain the property of [TODO: LEGAL_ENTITY_NAME] or its licensors. To the maximum extent permitted by applicable law, Quota Pay is provided "as is" without guarantees of uninterrupted availability.',
              'Nothing in these Terms excludes or limits liability for fraud, willful misconduct, gross negligence, or mandatory statutory rights granted to consumers under the Italian Consumer Code (D.Lgs. 206/2005) and EU law.',
            ],
          },
          {
            heading: '6. Governing Law & Jurisdiction',
            paragraphs: [
              'These Terms are governed by the laws of [TODO: GOVERNING_LAW_COUNTRY] (for consumers residing in the EU, mandatory consumer protection rules of their country of habitual residence remain unaffected). Any dispute not subject to mandatory consumer forum jurisdiction shall be submitted to the courts of [TODO: GOVERNING_COURT_CITY].',
            ],
          },
        ],
      };

    case 'cookies':
      return {
        title: 'Cookie & Local Storage Policy',
        subtitle: 'Complete inventory of cookies, localStorage, and sessionStorage used by Quota Pay.',
        lastUpdated: 'Last updated: [TODO: EFFECTIVE_DATE]',
        sections: [
          {
            heading: '1. Overview (ePrivacy & Garante Privacy Compliance)',
            paragraphs: [
              'Quota Pay does NOT use analytics trackers (such as Google Analytics, Mixpanel, or PostHog), advertising pixels (such as Meta Pixel), or external Google Fonts CDNs. Non-essential preference storage and third-party payment SDK preloading on web are controlled via your Cookie Preferences.',
            ],
          },
          {
            heading: '2. Strictly Necessary Cookies & Storage',
            paragraphs: [
              'These keys are strictly required to authenticate users, keep active bill splits working, verify OTA bundles, and remember your consent choice:',
            ],
            bullets: [
              'quota_auth_v3_storage (localStorage + 365-day SameSite=Lax cookie): Stores authenticated user state and session backup.',
              'quota_session_v3_cookie (localStorage + 365-day SameSite=Lax cookie): Restores active sign-in session across reloads.',
              'quota_accounts_vault_v3 (localStorage): PBKDF2-salted encrypted cache (qenc_v1) for fast account switching.',
              'quota_bills_storage (localStorage): Stores local bill drafts and split state.',
              'quota_guest_session_<billId> (sessionStorage): Temporary per-tab guest participant selection while claiming items.',
              'sb-*-auth-token (localStorage): Supabase GoTrue client authentication token.',
              'quota_ota_runtime_meta_v1 (localStorage): Over-the-air runtime version and recovery check metadata.',
              'quota_cookie_consent_v1 (localStorage + SameSite=Lax cookie): Records your cookie/consent choices.',
            ],
          },
          {
            heading: '3. Preferences Storage (User-Controlled)',
            paragraphs: [
              'Used to remember UI customization choices across visits:',
            ],
            bullets: [
              'quota_language_storage (localStorage): Stores selected app language (en, it, tr, es, de, fr).',
              'quota_theme_storage (localStorage): Stores selected dark or light theme mode.',
            ],
          },
          {
            heading: '4. Third-Party Payment SDKs (Checkout-Only)',
            paragraphs: [
              'Quota Pay loads Stripe.js (@stripe/stripe-js) ONLY when you open a card/wallet checkout flow (never on initial landing or browsing). When active, Stripe may set fraud-prevention and session identifiers (such as __stripe_mid and __stripe_sid) necessary to process your payment securely.',
            ],
          },
          {
            heading: '5. Analytics & Marketing Trackers',
            paragraphs: [
              'Currently active: NONE (0 analytics cookies, 0 advertising cookies).',
            ],
          },
        ],
      };

    case 'refunds':
      return {
        title: 'Refund & Cancellation Policy',
        subtitle: 'Fee disclosures, peer-to-peer settlements, and EU 14-day withdrawal rights.',
        lastUpdated: 'Last updated: [TODO: EFFECTIVE_DATE]',
        sections: [
          {
            heading: '1. Platform Pricing & Fee Model',
            paragraphs: [
              '[TODO: PLATFORM_FEE_DISCLOSURE_OR_FREE_TIER — Specify clearly whether Quota Pay charges a platform service fee, subscription fee, or is currently offered free of platform charges while standard Stripe/payment network fees may apply].',
            ],
          },
          {
            heading: '2. Peer-to-Peer Transfers vs. Processed Charges',
            paragraphs: [
              'Manual SEPA bank transfers (IBAN) and Satispay P2P tag payments happen directly between you and the bill organizer outside Quota Pay’s custody. To reverse or adjust a direct bank or Satispay transfer, you must contact the bill organizer directly or your bank/payment provider.',
              'For card or wallet charges processed via Stripe, refunds for duplicate payments, calculation errors, or unauthorized charges can be requested by contacting both the organizer and [TODO: SUPPORT_EMAIL] with the bill ID and transaction reference.',
            ],
          },
          {
            heading: '3. EU 14-Day Right of Withdrawal (Codice del Consumo Art. 52–59)',
            paragraphs: [
              'If you purchase a paid digital service or subscription directly from [TODO: LEGAL_ENTITY_NAME] as an EU consumer, you generally have the right to withdraw within 14 calendar days without giving any reason.',
              'Withdrawal Exception Notice: Under Art. 59(1)(a) and (o) of the Italian Consumer Code (D.Lgs. 206/2005) and EU Directive 2011/83/EU, the right of withdrawal does not apply once a service or digital payment execution has been fully performed after your prior express request and acknowledgment that you lose the right of withdrawal upon full performance.',
            ],
          },
          {
            heading: '4. Account Cancellation & Dispute Resolution',
            paragraphs: [
              'You may stop using Quota Pay or request account closure at any time via [TODO: SUPPORT_EMAIL]. EU consumers may also seek out-of-court dispute resolution through certified Alternative Dispute Resolution (ADR) bodies in Italy/EU.',
            ],
          },
        ],
      };

    case 'legal':
    default:
      return {
        title: 'Business Details & Legal Notice',
        subtitle: 'Mandatory operator identification under EU E-Commerce Directive & Italian law.',
        lastUpdated: 'Last updated: [TODO: EFFECTIVE_DATE]',
        sections: [
          {
            heading: 'Operator & Company Information',
            paragraphs: [
              'Pursuant to Directive 2000/31/EC, Italian D.Lgs. 70/2003, and Art. 2250 of the Italian Civil Code:',
            ],
            bullets: [
              'Legal Entity / Operator Name: [TODO: LEGAL_ENTITY_NAME]',
              'Legal Form: [TODO: LEGAL_FORM_E_G_SRL]',
              'Registered Office Address: [TODO: REGISTERED_ADDRESS]',
              'VAT Number (Partita IVA) / Tax ID: [TODO: VAT_OR_TAX_ID]',
              'Company Registration / Fiscal Code: [TODO: COMPANY_REGISTRATION_NUMBER]',
              'REA Number & Chamber of Commerce: [TODO: REA_NUMBER_AND_CHAMBER]',
              'Share Capital (if applicable): [TODO: SHARE_CAPITAL_EUR]',
              'Customer Support Email: [TODO: SUPPORT_EMAIL]',
              'Certified Email (PEC): [TODO: PEC_EMAIL]',
              'Data Protection Officer (DPO): [TODO: DPO_EMAIL]',
            ],
          },
          {
            heading: 'Regulatory & Accessibility Contact',
            paragraphs: [
              'For legal notices, GDPR data subject requests, intellectual property inquiries, or accessibility feedback under the European Accessibility Act (Directive (EU) 2019/882), contact [TODO: SUPPORT_EMAIL] or [TODO: PEC_EMAIL].',
            ],
          },
        ],
      };
  }
};

export const LegalPageScreen: React.FC<LegalPageScreenProps> = ({
  page,
  onBack,
  onSelectPage,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { openPreferences } = useConsentStore();

  const content = getLegalContent(page);

  const navTabs: { id: LegalPageTarget; label: string }[] = [
    { id: 'privacy', label: t('legal_privacy', 'Privacy') },
    { id: 'terms', label: t('legal_terms', 'Terms') },
    { id: 'cookies', label: t('legal_cookies', 'Cookies') },
    { id: 'refunds', label: t('legal_refunds', 'Refunds') },
    { id: 'legal', label: t('legal_notice', 'Legal Notice') },
  ];

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={content.title}
        showBack
        onBack={onBack}
        hideLanguageSelector={false}
        hideThemeToggle={false}
      />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.maxWidthWrap}>
          <View
            accessibilityRole="tablist"
            style={[styles.tabBar, { borderColor: colors.border, backgroundColor: colors.surface }]}
          >
            {navTabs.map((tab) => {
              const isActive = tab.id === page;
              return (
                <TouchableOpacity
                  key={tab.id}
                  onPress={() => onSelectPage(tab.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  style={[
                    styles.tabButton,
                    {
                      backgroundColor: isActive ? colors.surfaceElevated : 'transparent',
                      borderColor: isActive ? colors.accent : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      { color: isActive ? colors.textPrimary : colors.textSecondary },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={[styles.heroCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text accessibilityRole="header" style={[styles.pageTitle, { color: colors.textPrimary }]}>
              {content.title}
            </Text>
            <Text style={[styles.pageSubtitle, { color: colors.textSecondary }]}>
              {content.subtitle}
            </Text>
            <Text style={[styles.updatedText, { color: colors.textTertiary }]}>
              {content.lastUpdated}
            </Text>

            {page === 'cookies' && Platform.OS === 'web' && (
              <TouchableOpacity
                onPress={openPreferences}
                accessibilityRole="button"
                style={[styles.manageCookiesBtn, { borderColor: colors.accent, backgroundColor: colors.accentLight }]}
              >
                <Text style={[styles.manageCookiesText, { color: colors.accent }]}>
                  {t('cookie_preferences_btn', 'Manage Cookie Preferences')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {content.sections.map((section) => (
            <View
              key={section.heading}
              style={[styles.sectionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <Text accessibilityRole="header" style={[styles.sectionHeading, { color: colors.textPrimary }]}>
                {section.heading}
              </Text>
              {section.paragraphs.map((p, idx) => (
                <Text key={idx} style={[styles.paragraph, { color: colors.textSecondary }]}>
                  {p}
                </Text>
              ))}
              {section.bullets && (
                <View style={styles.bulletList}>
                  {section.bullets.map((b, idx) => (
                    <Text key={idx} style={[styles.bulletItem, { color: colors.textSecondary }]}>
                      • {b}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          ))}

          <LegalFooter onOpenLegal={onSelectPage} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 40,
    alignItems: 'center',
  },
  maxWidthWrap: {
    width: '100%',
    maxWidth: 780,
    gap: 14,
  },
  tabBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    padding: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  tabButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 38,
    justifyContent: 'center',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
  },
  heroCard: {
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '800',
    lineHeight: 30,
  },
  pageSubtitle: {
    fontSize: 15,
    lineHeight: 22,
  },
  updatedText: {
    fontSize: 12,
    fontWeight: '600',
  },
  manageCookiesBtn: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 40,
    justifyContent: 'center',
  },
  manageCookiesText: {
    fontSize: 13,
    fontWeight: '700',
  },
  sectionCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 24,
  },
  paragraph: {
    fontSize: 14,
    lineHeight: 22,
  },
  bulletList: {
    gap: 8,
    paddingLeft: 4,
  },
  bulletItem: {
    fontSize: 14,
    lineHeight: 21,
  },
});
