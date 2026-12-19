import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Modal,
  TextInput,
  Image,
  Platform,
  Switch,
} from 'react-native';
import {
  Building,
  ChevronRight,
  ChevronDown,
  CreditCard,
  Moon,
  Phone,
  Sun,
  User,
  X,
  Zap,
  Mail,
  Edit3,
  LogIn,
  LogOut,
  ShieldCheck,
  KeyRound,
  Camera,
  Image as ImageIcon,
  Trash2,
  Check,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useThemeStore } from '../store/useThemeStore';
import { useAuthStore } from '../store/useAuthStore';
import { useBillStore } from '../store/useBillStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { Header } from '../components/common/Header';
import { NotificationBell } from '../components/common/NotificationBell';
import { Button } from '../components/common/Button';
import { FloatingBottomModal } from '../components/common/FloatingBottomModal';
import { LegalFooter } from '../components/common/LegalFooter';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { QuotaBrandIcon } from '../components/common/QuotaBrandIcon';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { OtaUpdateService } from '../services/updates/OtaUpdateService';
import { AccountSyncDiagnostics, AccountSyncService } from '../services/sync/AccountSyncService';
import { syncPaymentReminderPreference } from '../services/notifications';
import { useSettingsStore } from '../store/useSettingsStore';
import { showAppAlert } from '../store/useAlertStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING, THEME_PALETTE_OPTIONS, TYPOGRAPHY } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface ProfileScreenProps {
  onBack?: () => void;
  onOpenAuth?: () => void;
  onOpenLegal?: (page: LegalPageTarget) => void;
  onOpenBillDetails?: (billId: string) => void;
  openIbanTrigger?: number;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  onBack,
  onOpenAuth,
  onOpenLegal,
  onOpenBillDetails,
  openIbanTrigger,
}) => {
  const { colors, mode, preference, themePalette, isChristmasActive, setChristmasTheme, setPreference, setThemePalette } = useThemeStore();
  const { paymentRemindersEnabled, setPaymentRemindersEnabled } = useSettingsStore();
  const { user, updatePayoutMethods, updateProfile, logout, deleteAccount } = useAuthStore();
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const { getTotalBalances } = useBillStore();
  const accountBalances = getTotalBalances();
  const { t } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  // IBAN editing state
  const [isEditingIban, setIsEditingIban] = useState(false);
  const [syncDiag, setSyncDiag] = useState<AccountSyncDiagnostics>(() =>
    AccountSyncService.getDiagnostics()
  );

  useEffect(() => {
    return AccountSyncService.subscribeToDiagnostics((nextDiag) => {
      setSyncDiag(nextDiag);
    });
  }, []);

  const handleManualSync = async () => {
    if (syncDiag.isSyncing) return;
    lightImpact();
    await AccountSyncService.syncAllFromCloud({ force: true });
    setSyncDiag(AccountSyncService.getDiagnostics());
    successNotification();
  };
  const [isPaletteDropdownOpen, setIsPaletteDropdownOpen] = useState(false);
  const [dropdownRect, setDropdownRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const paletteTriggerRef = useRef<any>(null);

  const openPaletteDropdown = () => {
    lightImpact();
    if (isPaletteDropdownOpen) {
      setIsPaletteDropdownOpen(false);
      return;
    }
    if (paletteTriggerRef.current?.measureInWindow) {
      paletteTriggerRef.current.measureInWindow((x: number, y: number, width: number, height: number) => {
        setDropdownRect({ x, y, width, height });
        setIsPaletteDropdownOpen(true);
      });
    } else {
      setIsPaletteDropdownOpen(true);
    }
  };
  const [ibanInput, setIbanInput] = useState(
    user?.bankAccount?.iban || 'IT60X0542811101000000123456'
  );
  const [bankNameInput, setBankNameInput] = useState(
    user?.bankAccount?.bankName || 'Intesa Sanpaolo S.p.A.'
  );
  const [beneficiaryNameInput, setBeneficiaryNameInput] = useState(
    user?.bankAccount?.ibanHolderName || user?.bankAccount?.accountHolder || user?.fullName || ''
  );
  const [revolutTagInput, setRevolutTagInput] = useState(
    user?.paymentHandles?.revolutTag || ''
  );
  const [paypalUsernameInput, setPaypalUsernameInput] = useState(
    user?.paymentHandles?.paypalUsername || ''
  );
  const [wiseTagInput, setWiseTagInput] = useState(
    user?.paymentHandles?.wiseTag || ''
  );

  const syncPayoutModalInputs = () => {
    setIbanInput(user?.bankAccount?.iban || '');
    setBankNameInput(user?.bankAccount?.bankName || '');
    setBeneficiaryNameInput(
      user?.bankAccount?.ibanHolderName || user?.bankAccount?.accountHolder || user?.fullName || ''
    );
    setRevolutTagInput(user?.paymentHandles?.revolutTag || '');
    setPaypalUsernameInput(user?.paymentHandles?.paypalUsername || '');
    setWiseTagInput(user?.paymentHandles?.wiseTag || '');
  };

  // Always pull the latest payout details from Supabase when Profile mounts on Web or Mobile
  useEffect(() => {
    void useAuthStore.getState().refreshProfileFromCloud();
  }, []);

  useEffect(() => {
    if (openIbanTrigger && openIbanTrigger > 0) {
      syncPayoutModalInputs();
      setIsEditingIban(true);
    }
  }, [openIbanTrigger, user?.bankAccount?.iban, user?.bankAccount?.bankName, user?.bankAccount?.ibanHolderName, user?.bankAccount?.accountHolder, user?.paymentHandles?.revolutTag, user?.paymentHandles?.paypalUsername, user?.paymentHandles?.wiseTag]);

  // Profile details editing state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState(user?.fullName || '');
  const [emailInput, setEmailInput] = useState(user?.email || '');
  const [phoneInput, setPhoneInput] = useState(user?.phoneNumber || '');
  const [profileSaving, setProfileSaving] = useState(false);

  const handleConfirmLogout = () => {
    lightImpact();
    showAppAlert(
      t('logOutConfirmTitle'),
      t('logOutConfirmDesc'),
      [
        { text: t('cancel', 'Annulla'), style: 'cancel' },
        {
          text: t('logOutBtn'),
          style: 'destructive',
          onPress: () => {
            logout();
          },
        },
      ],
      'warning'
    );
  };

  const handleConfirmDeleteAccount = () => {
    if (isDeletingAccount) return;
    lightImpact();
    showAppAlert(
      t('deleteAccountTitle', 'Delete Account Permanently?'),
      t(
        'deleteAccountDesc',
        'All account data, synced receipts, groups, push tokens, and payment handles will be permanently deleted. This action cannot be undone.'
      ),
      [
        { text: t('cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('deleteAccountConfirmBtn', 'Delete Forever'),
          style: 'destructive',
          onPress: async () => {
            setIsDeletingAccount(true);
            const res = await deleteAccount();
            setIsDeletingAccount(false);
            if (!res.success) {
              showAppAlert(
                t('appName'),
                res.error || t('deleteAccountError', 'Unable to delete account. Please try again.'),
                [{ text: 'OK' }],
                'warning'
              );
            }
          },
        },
      ],
      'warning'
    );
  };

  // Photo picker state & handlers
  const [isPhotoMenuOpen, setIsPhotoMenuOpen] = useState(false);

  const handleTakeSelfie = async () => {
    lightImpact();
    setIsPhotoMenuOpen(false);
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          showAppAlert(
            t('permissionRequiredTitle'),
            t('cameraPermissionPhotoDesc'),
            [{ text: 'OK' }],
            'warning'
          );
          return;
        }
      }

      const result = await ImagePicker.launchCameraAsync({
        cameraType: ImagePicker.CameraType?.front || 'front',
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const photoUri = result.assets[0].uri;
        await updateProfile({ avatarUrl: photoUri });
        successNotification();
        showAppAlert(
          t('photoUpdatedTitle'),
          t('photoUpdatedDesc'),
          [{ text: 'OK' }],
          'success'
        );
      }
    } catch (err: any) {
      console.warn('Camera error:', err);
      showAppAlert(t('captureFailedTitle'), t('captureFailedDesc'), [{ text: 'OK' }], 'warning');
    }
  };

  const handlePickFromGallery = async () => {
    lightImpact();
    setIsPhotoMenuOpen(false);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const photoUri = result.assets[0].uri;
        await updateProfile({ avatarUrl: photoUri });
        successNotification();
        showAppAlert(
          t('photoUpdatedTitle'),
          t('photoUpdatedDesc'),
          [{ text: 'OK' }],
          'success'
        );
      }
    } catch (err: any) {
      console.warn('Gallery error:', err);
      showAppAlert(t('captureFailedTitle'), t('captureFailedDesc'), [{ text: 'OK' }], 'warning');
    }
  };

  const handleRemovePhoto = async () => {
    lightImpact();
    setIsPhotoMenuOpen(false);
    await updateProfile({ avatarUrl: undefined });
    successNotification();
  };

  const handleOpenEditProfile = () => {
    lightImpact();
    setNameInput(user?.fullName || '');
    setEmailInput(user?.email || '');
    setPhoneInput(user?.phoneNumber || '');
    setIsEditingProfile(true);
  };

  const handleSaveProfile = async () => {
    if (!nameInput.trim()) {
      showAppAlert(t('appName'), t('invalidNameError'), [{ text: 'OK' }], 'zap');
      return;
    }
    if (emailInput.trim() && !emailInput.includes('@')) {
      showAppAlert(t('appName'), t('invalidEmailError'), [{ text: 'OK' }], 'zap');
      return;
    }

    setProfileSaving(true);
    const result = await updateProfile({
      fullName: nameInput.trim(),
      email: emailInput.trim(),
      phoneNumber: phoneInput.trim(),
    });
    setProfileSaving(false);

    if (result.success) {
      setIsEditingProfile(false);
      successNotification();
      showAppAlert(
        t('profileUpdatedTitle'),
        t('profileUpdatedDesc'),
        [{ text: 'OK' }],
        'success'
      );
    } else {
      showAppAlert(t('appName'), result.error || t('invalidNameError'), [{ text: 'OK' }], 'zap');
    }
  };

  const handleSaveIban = async () => {
    const cleanIban = ibanInput.replace(/\s+/g, '').toUpperCase();
    const cleanBank = bankNameInput.trim() || 'SEPA Bank';
    const holder = beneficiaryNameInput.trim() || user?.fullName || 'Quota Organizer';
    const nextHandles = {
      revolutTag: revolutTagInput.trim() || undefined,
      paypalUsername: paypalUsernameInput.trim() || undefined,
      wiseTag: wiseTagInput.trim() || undefined,
    };
    const hasAnyHandle = Boolean(
      nextHandles.revolutTag || nextHandles.paypalUsername || nextHandles.wiseTag
    );
    if (!cleanIban && !hasAnyHandle) return;

    const bankAccountPayload = cleanIban
      ? {
          iban: cleanIban,
          accountHolder: holder,
          ibanHolderName: holder,
          bankName: cleanBank,
          isSepaInstantSupported: true,
        }
      : undefined;

    await updatePayoutMethods(bankAccountPayload, nextHandles);
    const savedHandles = useAuthStore.getState().user?.paymentHandles || {};
    useBillStore.getState().syncOrganizerBankDetails(cleanIban, cleanBank, holder, savedHandles);
    setIsEditingIban(false);
    successNotification();
    showAppAlert(
      t('payoutMethodsUpdatedTitle', 'Payout Methods Updated!'),
      t('payoutMethodsUpdatedDesc', 'Your IBAN and P2P payment handles are now live for friends.'),
      [{ text: 'OK' }],
      'zap'
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={t('profileTitle')}
        showBack={false}
        hideLanguageSelector={false}
        rightAction={
          <NotificationBell
            onNavigateToIban={() => {
              lightImpact();
              syncPayoutModalInputs();
              setIsEditingIban(true);
            }}
            onNavigateToProfile={handleOpenEditProfile}
            onNavigateToBill={(id) => {
              useBillStore.getState().setActiveBill(id);
              onOpenBillDetails?.(id);
            }}
          />
        }
      />

      <ScrollView
        style={Platform.OS === 'web' ? ({ flex: 1, minHeight: 0, overflowY: 'auto' } as any) : undefined}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && { paddingHorizontal: workspaceGutter, paddingTop: SPACING.xl, paddingBottom: 24 },
        ]}
      >
        <View
          style={[
            isWideWeb && {
              maxWidth: workspaceMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
        {/* User Identity & Quick Stats Card */}
        <View
          style={[
            styles.card,
            SHADOWS.card,
            isWideWeb && styles.cardDesktopReset,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={[styles.userRow, isWideWeb && styles.userRowDesktop]}>
            <View style={styles.userIdentityLeft}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsPhotoMenuOpen(true);
                }}
                style={styles.avatarTouchWrapper}
                accessibilityLabel="Modifica foto profilo"
              >
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: colors.accentLight, borderColor: colors.accent },
                  ]}
                >
                  {user?.avatarUrl ? (
                    <Image
                      source={{ uri: user.avatarUrl }}
                      style={styles.avatarImage}
                      resizeMode="cover"
                    />
                  ) : (
                    <Text style={[styles.avatarInitials, { color: colors.accent }]}>
                      {user?.fullName?.slice(0, 2).toUpperCase() || 'QU'}
                    </Text>
                  )}
                </View>

                {/* Camera Action Badge */}
                <View style={[styles.avatarCameraBadge, { backgroundColor: colors.accent, borderColor: colors.surface }]}>
                  <Camera size={11} color="#FFFFFF" strokeWidth={2.8} />
                </View>
              </TouchableOpacity>

              <View style={styles.userInfo}>
                <View style={styles.userNameRow}>
                  <Text style={[styles.userName, { color: colors.textPrimary }]} numberOfLines={1}>
                    {user?.fullName || 'Quota Organizer'}
                  </Text>
                  {isWideWeb && (
                    <View style={[styles.organizerTagPill, { backgroundColor: colors.accentSoft }]}>
                      <ShieldCheck size={12} color={colors.accent} />
                      <Text numberOfLines={1} style={[styles.organizerTagText, { color: colors.accentSoftInk }]}>
                        {t('organizerBadge', 'Organizer')}
                      </Text>
                    </View>
                  )}
                </View>

                {user?.email ? (
                  <View style={styles.contactRow}>
                    <Mail size={12} color={colors.textSecondary} style={{ flexShrink: 0 }} />
                    <Text style={[styles.userContactText, { color: colors.textSecondary }]} numberOfLines={1}>
                      {user.email}
                    </Text>
                  </View>
                ) : null}

                {user?.phoneNumber ? (
                  <View style={styles.contactRow}>
                    <Phone size={12} color={colors.textSecondary} style={{ flexShrink: 0 }} />
                    <Text style={[styles.userContactText, { color: colors.textSecondary }]} numberOfLines={1}>
                      {user.phoneNumber}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {isWideWeb ? (
              <View style={styles.desktopHeroRight}>
                <View style={[styles.statMiniBox, { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle }]}>
                  <Text numberOfLines={1} style={[styles.statMiniLabel, { color: colors.textTertiary }]}>
                    {t('toCollect', 'To Collect')}
                  </Text>
                  <Text numberOfLines={1} style={[styles.statMiniValue, { color: colors.amber }]}>
                    €{accountBalances.toCollect.toFixed(2)}
                  </Text>
                </View>
                <View style={[styles.statMiniBox, { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle }]}>
                  <Text numberOfLines={1} style={[styles.statMiniLabel, { color: colors.textTertiary }]}>
                    {t('settled', 'Settled')}
                  </Text>
                  <Text numberOfLines={1} style={[styles.statMiniValue, { color: colors.accent }]}>
                    €{accountBalances.settled.toFixed(2)}
                  </Text>
                </View>
                <ActionTooltip label={t('editProfile', 'Edit Details')}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={handleOpenEditProfile}
                    accessibilityRole="button"
                    accessibilityLabel={t('editProfile', 'Edit Details')}
                    style={[
                      styles.editProfilePillBtn,
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                    ]}
                  >
                    <Edit3 size={14} color={colors.accent} aria-hidden={true} />
                    <Text numberOfLines={1} style={[styles.editProfilePillText, { color: colors.textPrimary }]}>
                      {t('editProfile', 'Edit Details')}
                    </Text>
                  </TouchableOpacity>
                </ActionTooltip>
              </View>
            ) : (
              <ActionTooltip label={t('editProfileBtn', 'Edit Profile')}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={handleOpenEditProfile}
                  accessibilityRole="button"
                  accessibilityLabel={t('editProfileBtn', 'Edit Profile')}
                  style={[
                    styles.editProfileIconBtn,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                >
                  <Edit3 size={16} color={colors.accent} aria-hidden={true} />
                </TouchableOpacity>
              </ActionTooltip>
            )}
          </View>
        </View>

        {/* Responsive 2x2 Desktop Grid (equal-height rows) / 1-Column Mobile Stack */}
        <View style={[isDesktopWeb && styles.desktopGridRowsContainer]}>
          {/* ROW 1: Bank Settlement + App Preferences */}
          <View style={[isDesktopWeb && styles.desktopGridRow, isPaletteDropdownOpen && { zIndex: 1000 }]}>
            <View style={[isDesktopWeb && styles.desktopGridCell]}>
              <View style={[styles.sectionHeader, isWideWeb && styles.sectionHeaderDesktop]}>
                <Building size={16} color={colors.textSecondary} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {t('bankSettlementSection')}
                </Text>
              </View>

              <View
                style={[
                  styles.card,
                  SHADOWS.card,
                  isWideWeb && styles.cardDesktopReset,
                  isDesktopWeb && styles.cardEqualHeight,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={styles.sepaCardStack}>
                  <View style={styles.bankTopRow}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.bankLabel, { color: colors.textSecondary }]}>
                        {t('bankLabel')}
                      </Text>
                      <Text style={[styles.bankName, { color: colors.textPrimary }]}>
                        {user?.bankAccount?.bankName || t('bankNotConfigured', 'Not configured')}
                      </Text>
                    </View>

                    <ActionTooltip label={t('editIban', 'Edit IBAN')}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={t('editIban')}
                        onPress={() => {
                          lightImpact();
                          syncPayoutModalInputs();
                          setIsEditingIban(true);
                        }}
                        style={[
                          styles.editIbanBtn,
                          { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                        ]}
                      >
                        <Text numberOfLines={1} style={[styles.editIbanText, { color: colors.accent }]}>
                          {t('editIban')}
                        </Text>
                      </TouchableOpacity>
                    </ActionTooltip>
                  </View>

                  <View style={[styles.ibanDisplayBox, { backgroundColor: colors.background, borderColor: colors.borderSubtle }]}>
                    <CreditCard size={18} color={colors.accent} aria-hidden={true} />
                    <Text style={[styles.ibanMono, { color: colors.textPrimary }]} numberOfLines={user?.bankAccount?.iban ? 1 : 2}>
                      {user?.bankAccount?.iban || t('ibanNotConfigured', 'Add your IBAN to show P2P bank instructions')}
                    </Text>
                  </View>

                  {/* Active P2P Payout Method Pills */}
                  <View style={styles.payoutPillsRow}>
                    {[
                      { key: 'iban', label: 'IBAN', active: Boolean(user?.bankAccount?.iban) },
                      { key: 'revolut', label: 'Revolut', active: Boolean(user?.paymentHandles?.revolutTag) },
                      { key: 'paypal', label: 'PayPal', active: Boolean(user?.paymentHandles?.paypalUsername) },
                      { key: 'wise', label: 'Wise', active: Boolean(user?.paymentHandles?.wiseTag) },
                    ].map((pill) => (
                      <View
                        key={pill.key}
                        style={[
                          styles.payoutPill,
                          {
                            backgroundColor: pill.active ? colors.accentLight : colors.surfaceElevated,
                            borderColor: pill.active ? colors.accent : colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.payoutPillText,
                            { color: pill.active ? colors.accent : colors.textTertiary },
                          ]}
                        >
                          {pill.active ? `✓ ${pill.label}` : pill.label}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <View
                    style={[
                      styles.sepaShieldBox,
                      {
                        backgroundColor: user?.bankAccount?.iban
                          ? colors.accentLight
                          : colors.surfaceElevated,
                      },
                    ]}
                  >
                    <Zap
                      size={16}
                      color={user?.bankAccount?.iban ? colors.accent : colors.textSecondary}
                      strokeWidth={2.5}
                    />
                    <Text
                      style={[
                        styles.sepaShieldText,
                        {
                          color: user?.bankAccount?.iban
                            ? colors.accent
                            : colors.textSecondary,
                        },
                      ]}
                    >
                      {user?.bankAccount?.iban
                        ? t('sepaComplianceText')
                        : t(
                            'sepaNotConfiguredHint',
                            'Add your IBAN so friends can settle directly via SEPA transfer'
                          )}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            <View style={[isDesktopWeb && styles.desktopGridCell, isPaletteDropdownOpen && { zIndex: 60 }]}>
              <View style={[styles.sectionHeader, isWideWeb && styles.sectionHeaderDesktop]}>
                <Sun size={16} color={colors.textSecondary} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {t('appPreferences')}
                </Text>
              </View>

              <View
                style={[
                  styles.card,
                  SHADOWS.card,
                  isWideWeb && styles.cardDesktopReset,
                  isDesktopWeb && styles.cardEqualHeight,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={styles.prefRow}>
                  <View style={styles.prefLeft}>
                    {mode === 'dark' ? (
                      <Moon size={20} color={colors.blue} />
                    ) : (
                      <Sun size={20} color={colors.amber} />
                    )}
                    <View style={styles.prefTextCol}>
                      <Text style={[styles.prefTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                        {t('appearance')}
                      </Text>
                      <Text style={[styles.prefSubtitle, { color: colors.textSecondary }]}>
                        {preference === 'system'
                          ? `${t('systemMode', 'System')} (${mode === 'dark' ? t('darkMode') : t('lightMode')})`
                          : mode === 'dark'
                          ? t('darkMode')
                          : t('lightMode')}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={[styles.appearanceControlsRow, isWideWeb && styles.appearanceControlsRowWide]}>
                  <View
                    style={[
                      styles.themeSegmentedRow,
                      isWideWeb && { flex: 1.35, minWidth: 210, marginBottom: 0 },
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                    ]}
                  >
                    {(['system', 'light', 'dark'] as const).map((option) => {
                      const isSelected = preference === option;
                      const label =
                        option === 'system'
                          ? t('systemMode', 'System')
                          : option === 'light'
                          ? t('lightMode')
                          : t('darkMode');
                      return (
                        <TouchableOpacity
                          key={option}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          accessibilityLabel={label}
                          onPress={() => {
                            lightImpact();
                            setPreference(option);
                          }}
                          style={[
                            styles.themeSegmentBtn,
                            isSelected && {
                              backgroundColor: colors.accent,
                              borderColor: colors.accent,
                            },
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.78}
                            style={[
                              styles.themeSegmentText,
                              { color: isSelected ? '#FFFFFF' : colors.textSecondary },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <View style={[styles.paletteSectionInline, isWideWeb && { flex: 1, minWidth: 165 }]}>
                    <Text style={[styles.paletteLabel, { color: colors.textTertiary }]}>
                      {t('themePaletteLabel', 'COLOR PALETTE')}
                    </Text>
                    {(() => {
                      const activeOpt = isChristmasActive
                        ? { id: 'christmas' as const, label: t('themeChristmas', 'Christmas') }
                        : (() => {
                            const found =
                              THEME_PALETTE_OPTIONS.find((o) => o.id === themePalette) ||
                              THEME_PALETTE_OPTIONS[0];
                            return {
                              id: found.id,
                              label: t(found.labelKey as any, found.defaultLabel),
                            };
                          })();
                      return (
                        <TouchableOpacity
                          ref={paletteTriggerRef}
                          testID="profile-palette-dropdown-trigger"
                          activeOpacity={0.82}
                          accessibilityRole="button"
                          accessibilityState={{ expanded: isPaletteDropdownOpen }}
                          accessibilityLabel={`${t('themePaletteLabel', 'Color Palette')}: ${activeOpt.label}`}
                          onPress={openPaletteDropdown}
                          style={[
                            styles.paletteDropdownTrigger,
                            {
                              backgroundColor: colors.surfaceElevated,
                              borderColor: isPaletteDropdownOpen ? colors.accent : colors.border,
                            },
                          ]}
                        >
                          <View style={styles.paletteTriggerLeft}>
                            <QuotaBrandIcon palette={activeOpt.id} size={18} />
                            <Text
                              numberOfLines={1}
                              style={[styles.paletteSwatchText, { color: colors.textPrimary }]}
                            >
                              {activeOpt.label}
                            </Text>
                          </View>
                          <ChevronDown
                            size={16}
                            color={colors.textSecondary}
                            style={isPaletteDropdownOpen ? { transform: [{ rotate: '180deg' }] } : undefined}
                          />
                        </TouchableOpacity>
                      );
                    })()}
                  </View>
                </View>

                <Modal
                  visible={isPaletteDropdownOpen}
                  transparent
                  animationType="none"
                  onRequestClose={() => setIsPaletteDropdownOpen(false)}
                >
                  <Pressable
                    style={styles.paletteModalBackdrop}
                    onPress={() => setIsPaletteDropdownOpen(false)}
                  >
                    <View
                      style={[
                        styles.paletteDropdownMenuPortal,
                        SHADOWS.floating,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          top: dropdownRect ? dropdownRect.y + dropdownRect.height + 6 : 220,
                          left: dropdownRect ? dropdownRect.x : 24,
                          width: dropdownRect ? Math.max(dropdownRect.width, 200) : 220,
                        },
                      ]}
                    >
                      <TouchableOpacity
                        key="christmas"
                        testID="profile-palette-christmas"
                        activeOpacity={0.82}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isChristmasActive }}
                        accessibilityLabel={t('themeChristmas', 'Christmas')}
                        onPress={() => {
                          lightImpact();
                          setChristmasTheme(true);
                          setIsPaletteDropdownOpen(false);
                        }}
                        style={[
                          styles.paletteDropdownItem,
                          {
                            backgroundColor: isChristmasActive ? colors.accentLight : 'transparent',
                          },
                        ]}
                      >
                        <View style={styles.paletteTriggerLeft}>
                          <QuotaBrandIcon palette="christmas" size={18} />
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.paletteSwatchText,
                              { color: isChristmasActive ? colors.textPrimary : colors.textSecondary },
                            ]}
                          >
                            {t('themeChristmas', 'Christmas')}
                          </Text>
                        </View>
                        {isChristmasActive ? (
                          <Check size={15} color={colors.accent} strokeWidth={2.8} />
                        ) : null}
                      </TouchableOpacity>

                      {THEME_PALETTE_OPTIONS.map((opt) => {
                        const isActive = !isChristmasActive && themePalette === opt.id;
                        const paletteTitle = t(opt.labelKey as any, opt.defaultLabel);
                        return (
                          <TouchableOpacity
                            key={opt.id}
                            testID={`profile-palette-${opt.id}`}
                            activeOpacity={0.82}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isActive }}
                            accessibilityLabel={paletteTitle}
                            onPress={() => {
                              lightImpact();
                              setThemePalette(opt.id);
                              setIsPaletteDropdownOpen(false);
                            }}
                            style={[
                              styles.paletteDropdownItem,
                              {
                                backgroundColor: isActive ? colors.accentLight : 'transparent',
                              },
                            ]}
                          >
                            <View style={styles.paletteTriggerLeft}>
                              <QuotaBrandIcon palette={opt.id} size={18} />
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.paletteSwatchText,
                                  { color: isActive ? colors.textPrimary : colors.textSecondary },
                                ]}
                              >
                                {paletteTitle}
                              </Text>
                            </View>
                            {isActive ? (
                              <Check size={15} color={colors.accent} strokeWidth={2.8} />
                            ) : null}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </Pressable>
                </Modal>

                <View
                  style={[
                    styles.prefRow,
                    {
                      marginTop: SPACING.md,
                      marginBottom: 0,
                      paddingTop: SPACING.md,
                      borderTopWidth: 1,
                      borderTopColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.prefLeft}>
                    <View style={styles.prefTextCol}>
                      <Text style={[styles.prefTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                        {t('paymentRemindersTitle', 'Payment Reminders')}
                      </Text>
                      <Text style={[styles.prefSubtitle, { color: colors.textSecondary }]}>
                        {t('paymentRemindersDesc', 'Daily reminder for unsettled bill shares')}
                      </Text>
                    </View>
                  </View>
                  <Switch
                    testID="profile-payment-reminders-switch"
                    value={paymentRemindersEnabled}
                    onValueChange={(next) => {
                      lightImpact();
                      setPaymentRemindersEnabled(next);
                      void syncPaymentReminderPreference(user?.id, next);
                    }}
                    trackColor={{ false: colors.surfaceMuted, true: colors.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>
            </View>
          </View>

          {/* ROW 2: Account & Access + Runtime / OTA Diagnostics */}
          <View style={[isDesktopWeb && styles.desktopGridRow]}>
            <View style={[isDesktopWeb && styles.desktopGridCell, isPaletteDropdownOpen && { zIndex: 60 }]}>
              <View style={[styles.sectionHeader, isWideWeb && styles.sectionHeaderDesktop]}>
                <KeyRound size={16} color={colors.textSecondary} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {t('authSectionTitle')}
                </Text>
              </View>

              <View
                style={[
                  styles.card,
                  SHADOWS.card,
                  isWideWeb && styles.cardDesktopReset,
                  isDesktopWeb && styles.cardEqualHeight,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={styles.authPreviewRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ShieldCheck size={18} color={colors.accent} />
                    <Text style={[styles.authPreviewTitle, { color: colors.textPrimary }]}>
                      {t('activeSessionTitle', 'Active Persistent Session')}
                    </Text>
                  </View>
                  <Text style={[styles.authPreviewDesc, { color: colors.textSecondary, marginTop: 6 }]}>
                    {t(
                      'activeSessionDesc',
                      'Your credentials remain securely signed in across app launches and OTA updates.'
                    )}
                  </Text>
                </View>

                <View style={[isWideWeb && styles.desktopAuthActionsRow]}>
                  {onOpenAuth && (
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => {
                        lightImpact();
                        onOpenAuth();
                      }}
                      style={[
                        styles.authActionBtn,
                        isWideWeb && styles.authActionBtnCompact,
                        { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                      ]}
                    >
                      <LogIn size={16} color={colors.accent} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.authActionBtnText,
                          isWideWeb && styles.authActionBtnTextCompact,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {t('switchAccountBtn', 'Switch Account')}
                      </Text>
                      {!isWideWeb && <ChevronRight size={16} color={colors.textTertiary} />}
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    testID="profile-logout-btn"
                    activeOpacity={0.8}
                    onPress={handleConfirmLogout}
                    style={[
                      styles.authActionBtn,
                      isWideWeb ? styles.authActionBtnCompact : { marginTop: SPACING.sm },
                      {
                        backgroundColor: colors.crimsonLight,
                        borderColor: colors.crimson,
                      },
                    ]}
                  >
                    <LogOut size={16} color={colors.crimson} />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.authActionBtnText,
                        isWideWeb && styles.authActionBtnTextCompact,
                        { color: colors.crimson },
                      ]}
                    >
                      {t('logOutBtn')}
                    </Text>
                    {!isWideWeb && <ChevronRight size={16} color={colors.crimson} />}
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  testID="profile-delete-account-btn"
                  activeOpacity={0.8}
                  disabled={isDeletingAccount}
                  onPress={handleConfirmDeleteAccount}
                  style={[
                    styles.authActionBtn,
                    {
                      marginTop: SPACING.sm,
                      backgroundColor: 'transparent',
                      borderColor: colors.danger,
                      opacity: isDeletingAccount ? 0.6 : 1,
                    },
                  ]}
                >
                  <Trash2 size={16} color={colors.danger} />
                  <Text
                    numberOfLines={1}
                    style={[styles.authActionBtnText, { color: colors.danger }]}
                  >
                    {isDeletingAccount
                      ? t('deletingAccountBtn', 'Deleting Account...')
                      : t('deleteAccountBtn', 'Delete Account')}
                  </Text>
                  <ChevronRight size={16} color={colors.danger} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={[isDesktopWeb && styles.desktopGridCell, isPaletteDropdownOpen && { zIndex: 60 }]}>
              <View style={[styles.sectionHeader, isWideWeb && styles.sectionHeaderDesktop]}>
                <Zap size={16} color={colors.textSecondary} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {t('otaDiagnosticsTitle', 'APP & OTA DIAGNOSTICS')}
                </Text>
              </View>

              {(() => {
                const otaDiag = OtaUpdateService.getDebugDiagnostics();
                return (
                  <View
                    style={[
                      styles.card,
                      SHADOWS.card,
                      isWideWeb && styles.cardDesktopReset,
                      isDesktopWeb && styles.cardEqualHeight,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={[styles.diagRow, { borderTopWidth: 0, paddingTop: 2, borderTopColor: colors.borderSubtle }]}>
                      <Text style={[styles.diagKey, { color: colors.textTertiary }]}>VERSION</Text>
                      <Text style={[styles.diagVal, { color: colors.textPrimary }]}>
                        v{otaDiag.appVersion} (build {otaDiag.nativeBuildVersion})
                      </Text>
                    </View>
                    <View style={[styles.diagRow, { borderTopColor: colors.borderSubtle }]}>
                      <Text style={[styles.diagKey, { color: colors.textTertiary }]}>CHANNEL &amp; RUNTIME</Text>
                      <Text style={[styles.diagVal, { color: colors.textPrimary }]}>
                        {otaDiag.channel} · {otaDiag.runtimeVersion}
                      </Text>
                    </View>
                    <View style={[styles.diagRow, { borderTopColor: colors.borderSubtle }]}>
                      <Text style={[styles.diagKey, { color: colors.textTertiary }]}>BUNDLE</Text>
                      <Text style={[styles.diagVal, { color: colors.textSecondary }]} numberOfLines={1}>
                        {otaDiag.updateId} ({otaDiag.isEmbeddedLaunch ? 'embedded' : 'ota'})
                      </Text>
                    </View>
                    <View style={[styles.diagRow, { borderTopColor: colors.borderSubtle }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.diagKey, { color: colors.textTertiary }]}>
                          LAST SYNCED{syncDiag.pendingOutboxCount > 0 ? ` · ${syncDiag.pendingOutboxCount} PENDING` : ''}
                        </Text>
                        <Text
                          style={[
                            styles.diagVal,
                            { color: syncDiag.lastSyncError ? colors.danger : colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {syncDiag.lastSyncError
                            ? syncDiag.lastSyncError
                            : syncDiag.lastSyncedAt
                              ? new Date(syncDiag.lastSyncedAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  second: '2-digit',
                                })
                              : 'Not yet synced'}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={handleManualSync}
                        disabled={syncDiag.isSyncing}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: RADIUS.full,
                          backgroundColor: colors.accentLight,
                          borderWidth: 1,
                          borderColor: colors.accent,
                          opacity: syncDiag.isSyncing ? 0.6 : 1,
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={t('syncNow', 'Sync Now')}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>
                          {syncDiag.isSyncing ? 'Syncing...' : 'Sync Now'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })()}
            </View>
          </View>
        </View>

        {onOpenLegal && <LegalFooter onOpenLegal={onOpenLegal} />}
        </View>
      </ScrollView>

      {/* Photo Picker Menu Modal */}
      <FloatingBottomModal
        visible={isPhotoMenuOpen}
        onClose={() => setIsPhotoMenuOpen(false)}
        maxWidth={400}
      >
        <View style={styles.photoMenuContent}>
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <Camera size={20} color={colors.accent} />
              <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
                {t('profilePhotoMenuTitle', 'Foto Profilo')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setIsPhotoMenuOpen(false)}
              style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.modalDesc, { color: colors.textSecondary }]}>
            {t('profilePhotoMenuSubtitle', 'Scatta un selfie o seleziona un’immagine dalla galleria')}
          </Text>

          <View style={styles.photoActionsList}>
            {/* Action 1: Selfie */}
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={handleTakeSelfie}
              style={[
                styles.photoActionRow,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <View style={[styles.photoActionIconCircle, { backgroundColor: colors.accentLight }]}>
                <Camera size={20} color={colors.accent} strokeWidth={2.4} />
              </View>
              <View style={styles.photoActionInfo}>
                <Text style={[styles.photoActionTitle, { color: colors.textPrimary }]}>
                  {t('takeSelfie', 'Scatta un selfie')}
                </Text>
                <Text style={[styles.photoActionDesc, { color: colors.textSecondary }]}>
                  {t('takeSelfieDesc', 'Usa la fotocamera per scattare una foto')}
                </Text>
              </View>
              <ChevronRight size={18} color={colors.textTertiary} />
            </TouchableOpacity>

            {/* Action 2: Gallery */}
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={handlePickFromGallery}
              style={[
                styles.photoActionRow,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <View style={[styles.photoActionIconCircle, { backgroundColor: colors.blueLight }]}>
                <ImageIcon size={20} color={colors.blue} strokeWidth={2.4} />
              </View>
              <View style={styles.photoActionInfo}>
                <Text style={[styles.photoActionTitle, { color: colors.textPrimary }]}>
                  {t('chooseFromGallery', 'Scegli dalla galleria')}
                </Text>
                <Text style={[styles.photoActionDesc, { color: colors.textSecondary }]}>
                  {t('chooseFromGalleryDesc', 'Carica un’immagine dalla memoria')}
                </Text>
              </View>
              <ChevronRight size={18} color={colors.textTertiary} />
            </TouchableOpacity>

            {/* Action 3: Remove (if photo exists) */}
            {user?.avatarUrl && (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={handleRemovePhoto}
                style={[
                  styles.photoActionRow,
                  { backgroundColor: colors.crimsonLight, borderColor: colors.crimson },
                ]}
              >
                <View style={[styles.photoActionIconCircle, { backgroundColor: colors.crimsonLight }]}>
                  <Trash2 size={18} color={colors.crimson} strokeWidth={2.2} />
                </View>
                <View style={styles.photoActionInfo}>
                  <Text style={[styles.photoActionTitle, { color: colors.crimson }]}>
                    {t('removePhoto', 'Rimuovi foto attuale')}
                  </Text>
                </View>
                <ChevronRight size={18} color={colors.crimson} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      </FloatingBottomModal>

      {/* Floating Edit Profile Details Modal */}
      <FloatingBottomModal
        visible={isEditingProfile}
        onClose={() => setIsEditingProfile(false)}
      >
        <View style={styles.modalHeader}>
          <View style={styles.modalTitleRow}>
            <User size={20} color={colors.accent} />
            <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
              {t('editProfileTitle')}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setIsEditingProfile(false)}
            style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
          >
            <X size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <Text style={[styles.modalDesc, { color: colors.textSecondary }]}>
          {t('editProfileDesc')}
        </Text>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('fullNameLabel')}
          </Text>
          <TextInput
            value={nameInput}
            onChangeText={setNameInput}
            placeholder="es. Ilaria di Piu Bella in Mondo"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="words"
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('emailLabel')}
          </Text>
          <TextInput
            value={emailInput}
            onChangeText={setEmailInput}
            placeholder="es. ilaria@quota.eu"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            keyboardType="email-address"
            autoCorrect={false}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('phoneLabel')}
          </Text>
          <TextInput
            value={phoneInput}
            onChangeText={setPhoneInput}
            placeholder="+39 347 1234567"
            placeholderTextColor={colors.textTertiary}
            keyboardType="phone-pad"
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <Button
          title={t('saveProfileBtn')}
          onPress={handleSaveProfile}
          isLoading={profileSaving}
          style={{
            marginTop: SPACING.md,
            ...(isWideWeb ? { alignSelf: 'flex-end', paddingHorizontal: SPACING.xxl } : {}),
          }}
        />
      </FloatingBottomModal>

      {/* Floating Edit IBAN Modal */}
      <FloatingBottomModal
        visible={isEditingIban}
        onClose={() => setIsEditingIban(false)}
      >
        <View style={styles.modalHeader}>
          <View style={styles.modalTitleRow}>
            <Building size={20} color={colors.accent} />
            <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
              {t('editIban')}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setIsEditingIban(false)}
            style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
          >
            <X size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('ibanHolderNameLabel')}
          </Text>
          <TextInput
            value={beneficiaryNameInput}
            onChangeText={setBeneficiaryNameInput}
            placeholder={t('ibanHolderNamePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="words"
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('ibanLabel')}
          </Text>
          <TextInput
            value={ibanInput}
            onChangeText={setIbanInput}
            autoCapitalize="characters"
            placeholder="IT60X0542811101000000123456"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
                fontFamily: 'monospace',
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('bankLabel')}
          </Text>
          <TextInput
            value={bankNameInput}
            onChangeText={setBankNameInput}
            placeholder="Intesa Sanpaolo / Fineco"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('revolutTagLabel', 'REVOLUT REVTAG')}
          </Text>
          <TextInput
            value={revolutTagInput}
            onChangeText={setRevolutTagInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="@mariorossi or https://revolut.me/mariorossi"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('paypalUsernameLabel', 'PAYPAL.ME USERNAME')}
          </Text>
          <TextInput
            value={paypalUsernameInput}
            onChangeText={setPaypalUsernameInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="mariorossi or https://paypal.me/mariorossi"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            {t('wiseTagLabel', 'WISE TAG OR PAY LINK')}
          </Text>
          <TextInput
            value={wiseTagInput}
            onChangeText={setWiseTagInput}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="mariorossi or https://wise.com/pay/..."
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.textInput,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        </View>

        <Button
          title={t('save')}
          onPress={handleSaveIban}
          style={{
            marginTop: SPACING.md,
            ...(isWideWeb ? { alignSelf: 'flex-end', paddingHorizontal: SPACING.xxl } : {}),
          }}
        />
      </FloatingBottomModal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxxl,
  },
  card: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.lg,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  cardDesktopReset: {
    marginHorizontal: 0,
    padding: SPACING.xl,
    marginBottom: SPACING.xl,
  },
  cardEqualHeight: {
    flex: 1,
    marginBottom: 0,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  userRowDesktop: {
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.lg,
  },
  userIdentityLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    flex: 1,
    minWidth: 240,
  },
  userNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexWrap: 'wrap',
    marginBottom: 4,
  },
  organizerTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
  },
  organizerTagText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  desktopHeroRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm + 2,
    flexWrap: 'wrap',
  },
  statMiniBox: {
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    minWidth: 116,
  },
  statMiniLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginBottom: 2,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  statMiniValue: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  editProfilePillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 40,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  editProfilePillText: {
    fontSize: 13,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  desktopGridRowsContainer: {
    gap: SPACING.xl,
    marginBottom: SPACING.lg,
  },
  desktopGridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: SPACING.xl,
  },
  desktopGridCell: {
    flex: 1,
    minWidth: 0,
  },
  sectionHeaderDesktop: {
    marginHorizontal: 0,
    marginBottom: SPACING.sm,
  },
  desktopAuthActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.sm + 2,
  },
  authActionBtnCompact: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: SPACING.lg,
    gap: 8,
  },
  authActionBtnTextCompact: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    marginLeft: 0,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: SPACING.md,
  },
  diagKey: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  diagVal: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  avatarTouchWrapper: {
    position: 'relative',
  },
  avatarCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    overflow: 'hidden',
  },
  avatarImage: {
    width: 64,
    height: 64,
    borderRadius: 32,
  },
  avatarCameraBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.card,
  },
  avatarInitials: {
    fontSize: 22,
    fontWeight: '900',
  },
  userInfo: {
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '800',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  userContactText: {
    fontSize: 12,
    flexShrink: 1,
  },
  editProfileIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authPreviewRow: {
    marginBottom: SPACING.md,
  },
  authPreviewTextCol: {
    gap: 4,
  },
  authPreviewTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  authPreviewDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  authActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
  },
  authActionBtnText: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginLeft: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xs + 2,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  sepaCardStack: {
    gap: 14,
  },
  payoutPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  payoutPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  payoutPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  bankTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  bankLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  bankName: {
    fontSize: 16,
    fontWeight: '700',
  },
  editIbanBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  editIbanText: {
    fontSize: 12,
    fontWeight: '700',
  },
  ibanDisplayBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  ibanMono: {
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.5,
    flex: 1,
  },
  sepaShieldBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: SPACING.sm + 2,
    borderRadius: RADIUS.sm,
  },
  sepaShieldText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  prefRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  prefLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    flex: 1,
    minWidth: 0,
  },
  prefTextCol: {
    flex: 1,
    minWidth: 0,
  },
  prefTitle: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  prefSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
    flexShrink: 1,
  },
  themeSegmentedRow: {
    flexDirection: 'row',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  themeSegmentBtn: {
    flex: 1,
    minHeight: 36,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSegmentText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  appearanceControlsRow: {
    flexDirection: 'column',
    gap: 12,
    marginBottom: SPACING.md,
  },
  appearanceControlsRowWide: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    flexWrap: 'wrap',
    gap: 12,
  },
  paletteSectionInline: {
    gap: 6,
  },
  paletteLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  paletteDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 8,
  },
  paletteTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  paletteModalBackdrop: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  paletteDropdownMenuPortal: {
    position: 'absolute',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 6,
    gap: 4,
    zIndex: 9999,
    elevation: 20,
  },
  paletteDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    gap: 10,
  },
  paletteSwatchText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 12, 8, 0.72)',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xl,
  },
  modalBackdropDismiss: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  floatingModalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    padding: SPACING.xl,
    ...SHADOWS.modal,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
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
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDesc: {
    fontSize: 13,
    marginBottom: SPACING.lg,
  },
  inputGroup: {
    marginBottom: SPACING.md,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  textInput: {
    height: 48,
    maxWidth: 460,
    width: '100%',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 14,
  },
  photoMenuContent: {
    width: '100%',
  },
  photoActionsList: {
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  photoActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.md,
  },
  photoActionIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoActionInfo: {
    flex: 1,
  },
  photoActionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  photoActionDesc: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
});
