# Quota Pay — Legal, Privacy, Accessibility & Content-Hygiene Compliance Audit

**Branch:** `chore/legal-compliance-and-a11y`  
**Audit Scope:** Full static and functional inspection of all screens, routes, storage keys, authentication flows, payment SDKs, AI OCR endpoints, i18n copy, UI components, and bundled static assets across web (`quotapay.me`) and native mobile (`ios` / `android`).

---

## 1. Checklist of Changes Implemented

### Legal Pages, Routes & Persistent Footer
- **`src/screens/LegalPageScreen.tsx` (Created):** Implemented 5 dedicated, scrollable, accessible legal & policy screens tailored to EU / Italian law (GDPR, ePrivacy / Garante Privacy guidelines, EU Consumer Rights Directive / *Codice del Consumo*, *D.Lgs. 70/2003*, *Art. 2250 Codice Civile*):
  - **Privacy Policy (`/privacy`):** Grounded in actual codebase behavior (profile/account inputs, optional IBAN/Satispay tag, receipt images sent to Gemini AI proxy, Supabase Auth & PostgreSQL sync, Cloudflare Workers edge hosting, Stripe checkout-only SDK, Expo Updates, GDPR Art. 6 lawful bases, Art. 15–22 rights, and *Garante per la protezione dei dati personali* supervisory complaint details).
  - **Terms & Conditions (`/terms`):** Service scope, no-banking-license clarification, mandatory **AI / OCR receipt accuracy disclaimer** requiring users to verify parsed totals and line items, acceptable use, EU mandatory consumer protection carve-out, and governing law placeholders.
  - **Cookie & Storage Policy (`/cookies`):** Complete inventory of all `cookie`, `localStorage`, and `sessionStorage` keys used by Quota Pay plus interactive trigger to reopen Cookie Preferences on web.
  - **Refund & Cancellation Policy (`/refunds`):** Distinguishes direct peer-to-peer transfers (SEPA IBAN / Satispay) from card charges processed via Stripe, documents platform pricing placeholders, and sets out the EU 14-day right of withdrawal + Art. 59(1)(a)/(o) immediate digital service execution notice.
  - **Business Details & Legal Notice (`/legal` & `/contact`):** Structured statutory company disclosure grid using explicit `[TODO: ...]` placeholders.
- **`src/components/common/LegalFooter.tsx` (Created):** Persistent semantic footer (`role="contentinfo"`) linking to Privacy, Terms, Cookies, Refunds, Legal Notice & Contact, and Cookie Preferences (`onOpenLegal` + `openPreferences()`), rendered across `AuthScreen`, `HomeScreen`, `ProfileScreen`, `GuestClaimScreen`, `SplitPaymentScreen`, and `LegalPageScreen`.
- **`src/navigation/RootNavigator.tsx` & `src/App.tsx` (Modified):**
  - Added direct URL routing for `/privacy`, `/terms`, `/cookies`, `/refunds`, `/legal`, and `/contact` (`pushState` + `popstate`), accessible even when unauthenticated and bypassing the splash reveal on direct navigation.
  - Added semantic `role="main"` landmark around main route content.

### Cookie Consent, Third-Party Script Gating & Data Minimization
- **`src/store/useConsentStore.ts` (Created):** Persists web privacy/storage consent under `quota_cookie_consent_v1` with `preferencesAllowed`, `paymentSdksAllowed`, and `hasDecided` flags.
- **`src/components/common/CookieConsentBanner.tsx` (Created):** GDPR / Garante Privacy compliant banner & Customize modal featuring equally prominent **Reject All**, **Customize**, and **Accept All** buttons, Escape-key close support, `role="dialog"`, and `aria-modal`.
- **`src/App.tsx`, `src/screens/SplitPaymentScreen.tsx` & `src/hooks/usePaymentSheet.ts` (Modified):** Removed eager `StripeService.initialize()` from app startup (`App.tsx`) so `@stripe/stripe-js` is never loaded on landing/auth pages; preloading on checkout is gated behind `paymentSdksAllowed` consent on web, and when declined, Stripe.js initializes strictly on-demand only when the user explicitly clicks a card/wallet payment button (`usePaymentSheet.ts`).
- **`src/screens/AuthScreen.tsx` (Modified):**
  - Labeled `Phone` explicitly as **(Optional)** during registration.
  - Added an **unchecked-by-default** required checkbox accepting Terms & Conditions and acknowledging the Privacy Policy before completing email signup (`testID="auth-terms-checkbox"`).

