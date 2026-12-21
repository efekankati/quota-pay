import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { QuotaLogo } from '../components/common/QuotaLogo';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  X,
  CheckCircle2,
  Info,
  ArrowLeft,
  Moon,
  Sun,
  User,
} from 'lucide-react-native';
import {
  evaluatePasswordStrength,
  isGmailAddress,
  validateRegistrationForm,
} from '../utils/passwordStrength';
import { useThemeStore, syncWebScrollbarVars } from '../store/useThemeStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleUpper } from '../utils/localeText';
import { Button } from '../components/common/Button';
import { FlagIcon } from '../components/common/FlagIcon';
import { LanguageSelectorModal } from '../components/common/LanguageSelectorModal';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { AppleBrandIcon } from '../components/common/AppleBrandIcon';
import { GoogleBrandIcon } from '../components/common/GoogleBrandIcon';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { showAppAlert } from '../store/useAlertStore';
import { EffectiveThemePalette, FONT_FAMILIES, getThemeColors, RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface AuthScreenProps {
  canGoBack?: boolean;
  onBack: () => void;
  onSuccess: () => void;
  onNeedsEmailConfirmation?: (email: string) => void;
  onOpenLegal?: (page: LegalPageTarget) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  canGoBack = false,
  onBack,
  onSuccess,
  onNeedsEmailConfirmation,
  onOpenLegal,
}) => {
  const { mode: themeMode, isChristmasActive, toggleTheme } = useThemeStore();
  const effectiveAuthPalette: EffectiveThemePalette = isChristmasActive ? 'christmas' : 'amber';
  const colors = getThemeColors(themeMode, effectiveAuthPalette);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    syncWebScrollbarVars(colors.accent);
    return () => {
      syncWebScrollbarVars(useThemeStore.getState().colors.accent);
    };
  }, [colors.accent]);
  const { currentLanguageInfo, t, language } = useLanguageStore();
  const {
    signInWithEmail,
    signUpWithEmail,
    signInWithApple,
    signInWithGoogle,
    resetPassword,
    isLoading,
    isResolvingSession,
  } = useAuthStore();
  const { lightImpact, mediumImpact, successNotification } = useHaptics();
  const { width: viewportWidth, isWideWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();
  const isCompactHeader = viewportWidth < 640;

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [isLangModalVisible, setIsLangModalVisible] = useState(false);
  const emailInputRef = useRef<any>(null);
  const passwordInputRef = useRef<any>(null);
  const confirmPasswordInputRef = useRef<any>(null);

  const passwordStrength = evaluatePasswordStrength(password);
  const showGmailHint = mode === 'signup' && isGmailAddress(email);
  const showConfirmMismatch =
    mode === 'signup' && confirmPassword.length > 0 && confirmPassword !== password;

  // Forgot password modal
  const [isForgotPasswordVisible, setIsForgotPasswordVisible] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [isResetSubmitting, setIsResetSubmitting] = useState(false);

  // Error feedback state
  const [formError, setFormError] = useState<string | null>(null);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const isBusy = isLoading || isResolvingSession || isTransitioning;

  const handleTabChange = (newMode: 'signin' | 'signup') => {
    lightImpact();
    setMode(newMode);
    setFormError(null);
  };

  const handleAuthSubmit = async () => {
    setFormError(null);
    const cleanEmail = email.trim().toLowerCase();

    if (mode === 'signup') {
      const validation = validateRegistrationForm({
        email: cleanEmail,
        password,
        confirmPassword,
        acceptedTerms,
        requireTerms: Platform.OS === 'web',
      });
      if (!validation.valid) {
        setFormError(t(validation.errorKey));
        return;
      }

      mediumImpact();
      const res = await signUpWithEmail(validation.normalizedEmail, password, fullName.trim(), '');
      if (res.success && res.needsEmailConfirmation) {
        successNotification();
        const targetEmail = res.pendingEmail || validation.normalizedEmail;
        if (onNeedsEmailConfirmation) {
          onNeedsEmailConfirmation(targetEmail);
        } else {
          onSuccess();
        }
      } else if (res.success) {
        setIsTransitioning(true);
        successNotification();
        onSuccess();
      } else {
        setFormError(res.error || t('signupGenericError', 'Unable to create account. Please try again.'));
      }
    } else {
      if (!cleanEmail || !cleanEmail.includes('@')) {
        setFormError(t('invalidEmailError'));
        return;
      }
      if (!password || password.length < 6) {
        setFormError(t('passwordTooShort'));
        return;
      }
      // Sign In
      mediumImpact();
      const res = await signInWithEmail(cleanEmail, password);
      if (res.success) {
        setIsTransitioning(true);
        successNotification();
        onSuccess();
      } else {
        setFormError(res.error || t('invalidEmailError'));
      }
    }
  };

  const handleAppleLogin = async () => {
    if (isBusy) return;
    lightImpact();
    const ok = await signInWithApple();
    if (ok) {
      setIsTransitioning(true);
      successNotification();
      onSuccess();
    }
  };

  const handleGoogleLogin = async () => {
    if (isBusy || isGoogleSubmitting) return;
    setFormError(null);

    if (Platform.OS === 'web' && mode === 'signup' && !acceptedTerms) {
      setFormError(
        t(
          'termsRequiredError',
          'Please accept the Terms & Conditions and Privacy Policy to create an account.'
        )
      );
      return;
    }

    lightImpact();
    setIsGoogleSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if (res.success) {
        setIsTransitioning(true);
        successNotification();
        onSuccess();
      } else if (res.pendingRedirect) {
        setIsTransitioning(true);
        return;
      } else if (!res.cancelled && res.error) {
        setFormError(
          res.error || t('googleSignInError', 'Unable to sign in with Google. Please try again.')
        );
      }
    } finally {
      setIsGoogleSubmitting(false);
    }
  };

  const handleSendResetLink = async () => {
    if (!resetEmail.trim() || !resetEmail.includes('@')) {
      showAppAlert(t('appName'), t('invalidEmailError'), [{ text: 'OK' }], 'zap');
      return;
    }
    setIsResetSubmitting(true);
    await resetPassword(resetEmail.trim());
    setIsResetSubmitting(false);
    setIsForgotPasswordVisible(false);
    successNotification();
    showAppAlert(
      t('resetLinkSentTitle'),
      t('resetLinkSentDesc'),
      [{ text: 'OK' }],
      'success'
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <View
        {...(Platform.OS === 'web' ? ({ role: 'banner' } as any) : {})}
        style={[
          styles.authHeader,
          {
            backgroundColor: colors.background,
            borderBottomColor: colors.borderSubtle,
            paddingHorizontal: workspaceGutter,
          },
        ]}
      >
        <View
          style={[
            styles.authHeaderInner,
            isWideWeb && { maxWidth: workspaceMaxWidth, width: '100%', alignSelf: 'center' },
          ]}
        >
          <View style={[styles.authHeaderLeft, isCompactHeader && styles.authHeaderLeftCompact]}>
            {Platform.OS === 'web' ? (
              <>
                <TouchableOpacity
                  testID="auth-brand-home-link"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    onBack();
                  }}
                  accessibilityRole="link"
                  accessibilityLabel={`QuotaPay — ${t('backToHome', 'Back to home')}`}
                  style={styles.authBrandLink}
                >
                  <QuotaLogo variant="badge" size={28} palette={effectiveAuthPalette} />
                  <Text numberOfLines={1} style={[styles.authBrandText, { color: colors.textPrimary }]}>
                    Quota<Text style={{ color: isChristmasActive ? (themeMode === 'dark' ? '#E8C574' : '#C82D3D') : colors.accent }}>Pay</Text>
                  </Text>
                </TouchableOpacity>

                {isCompactHeader ? (
                  <ActionTooltip label={t('backToHome', 'Back to home')} placement="bottom">
                    <TouchableOpacity
                      testID="auth-back-home-pill"
                      activeOpacity={0.8}
                      onPress={() => {
                        lightImpact();
                        onBack();
                      }}
                      accessibilityRole="link"
                      accessibilityLabel={t('backToHome', 'Back to home')}
                      {...(Platform.OS === 'web'
                        ? ({ title: t('backToHome', 'Back to home') } as any)
                        : {})}
                      style={[
                        styles.headerIconBtn,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <ArrowLeft size={16} color={colors.textPrimary} aria-hidden={true} />
                    </TouchableOpacity>
                  </ActionTooltip>
                ) : (
                  <TouchableOpacity
                    testID="auth-back-home-pill"
                    activeOpacity={0.8}
                    onPress={() => {
                      lightImpact();
                      onBack();
                    }}
                    accessibilityRole="link"
                    accessibilityLabel={t('backToHome', 'Back to home')}
                    style={[
                      styles.backHomePill,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <ArrowLeft size={14} color={colors.textSecondary} aria-hidden={true} />
                    <Text numberOfLines={1} style={[styles.backHomeText, { color: colors.textSecondary }]}>
                      {t('backToHome', 'Back to home')}
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            ) : canGoBack ? (
              <TouchableOpacity
                testID="auth-mobile-back-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  onBack();
                }}
                accessibilityRole="button"
                accessibilityLabel={t('backButtonLabel', 'Back')}
                style={[
                  styles.headerIconBtn,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <ArrowLeft size={18} color={colors.textPrimary} aria-hidden={true} />
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.authHeaderRight}>
            <ActionTooltip label={t('selectLanguageLabel', 'Change language')} placement="bottom">
              <TouchableOpacity
                onPress={() => {
                  lightImpact();
                  setIsLangModalVisible(true);
                }}
                style={[styles.langPillButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel={t('selectLanguageLabel', 'Select Language')}
              >
                <FlagIcon code={currentLanguageInfo().code} size={18} />
                <Text numberOfLines={1} style={[styles.langPillCode, { color: colors.textPrimary }]}>
                  {currentLanguageInfo().code.toUpperCase()}
                </Text>
              </TouchableOpacity>
            </ActionTooltip>

            <ActionTooltip
              label={
                themeMode === 'dark'
                  ? t('switchToLightMode', 'Switch to light mode')
                  : t('switchToDarkMode', 'Switch to dark mode')
              }
              placement="bottom"
            >
              <TouchableOpacity
                onPress={() => {
                  lightImpact();
                  toggleTheme();
                }}
                style={[styles.headerIconBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel={
                  themeMode === 'dark'
                    ? t('switchToLightMode', 'Switch to light mode')
                    : t('switchToDarkMode', 'Switch to dark mode')
                }
              >
                {themeMode === 'dark' ? (
                  <Sun size={18} color={colors.amber} aria-hidden={true} />
                ) : (
                  <Moon size={18} color={colors.accent} aria-hidden={true} />
                )}
              </TouchableOpacity>
            </ActionTooltip>
          </View>
        </View>
      </View>

      <LanguageSelectorModal
        visible={isLangModalVisible}
        onClose={() => setIsLangModalVisible(false)}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && styles.scrollContentDesktop,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            styles.authColumnWrap,
            isWideWeb && [
              styles.desktopAuthShell,
              SHADOWS.floating,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ],
          ]}
        >
        {/* Brand Hero */}
        <View style={styles.heroBox}>
          <Text style={[styles.heroHeading, { color: colors.textPrimary }]}>
            {mode === 'signin'
              ? t('authWelcomeBack', 'Welcome back')
              : t('authCreateAccount', 'Create your account')}
          </Text>
          <Text style={[styles.heroSubheading, { color: colors.textSecondary }]}>
            {t('authSubtitle')}
          </Text>
        </View>

        {/* Segmented Mode Switcher (Web only; mobile uses headline + single bottom link) */}
        {Platform.OS === 'web' && (
          <View
            accessibilityRole="tablist"
            style={[
              styles.tabContainer,
              {
                backgroundColor: isWideWeb ? colors.surfaceElevated : colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <TouchableOpacity
              testID="auth-tab-signin"
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'signin' }}
              activeOpacity={0.8}
              onPress={() => handleTabChange('signin')}
              style={[
                styles.tabBtn,
                mode === 'signin' && [
                  styles.tabBtnActive,
                  {
                    backgroundColor: isWideWeb ? colors.surface : colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                ],
              ]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[
                  styles.tabText,
                  { color: mode === 'signin' ? colors.accent : colors.textSecondary },
                  mode === 'signin' && styles.tabTextActive,
                ]}
              >
                {t('authTabSignIn')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="auth-tab-signup"
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === 'signup' }}
              activeOpacity={0.8}
              onPress={() => handleTabChange('signup')}
              style={[
                styles.tabBtn,
                mode === 'signup' && [
                  styles.tabBtnActive,
                  {
                    backgroundColor: isWideWeb ? colors.surface : colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                ],
              ]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[
                  styles.tabText,
                  { color: mode === 'signup' ? colors.accent : colors.textSecondary },
                  mode === 'signup' && styles.tabTextActive,
                ]}
              >
                {t('authTabSignUp')}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Form Error Banner */}
        {formError ? (
          <View
            nativeID="auth-form-error"
            accessibilityLiveRegion="polite"
            style={[
              styles.errorBanner,
              { backgroundColor: colors.crimsonLight, borderColor: colors.crimson },
            ]}
          >
            <Info size={16} color={colors.crimson} aria-hidden={true} />
            <Text style={[styles.errorBannerText, { color: colors.crimson }]}>
              {formError}
            </Text>
          </View>
        ) : null}

        {/* Single-Tap Social Auth */}
        <View style={styles.socialContainer}>
          <TouchableOpacity
            testID="auth-apple-btn"
            activeOpacity={0.85}
            disabled={isBusy}
            onPress={handleAppleLogin}
            accessibilityRole="button"
            accessibilityLabel={t('continueApple', 'Apple')}
            style={[
              styles.socialBtn,
              {
                backgroundColor: themeMode === 'dark' ? '#140D0A' : colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <AppleBrandIcon size={19} color={themeMode === 'dark' ? '#FFFFFF' : '#1C1917'} />
            <Text
              numberOfLines={1}
              style={[
                styles.socialPillText,
                { color: themeMode === 'dark' ? '#FFFFFF' : '#1C1917' },
              ]}
            >
              Apple
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="auth-google-btn"
            accessible={true}
            focusable={true}
            accessibilityRole="button"
            accessibilityLabel={t('continueGoogle', 'Google')}
            accessibilityState={{
              disabled: isBusy || isGoogleSubmitting,
              busy: isGoogleSubmitting,
            }}
            activeOpacity={0.85}
            disabled={isBusy || isGoogleSubmitting}
            onPress={handleGoogleLogin}
            style={[
              styles.socialBtn,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                opacity: isBusy || isGoogleSubmitting ? 0.65 : 1,
              },
            ]}
          >
            {isGoogleSubmitting ? (
              <ActivityIndicator size="small" color={colors.textPrimary} />
            ) : (
              <GoogleBrandIcon size={19} />
            )}
            <Text
              numberOfLines={1}
              style={[styles.socialPillText, { color: colors.textPrimary }]}
            >
              Google
            </Text>
          </TouchableOpacity>
        </View>

        {/* Divider */}
        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
          <Text style={[styles.dividerText, { color: colors.textTertiary }]}>
            {toLocaleUpper(t('authOrEmailDivider', 'or continue with email'), language)}
          </Text>
          <View style={[styles.dividerLine, { backgroundColor: colors.border }]} />
        </View>

        {/* Auth Input Card */}
        <View
          style={[
            isWideWeb ? styles.desktopFormInner : styles.card,
            !isWideWeb && SHADOWS.card,
            !isWideWeb && { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
          ]}
        >
          {mode === 'signup' && (
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                {toLocaleUpper(t('fullNameOptionalLabel', 'Display Name (Optional)'), language)}
              </Text>
              <View
                style={[
                  styles.inputWrapper,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <User size={18} color={colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  testID="auth-fullname-input"
                  accessibilityLabel={t('fullNameOptionalLabel', 'Display Name (Optional)')}
                  value={fullName}
                  onChangeText={setFullName}
                  placeholder={t('fullNameOptionalPlaceholder', 'e.g. Marco Rossi')}
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="words"
                  textContentType="name"
                  returnKeyType="next"
                  onSubmitEditing={() => emailInputRef.current?.focus()}
                  autoComplete="name"
                  style={[styles.inputField, { color: colors.textPrimary }]}
                />
              </View>
            </View>
          )}

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              {toLocaleUpper(t('emailLabel'), language)}
            </Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Mail size={18} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                ref={emailInputRef}
                testID="auth-email-input"
                accessibilityLabel={t('emailLabel')}
                {...(Platform.OS === 'web' && formError ? ({ 'aria-describedby': 'auth-form-error' } as any) : {})}
                value={email}
                onChangeText={setEmail}
                placeholder={t('emailPlaceholder')}
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="next"
                onSubmitEditing={() => passwordInputRef.current?.focus()}
                autoCorrect={false}
                autoComplete="email"
                style={[styles.inputField, { color: colors.textPrimary }]}
              />
            </View>
            {showGmailHint && (
              <View
                testID="auth-gmail-hint"
                style={[
                  styles.helperNoteRow,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <Info size={14} color={colors.accent} aria-hidden={true} />
                <Text style={[styles.helperNoteText, { color: colors.textSecondary }]}>
                  {t('gmailSignInHint', 'Using Gmail? You can also continue with Google above in one tap.')}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.inputGroup}>
            <View style={styles.passwordHeaderRow}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                {toLocaleUpper(t('passwordLabel'), language)}
              </Text>
              {mode === 'signin' && (
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setResetEmail(email);
                    setIsForgotPasswordVisible(true);
                  }}
                >
                  <Text style={[styles.forgotPasswordText, { color: colors.accent }]}>
                    {t('forgotPasswordBtn')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Lock size={18} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                ref={passwordInputRef}
                testID="auth-password-input"
                accessibilityLabel={t('passwordLabel')}
                {...(Platform.OS === 'web' && formError ? ({ 'aria-describedby': 'auth-form-error' } as any) : {})}
                value={password}
                onChangeText={setPassword}
                placeholder={t('passwordPlaceholder')}
                placeholderTextColor={colors.textTertiary}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                textContentType={mode === 'signup' ? 'newPassword' : 'password'}
                returnKeyType={mode === 'signup' ? 'next' : 'done'}
                onSubmitEditing={() => {
                  if (mode === 'signup') {
                    confirmPasswordInputRef.current?.focus();
                  } else {
                    void handleAuthSubmit();
                  }
                }}
                autoComplete={mode === 'signup' ? 'new-password' : 'password'}
                style={[styles.inputField, { color: colors.textPrimary }]}
              />
              <TouchableOpacity
                onPress={() => setShowPassword(!showPassword)}
                accessibilityRole="button"
                accessibilityLabel={
                  showPassword
                    ? t('hidePassword', 'Hide password')
                    : t('showPassword', 'Show password')
                }
                style={styles.eyeBtn}
              >
                {showPassword ? (
                  <EyeOff size={18} color={colors.textSecondary} />
                ) : (
                  <Eye size={18} color={colors.textSecondary} />
                )}
              </TouchableOpacity>
            </View>

            {mode === 'signup' && password.length > 0 && (
              <View testID="auth-password-strength" style={styles.strengthContainer}>
                <View style={styles.strengthBarsRow}>
                  {[1, 2, 3, 4].map((idx) => {
                    const active = passwordStrength.score >= idx;
                    const barColor =
                      passwordStrength.level === 'strong'
                        ? colors.success
                        : passwordStrength.level === 'good'
                          ? colors.accent
                          : passwordStrength.level === 'fair'
                            ? colors.amber
                            : colors.crimson;
                    return (
                      <View
                        key={idx}
                        style={[
                          styles.strengthBarSegment,
                          {
                            backgroundColor: active ? barColor : colors.border,
                          },
                        ]}
                      />
                    );
                  })}
                </View>
                <View style={styles.strengthMetaRow}>
                  <Text style={[styles.strengthLabel, { color: colors.textSecondary }]}>
                    {t(
                      `passwordStrength_${passwordStrength.level}`,
                      passwordStrength.level === 'strong'
                        ? 'Strong password'
                        : passwordStrength.level === 'good'
                          ? 'Good password'
                          : passwordStrength.level === 'fair'
                            ? 'Fair password'
                            : 'Weak password'
                    )}
                  </Text>
                </View>
                <View style={styles.criteriaWrap}>
                  <Text
                    style={[
                      styles.criteriaItem,
                      { color: passwordStrength.criteria.minLength8 ? colors.success : colors.textTertiary },
                    ]}
                  >
                    {passwordStrength.criteria.minLength8 ? '✓' : '•'} {t('passwordRuleLength', '8+ chars')}
                  </Text>
                  <Text
                    style={[
                      styles.criteriaItem,
                      { color: passwordStrength.criteria.hasUpperAndLower ? colors.success : colors.textTertiary },
                    ]}
                  >
                    {passwordStrength.criteria.hasUpperAndLower ? '✓' : '•'} {t('passwordRuleCase', 'Upper & lower')}
                  </Text>
                  <Text
                    style={[
                      styles.criteriaItem,
                      { color: passwordStrength.criteria.hasNumber ? colors.success : colors.textTertiary },
                    ]}
                  >
                    {passwordStrength.criteria.hasNumber ? '✓' : '•'} {t('passwordRuleNumber', 'Number')}
                  </Text>
                  <Text
                    style={[
                      styles.criteriaItem,
                      { color: passwordStrength.criteria.hasSymbol ? colors.success : colors.textTertiary },
                    ]}
                  >
                    {passwordStrength.criteria.hasSymbol ? '✓' : '•'} {t('passwordRuleSymbol', 'Symbol')}
                  </Text>
                </View>
              </View>
            )}
          </View>

          {mode === 'signup' && (
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                {toLocaleUpper(t('confirmPasswordLabel', 'Confirm Password'), language)}
              </Text>
              <View
                style={[
                  styles.inputWrapper,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: showConfirmMismatch ? colors.crimson : colors.border,
                  },
                ]}
              >
                <Lock size={18} color={colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  ref={confirmPasswordInputRef}
                  testID="auth-confirm-password-input"
                  accessibilityLabel={t('confirmPasswordLabel', 'Confirm Password')}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder={t('confirmPasswordPlaceholder', 'Re-enter your password')}
                  placeholderTextColor={colors.textTertiary}
                  secureTextEntry={!showConfirmPassword}
                  autoCapitalize="none"
                  textContentType="newPassword"
                  returnKeyType="done"
                  onSubmitEditing={handleAuthSubmit}
                  autoComplete="new-password"
                  style={[styles.inputField, { color: colors.textPrimary }]}
                />
                <TouchableOpacity
                  onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showConfirmPassword
                      ? t('hidePassword', 'Hide password')
                      : t('showPassword', 'Show password')
                  }
                  style={styles.eyeBtn}
                >
                  {showConfirmPassword ? (
                    <EyeOff size={18} color={colors.textSecondary} />
                  ) : (
                    <Eye size={18} color={colors.textSecondary} />
                  )}
                </TouchableOpacity>
              </View>
              {showConfirmMismatch && (
                <Text
                  testID="auth-confirm-password-mismatch"
                  style={[styles.fieldErrorText, { color: colors.crimson }]}
                >
                  {t('passwordsDoNotMatch', 'Passwords do not match')}
                </Text>
              )}
            </View>
          )}

          {Platform.OS === 'web' && mode === 'signup' && (
            <View style={styles.consentCheckboxRow}>
              <TouchableOpacity
                testID="auth-terms-checkbox"
                accessibilityRole="checkbox"
                accessibilityState={{ checked: acceptedTerms }}
                accessibilityLabel={t(
                  'acceptTermsCheckboxLabel',
                  'I accept the Terms & Conditions and acknowledge the Privacy Policy'
                )}
                onPress={() => {
                  lightImpact();
                  setAcceptedTerms((v) => !v);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <View
                  style={[
                    styles.checkboxBox,
                    {
                      borderColor: acceptedTerms ? colors.accent : colors.border,
                      backgroundColor: acceptedTerms ? colors.accent : colors.surfaceElevated,
                    },
                  ]}
                >
                  {acceptedTerms && <CheckCircle2 size={14} color="#FFFFFF" aria-hidden={true} />}
                </View>
              </TouchableOpacity>
              <Text style={[styles.consentCheckboxText, { color: colors.textSecondary }]}>
                {t('acceptTermsPrefix', 'I agree to the')}{' '}
                <Text
                  accessibilityRole="link"
                  onPress={() => onOpenLegal?.('terms')}
                  style={{ color: colors.accent, textDecorationLine: 'underline', fontWeight: '700' }}
                >
                  {t('legal_terms', 'Terms & Conditions')}
                </Text>{' '}
                {t('andWord', 'and')}{' '}
                <Text
                  accessibilityRole="link"
                  onPress={() => onOpenLegal?.('privacy')}
                  style={{ color: colors.accent, textDecorationLine: 'underline', fontWeight: '700' }}
                >
                  {t('legal_privacy', 'Privacy Policy')}
                </Text>
                .
              </Text>
            </View>
          )}

          <Button
            testID="auth-submit-btn"
            title={mode === 'signin' ? t('signInAction') : t('signUpAction')}
            onPress={handleAuthSubmit}
            isLoading={isBusy}
            disabled={isBusy}
            style={{ marginTop: SPACING.md }}
          />

          {Platform.OS !== 'web' && mode === 'signup' && (
            <Text style={[styles.implicitLegalCaption, { color: colors.textSecondary }]}>
              {t('implicitLegalPrefix', 'By creating an account, you agree to our')}{' '}
              <Text
                accessibilityRole="link"
                onPress={() => onOpenLegal?.('terms')}
                style={{ color: colors.accent, textDecorationLine: 'underline', fontWeight: '600' }}
              >
                {t('legal_terms', 'Terms & Conditions')}
              </Text>{' '}
              {t('andWord', 'and')}{' '}
              <Text
                accessibilityRole="link"
                onPress={() => onOpenLegal?.('privacy')}
                style={{ color: colors.accent, textDecorationLine: 'underline', fontWeight: '600' }}
              >
                {t('legal_privacy', 'Privacy Policy')}
              </Text>
              .
            </Text>
          )}
        </View>

        {/* Bottom Switcher CTA */}
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => handleTabChange(mode === 'signin' ? 'signup' : 'signin')}
          style={styles.bottomSwitchBtn}
        >
          <Text style={[styles.bottomSwitchText, { color: colors.textSecondary }]}>
            {mode === 'signin' ? t('dontHaveAccount') : t('alreadyHaveAccount')}
          </Text>
        </TouchableOpacity>

        {/* Return to current signed-in session when opened from Profile */}
        {canGoBack && (
          <Button
            title={t('authContinueGuest')}
            onPress={onBack}
            variant="secondary"
            style={{
              marginTop: SPACING.md,
              ...(isWideWeb ? { alignSelf: 'center', paddingHorizontal: SPACING.xl } : {}),
            }}
          />
        )}
        </View>

        {onOpenLegal && (
          <View style={isWideWeb ? styles.desktopLegalWrap : undefined}>
            <LegalFooter onOpenLegal={onOpenLegal} compact palette={effectiveAuthPalette} />
          </View>
        )}
      </ScrollView>

      {/* Forgot Password Modal */}
      <Modal
        visible={isForgotPasswordVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsForgotPasswordVisible(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <Mail size={20} color={colors.accent} />
                <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
                  {t('resetPasswordTitle')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsForgotPasswordVisible(false)}
                style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={18} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.modalDesc, { color: colors.textSecondary }]}>
              {t('resetPasswordDesc')}
            </Text>

            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                {toLocaleUpper(t('emailLabel'), language)}
              </Text>
              <View
                style={[
                  styles.inputWrapper,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <Mail size={18} color={colors.textSecondary} style={styles.inputIcon} />
                <TextInput
                  value={resetEmail}
                  onChangeText={setResetEmail}
                  placeholder={t('emailPlaceholder')}
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  style={[styles.inputField, { color: colors.textPrimary }]}
                />
              </View>
            </View>

            <Button
              title={t('sendResetBtn')}
              onPress={handleSendResetLink}
              isLoading={isResetSubmitting}
              style={{ marginTop: SPACING.md }}
            />
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  authHeader: {
    paddingTop: Platform.OS === 'web' ? 14 : 48,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  authHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  authHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
    flexShrink: 1,
  },
  authHeaderLeftCompact: {
    gap: 8,
  },
  authBrandLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  authBrandText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.3,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  backHomePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
  },
  backHomeText: {
    fontSize: 12.5,
    fontWeight: '600',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  authHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  langPillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  langPillCode: {
    fontSize: 12.5,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxxl,
  },
  scrollContentDesktop: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: SPACING.xxl,
    paddingHorizontal: SPACING.xl,
  },
  authColumnWrap: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
  },
  desktopAuthShell: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: 32,
  },
  desktopFormInner: {
    marginBottom: SPACING.sm,
  },
  desktopLegalWrap: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    marginTop: SPACING.md,
  },
  bannerBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  bannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  bannerTitle: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  bannerText: {
    fontSize: 12,
    lineHeight: 17,
  },
  heroBox: {
    alignItems: 'center',
    marginBottom: SPACING.xl,
  },
  logoImage: {
    width: 56,
    height: 56,
    marginBottom: SPACING.sm,
  },
  heroHeading: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
    textAlign: 'center',
    marginBottom: 4,
  },
  heroSubheading: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 14,
    textAlign: 'center',
  },
  tabContainer: {
    flexDirection: 'row',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    padding: 4,
    marginBottom: SPACING.lg,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    paddingVertical: 9,
    paddingHorizontal: SPACING.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.full,
  },
  tabBtnActive: {
    borderWidth: 1,
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  tabTextActive: {
    fontWeight: '800',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  errorBannerText: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  card: {
    padding: SPACING.lg,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  inputGroup: {
    marginBottom: SPACING.md,
  },
  passwordHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: 6,
  },
  inputLabel: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginBottom: 6,
    flexShrink: 1,
  },
  forgotPasswordText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
  },
  inputIcon: {
    marginRight: 10,
  },
  inputField: {
    flex: 1,
    fontSize: 14,
  },
  eyeBtn: {
    padding: 6,
  },
  helperNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  helperNoteText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  strengthContainer: {
    marginTop: 8,
    gap: 6,
  },
  strengthBarsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  strengthBarSegment: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  strengthMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  strengthLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  criteriaWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  criteriaItem: {
    fontSize: 11,
    fontWeight: '600',
  },
  fieldErrorText: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: '600',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: SPACING.lg,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  socialContainer: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: SPACING.lg,
  },
  socialBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    paddingHorizontal: SPACING.md,
    borderRadius: 999,
    borderWidth: 1,
    gap: 8,
  },
  socialPillText: {
    fontSize: 14,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  bottomSwitchBtn: {
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  bottomSwitchText: {
    fontSize: 13,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  modalHeading: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '700',
    flexShrink: 1,
  },
  closeIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDesc: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: SPACING.lg,
  },
  consentCheckboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: SPACING.xs,
    marginBottom: SPACING.xs,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  consentCheckboxText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  implicitLegalCaption: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: SPACING.md,
    paddingHorizontal: SPACING.sm,
  },
});
