import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  LayoutAnimation,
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
  Cookie,
  CreditCard,
  FileText,
  Globe,
  Moon,
  Phone,
  RefreshCw,
  RotateCcw,
  Scale,
  SlidersHorizontal,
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
import { toLocaleUpper } from '../utils/localeText';
import { formatCurrency } from '../utils/formatCurrency';
import { useConsentStore } from '../store/useConsentStore';
import { Header } from '../components/common/Header';
import { NotificationBell } from '../components/common/NotificationBell';
import { Button } from '../components/common/Button';
import { FloatingBottomModal } from '../components/common/FloatingBottomModal';
import {
  LEGAL_FOOTER_COPYRIGHT_LINE,
  LEGAL_POLICY_ITEMS,
} from '../components/common/LegalFooter';
import { LanguageSelectorModal } from '../components/common/LanguageSelectorModal';
import { FlagIcon } from '../components/common/FlagIcon';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { ReceiptImageUploadService } from '../services/sync/ReceiptImageUploadService';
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

type AccordionSectionKey = 'sepa' | 'preferences' | 'account' | 'diagnostics' | 'legal';

const ACCORDION_LAYOUT_ANIM = {
  duration: 240,
  create: {
    type: LayoutAnimation.Types.easeInEaseOut,
    property: LayoutAnimation.Properties.opacity,
  },
  update: {
    type: LayoutAnimation.Types.easeInEaseOut,
  },
  delete: {
    type: LayoutAnimation.Types.easeInEaseOut,
    property: LayoutAnimation.Properties.opacity,
  },
};

const WEB_CONTROL_TRANSITION =
  Platform.OS === 'web'
    ? ({
        transition:
          'background-color 180ms ease, border-color 180ms ease, opacity 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
      } as any)
    : undefined;

const WEB_CHEVRON_TRANSITION =
  Platform.OS === 'web'
    ? ({
        transition: 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
      } as any)
    : undefined;

interface CollapsibleSettingsCardProps {
  testID?: string;
  icon: React.ReactNode;
  iconBg: string;
  title: string;
  summary?: string;
  badge?: string;
  badgeTone?: 'accent' | 'neutral' | 'warning' | 'danger';
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  colors: ReturnType<typeof useThemeStore.getState>['colors'];
  isWideWeb?: boolean;
}