### Accessibility Remediation (WCAG 2.1 Level AA & European Accessibility Act)
- **`src/config/theme.ts` (Modified):** Updated color tokens for >= 4.5:1 normal-text / >= 3:1 UI contrast:
  - Dark mode: `textTertiary` `#64748B` -> `#94A3B8`, `crimson` `#EF4444` -> `#F87171`.
  - Light mode: `textTertiary` `#94A3B8` -> `#64748B`, `accent` `#059669` -> `#047857`, `amber` `#D97706` -> `#B45309`, `satispayRed` `#FA4B53` -> `#D92638`.
- **`src/components/common/Button.tsx` (Modified):** Used high-contrast `#FFFFFF` label/spinner on light-mode primary emerald buttons (`#047857`) and `#000000` on dark mode (`#00D589`), plus `accessibilityRole="button"`, `accessibilityLabel`, and `accessibilityState`.
- **`public/index.html` (Modified):** Added global `:focus-visible` keyboard focus outline rules (`2px solid #00D589`) for interactive elements, links, inputs, tabs, and checkboxes.
- **`src/components/common/Header.tsx`, `OneUIBottomNav.tsx`, `FloatingBottomModal.tsx`, `CustomAlertModal.tsx`, `AuthScreen.tsx`, `ProfileScreen.tsx` (Modified):**
  - Added semantic landmarks (`banner`, `navigation`, `main`, `contentinfo`), `tablist` / `tab` roles (`accessibilityState={{ selected }}`), `dialog` + `aria-modal="true"` on modals, Escape-to-dismiss handlers on web, `aria-hidden` / `accessibilityElementsHidden` on decorative icons, descriptive `accessibilityLabel`s on icon-only buttons, and `aria-describedby` / `accessibilityLiveRegion="polite"` error associations on auth form errors.

### Content Integrity & Claims Remediation
- **`src/i18n/translations.ts` (Modified across all 6 languages: `it`, `tr`, `en`, `es`, `de`, `fr`):**
  - Removed unverified **`"PCI-DSS Level 1 certified & PSD2 compliant"`** claims (`securityBadgeText`) and replaced with factual copy stating card checkout is processed via Stripe and advising users to verify amounts.
  - Removed unverified **`"settlement in 10s"`** / **`"verified with Stripe Connect"`** guarantees (`sepaComplianceText`, `sepaInstantBtnSub`, `accountReadyDesc`) and replaced with accurate descriptions of direct SEPA IBAN payment instructions.
- **`src/screens/ProfileScreen.tsx` (Modified):**
  - Gated the `"Verified Account"` badge strictly behind `user?.kycStatus === 'verified'` instead of showing it unconditionally to all logged-in users.
  - Replaced hardcoded fallback IBAN/bank strings (`Intesa Sanpaolo S.p.A.` / `IT60X0542811101000000123456`) with neutral unconfigured prompts.

---

## 2. Action Required Before Launch (`[TODO]` Placeholders)

Search the repository for `[TODO:` (primarily in `src/screens/LegalPageScreen.tsx` and `src/components/common/LegalFooter.tsx`) and replace every placeholder with verified corporate information before production launch:

