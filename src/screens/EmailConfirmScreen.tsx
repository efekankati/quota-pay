import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Mail,
  Smartphone,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useAuthStore } from '../store/useAuthStore';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { QuotaLogo } from '../components/common/QuotaLogo';

interface EmailConfirmScreenProps {
  tokenHash: string | null;
  type: string | null;
  confirmedParam?: boolean;
  onContinueToApp: () => void;
  onGoToSignIn: () => void;
}

type ConfirmStatus = 'ready' | 'verifying' | 'success' | 'already_verified' | 'error';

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
  onContinueToApp,
  onGoToSignIn,
}) => {
  const { colors, mode } = useThemeStore();
  const isDark = mode === 'dark';
  const mobileWebPlatform = useMemo(() => detectMobileWebPlatform(), []);
  const isMobileWeb = Platform.OS === 'web' && mobileWebPlatform !== 'desktop';

  const initialStatus: ConfirmStatus = useMemo(() => {
    if (confirmedParam && !tokenHash) return 'success';
    if (!tokenHash) return 'already_verified';
    // Protect against email-scanner GET prefetch burning single-use tokens on web
    return Platform.OS === 'web' ? 'ready' : 'verifying';
  }, [confirmedParam, tokenHash]);

  const [status, setStatus] = useState<ConfirmStatus>(initialStatus);
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(() => {
    if (confirmedParam && !tokenHash) {
      return useAuthStore.getState().user?.email || null;
    }
    return null;
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const hasAutoStartedRef = useRef(false);

  const runVerification = useCallback(async () => {
    if (!tokenHash) {
      setStatus('already_verified');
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
          'This confirmation link has already been used or has expired. If you already confirmed your email, you can sign in right away.'
      );
      setStatus('already_verified');
      return;
    }

    setErrorMessage(res.error || 'We could not verify your email. Please try signing in.');
    setStatus('error');
  }, [tokenHash, type]);

  useEffect(() => {
    if (Platform.OS !== 'web' && tokenHash && !hasAutoStartedRef.current) {
      hasAutoStartedRef.current = true;
      void runVerification();
    }
  }, [tokenHash, runVerification]);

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

  const amber = '#D97706';
  const amberSoftBg = isDark ? 'rgba(217, 119, 6, 0.14)' : '#FFFBF0';
  const amberBorder = isDark ? 'rgba(217, 119, 6, 0.35)' : '#FDE68A';
  const pageBg = isDark ? colors.background : '#F4F5F7';
  const cardBg = isDark ? colors.surface : '#FFFFFF';
  const cardBorder = isDark ? colors.border : '#E5E7EB';
  const headingColor = isDark ? colors.textPrimary : '#0F172A';
  const bodyColor = isDark ? colors.textSecondary : '#475569';

  return (
    <View style={[styles.outer, { backgroundColor: pageBg }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          {/* Header bar */}
          <View style={[styles.headerRow, { borderBottomColor: cardBorder }]}>
            <View style={styles.brandGroup}>
              <QuotaLogo size={28} />
              <Text style={[styles.brandWordmark, { color: headingColor }]}>QuotaPay</Text>
            </View>
            <View style={styles.pillBadge}>
              <Text style={styles.pillBadgeText}>CONFIRM EMAIL</Text>
            </View>
          </View>

          {/* Hero */}
          <View
            style={[
              styles.heroBlock,
              { backgroundColor: amberSoftBg, borderBottomColor: amberBorder },
            ]}
          >
            {status === 'verifying' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <ActivityIndicator size="small" color={amber} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  Confirming your email…
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  Clearing any previous session and activating your new QuotaPay account securely.
                </Text>
              </>
            )}

            {status === 'ready' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <Mail size={24} color={amber} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  Confirm your email address
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  Tap below to activate your QuotaPay account. Any previously signed-in browser
                  account will be signed out first so you land cleanly in your new account.
                </Text>
                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: amber }]}
                  activeOpacity={0.85}
                  onPress={() => void runVerification()}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryBtnText}>Confirm Email Address →</Text>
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
                      Open in QuotaPay App
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {status === 'success' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <CheckCircle2 size={26} color="#059669" />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>Email confirmed!</Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {verifiedEmail
                    ? `Your account (${verifiedEmail}) is verified and ready. Start scanning receipts and splitting bills.`
                    : 'Your email address is verified and ready. You can now open QuotaPay and sign in to start splitting.'}
                </Text>

                {isMobileWeb ? (
                  <>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: amber }]}
                      activeOpacity={0.85}
                      onPress={handleOpenInNativeApp}
                      accessibilityRole="button"
                    >
                      <Smartphone size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>Open in QuotaPay App</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                      activeOpacity={0.85}
                      onPress={verifiedEmail ? onContinueToApp : onGoToSignIn}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                        Continue in Browser →
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: amber }]}
                    activeOpacity={0.85}
                    onPress={verifiedEmail ? onContinueToApp : onGoToSignIn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>
                      {verifiedEmail ? 'Start Splitting →' : 'Sign In to QuotaPay →'}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {status === 'already_verified' && (
              <>
                <View style={[styles.iconCircle, { backgroundColor: 'rgba(217,119,6,0.16)' }]}>
                  <Info size={24} color={amber} />
                </View>
                <Text style={[styles.title, { color: headingColor }]}>
                  Link already opened or expired
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {errorMessage ||
                    'Your email may already be confirmed (some mail apps scan links automatically). Open QuotaPay and sign in with your email and password.'}
                </Text>
                {isMobileWeb ? (
                  <>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { backgroundColor: amber }]}
                      activeOpacity={0.85}
                      onPress={handleOpenInNativeApp}
                      accessibilityRole="button"
                    >
                      <Smartphone size={17} color="#FFFFFF" />
                      <Text style={styles.primaryBtnText}>Open in QuotaPay App</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                      activeOpacity={0.85}
                      onPress={onGoToSignIn}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                        Sign In in Browser
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: amber }]}
                    activeOpacity={0.85}
                    onPress={onGoToSignIn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>Go to Sign In →</Text>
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
                  Verification couldn't finish
                </Text>
                <Text style={[styles.subtitle, { color: bodyColor }]}>
                  {errorMessage || 'Please try again or sign in directly.'}
                </Text>
                {tokenHash && (
                  <TouchableOpacity
                    style={[styles.primaryBtn, { backgroundColor: amber }]}
                    activeOpacity={0.85}
                    onPress={() => void runVerification()}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>Try Again</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: cardBorder, backgroundColor: cardBg }]}
                  activeOpacity={0.85}
                  onPress={onGoToSignIn}
                  accessibilityRole="button"
                >
                  <Text style={[styles.secondaryBtnText, { color: headingColor }]}>
                    Back to Sign In
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {/* Footer info */}
          <View style={styles.footerBlock}>
            <Text style={[styles.footerText, { color: bodyColor }]}>
              Need help? Contact{' '}
              <Text style={{ color: amber, fontWeight: '600' }}>support@quotapay.me</Text>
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
    backgroundColor: '#D97706',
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
    paddingVertical: 32,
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
    marginBottom: 24,
    maxWidth: 380,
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