const CollapsibleSettingsCard: React.FC<CollapsibleSettingsCardProps> = ({
  testID,
  icon,
  iconBg,
  title,
  summary,
  badge,
  badgeTone = 'neutral',
  expanded,
  onToggle,
  children,
  colors,
  isWideWeb = false,
}) => {
  const rotateAnim = useRef(new Animated.Value(expanded ? 1 : 0)).current;

  useEffect(() => {
    if (Platform.OS !== 'web') {
      Animated.timing(rotateAnim, {
        toValue: expanded ? 1 : 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
  }, [expanded, rotateAnim]);

  const chevronRotate = rotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  const badgeColors =
    badgeTone === 'accent'
      ? { bg: colors.accentLight, fg: colors.accent }
      : badgeTone === 'danger'
      ? { bg: colors.dangerLight, fg: colors.danger }
      : badgeTone === 'warning'
      ? { bg: colors.amberLight, fg: colors.amber }
      : { bg: colors.surfaceElevated, fg: colors.textSecondary };

  return (
    <View
      style={[
        styles.accordionCard,
        SHADOWS.card,
        isWideWeb && styles.accordionCardWide,
        WEB_CONTROL_TRANSITION,
        {
          backgroundColor: colors.surface,
          borderColor: expanded ? colors.border : colors.borderSubtle,
        },
      ]}
    >
      <TouchableOpacity
        testID={testID}
        activeOpacity={0.78}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={summary ? `${title}, ${summary}` : title}
        style={[
          styles.accordionHeader,
          isWideWeb && styles.accordionHeaderWide,
        ]}
      >
        <View style={[styles.accordionIconBox, { backgroundColor: iconBg }]}>
          {icon}
        </View>

        <View style={styles.accordionHeaderTextCol}>
          <Text
            style={[styles.accordionTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {summary ? (
            <Text
              style={[
                styles.accordionSummary,
                { color: expanded ? colors.textTertiary : colors.textSecondary },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {summary}
            </Text>
          ) : null}
        </View>

        <View style={styles.accordionHeaderRight}>
          {badge ? (
            <View
              style={[
                styles.accordionBadge,
                { backgroundColor: badgeColors.bg },
              ]}
            >
              <Text
                style={[styles.accordionBadgeText, { color: badgeColors.fg }]}
                numberOfLines={1}
              >
                {badge}
              </Text>
            </View>
          ) : null}

          {Platform.OS === 'web' ? (
            <View
              style={[
                styles.accordionChevronWrap,
                WEB_CHEVRON_TRANSITION,
                { transform: [{ rotate: expanded ? '180deg' : '0deg' }] },
              ]}
            >
              <ChevronDown size={18} color={colors.textSecondary} />
            </View>
          ) : (
            <Animated.View
              style={[
                styles.accordionChevronWrap,
                { transform: [{ rotate: chevronRotate }] },
              ]}
            >
              <ChevronDown size={18} color={colors.textSecondary} />
            </Animated.View>
          )}
        </View>
      </TouchableOpacity>

      {Platform.OS === 'web' ? (
        React.createElement(
          'div',
          {
            style: {
              display: 'grid',
              gridTemplateRows: expanded ? '1fr' : '0fr',
              opacity: expanded ? 1 : 0,
              visibility: expanded ? 'visible' : 'hidden',
              transition:
                'grid-template-rows 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease, visibility 260ms',
              pointerEvents: expanded ? 'auto' : 'none',
            },
          },
          React.createElement(
            'div',
            {
              'aria-hidden': !expanded,
              style: { overflow: 'hidden', minHeight: 0 },
            },
            <View
              style={[
                styles.accordionBody,
                isWideWeb && styles.accordionBodyWide,
                { borderTopColor: colors.borderSubtle },
              ]}
            >
              {children}
            </View>
          )
        )
      ) : expanded ? (
        <View
          style={[
            styles.accordionBody,
            { borderTopColor: colors.borderSubtle },
          ]}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
};

const SpinningSyncIcon: React.FC<{ syncing: boolean; color: string }> = ({
  syncing,
  color,
}) => {
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!syncing) {
      spin.stopAnimation();
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== 'web',
      })
    );
    loop.start();
    return () => {
      loop.stop();
      spin.setValue(0);
    };
  }, [syncing, spin]);

  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <RefreshCw size={12} color={color} strokeWidth={2.5} />
    </Animated.View>
  );
};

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
  const { language, currentLanguageInfo, t } = useLanguageStore();
  const { openPreferences } = useConsentStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter, width: windowWidth } = useResponsiveLayout();
  const currentLang = currentLanguageInfo();

  // Collapsible submenu state (mobile/tablet accordions + Legal & Policies section)
  const [expandedSections, setExpandedSections] = useState<Record<AccordionSectionKey, boolean>>({
    sepa: false,
    preferences: false,
    account: false,
    diagnostics: false,
    legal: false,
  });
  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);

  const toggleSection = (key: AccordionSectionKey) => {
    lightImpact();
    if (Platform.OS !== 'web') {
      LayoutAnimation.configureNext(ACCORDION_LAYOUT_ANIM);
    }
    setExpandedSections((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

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
    user?.bankAccount?.iban || ''
  );
  const [bankNameInput, setBankNameInput] = useState(
    user?.bankAccount?.bankName || ''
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

  // Always pull the latest payout details from Supabase when Profile mounts or user hydrates
  useEffect(() => {
    if (user?.id) {
      void useAuthStore.getState().refreshProfileFromCloud();
    }
  }, [user?.id]);

  useEffect(() => {
    if (openIbanTrigger && openIbanTrigger > 0) {
      if (Platform.OS !== 'web') {
        LayoutAnimation.configureNext(ACCORDION_LAYOUT_ANIM);
      }
      setExpandedSections((prev) => ({ ...prev, sepa: true }));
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
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        let nextAvatarUrl: string = asset.uri;
        if (user?.id && asset.base64) {
          const uploadedUrl = await ReceiptImageUploadService.uploadAvatarImage(
            user.id,
            asset.base64,
            asset.mimeType || 'image/jpeg'
          );
          if (uploadedUrl) {
            nextAvatarUrl = uploadedUrl;
          }
        }
        await updateProfile({ avatarUrl: nextAvatarUrl });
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
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        let nextAvatarUrl: string = asset.uri;
        if (user?.id && asset.base64) {
          const uploadedUrl = await ReceiptImageUploadService.uploadAvatarImage(
            user.id,
            asset.base64,
            asset.mimeType || 'image/jpeg'
          );
          if (uploadedUrl) {
            nextAvatarUrl = uploadedUrl;
          }
        }
        await updateProfile({ avatarUrl: nextAvatarUrl });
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
    if (user?.avatarUrl) {
      void ReceiptImageUploadService.deleteReceiptImageByUrl(user.avatarUrl);
    }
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

  // Derived summaries & metadata for collapsible submenus and diagnostics
  const otaDiag = OtaUpdateService.getDebugDiagnostics();
  const modeLabel =
    preference === 'system'
      ? t('systemMode', 'System')
      : mode === 'dark'
      ? t('darkMode')
      : t('lightMode');
  const activePaletteMeta = isChristmasActive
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
  const configuredPayoutCount = [
    Boolean(user?.bankAccount?.iban),
    Boolean(user?.paymentHandles?.revolutTag),
    Boolean(user?.paymentHandles?.paypalUsername),
    Boolean(user?.paymentHandles?.wiseTag),
  ].filter(Boolean).length;
  const lastSyncedFormatted = syncDiag.lastSyncedAt
    ? new Date(syncDiag.lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : t('notYetSynced', 'Not yet synced');

  const renderLegalItemIcon = (key: LegalPageTarget) => {
    switch (key) {
      case 'privacy':
        return <ShieldCheck size={16} color={colors.accent} />;
      case 'terms':
        return <FileText size={16} color={colors.accent} />;
      case 'cookies':
        return <Cookie size={16} color={colors.accent} />;
      case 'refunds':
        return <RotateCcw size={16} color={colors.accent} />;
      case 'legal':
      default:
        return <Scale size={16} color={colors.accent} />;
    }
  };

  const renderSepaContent = (isDesktopCard: boolean) => (
    <View
      style={[
        styles.sepaCardStack,
        isDesktopCard && styles.sepaCardStackDesktop,
        isDesktopCard && styles.desktopCardBodyFill,
      ]}
    >
      <View style={[styles.sepaTopGroup, isDesktopCard && styles.sepaTopGroupDesktop]}>
        <View style={[styles.bankTopRow, isDesktopCard && styles.bankTopRowDesktop]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.bankLabel, { color: colors.textSecondary }]}>
              {t('bankLabel')}
            </Text>
            <Text
              style={[
                styles.bankName,
                isDesktopCard && styles.bankNameDesktop,
                { color: colors.textPrimary },
              ]}
              numberOfLines={1}
            >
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
                isDesktopCard && styles.editIbanBtnDesktop,
                WEB_CONTROL_TRANSITION,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Text numberOfLines={1} style={[styles.editIbanText, { color: colors.accent }]}>
                {t('editIban')}
              </Text>
            </TouchableOpacity>
          </ActionTooltip>
        </View>

        <View
          style={[
            styles.ibanDisplayBox,
            isDesktopCard && styles.ibanDisplayBoxDesktop,
            { backgroundColor: colors.background, borderColor: colors.borderSubtle },
          ]}
        >
          <CreditCard size={isDesktopCard ? 16 : 18} color={colors.accent} aria-hidden={true} />
          <Text
            style={[
              user?.bankAccount?.iban ? styles.ibanMono : styles.ibanPlaceholder,
              { color: user?.bankAccount?.iban ? colors.textPrimary : colors.textSecondary },
            ]}
            numberOfLines={1}
          >
            {user?.bankAccount?.iban || 'Add your IBAN'}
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
                isDesktopCard && styles.payoutPillDesktop,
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
      </View>

      <View
        style={[
          styles.sepaShieldBox,
          isDesktopCard && styles.sepaShieldBoxDesktop,
          isDesktopCard && styles.anchorBottom,
          {
            backgroundColor: user?.bankAccount?.iban
              ? colors.accentLight
              : colors.surfaceElevated,
          },
        ]}
      >
        <Zap
          size={isDesktopCard ? 14 : 16}
          color={user?.bankAccount?.iban ? colors.accent : colors.textSecondary}
          strokeWidth={2.5}
        />
        <Text
          style={[
            styles.sepaShieldText,
            isDesktopCard && styles.sepaShieldTextDesktop,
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
  );

  const renderPreferencesContent = (isDesktopCard: boolean) => {
    const renderPaletteTrigger = (compactTopRight: boolean) => (
      <TouchableOpacity
        ref={paletteTriggerRef}
        testID="profile-palette-dropdown-trigger"
        activeOpacity={0.82}
        accessibilityRole="button"
        accessibilityState={{ expanded: isPaletteDropdownOpen }}
        accessibilityLabel={`${t('themePaletteLabel', 'Color Palette')}: ${activePaletteMeta.label}`}
        onPress={openPaletteDropdown}
        style={[
          styles.paletteDropdownTrigger,
          compactTopRight && styles.paletteDropdownTriggerTopRight,
          WEB_CONTROL_TRANSITION,
          {
            backgroundColor: colors.surfaceElevated,
            borderColor: isPaletteDropdownOpen ? colors.accent : colors.border,
          },
        ]}
      >
        <View style={compactTopRight ? styles.paletteTriggerLeftCompact : styles.paletteTriggerLeft}>
          <QuotaBrandIcon palette={activePaletteMeta.id} size={compactTopRight ? 16 : 18} />
          <Text
            numberOfLines={1}
            style={[
              styles.paletteSwatchText,
              compactTopRight && styles.paletteSwatchTextCompact,
              { color: colors.textPrimary },
            ]}
          >
            {activePaletteMeta.label}
          </Text>
        </View>
        <View
          style={[
            WEB_CHEVRON_TRANSITION,
            { transform: [{ rotate: isPaletteDropdownOpen ? '180deg' : '0deg' }] },
          ]}
        >
          <ChevronDown size={compactTopRight ? 14 : 16} color={colors.textSecondary} />
        </View>
      </TouchableOpacity>
    );

    return (
      <View style={[styles.prefCardStack, isDesktopCard && styles.desktopCardBodyFill]}>
        <View style={isDesktopCard && styles.prefTopBandDesktop}>
          <View style={[styles.prefRow, isDesktopCard && styles.prefRowDesktop]}>
            <View style={styles.prefLeft}>
              {mode === 'dark' ? (
                <Moon size={isDesktopCard ? 18 : 20} color={colors.blue} />
              ) : (
                <Sun size={isDesktopCard ? 18 : 20} color={colors.amber} />
              )}
              <View style={styles.prefTextCol}>
                <Text
                  style={[
                    styles.prefTitle,
                    isDesktopCard && styles.prefTitleDesktop,
                    { color: colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {t('appearance')}
                </Text>
                <Text
                  style={[
                    styles.prefSubtitle,
                    isDesktopCard && styles.prefSubtitleDesktop,
                    { color: colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {preference === 'system'
                    ? `${t('systemMode', 'System')} (${mode === 'dark' ? t('darkMode') : t('lightMode')})`
                    : mode === 'dark'
                    ? t('darkMode')
                    : t('lightMode')}
                </Text>
              </View>
            </View>

            {isWideWeb ? renderPaletteTrigger(true) : null}
          </View>

          <View
            style={[
              styles.appearanceControlsRow,
              isWideWeb && styles.appearanceControlsRowFullWidth,
              isDesktopCard && styles.appearanceControlsRowDesktop,
            ]}
          >
            <View
              style={[
                styles.themeSegmentedRow,
                isWideWeb && styles.themeSegmentedRowFullWidth,
                isDesktopCard && styles.themeSegmentedRowDesktop,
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
                      isDesktopCard && styles.themeSegmentBtnDesktop,
                      WEB_CONTROL_TRANSITION,
                      isSelected && {
                        backgroundColor: colors.accent,
                        borderColor: colors.accent,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      {...(!isWideWeb ? { adjustsFontSizeToFit: true, minimumFontScale: 0.78 } : {})}
                      style={[
                        styles.themeSegmentText,
                        isWideWeb && styles.themeSegmentTextWide,
                        { color: isSelected ? '#FFFFFF' : colors.textSecondary },
                      ]}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {!isWideWeb ? (
              <View style={styles.paletteSectionInline}>
                <Text style={[styles.paletteLabel, { color: colors.textTertiary }]}>
                  {t('themePaletteLabel', 'COLOR PALETTE')}
                </Text>
                {renderPaletteTrigger(false)}
              </View>
            ) : null}
          </View>
        </View>

        {/* Language Selector Row */}
        <View
          style={[
            styles.prefDividerRow,
            isDesktopCard && styles.prefLanguageRowDesktop,
            { borderTopColor: colors.borderSubtle },
          ]}
        >
          <View style={styles.prefLeft}>
            <Globe size={isDesktopCard ? 17 : 19} color={colors.accent} />
            <View style={styles.prefTextCol}>
              <Text
                style={[
                  styles.prefTitle,
                  isDesktopCard && styles.prefTitleDesktop,
                  { color: colors.textPrimary },
                ]}
                numberOfLines={1}
              >
                {t('activeLanguage', 'Active Language')}
              </Text>
              <Text
                style={[
                  styles.prefSubtitle,
                  isDesktopCard && styles.prefSubtitleDesktop,
                  { color: colors.textSecondary },
                ]}
                numberOfLines={1}
              >
                {currentLang.nativeName} · {currentLang.name}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            testID="profile-language-selector-trigger"
            activeOpacity={0.82}
            onPress={() => {
              lightImpact();
              setIsLanguageModalOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${t('selectLanguageLabel', 'Change language')}: ${currentLang.nativeName}`}
            style={[
              styles.langTriggerPill,
              isDesktopCard && styles.langTriggerPillDesktop,
              WEB_CONTROL_TRANSITION,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <FlagIcon code={language} size={16} />
            <Text style={[styles.langTriggerText, { color: colors.textPrimary }]} numberOfLines={1}>
              {currentLang.nativeName}
            </Text>
            <ChevronDown size={14} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        {/* Payment Reminders Row */}
        <View
          style={[
            styles.prefDividerRow,
            isDesktopCard && styles.prefRemindersRowDesktop,
            { borderTopColor: colors.borderSubtle },
          ]}
        >
          <View style={styles.prefLeft}>
            <View style={styles.prefTextCol}>
              <Text
                style={[
                  styles.prefTitle,
                  isDesktopCard && styles.prefRemindersTitleDesktop,
                  { color: colors.textPrimary },
                ]}
                numberOfLines={1}
              >
                {t('paymentRemindersTitle', 'Payment Reminders')}
              </Text>
              <Text
                style={[
                  styles.prefSubtitle,
                  isDesktopCard && styles.prefRemindersSubtitleDesktop,
                  { color: colors.textSecondary },
                ]}
                numberOfLines={1}
              >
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
    );
  };

  const renderAccountContent = (isDesktopCard: boolean) => {
    const switchLabel = t('switchAccountBtn', 'Switch Account');
    const logoutLabel = t('logOutBtn');
    const deleteLabel = isDeletingAccount
      ? t('deletingAccountBtn', 'Deleting Account...')
      : t('deleteAccountBtn', 'Delete Account');

    return (
      <View
        style={[
          styles.accountCardStack,
          isDesktopCard && styles.accountCardStackDesktop,
          isDesktopCard && styles.desktopCardBodyFill,
        ]}
      >
        <View style={[styles.authPreviewRow, isDesktopCard && styles.authPreviewRowDesktop]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <ShieldCheck size={isDesktopCard ? 16 : 18} color={colors.accent} />
            <Text
              style={[
                styles.authPreviewTitle,
                isDesktopCard && styles.authPreviewTitleDesktop,
                { color: colors.textPrimary },
              ]}
            >
              {t('activeSessionTitle', 'Active Persistent Session')}
            </Text>
          </View>
          <Text
            style={[
              styles.authPreviewDesc,
              isDesktopCard && styles.authPreviewDescDesktop,
              { color: colors.textSecondary, marginTop: isDesktopCard ? 4 : 6 },
            ]}
          >
            {t(
              'activeSessionDesc',
              'Your credentials remain securely signed in across app launches and OTA updates.'
            )}
          </Text>
        </View>

        <View
          style={[
            isWideWeb ? styles.desktopAuthActionsRow : styles.mobileAuthActionsStack,
            isDesktopCard && styles.desktopAuthActionsRowCompact,
            isDesktopCard && styles.anchorBottom,
          ]}
        >
          {onOpenAuth && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                lightImpact();
                onOpenAuth();
              }}
              accessibilityRole="button"
              accessibilityLabel={switchLabel}
              {...(Platform.OS === 'web' ? ({ title: switchLabel } as any) : {})}
              style={[
                styles.authActionBtn,
                WEB_CONTROL_TRANSITION,
                isWideWeb && styles.authActionBtnEqualRow,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <LogIn
                size={isWideWeb ? 14 : 16}
                color={colors.accent}
                style={{ flexShrink: 0 }}
              />
              <Text
                numberOfLines={1}
                style={[
                  isWideWeb ? styles.authActionBtnTextEqualRow : styles.authActionBtnTextMobile,
                  { color: colors.textPrimary },
                ]}
              >
                {switchLabel}
              </Text>
              {!isWideWeb && <ChevronRight size={16} color={colors.textTertiary} />}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            testID="profile-logout-btn"
            activeOpacity={0.8}
            onPress={handleConfirmLogout}
            accessibilityRole="button"
            accessibilityLabel={logoutLabel}
            {...(Platform.OS === 'web' ? ({ title: logoutLabel } as any) : {})}
            style={[
              styles.authActionBtn,
              WEB_CONTROL_TRANSITION,
              isWideWeb && styles.authActionBtnEqualRow,
              {
                backgroundColor: colors.crimsonLight,
                borderColor: colors.crimson,
              },
            ]}
          >
            <LogOut
              size={isWideWeb ? 14 : 16}
              color={colors.crimson}
              style={{ flexShrink: 0 }}
            />
            <Text
              numberOfLines={1}
              style={[
                isWideWeb ? styles.authActionBtnTextEqualRow : styles.authActionBtnTextMobile,
                { color: colors.crimson },
              ]}
            >
              {logoutLabel}
            </Text>
            {!isWideWeb && <ChevronRight size={16} color={colors.crimson} />}
          </TouchableOpacity>

          <TouchableOpacity
            testID="profile-delete-account-btn"
            activeOpacity={0.8}
            disabled={isDeletingAccount}
            onPress={handleConfirmDeleteAccount}
            accessibilityRole="button"
            accessibilityLabel={deleteLabel}
            {...(Platform.OS === 'web' ? ({ title: deleteLabel } as any) : {})}
            style={[
              styles.authActionBtn,
              WEB_CONTROL_TRANSITION,
              isWideWeb && styles.authActionBtnEqualRow,
              {
                backgroundColor: 'transparent',
                borderColor: colors.danger,
                opacity: isDeletingAccount ? 0.6 : 1,
              },
            ]}
          >
            <Trash2
              size={isWideWeb ? 14 : 16}
              color={colors.danger}
              style={{ flexShrink: 0 }}
            />
            <Text
              numberOfLines={1}
              style={[
                isWideWeb ? styles.authActionBtnTextEqualRow : styles.authActionBtnTextMobile,
                { color: colors.danger },
              ]}
            >
              {deleteLabel}
            </Text>
            {!isWideWeb && <ChevronRight size={16} color={colors.danger} />}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderDiagnosticsContent = (isDesktopCard: boolean) => (
    <View style={[styles.diagCardStack, isDesktopCard && styles.desktopCardBodyFill]}>
      <View
        style={[
          styles.diagRow,
          isDesktopCard && styles.diagRowDesktop,
          styles.diagRowFirst,
          { borderTopColor: colors.borderSubtle },
        ]}
      >
        <Text style={[styles.diagKey, { color: colors.textTertiary }]}>VERSION</Text>
        <Text style={[styles.diagVal, { color: colors.textPrimary }]} numberOfLines={1}>
          v{otaDiag.appVersion} (build {otaDiag.nativeBuildVersion})
        </Text>
      </View>
      <View
        style={[
          styles.diagRow,
          isDesktopCard && styles.diagRowDesktop,
          { borderTopColor: colors.borderSubtle },
        ]}
      >
        <Text style={[styles.diagKey, { color: colors.textTertiary }]}>CHANNEL &amp; RUNTIME</Text>
        <Text style={[styles.diagVal, { color: colors.textPrimary }]} numberOfLines={1}>
          {otaDiag.channel} · {otaDiag.runtimeVersion}
        </Text>
      </View>
      <View
        style={[
          styles.diagRow,
          isDesktopCard && styles.diagRowDesktop,
          { borderTopColor: colors.borderSubtle },
        ]}
      >
        <Text style={[styles.diagKey, { color: colors.textTertiary }]}>BUNDLE</Text>
        <Text style={[styles.diagVal, { color: colors.textSecondary }]} numberOfLines={1}>
          {otaDiag.updateId} ({otaDiag.isEmbeddedLaunch ? 'embedded' : 'ota'})
        </Text>
      </View>
      <View
        style={[
          styles.diagRowSyncWrap,
          isDesktopCard && styles.diagRowSyncWrapDesktop,
          { borderTopColor: colors.borderSubtle },
        ]}
      >
        <View style={styles.diagSyncMainRow}>
          <Text style={[styles.diagKey, { color: colors.textTertiary }]}>
            {t('lastSyncedLabel', 'LAST SYNCED')}
          </Text>

          <View style={styles.diagSyncRightGroup}>
            <Text
              style={[
                styles.diagVal,
                styles.diagSyncTimestamp,
                { color: syncDiag.lastSyncError ? colors.danger : colors.textSecondary },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {syncDiag.lastSyncError ? t('syncErrorShort', 'Sync error') : lastSyncedFormatted}
            </Text>
            <TouchableOpacity
              onPress={handleManualSync}
              disabled={syncDiag.isSyncing}
              activeOpacity={0.8}
              style={[
                styles.syncNowBtn,
                isDesktopCard && styles.syncNowBtnDesktop,
                WEB_CONTROL_TRANSITION,
                {
                  backgroundColor: colors.accentLight,
                  borderColor: colors.accent,
                  opacity: syncDiag.isSyncing ? 0.65 : 1,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={t('syncNow', 'Sync Now')}
              {...(Platform.OS === 'web' ? ({ title: t('syncNow', 'Sync Now') } as any) : {})}
            >
              <SpinningSyncIcon syncing={syncDiag.isSyncing} color={colors.accent} />
              <Text style={[styles.syncNowBtnText, { color: colors.accent }]} numberOfLines={1}>
                {syncDiag.isSyncing ? t('syncingLabel', 'Syncing...') : t('syncNow', 'Sync Now')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {syncDiag.pendingOutboxCount > 0 || syncDiag.lastSyncError ? (
          <View style={styles.diagSyncMetaRow}>
            {syncDiag.pendingOutboxCount > 0 ? (
              <View style={[styles.diagPendingBadge, { backgroundColor: colors.amberLight }]}>
                <Text style={[styles.diagPendingBadgeText, { color: colors.amber }]}>
                  {syncDiag.pendingOutboxCount} {t('pendingLabel', 'pending')}
                </Text>
              </View>
            ) : null}
            {syncDiag.lastSyncError ? (
              <Text
                style={[styles.diagSyncErrorText, { color: colors.danger, flex: 1 }]}
                numberOfLines={2}
              >
                {syncDiag.lastSyncError}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );

  const renderLegalContent = () => (
    <View style={styles.legalSectionContent}>
      <View style={isWideWeb ? styles.legalGridWide : styles.legalListMobile}>
        {LEGAL_POLICY_ITEMS.map((item, idx) => (
          <TouchableOpacity
            key={item.key}
            activeOpacity={0.78}
            onPress={(e: any) => {
              e?.preventDefault?.();
              lightImpact();
              onOpenLegal?.(item.key);
            }}
            accessibilityRole="link"
            {...(Platform.OS === 'web' && item.href ? ({ href: item.href } as any) : {})}
            accessibilityLabel={t(item.labelKey, item.accessibilityFallback)}
            style={[
              isWideWeb ? styles.legalGridItem : styles.legalRowMobile,
              WEB_CONTROL_TRANSITION,
              isWideWeb
                ? { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle }
                : idx > 0 && { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
            ]}
          >
            <View style={styles.legalRowLeft}>
              <View style={[styles.legalIconWrap, { backgroundColor: colors.accentLight }]}>
                {renderLegalItemIcon(item.key)}
              </View>
              <Text
                style={[styles.legalRowLabel, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {t(item.labelKey, item.fallbackLabel)}
              </Text>
            </View>
            <ChevronRight size={16} color={colors.textTertiary} />
          </TouchableOpacity>
        ))}

        {Platform.OS === 'web' && (
          <TouchableOpacity
            activeOpacity={0.78}
            onPress={() => {
              lightImpact();
              openPreferences();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('cookie_preferences_btn', 'Cookie Preferences')}
            style={[
              isWideWeb ? styles.legalGridItem : styles.legalRowMobile,
              WEB_CONTROL_TRANSITION,
              isWideWeb
                ? { backgroundColor: colors.accentSoft, borderColor: colors.accent }
                : { borderTopWidth: 1, borderTopColor: colors.borderSubtle },
            ]}
          >
            <View style={styles.legalRowLeft}>
              <View style={[styles.legalIconWrap, { backgroundColor: colors.accentLight }]}>
                <SlidersHorizontal size={16} color={colors.accent} />
              </View>
              <Text
                style={[styles.legalRowLabel, { color: colors.accent }]}
                numberOfLines={1}
              >
                {t('cookie_preferences_btn', 'Cookie Preferences')}
              </Text>
            </View>
            <ChevronRight size={16} color={colors.accent} />
          </TouchableOpacity>
        )}
      </View>

      <Text style={[styles.legalMetaLine, { color: colors.textTertiary }]}>
        {LEGAL_FOOTER_COPYRIGHT_LINE}
      </Text>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={t('profileTitle')}
        showBack={false}
        hideLanguageSelector={true}
        hideThemeToggle={true}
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
                    {toLocaleUpper(t('toCollect', 'To Collect'), language)}
                  </Text>
                  <Text numberOfLines={1} style={[styles.statMiniValue, { color: colors.amber }]}>
                    {formatCurrency(accountBalances.toCollect, 'EUR')}
                  </Text>
                </View>
                <View style={[styles.statMiniBox, { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle }]}>
                  <Text numberOfLines={1} style={[styles.statMiniLabel, { color: colors.textTertiary }]}>
                    {toLocaleUpper(t('settled', 'Settled'), language)}
                  </Text>
                  <Text numberOfLines={1} style={[styles.statMiniValue, { color: colors.accent }]}>
                    {formatCurrency(accountBalances.settled, 'EUR')}
                  </Text>
                </View>
                <ActionTooltip label={t('editProfile', 'Edit Details')}>
                  <TouchableOpacity
                    testID="profile-edit-details-btn"
                    activeOpacity={0.8}
                    onPress={handleOpenEditProfile}
                    accessibilityRole="button"
                    accessibilityLabel={t('editProfile', 'Edit Details')}
                    {...(Platform.OS === 'web' ? ({ title: t('editProfile', 'Edit Details') } as any) : {})}
                    style={[
                      styles.editProfileIconBtn,
                      styles.editProfileIconBtnDesktop,
                      WEB_CONTROL_TRANSITION,
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                    ]}
                  >
                    <Edit3 size={16} color={colors.accent} aria-hidden={true} />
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

        {isDesktopWeb ? (
          /* Desktop Web: Balanced 2x2 Equal-Height Card Grid */
          <View style={styles.desktopGridRowsContainer}>
            {/* ROW 1: SEPA Bank Settlement + App Preferences */}
            <View style={styles.desktopGridRow}>
              <View style={styles.desktopGridCell}>
                <View style={[styles.sectionHeader, styles.sectionHeaderDesktop]}>
                  <Building size={16} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    {t('bankSettlementSection')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.card,
                    SHADOWS.card,
                    styles.cardDesktopCompact,
                    styles.cardEqualHeight,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {renderSepaContent(true)}
                </View>
              </View>

              <View style={styles.desktopGridCell}>
                <View style={[styles.sectionHeader, styles.sectionHeaderDesktop]}>
                  <Sun size={16} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    {t('appPreferences')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.card,
                    SHADOWS.card,
                    styles.cardDesktopCompact,
                    styles.cardEqualHeight,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {renderPreferencesContent(true)}
                </View>
              </View>
            </View>

            {/* ROW 2: Account & Access + App & OTA Diagnostics */}
            <View style={styles.desktopGridRow}>
              <View style={styles.desktopGridCell}>
                <View style={[styles.sectionHeader, styles.sectionHeaderDesktop]}>
                  <KeyRound size={16} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    {t('authSectionTitle')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.card,
                    SHADOWS.card,
                    styles.cardDesktopCompact,
                    styles.cardEqualHeight,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {renderAccountContent(true)}
                </View>
              </View>

              <View style={styles.desktopGridCell}>
                <View style={[styles.sectionHeader, styles.sectionHeaderDesktop]}>
                  <Zap size={16} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    {t('otaDiagnosticsTitle', 'APP & OTA DIAGNOSTICS')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.card,
                    SHADOWS.card,
                    styles.cardDesktopCompact,
                    styles.cardEqualHeight,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {renderDiagnosticsContent(true)}
                </View>
              </View>
            </View>
          </View>
        ) : (
          /* Mobile & Tablet Web: Clean Collapsible Settings Accordions */
          <View style={[styles.accordionList, isWideWeb && styles.accordionListWide]}>
            <CollapsibleSettingsCard
              testID="profile-accordion-sepa"
              icon={<Building size={18} color={colors.accent} />}
              iconBg={colors.accentLight}
              title={t('bankSettlementSection')}
              summary={
                user?.bankAccount?.bankName ||
                t('bankNotConfigured', 'Not configured')
              }
              badge={configuredPayoutCount > 0 ? configuredPayoutCount + '/4' : undefined}
              badgeTone={configuredPayoutCount > 0 ? 'accent' : 'neutral'}
              expanded={expandedSections.sepa}
              onToggle={() => toggleSection('sepa')}
              colors={colors}
              isWideWeb={isWideWeb}
            >
              {renderSepaContent(false)}
            </CollapsibleSettingsCard>

            <CollapsibleSettingsCard
              testID="profile-accordion-preferences"
              icon={<Sun size={18} color={colors.amber} />}
              iconBg={colors.amberLight}
              title={t('appPreferences')}
              summary={modeLabel + ' · ' + activePaletteMeta.label + ' · ' + language.toUpperCase()}
              badge={language.toUpperCase()}
              badgeTone="neutral"
              expanded={expandedSections.preferences}
              onToggle={() => toggleSection('preferences')}
              colors={colors}
              isWideWeb={isWideWeb}
            >
              {renderPreferencesContent(false)}
            </CollapsibleSettingsCard>

            <CollapsibleSettingsCard
              testID="profile-accordion-account"
              icon={<KeyRound size={18} color={colors.blue} />}
              iconBg={colors.blueLight}
              title={t('authSectionTitle')}
              summary={
                user?.email ||
                user?.phoneNumber ||
                t('activeSessionTitle', 'Active Persistent Session')
              }
              badge={t('activeBadge', 'Active')}
              badgeTone="accent"
              expanded={expandedSections.account}
              onToggle={() => toggleSection('account')}
              colors={colors}
              isWideWeb={isWideWeb}
            >
              {renderAccountContent(false)}
            </CollapsibleSettingsCard>

            <CollapsibleSettingsCard
              testID="profile-accordion-diagnostics"
              icon={<Zap size={18} color={colors.accent} />}
              iconBg={colors.accentLight}
              title={t('otaDiagnosticsTitle', 'APP & OTA DIAGNOSTICS')}
              summary={
                syncDiag.lastSyncError
                  ? 'v' + otaDiag.appVersion + ' · ' + t('syncErrorShort', 'Sync error')
                  : 'v' + otaDiag.appVersion + ' · ' + lastSyncedFormatted
              }
              badge={
                syncDiag.lastSyncError
                  ? '!'
                  : syncDiag.pendingOutboxCount > 0
                  ? String(syncDiag.pendingOutboxCount)
                  : undefined
              }
              badgeTone={syncDiag.lastSyncError ? 'danger' : 'warning'}
              expanded={expandedSections.diagnostics}
              onToggle={() => toggleSection('diagnostics')}
              colors={colors}
              isWideWeb={isWideWeb}
            >
              {renderDiagnosticsContent(false)}
            </CollapsibleSettingsCard>
          </View>
        )}

        {/* Legal & Policies Collapsible Submenu */}
        {onOpenLegal && (
          <View style={[styles.legalAccordionOuter, isWideWeb && styles.legalAccordionOuterWide]}>
            <CollapsibleSettingsCard
              testID="profile-accordion-legal"
              icon={<Scale size={18} color={colors.textSecondary} />}
              iconBg={colors.surfaceElevated}
              title={t('legalSectionTitle', 'LEGAL & POLICIES')}
              summary={
                t('legal_privacy', 'Privacy') +
                ' · ' +
                t('legal_terms', 'Terms') +
                ' · ' +
                t('legal_cookies', 'Cookies')
              }
              expanded={expandedSections.legal}
              onToggle={() => toggleSection('legal')}
              colors={colors}
              isWideWeb={isWideWeb}
            >
              {renderLegalContent()}
            </CollapsibleSettingsCard>
          </View>
        )}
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

      {/* Palette Dropdown Portal Modal */}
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
                left: dropdownRect
                  ? isWideWeb
                    ? Math.max(
                        12,
                        Math.min(
                          dropdownRect.x + dropdownRect.width - Math.max(dropdownRect.width, 196),
                          windowWidth - Math.max(dropdownRect.width, 196) - 12
                        )
                      )
                    : dropdownRect.x
                  : 24,
                width: dropdownRect ? Math.max(dropdownRect.width, 196) : 210,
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
                WEB_CONTROL_TRANSITION,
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
                    WEB_CONTROL_TRANSITION,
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

      {/* Language Selector Modal */}
      <LanguageSelectorModal
        visible={isLanguageModalOpen}
        onClose={() => setIsLanguageModalOpen(false)}
      />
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
  cardDesktopCompact: {
    marginHorizontal: 0,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md + 2,
    marginBottom: 0,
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
    marginBottom: 2,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  statMiniValue: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  editProfileIconBtnDesktop: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  desktopGridRowsContainer: {
    gap: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  desktopGridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: SPACING.lg,
  },
  desktopGridCell: {
    flex: 1,
    minWidth: 0,
  },
  desktopCardBodyFill: {
    flex: 1,
    justifyContent: 'space-between',
  },
  anchorBottom: {
    marginTop: 'auto',
  },
  sectionHeaderDesktop: {
    marginHorizontal: 0,
    marginBottom: SPACING.xs + 2,
  },
  desktopAuthActionsRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'stretch',
    gap: SPACING.sm,
    paddingTop: SPACING.md,
  },
  desktopAuthActionsRowCompact: {
    gap: 6,
    paddingTop: SPACING.md,
  },
  mobileAuthActionsStack: {
    gap: SPACING.sm,
  },
  authActionBtnEqualRow: {
    flex: 1,
    minWidth: 0,
    height: 38,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 0,
    paddingHorizontal: 6,
    gap: 5,
  },
  authActionBtnTextMobile: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
    marginLeft: 8,
  },
  authActionBtnTextEqualRow: {
    fontSize: 12,
    fontWeight: '700',
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: 'auto',
    marginLeft: 0,
    textAlign: 'center',
    ...(Platform.OS === 'web'
      ? ({ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as any)
      : {}),
  },
  diagCardStack: {
    gap: 0,
  },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    borderTopWidth: 1,
    gap: SPACING.md,
  },
  diagRowDesktop: {
    paddingVertical: 7,
  },
  diagRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  diagRowSyncWrap: {
    paddingTop: 11,
    paddingBottom: 2,
    borderTopWidth: 1,
    gap: 6,
  },
  diagRowSyncWrapDesktop: {
    paddingTop: 7,
    paddingBottom: 0,
    gap: 4,
  },
  diagSyncMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  diagSyncMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  diagPendingBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
  },
  diagPendingBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  diagSyncRightGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  diagSyncTimestamp: {
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  syncNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  syncNowBtnDesktop: {
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  syncNowBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  diagSyncErrorText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '500',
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
  accordionList: {
    marginHorizontal: SPACING.lg,
    gap: SPACING.sm + 2,
  },
  accordionListWide: {
    marginHorizontal: 0,
    gap: SPACING.md,
  },
  accordionCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accordionCardWide: {
    marginHorizontal: 0,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    minHeight: 66,
    paddingHorizontal: SPACING.md + 2,
    paddingVertical: SPACING.md,
  },
  accordionHeaderWide: {
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md + 2,
  },
  accordionIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  accordionHeaderTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  accordionTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 0.25,
  },
  accordionSummary: {
    fontSize: 12,
    fontWeight: '500',
  },
  accordionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  accordionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
  },
  accordionBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  accordionChevronWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accordionBody: {
    borderTopWidth: 1,
    paddingHorizontal: SPACING.md + 2,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.lg,
  },
  accordionBodyWide: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  legalAccordionOuter: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm + 2,
    marginBottom: SPACING.lg,
  },
  legalAccordionOuterWide: {
    marginHorizontal: 0,
    marginTop: 0,
    marginBottom: SPACING.xl,
  },
  legalSectionContent: {
    gap: SPACING.md,
  },
  legalGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm + 2,
  },
  legalGridItem: {
    flexBasis: '30%',
    flexGrow: 1,
    minWidth: 210,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  legalListMobile: {
    gap: 0,
  },
  legalRowMobile: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  legalRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  legalIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  legalRowLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  legalMetaLine: {
    fontSize: 11,
    textAlign: 'center',
    paddingTop: 4,
  },
  prefCardStack: {
    gap: 0,
  },
  prefDividerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.md,
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
  },
  prefTopBandDesktop: {
    paddingBottom: 10,
  },
  prefLanguageRowDesktop: {
    flex: 1,
    marginTop: 0,
    paddingTop: 10,
    paddingBottom: 10,
    alignItems: 'center',
  },
  prefRemindersRowDesktop: {
    marginTop: 0,
    paddingTop: 10,
    paddingBottom: 0,
    alignItems: 'center',
  },
  langTriggerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 36,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
    maxWidth: 168,
  },
  langTriggerPillDesktop: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  langTriggerText: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  accountCardStack: {
    gap: SPACING.sm,
  },
  accountCardStackDesktop: {
    gap: 0,
  },
  sepaTopGroup: {
    gap: 14,
  },
  sepaTopGroupDesktop: {
    gap: 10,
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
  authPreviewRowDesktop: {
    marginBottom: 0,
  },
  authPreviewTextCol: {
    gap: 4,
  },
  authPreviewTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  authPreviewTitleDesktop: {
    fontSize: 14,
  },
  authPreviewDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  authPreviewDescDesktop: {
    fontSize: 12.5,
    lineHeight: 17,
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
  sepaCardStackDesktop: {
    gap: 10,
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
  payoutPillDesktop: {
    paddingHorizontal: 8,
    paddingVertical: 3,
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
  bankTopRowDesktop: {
    alignItems: 'center',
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
  bankNameDesktop: {
    fontSize: 15,
  },
  editIbanBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  editIbanBtnDesktop: {
    paddingHorizontal: 11,
    paddingVertical: 5,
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
  ibanDisplayBoxDesktop: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  ibanMono: {
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.5,
    flex: 1,
  },
  ibanPlaceholder: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 12.5,
    fontWeight: '600',
    letterSpacing: 0,
    flex: 1,
  },
  sepaShieldBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: SPACING.sm + 2,
    borderRadius: RADIUS.sm,
  },
  sepaShieldBoxDesktop: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    gap: 7,
  },
  sepaShieldText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  sepaShieldTextDesktop: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  prefRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  prefRowDesktop: {
    marginBottom: SPACING.sm,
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
  prefTitleDesktop: {
    fontSize: 14,
  },
  prefSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
    flexShrink: 1,
  },
  prefSubtitleDesktop: {
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 1,
  },
  prefRemindersTitleDesktop: {
    fontSize: 13,
  },
  prefRemindersSubtitleDesktop: {
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 1,
  },
  themeSegmentedRow: {
    flexDirection: 'row',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  themeSegmentedRowFullWidth: {
    width: '100%',
  },
  themeSegmentedRowDesktop: {
    padding: 2,
    gap: 3,
  },
  themeSegmentBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeSegmentBtnDesktop: {
    minHeight: 32,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  themeSegmentText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  themeSegmentTextWide: {
    fontSize: 12.5,
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  appearanceControlsRow: {
    flexDirection: 'column',
    gap: 12,
    marginBottom: SPACING.md,
  },
  appearanceControlsRowFullWidth: {
    width: '100%',
    marginBottom: SPACING.md,
  },
  appearanceControlsRowDesktop: {
    marginBottom: 0,
    gap: 0,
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
  paletteDropdownTriggerTopRight: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 6,
    flexGrow: 0,
    flexShrink: 0,
    alignSelf: 'center',
  },
  paletteTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  paletteTriggerLeftCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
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
  paletteSwatchTextCompact: {
    fontSize: 12.5,
    flexShrink: 0,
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