| Placeholder | Where Used | Purpose |
|---|---|---|
| `[TODO: LEGAL_ENTITY_NAME]` | `LegalFooter.tsx`, `LegalPageScreen.tsx` (Privacy, Terms, Refunds, Legal Notice) | Full registered company / sole trader name |
| `[TODO: LEGAL_FORM_E_G_SRL]` | `LegalPageScreen.tsx` (Privacy, Legal Notice) | Legal entity form (e.g., S.r.l., S.r.l.s., Ditta Individuale) |
| `[TODO: REGISTERED_ADDRESS]` | `LegalFooter.tsx`, `LegalPageScreen.tsx` (Privacy, Terms, Legal Notice) | Physical registered office address (*sede legale*) |
| `[TODO: VAT_OR_TAX_ID]` | `LegalFooter.tsx`, `LegalPageScreen.tsx` (Privacy, Terms, Legal Notice) | Italian *Partita IVA* / EU VAT number |
| `[TODO: COMPANY_REGISTRATION_NUMBER]` | `LegalPageScreen.tsx` (Legal Notice) | *Codice Fiscale* / *Registro Imprese* number |
| `[TODO: REA_NUMBER_AND_CHAMBER]` | `LegalPageScreen.tsx` (Legal Notice) | *Numero REA* & *Camera di Commercio* |
| `[TODO: SHARE_CAPITAL_EUR]` | `LegalPageScreen.tsx` (Legal Notice) | Paid-in share capital (*capitale sociale versato*, required by Art. 2250 c.c. for S.r.l./S.p.A.) |
| `[TODO: SUPPORT_EMAIL]` | `LegalFooter.tsx`, `LegalPageScreen.tsx` (all policies) | Monitored privacy, consumer support & EAA accessibility email |
| `[TODO: PEC_EMAIL]` | `LegalPageScreen.tsx` (Privacy, Legal Notice) | Certified email (*Posta Elettronica Certificata*) required in Italy |
| `[TODO: DPO_EMAIL]` | `LegalPageScreen.tsx` (Privacy, Legal Notice) | Data Protection Officer email (or state "N/A if not legally required") |
| `[TODO: EFFECTIVE_DATE]` | `LegalPageScreen.tsx` (all policies) | Publication / effective date of policies |
| `[TODO: RETENTION_PERIOD_DAYS_OR_MONTHS]` | `LegalPageScreen.tsx` (Privacy) | Exact retention period for deleted accounts, receipts & logs |
| `[TODO: VERIFY_DPA_AND_DATA_RESIDENCY_WITH_PROVIDERS]` | `LegalPageScreen.tsx` (Privacy) | Confirmation of signed DPAs & EU/US transfer mechanisms with Supabase, Cloudflare, Google Gemini, Stripe, Expo |
| `[TODO: CONFIRM_STRIPE_CONNECT_OR_MERCHANT_OF_RECORD_ROLE]` | `LegalPageScreen.tsx` (Terms) | Clarify whether Quota Pay acts as technical software provider, marketplace/Stripe Connect platform, or merchant |
| `[TODO: PLATFORM_FEE_DISCLOSURE_OR_FREE_TIER]` | `LegalPageScreen.tsx` (Refunds) | Exact platform fee schedule or explicit free-tier statement |
| `[TODO: GOVERNING_LAW_COUNTRY]` | `LegalPageScreen.tsx` (Terms) | Applicable governing law (e.g., "Italy") |
| `[TODO: GOVERNING_COURT_CITY]` | `LegalPageScreen.tsx` (Terms) | Competent non-consumer court city |

---

## 3. Storage, Third-Party Script & Asset Copyright Inventory

### Observed Storage Keys & Cookies
- **Strictly Necessary:** `quota_auth_v3_storage`, `quota_session_v3_cookie`, `quota_accounts_vault_v3`, `quota_bills_storage`, `quota_guest_session_<billId>` (`sessionStorage`), `sb-*-auth-token`, `quota_ota_runtime_meta_v1`, `quota_cookie_consent_v1`.
- **Preferences:** `quota_language_storage`, `quota_theme_storage`.
- **Checkout-Only Third-Party SDKs:** Stripe.js (`@stripe/stripe-js`, `__stripe_mid` / `__stripe_sid` when card checkout opens).
- **Analytics / Marketing Trackers Found:** **None** (0 occurrences of Google Analytics, Meta Pixel, PostHog, Mixpanel, Sentry, or Google Fonts CDNs in `src/` or `public/`).

### Asset & Media Copyright Inventory
- **Local Brand PNGs (`assets/` & `public/`):**
  - `assets/adaptive-icon.png`, `assets/favicon.png`, `assets/icon.png`, `assets/quota-emblem.png`, `assets/quota-logo.original.png`, `assets/quota-logo.png`, `assets/quota-text.png`, `assets/splash-icon.png`
  - `public/apple-touch-icon.png`, `public/icon-192.png`, `public/icon-512.png`
  - **Status:** Brand assets assumed owned by the Quota Pay operator — **verify design ownership / font license embedded inside `quota-text.png` and logo artwork**.
- **UI Icon Libraries & Inline SVGs:**
  - `lucide-react-native` (ISC License).
  - Custom components (`AppleBrandIcon.tsx`, `GoogleBrandIcon.tsx`, `SatispayBrandIcon.tsx`): Third-party payment marks — ensure usage follows Apple Pay, Google Pay, and Satispay brand guidelines once commercial agreements are active.
- **External Stock Images / External Font CDNs:** None active in `src/` or `public/`. (User profile `avatarUrl` may hold user-supplied/OAuth-supplied URLs.)

---

## 4. Applicable Local Law & High-Risk Flags (Italy / EU)

