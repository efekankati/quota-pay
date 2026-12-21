import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Mail,
  RefreshCw,
  Smartphone,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleUpper } from '../utils/localeText';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { QuotaLogo } from '../components/common/QuotaLogo';

interface EmailConfirmScreenProps {
  tokenHash: string | null;
  type: string | null;
  confirmedParam?: boolean;
  pendingEmail?: string | null;
  onContinueToApp: () => void;
  onGoToSignIn: () => void;
}

type ConfirmStatus =
  | 'pending_confirmation'
  | 'ready'
  | 'verifying'
  | 'success'
  | 'already_verified'
  | 'error';

const RESEND_COOLDOWN_SECONDS = 60;

function detectMobileWebPlatform(): 'android' | 'ios' | 'desktop' {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'desktop';
}

export const EmailConfirmScreen: React.FC<EmailConfirmScreenProps> = ({
  tokenHash,
  type,
  confirmedParam = false,
  pendingEmail = null,
  onContinueToApp,
  onGoToSignIn,
}) => {
  const { colors, mode } = useThemeStore();
  const { t, language } = useLanguageStore();
  const isDark = mode === 'dark';
  const mobileWebPlatform = useMemo(() => detectMobileWebPlatform(), []);
  const isMobileWeb = Platform.OS === 'web' && mobileWebPlatform !== 'desktop';

  const normalizedPendingEmail = useMemo(
    () => (pendingEmail ? pendingEmail.trim().toLowerCase() : ''),
    [pendingEmail]
  );

  const initialStatus: ConfirmStatus = useMemo(() => {
    if (confirmedParam && !tokenHash) return 'success';
    if (tokenHash) {
      // Require an explicit user tap on BOTH Web and Native so email scanners and
      // Android link previewers cannot consume single-use tokens on prefetch.
      return 'ready';
    }
    if (normalizedPendingEmail) return 'pending_confirmation';
    return 'already_verified';
  }, [confirmedParam, tokenHash, normalizedPendingEmail]);

  const [status, setStatus] = useState<ConfirmStatus>(initialStatus);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(() => {
    if (confirmedParam && !tokenHash) {
      return useAuthStore.getState().user?.email || null;
    }
    return null;
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpEmailInput, setOtpEmailInput] = useState(normalizedPendingEmail);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(normalizedPendingEmail ? RESEND_COOLDOWN_SECONDS : 0);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<string | null>(null);

  useEffect(() => {
    setStatus(initialStatus);
  }, [initialStatus]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const runVerification = useCallback(async () => {
    if (!tokenHash) {
      setStatus(normalizedPendingEmail ? 'pending_confirmation' : 'already_verified');
      return;
    }
    setStatus('verifying');
    setErrorMessage(null);

    const res = await useAuthStore.getState().verifyEmailConfirmation(tokenHash, type);
    if (res.success && res.user) {
      setVerifiedEmail(res.user.email || null);
      setStatus('success');
      if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history?.replaceState) {
        try {
          window.history.replaceState({}, '', '/auth/confirm?confirmed=1');
        } catch {}
      }
      return;
    }

    if (res.alreadyVerified) {
      setErrorMessage(
        res.error ||
          t(
            'alreadyVerifiedDesc',
            'Your email may already be confirmed (some mail apps scan links automatically). Open QuotaPay and sign in with your email and password.'
          )
      );
      setStatus('already_verified');
      return;
    }

    setErrorMessage(
      res.error ||
        t('verifyEmailGenericError', 'We could not verify your email. Please try signing in.')
    );
    setStatus('error');
  }, [normalizedPendingEmail, t, tokenHash, type]);

  const handleVerifyOtp = useCallback(async () => {
    const targetEmail = (normalizedPendingEmail || otpEmailInput).trim().toLowerCase();
    const cleanCode = otpCode.replace(/\D+/g, '').slice(0, 6);
    setOtpError(null);
    if (!targetEmail || !targetEmail.includes('@')) {
      setOtpError(t('invalidEmailError', 'Please enter a valid email address'));
      return;
    }
    if (cleanCode.length !== 6) {
      setOtpError(t('otpInvalidLength', 'Enter the 6-digit code from your email.'));
      return;
    }
    setOtpBusy(true);
    try {
      const res = await useAuthStore.getState().verifyEmailOtpCode(targetEmail, cleanCode);
      if (res.success && res.user) {
        setVerifiedEmail(res.user.email || targetEmail);
        setStatus('success');
        return;
      }
      if (res.alreadyVerified) {
        setErrorMessage(res.error || null);
        setStatus('already_verified');
        return;
      }
      setOtpError(res.error || t('verifyEmailGenericError', 'We could not verify your code.'));
    } finally {
      setOtpBusy(false);
    }
  }, [normalizedPendingEmail, otpCode, otpEmailInput, t]);

  const handleResendEmail = useCallback(async () => {
    const targetEmail = (normalizedPendingEmail || otpEmailInput).trim().toLowerCase();
    if (!targetEmail || cooldown > 0 || resendBusy) return;
    setResendBusy(true);
    setResendFeedback(null);
    setOtpError(null);
    try {
      const res = await useAuthStore.getState().resendSignupConfirmation(targetEmail);
      if (res.success) {
        setCooldown(RESEND_COOLDOWN_SECONDS);
        setResendFeedback(
          t('resendEmailSent', 'A fresh confirmation email has been sent. Please check your inbox and spam folder.')
        );
      } else {
        setOtpError(
          res.error || t('resendEmailFailed', 'Could not resend email right now. Please try again shortly.')
        );
      }
    } finally {
      setResendBusy(false);
    }
  }, [cooldown, normalizedPendingEmail, otpEmailInput, resendBusy, t]);

  const handleOpenInNativeApp = useCallback(() => {
    if (Platform.OS !== 'web') {
      onContinueToApp();
      return;
    }
    const opts = {
      confirmed: status === 'success' || status === 'already_verified' || confirmedParam,
      tokenHash: status === 'ready' ? tokenHash : null,
      type,
    };
    const customSchemeUrl = DeepLinkService.getAuthConfirmSchemeUri(opts);
    const targetUrl =
      mobileWebPlatform === 'android'
        ? DeepLinkService.getAuthConfirmAndroidIntentUri(opts)
        : customSchemeUrl;

    try {
      if (typeof window !== 'undefined' && window.location) {
        window.location.href = targetUrl;
        return;
      }
    } catch {}
    Linking.openURL(customSchemeUrl).catch(() => {});
  }, [confirmedParam, mobileWebPlatform, onContinueToApp, status, tokenHash, type]);

  const accent = colors.accent || '#D97706';
  const emerald = colors.success || '#059669';
  const softHeroBg =
    status === 'success' || status === 'pending_confirmation'
      ? isDark
        ? 'rgba(16, 185, 129, 0.10)'
        : '#F0FDF4'
      : isDark
        ? 'rgba(217, 119, 6, 0.12)'
        : '#FFFBF0';
  const heroBorder =
    status === 'success' || status === 'pending_confirmation'
      ? isDark
        ? 'rgba(16, 185, 129, 0.28)'
        : '#BBF7D0'
      : isDark
        ? 'rgba(217, 119, 6, 0.30)'
        : '#FDE68A';
  const pageBg = isDark ? colors.background : '#F4F5F7';
  const cardBg = isDark ? colors.surface : '#FFFFFF';
  const cardBorder = isDark ? colors.border : '#E5E7EB';
  const headingColor = isDark ? colors.textPrimary : '#0F172A';
  const bodyColor = isDark ? colors.textSecondary : '#475569';
  const inputBg = isDark ? colors.surfaceElevated : '#FFFFFF';

  return (
    <View style={[styles.outer, { backgroundColor: pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          {/* Header bar */}
          <View style={[styles.headerRow, { borderBottomColor: cardBorder }]}>
            <View style={styles.brandGroup}>
              <QuotaLogo size={28} />
              <Text style={[styles.brandWordmark, { color: headingColor }]}>QuotaPay</Text>
            </View>
            <View
              style={[
                styles.pillBadge,
                {
                  backgroundColor:
                    status === 'pending_confirmation' || status === 'success' ? emerald : accent,
                },
              ]}
            >
              <Text style={styles.pillBadgeText}>
                {toLocaleUpper(
                  status === 'pending_confirmation'
                    ? t('checkEmailBadge', 'Verify Email')
                    : t('confirmEmailBadge', 'Confirm Email'),
                  language
                )}
              </Text>
            </View>
          </View>

          {/* Hero */}
          <View
            style={[
              styles.heroBlock,
              { backgroundColor: softHeroBg, borderBottomColor: heroBorder },
            ]}
          >
            {status === 'pending_confirmation' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <Mail size={26} color={emerald} />
                </View>
                <Text
                  testID="check-email-title"
                  style={[styles.title, { color: headingColor }]}
                >
                  {t('checkEmailTitle', 'Check your email')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {t(
                    'checkEmailDesc',
                    'We sent a confirmation link and a 6-digit code to activate your account:'
                  )}
                </Text>
                {normalizedPendingEmail ? (
                  <View
                    style={[
                      styles.emailChip,
                      {
                        backgroundColor: cardBg,
                        borderColor: heroBorder,
                      },
                    ]}
                  >
                    <Text
                      testID="check-email-address"
                      style={[styles.emailChipText, { color: headingColor }]}
                    >
                      {normalizedPendingEmail}
                    </Text>
                  </View>
                ) : null}

                {/* Optional 6-digit OTP verification fallback */}
                <View style={styles.otpBox}>
                  <Text style={[styles.otpLabel, { color: bodyColor }]}>
                    {t('otpCodePrompt', 'Or enter the 6-digit code from the email')}
                  </Text>
                  <TextInput
                    testID="confirm-otp-input"
                    value={otpCode}
                    onChangeText={(v) => setOtpCode(v.replace(/\D+/g, '').slice(0, 6))}
                    placeholder="123456"
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="number-pad"
                    maxLength={6}
                    textContentType="oneTimeCode"
                    autoComplete="one-time-code"
                    style={[
                      styles.otpInput,
                      {
                        backgroundColor: inputBg,
                        borderColor: otpError ? colors.crimson : cardBorder,
                        color: headingColor,
                      },
                    ]}
                  />
                  {otpError ? (
                    <Text style={[styles.otpErrorText, { color: colors.crimson }]}>{otpError}</Text>
                  ) : null}
                  {resendFeedback ? (
                    <Text style={[styles.resendSuccessText, { color: emerald }]}>
                      {resendFeedback}
                    </Text>
                  ) : null}
                  <TouchableOpacity
                    testID="confirm-otp-submit-btn"
                    style={[
                      styles.primaryBtn,
                      {
                        backgroundColor: emerald,
                        opacity: otpBusy || otpCode.replace(/\D+/g, '').length !== 6 ? 0.65 : 1,
                      },
                    ]}
                    activeOpacity={0.85}
                    disabled={otpBusy}
                    onPress={() => void handleVerifyOtp()}
                    accessibilityRole="button"
                  >
                    {otpBusy ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {t('verifyOtpCodeBtn', 'Verify Code')}
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>

                {/* Resend button with 60s cooldown */}
                <TouchableOpacity
                  testID="resend-confirmation-btn"
                  style={[
                    styles.secondaryBtn,
                    {
                      borderColor: cardBorder,
                      backgroundColor: cardBg,
                      opacity: cooldown > 0 || resendBusy ? 0.6 : 1,
                    },
                  ]}
                  activeOpacity={0.85}
                  disabled={cooldown > 0 || resendBusy}
                  onPress={() => void handleResendEmail()}
                  accessibilityRole="button"
                >
                  {resendBusy ? (
                    <ActivityIndicator size="small" color={headingColor} />
                  ) : (
                    <RefreshCw size={15} color={headingColor} />
                  )}
                  <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                    {cooldown > 0
                      ? t('resendConfirmationCooldown', 'Resend email in {seconds}s').replace(
                          '{seconds}',
                          String(cooldown)
                        )
                      : t('resendConfirmationBtn', 'Resend confirmation email')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  testID="check-email-back-signin-btn"
                  style={[styles.textActionBtn]}
                  activeOpacity={0.8}
                  onPress={onGoToSignIn}
                  accessibilityRole="button"
                >
                  <Text style={[styles.textActionBtnLabel, { color: bodyColor }]}>
                    {t('backToSignInBtn', 'Back to Sign In')}
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {status === 'verifying' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <ActivityIndicator size="small" color={accent} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  {t('confirmingEmailTitle', 'Confirming your email…')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {t(
                    'confirmingEmailDesc',
                    'Clearing any previous session and activating your QuotaPay account securely.'
                  )}
                </Text>
              </>
            )}

            {status === 'ready' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <Mail size={24} color={accent} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  {t('confirmReadyTitle', 'Confirm your email address')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {t(
                    'confirmReadyDesc',
                    'Tap the button below to activate your QuotaPay account. This extra step prevents email scanners from expiring your link.'
                  )}
                </Text>
                <TouchableOpacity
                  testID="confirm-account-btn"
                  style={[styles.primaryBtn, { backgroundColor: accent }]}
                  activeOpacity={0.85}
                  onPress={() => void runVerification()}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryBtnText}>
                    {t('confirmMyAccountBtn', 'Confirm My Account')}
                  </Text>
                </TouchableOpacity>
                {isMobileWeb && (
                  <TouchableOpacity
                    style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                    activeOpacity={0.85}
                    onPress={handleOpenInNativeApp}
                    accessibilityRole="button"
                  >
                    <Smartphone size={16} color={headingColor} />
                    <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                      {t('openInQuotaPayAppBtn', 'Open in QuotaPay App')}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {status === 'success' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <CheckCircle2 size={26} color={emerald} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  {t('emailConfirmedTitle', 'Email confirmed!')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {verifiedEmail
                    ? t(
                        'emailConfirmedWithAddr',
                        'Your account ({email}) is verified and ready. Start scanning receipts and splitting bills.'
                      ).replace('{email}', verifiedEmail)
                    : t(
                        'emailConfirmedDesc',
                        'Your email address is verified and ready. You can now open QuotaPay and sign in to start splitting.'
                      )}
                </Text>

                {isMobileWeb ? (
                  <>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: accent }]}
                      activeOpacity={0.85}
                      onPress={handleOpenInNativeApp}
                      accessibilityRole="button"
                    >
                      <Smartphone size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>
                        {t('openInQuotaPayAppBtn', 'Open in QuotaPay App')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                      activeOpacity={0.85}
                      onPress={verifiedEmail ? onContinueToApp : onGoToSignIn}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                        {t('continueInBrowserBtn', 'Continue in Browser')}
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: emerald }]}
                    activeOpacity={0.85}
                    onPress={verifiedEmail ? onContinueToApp : onGoToSignIn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>
                      {verifiedEmail
                        ? t('startSplittingBtn', 'Start Splitting')
                        : t('signInToQuotaPayBtn', 'Sign In to QuotaPay')}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {status === 'already_verified' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <Info size={24} color={accent} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  {t('alreadyVerifiedTitle', 'Already verified — Sign in')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {errorMessage ||
                    t(
                      'alreadyVerifiedDesc',
                      'Your email may already be confirmed (some mail apps scan links automatically). Open QuotaPay and sign in with your email and password.'
                    )}
                </Text>
                {!normalizedPendingEmail && (
                  <View style={styles.otpBox}>
                    <TextInput
                      value={otpEmailInput}
                      onChangeText={setOtpEmailInput}
                      placeholder={t('emailPlaceholder', 'you@example.com')}
                      placeholderTextColor={colors.textTertiary}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      style={[
                        styles.inlineEmailInput,
                        { backgroundColor: inputBg, borderColor: cardBorder, color: headingColor },
                      ]}
                    />
                  </View>
                )}
                {isMobileWeb ? (
                  <>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: accent }]}
                      activeOpacity={0.85}
                      onPress={handleOpenInNativeApp}
                      accessibilityRole="button"
                    >
                      <Smartphone size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>
                        {t('openInQuotaPayAppBtn', 'Open in QuotaPay App')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                      activeOpacity={0.85}
                      onPress={onGoToSignIn}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                        {t('signInInBrowserBtn', 'Sign In in Browser')}
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: accent }]}
                    activeOpacity={0.85}
                    onPress={onGoToSignIn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>
                      {t('goToSignInBtn', 'Go to Sign In')}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {status === 'error' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(239,68,68,0.14)' }]}>
                  <AlertCircle size={24} color="#DC2626" />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  {t('verifyErrorTitle', 'Verification couldn’t finish')}
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {errorMessage ||
                    t('verifyEmailGenericError', 'Please try again or sign in directly.')}
                </Text>
                {tokenHash && (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: accent }]}
                    activeOpacity={0.85}
                    onPress={() => void runVerification()}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>
                      {t('tryAgainBtn', 'Try Again')}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                  activeOpacity={0.85}
                  onPress={onGoToSignIn}
                  accessibilityRole="button"
                >
                  <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                    {t('backToSignInBtn', 'Back to Sign In')}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {/* Footer info */}
          <View style={styles.footerBlock}>
            <Text style={[styles.footerText, { color: bodyColor }]}>
              {t('needHelpContact', 'Need help? Contact')}{' '}
              <Text style={{ color: accent, fontWeight: '600' }}>support@quotapay.me</Text>
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 18,
    borderBottomWidth: 1,
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandWordmark: {
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  pillBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  pillBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  heroBlock: {
    paddingHorizontal: 24,
    paddingVertical: 30,
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 16,
    maxWidth: 380,
  },
  emailChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 20,
    maxWidth: '100%',
  },
  emailChipText: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  otpBox: {
    width: '100%',
    marginBottom: 10,
    gap: 10,
  },
  otpLabel: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  otpInput: {
    width: '100%',
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 6,
    textAlign: 'center',
    paddingHorizontal: 14,
  },
  inlineEmailInput: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 14,
    paddingHorizontal: 14,
  },
  otpErrorText: {
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  resendSuccessText: {
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    width: '100%',
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginTop: 10,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  textActionBtn: {
    marginTop: 14,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  textActionBtnLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  footerBlock: {
    paddingHorizontal: 24,
    paddingVertical: 16,
    alignItems: 'center',
  },
  footerText: {
    fontSize: 12.5,
    textAlign: 'center',
  },
});