1. **HIGH RISK — Payment Intermediation & PSD2 / AML Compliance:**
   - Quota Pay orchestrates bill splitting via Stripe, displays peer-to-peer SEPA IBAN instructions (`SepaPayoutService.ts`), and deep-links to Satispay (`SatispayService.ts`). If Quota Pay collects funds into its own account and settles out to organizers (or charges commission on fund flows), that may constitute regulated payment services under **EU PSD2 (Directive (EU) 2015/2366)** / **Italian D.Lgs. 11/2010** requiring Bank of Italy authorization or reliance on a regulated partner (e.g., **Stripe Connect** with proper KYC onboarding).
   - **Action:** Confirm legal architecture with fintech counsel and disclose exact payment flow role in `/terms` (`[TODO: CONFIRM_STRIPE_CONNECT_OR_MERCHANT_OF_RECORD_ROLE]`).
2. **HIGH RISK — Self-Service GDPR Art. 17 Account & Receipt Erasure Endpoint:**
   - `ProfileScreen` provides Sign Out (`logout()`), and `/privacy` instructs users to email `[TODO: SUPPORT_EMAIL]` for erasure, but there is currently no self-service **"Delete Account & Data"** flow backed by a server endpoint purging Supabase user records, synced bills, and cached receipts.
   - **Action:** Implement an authenticated `DELETE /api/account` endpoint (and Supabase cascade deletion) plus in-app account deletion button before commercial launch, and automate receipt image non-retention / TTL purge.
3. **MEDIUM-HIGH RISK — Receipt Photos, Third-Party Personal Data & EU AI Act Transparency:**
   - Users upload photos of restaurant/retail receipts to an AI proxy (`GeminiReceiptService.ts` -> Google Gemini). Receipts can occasionally contain personal data (card last-4 digits, loyalty names, VAT/tax IDs).
   - **Action:** Execute Data Processing Agreements (DPAs) with **Google (Gemini API — ensure zero-data-retention / non-training tier)**, **Supabase**, and **Cloudflare**; avoid storing raw receipt photos longer than necessary for OCR; retain the prominent AI verification disclaimer implemented in `/terms`.
4. **MEDIUM RISK — Italian *Codice Civile* Art. 2250 & *D.Lgs. 70/2003* Mandatory Footer Disclosures:**
   - Italian S.r.l. / S.p.A. websites MUST publish registered name, registered office, *Partita IVA*, REA & Chamber of Commerce, fiscal code, share capital, and liquidation status (if applicable) directly on the site.
   - **Action:** Populate all `[TODO: ...]` company fields immediately upon business entity setup.
5. **MEDIUM RISK — European Accessibility Act (Directive (EU) 2019/882) Full Screen-Reader & Keyboard Audit:**
   - Core navigation, theme contrast tokens, `:focus-visible`, buttons, modals, auth inputs, and all new legal pages were remediated in this pass. Full manual screen-reader (NVDA / VoiceOver / TalkBack) walkthrough on secondary screens (`ItemizerScreen`, `ManualBillBuilderScreen`, `ScannerScreen`, `BillVerificationScreen`) is recommended prior to June 2025+ EU EAA enforcement audits.

---

## 5. Google Play Store Pre-Flight Hardening (December 2026)

- **Android App Bundle (`.aab`) & API 36 / 16 KB Page Size:** `eas.json` `production` profile builds `"app-bundle"` with `"autoIncrement": true` and `"credentialsSource": "remote"`. `plugins/withAndroidModifiers.js` pins `compileSdkVersion = 36` and `targetSdkVersion = 36` and enforces `packaging.jniLibs.useLegacyPackaging = false` for 16 KB alignment.
- **Restricted Permissions Blocked:** `app.json` removes `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, and `REQUEST_INSTALL_PACKAGES`, and explicitly blocks `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, and `READ_CONTACTS` via `expo.android.blockedPermissions`. Gallery selection uses Android's system Photo Picker (`expo-image-picker`).
- **In-App & Web Account Deletion:** Implemented `supabase/functions/delete-account/index.ts`, wired `Profile -> Delete Account` (`AuthService.deleteAccount` / `useAuthStore.deleteAccount`), and published `public/delete-account.html` (`/delete-account`), linked from `public/privacy.html` and `LegalPageScreen.tsx`.
- **Production Hygiene & Default Theme:** `PaymentTestModeBanner.tsx` and `GeminiApiKeyModal.tsx` return `null` when `!__DEV__`, `useThemeStore.ts` defaults first-time installs to `'amber'`, and `public/privacy.html` discloses immediate OCR receipt image discard, external P2P deep-links (`Revolut.me`, `PayPal.Me`, `Wise`, SEPA EPC QR), and push tokens.
