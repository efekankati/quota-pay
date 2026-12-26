import { toLocaleLower } from '../utils/localeText';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Linking,
  Platform,
  BackHandler,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  UtensilsCrossed,
  Lock,
  CheckCircle2,
  User,
  UserPlus,
  ArrowRight,
  Check,
  Plus,
  Minus,
  Users,
  Clock,
  Smartphone,
  FileText,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleInitials } from '../utils/localeText';
import { formatAmount, formatCurrency } from '../utils/formatCurrency';
import { Header } from '../components/common/Header';
import { AuthenticatedAccountMenu } from '../components/common/AuthenticatedAccountMenu';
import { Avatar } from '../components/common/Avatar';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { ReceiptPhotoViewerModal } from '../components/scanner/ReceiptPhotoViewerModal';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { BillSyncService } from '../services/sync/BillSyncService';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { showAppAlert } from '../store/useAlertStore';
import {
  findMatchingUserParticipant,
  getEffectiveBillDiscountTotal,
  getUnclaimedManualPlaceholders,
  isBillHost,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
} from '../utils/settlementIntegrity';
import { resolveBillReceiptCategory } from '../utils/receiptEngine';
import { RADIUS, SHADOWS, SPACING } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface GuestClaimScreenProps {
  billId: string;
  initialParticipantId?: string;
  onProceedToPayment: (billId: string, participantId: string) => void;
  onOpenSummary?: (billId: string, participantId?: string) => void;
  onBackToApp?: () => void;
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
  onOpenLegal?: (page: LegalPageTarget) => void;
}

type GuestFilter = 'all' | 'available' | 'mine';

export const GuestClaimScreen: React.FC<GuestClaimScreenProps> = ({
  billId,
  initialParticipantId,
  onProceedToPayment,
  onOpenSummary,
  onBackToApp,
  onNavigateToProfile,
  onNavigateToHome,
  onOpenLegal,
}) => {
  const { colors } = useThemeStore();
  const { user, isAuthenticated } = useAuthStore();
  const { t, language, syncWithSystemLanguage } = useLanguageStore();
  const {
    bills,
    toggleItemAssignment,
    setItemClaimedQuantity,
    addParticipant,
    claimParticipantSlot,
    leaveTable,
    rejoinBill,
    getBillShareBreakdown,
    upsertBill,
  } = useBillStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;

  // Match the guest user's phone system language on mount
  React.useEffect(() => {
    syncWithSystemLanguage();
  }, [syncWithSystemLanguage]);

  const [retry, setRetry] = useState(0);
  const [isInitialCloudChecked, setIsInitialCloudChecked] = useState<boolean>(false);
  const [isReceiptViewerOpen, setIsReceiptViewerOpen] = useState<boolean>(false);

  // Living link synchronizer: fetch cloud snapshot on mount, subscribe to WebSocket updates, and poll heartbeat
  React.useEffect(() => {
    let isMounted = true;

    const syncLiveBill = async (markInitialDone = false) => {
      if (!billId) {
        if (markInitialDone && isMounted) setIsInitialCloudChecked(true);
        return;
      }
      try {
        if (markInitialDone) {
          const urlParsed =
            Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.href
              ? DeepLinkService.parseBillUrl(window.location.href).billData || null
              : null;
          await rejoinBill(billId, { fallbackBill: urlParsed });
        } else {
          const cloudBill = await BillSyncService.fetchBillFromCloud(billId);
          if (cloudBill && isMounted) {
            upsertBill(cloudBill);
          }
        }
      } catch (err) {
        console.warn('[GuestClaimScreen] Cloud sync failed:', err);
      } finally {
        if (markInitialDone && isMounted) {
          setIsInitialCloudChecked(true);
        }
      }
    };

    // 1. Initial live pull from cloud (before any fallback bill is synthesized)
    setIsInitialCloudChecked(false);
    syncLiveBill(true);

    // 2. Realtime WebSocket & Postgres Changes subscription
    const unsubscribe = BillSyncService.subscribeToBillUpdates((updated) => {
      if (updated && updated.id === billId && isMounted) {
        upsertBill(updated);
      }
    });

    // 3. Heartbeat polling every 2.5 seconds (pauses when tab is hidden in background to save memory & CPU)
    const interval = setInterval(() => {
      if (
        Platform.OS === 'web' &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      syncLiveBill(false);
    }, 2500);

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        isMounted
      ) {
        syncLiveBill(false);
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isMounted = false;
      unsubscribe();
      clearInterval(interval);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [billId, upsertBill, retry]);

  const urlFallbackBill = useMemo(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.href) {
      return DeepLinkService.parseBillUrl(window.location.href).billData || null;
    }
    return null;
  }, []);

  const existingBillInStore = billId ? bills.find((b) => b.id === billId) : null;
  // A missing invitation must never create a sample bill or select another table.
  const bill = existingBillInStore || (urlFallbackBill?.id === billId ? urlFallbackBill : null);

  const organizer =
    bill?.participants.find(
      (p) => p.isOrganizer || p.id === 'user_me' || p.id === bill.organizerId
    ) || bill?.participants[0];
  const organizerBreakdown =
    bill && organizer ? getBillShareBreakdown(bill.id, organizer.id) : null;
  const isOrganizerSettled = organizer?.status === 'paid';
  const organizerPaidAmount = bill
    ? bill.isManual
      ? Math.max(organizer?.paidAmount || 0, organizerBreakdown?.totalDue || 0)
      : organizerBreakdown && organizerBreakdown.totalDue > 0
      ? organizerBreakdown.totalDue
      : organizer?.paidAmount || 0
    : 0;
  const grandTotal = bill?.taxSummary?.grandTotal || 0;

  const totalPaidByFriends =
    bill?.participants.reduce((sum, p) => {
      const isOrg =
        Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
      return !isOrg && p.status === 'paid' ? sum + (p.paidAmount || 0) : sum;
    }, 0) || 0;

  const remainingForFriends = Math.max(
    Math.round((grandTotal - organizerPaidAmount - totalPaidByFriends) * 100) / 100,
    0
  );

  // Remaining participants excluding the organizer
  const guestParticipants = useMemo(() => {
    if (!bill) return [];
    return bill.participants.filter(
      (p) => !p.isOrganizer && p.id !== 'user_me' && p.id !== bill.organizerId
    );
  }, [bill]);

  // Current active guest participant ID (persisted per browser tab in sessionStorage)
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(() => {
    const saved = DeepLinkService.getGuestTabSession(billId);
    const candidateId =
      saved.participantId ||
      (initialParticipantId &&
      initialParticipantId !== 'user_me' &&
      initialParticipantId !== organizer?.id
        ? initialParticipantId
        : null);
    if (candidateId) {
      const match = bill?.participants.find(
        (p) => p.id === candidateId || p.splitId === candidateId
      );
      if (match) return match.id;
      return candidateId;
    }
    return null;
  });

  // Automatically route paid guests straight to the Table Summary screen (Screenshot 1)
  React.useEffect(() => {
    if (!bill || !selectedGuestId || !onOpenSummary) return;
    const diner = bill.participants.find(
      (p) => p.id === selectedGuestId || p.splitId === selectedGuestId
    );
    if (diner && diner.status === 'paid') {
      DeepLinkService.saveGuestTabSession(bill.id, {
        participantId: diner.id,
        screen: 'summary',
      });
      onOpenSummary(bill.id, diner.id);
    }
  }, [bill, selectedGuestId, onOpenSummary]);

  const [typedName, setTypedName] = useState('');
  const [activeFilter, setActiveFilter] = useState<GuestFilter>('all');
  const [autoJoinToast, setAutoJoinToast] = useState<string | null>(null);
  const [openInAppDismissed, setOpenInAppDismissed] = useState(false);
  const [isManualClaimPromptActive, setIsManualClaimPromptActive] = useState(false);
  const [hasExplicitlyLeft, setHasExplicitlyLeft] = useState(false);
  const [showEvenReadOnlyItems, setShowEvenReadOnlyItems] = useState(false);
  const autoJoinedBillIdRef = useRef<string | null>(null);

  const isMobileWebBrowser = useMemo(() => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  }, []);

  const signedInDisplayName = useMemo(() => {
    if (!user) return t('fallbackGuestName');
    return (
      user.fullName?.trim() ||
      (user.email ? user.email.split('@')[0] : '') ||
      t('fallbackGuestName')
    );
  }, [user, language, t]);

  const unclaimedManualSlots = useMemo(() => {
    return getUnclaimedManualPlaceholders(bill);
  }, [bill]);

  // Drop stale tab session participantId if that participant was removed or left
  useEffect(() => {
    if (!bill || !isInitialCloudChecked || !selectedGuestId) return;
    const stillExists = bill.participants.some(
      (p) => p.id === selectedGuestId || p.splitId === selectedGuestId
    );
    if (!stillExists) {
      setSelectedGuestId(null);
      autoJoinedBillIdRef.current = null;
      DeepLinkService.saveGuestTabSession(bill.id, {
        participantId: null,
        screen: 'guest_claim',
      });
    }
  }, [bill, isInitialCloudChecked, selectedGuestId]);

  useEffect(() => {
    autoJoinedBillIdRef.current = null;
    setIsManualClaimPromptActive(false);
    setHasExplicitlyLeft(false);
  }, [billId]);

  // Identify signed-in user on the table:
  // - If their userId/email is already linked -> select directly.
  // - If it's a manual receipt with unclaimed placeholder names -> show "Are you one of these people?" prompt.
  // - Otherwise -> auto-join smoothly without duplicates.
  useEffect(() => {
    if (!bill || !isInitialCloudChecked || !isAuthenticated || !user?.id || hasExplicitlyLeft) {
      return;
    }

    const existingMatch = findMatchingUserParticipant(bill, user);
    if (existingMatch) {
      autoJoinedBillIdRef.current = bill.id;
      setIsManualClaimPromptActive(false);
      setSelectedGuestId(existingMatch.id);
      DeepLinkService.saveGuestTabSession(bill.id, {
        participantId: existingMatch.id,
        screen: isParticipantEffectivelySettled(existingMatch) ? 'summary' : 'guest_claim',
      });
      return;
    }

    if (bill.isManual && unclaimedManualSlots.length > 0) {
      setIsManualClaimPromptActive(true);
      setSelectedGuestId(null);
      return;
    }

    if (autoJoinedBillIdRef.current === bill.id && selectedGuestId) {
      const stillExists = bill.participants.some((p) => p.id === selectedGuestId);
      if (stillExists) return;
    }

    autoJoinedBillIdRef.current = bill.id;
    setIsManualClaimPromptActive(false);
    const newId = addParticipant(bill.id, {
      name: signedInDisplayName,
      avatarUrl: user.avatarUrl,
      isOrganizer: false,
      userId: user.id,
      email: user.email,
    });
    setSelectedGuestId(newId);
    DeepLinkService.saveGuestTabSession(bill.id, {
      participantId: newId,
      screen: 'guest_claim',
    });
    setAutoJoinToast(t('joinedTableAsToast', { name: signedInDisplayName }));
    const timer = setTimeout(() => setAutoJoinToast(null), 3500);
    return () => clearTimeout(timer);
  }, [
    bill,
    isInitialCloudChecked,
    isAuthenticated,
    user,
    hasExplicitlyLeft,
    unclaimedManualSlots.length,
    selectedGuestId,
    signedInDisplayName,
    addParticipant,
    t,
  ]);

  // Filter items (must be declared before any early return so hook order never changes between renders)
  const filteredItems = useMemo(() => {
    if (!bill) return [];
    return bill.items.filter((item) => {
      if (item.isCoperto) return false; // Coperto is handled as banner & auto-breakdown

      const organizerQty =
        item.claimedQuantities?.[organizer?.id || ''] ??
        item.claimedQuantities?.[bill.organizerId || ''] ??
        item.claimedQuantities?.['user_me'] ??
        ((organizer && item.assignedParticipantIds.includes(organizer.id)) ||
        (bill.organizerId && item.assignedParticipantIds.includes(bill.organizerId)) ||
        item.assignedParticipantIds.includes('user_me')
          ? 1
          : 0);
      const isOrganizerCoveredFull =
        item.quantity === 1 ? organizerQty > 0 : organizerQty >= item.quantity;

      const myQty = selectedGuestId
        ? item.claimedQuantities?.[selectedGuestId] ??
          (item.assignedParticipantIds.includes(selectedGuestId) ? 1 : 0)
        : 0;

      if (activeFilter === 'mine') {
        return myQty > 0;
      }
      if (activeFilter === 'available') {
        // Only hide an item from Remaining to Split once it is truly finalized/locked
        // by a settled ('paid') participant. Open/claimed items stay visible & joinable.
        const paidClaimers = bill.participants.filter((p) => {
          if (p.status !== 'paid') return false;
          const q =
            item.claimedQuantities?.[p.id] ??
            (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
          return q > 0;
        });
        const totalPaidClaimed = paidClaimers.reduce((sum, p) => {
          const q =
            item.claimedQuantities?.[p.id] ??
            (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
          return sum + q;
        }, 0);
        const isLockedByOrganizer = isOrganizerSettled && isOrganizerCoveredFull;
        const isLockedByPaidOthers =
          item.quantity === 1
            ? myQty === 0 && paidClaimers.some((p) => p.id !== selectedGuestId)
            : totalPaidClaimed >= item.quantity && myQty === 0;
        return !isLockedByOrganizer && !isLockedByPaidOthers;
      }
      return true;
    });
  }, [bill, organizer, isOrganizerSettled, selectedGuestId, activeFilter]);

  const canShowBackToApp = Boolean(user) || isAuthenticated || Platform.OS !== 'web';

  const handleGoHome = useCallback(() => {
    lightImpact();
    DeepLinkService.clearPendingDeepLink();
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.history.replaceState(null, '', '/home');
      } catch {}
    }
    onBackToApp?.();
  }, [lightImpact, onBackToApp]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !canShowBackToApp) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleGoHome();
      return true;
    });
    return () => subscription.remove();
  }, [canShowBackToApp, handleGoHome]);

  if (!bill) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header
          title="Quota Web"
          showBack={Platform.OS === 'web' && canShowBackToApp}
          onBack={canShowBackToApp ? handleGoHome : undefined}
          rightAction={
            isAuthenticated ? (
              <AuthenticatedAccountMenu
                onNavigateToProfile={onNavigateToProfile}
                onNavigateToHome={onNavigateToHome || handleGoHome}
              />
            ) : undefined
          }
        />
        <View style={styles.emptyContainer}>
          <UtensilsCrossed size={48} color={colors.accent} style={{ marginBottom: 16 }} />
          <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '700', marginBottom: 8 }}>
            {isInitialCloudChecked ? t('invitationUnavailable') : t('verificationTitle')}
          </Text>
          {isInitialCloudChecked && billId ? (
          <TouchableOpacity
            onPress={() => setRetry((n) => n + 1)}
            style={{
              backgroundColor: colors.accent,
              paddingHorizontal: 20,
              paddingVertical: 12,
              borderRadius: RADIUS.full,
              marginTop: 12,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: '600' }}>
              {t('tryAgainBtn')}
            </Text>
          </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  }

  const currentDiner = bill.participants.find((p) => p.id === selectedGuestId);
  const isCurrentDinerPaid = isParticipantEffectivelySettled(currentDiner);
  const isCurrentUserHost = isBillHost(bill, user, false);
  const canLeaveCurrentSeat = Boolean(
    currentDiner &&
      !isCurrentUserHost &&
      !currentDiner.isOrganizer &&
      currentDiner.id !== bill.organizerId &&
      currentDiner.id !== 'user_me'
  );

  // Breakdown for current guest
  const shareBreakdown = selectedGuestId
    ? getBillShareBreakdown(bill.id, selectedGuestId)
    : { itemsShare: 0, copertoShare: 0, discountShare: 0, vatShare: 0, tipShare: 0, totalDue: 0, claimedItemCount: 0 };
  const billCurrency = bill.currency || 'EUR';
  const effectiveCategory = resolveBillReceiptCategory(bill);
  const isRestaurantBill = effectiveCategory === 'restaurant';
  const showCopertoNotice =
    isRestaurantBill &&
    ((bill.taxSummary?.copertoTotal || 0) > 0 || (bill.copertoPerPerson || 0) > 0);
  const effectiveBillDiscountTotal = getEffectiveBillDiscountTotal(bill);
  const includedIds =
    bill.includedParticipantIds && bill.includedParticipantIds.length > 0
      ? bill.includedParticipantIds
      : bill.participants.map((p) => p.id);
  const nonCopertoItems = bill.items.filter((it) => !it.isCoperto);
  const displayedTotalDue = Math.max(0, shareBreakdown.totalDue);
  const myDiscountShare = Math.max(0, shareBreakdown.discountShare || 0);
  const showFooterCoperto = isRestaurantBill && shareBreakdown.copertoShare > 0;

  const handleJoinAsNewSignedInPerson = () => {
    if (!isAuthenticated || !user?.id) return;
    lightImpact();
    const newId = addParticipant(bill.id, {
      name: signedInDisplayName,
      avatarUrl: user.avatarUrl,
      isOrganizer: false,
      userId: user.id,
      email: user.email,
    });
    autoJoinedBillIdRef.current = bill.id;
    setIsManualClaimPromptActive(false);
    setSelectedGuestId(newId);
    DeepLinkService.saveGuestTabSession(bill.id, {
      participantId: newId,
      screen: 'guest_claim',
    });
    setAutoJoinToast(t('joinedTableAsToast', { name: signedInDisplayName }));
    setTimeout(() => setAutoJoinToast(null), 3500);
    successNotification();
  };

  const handleLeaveCurrentTable = () => {
    if (!currentDiner || !canLeaveCurrentSeat) return;
    lightImpact();
    const isSettledOrPending =
      isParticipantEffectivelySettled(currentDiner) ||
      currentDiner.status === 'pending_confirmation';
    const settledAmount =
      currentDiner.paidAmount && currentDiner.paidAmount > 0
        ? currentDiner.paidAmount
        : shareBreakdown.totalDue;

    showAppAlert(
      t('leaveTableConfirmTitle'),
      isSettledOrPending
        ? t('leaveTableSettledWarning', { amount: settledAmount.toFixed(2) })
        : t('leaveTableConfirmDesc'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('leaveTableBtn'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setHasExplicitlyLeft(true);
              autoJoinedBillIdRef.current = null;
              await leaveTable(bill.id, currentDiner.id);
              DeepLinkService.saveGuestTabSession(bill.id, {
                participantId: null,
                screen: 'guest_claim',
              });
              setSelectedGuestId(null);
              successNotification();
              if (onBackToApp) {
                onBackToApp();
              }
            })();
          },
        },
      ],
      'warning'
    );
  };

  // Handle joining by typing name
  const handleJoinWithTypedName = () => {
    const trimmed = typedName.trim();
    if (!trimmed) return;
    lightImpact();

    const existing = guestParticipants.find(
      (p) => toLocaleLower(p.name, language) === toLocaleLower(trimmed, language)
    );
    if (existing) {
      if (isAuthenticated && user?.id) {
        if (existing.userId && existing.userId !== user.id) {
          showAppAlert(t('appName'), t('slotAlreadyClaimedError'), [{ text: 'OK' }], 'warning');
          return;
        }
        const res = claimParticipantSlot(bill.id, existing.id, {
          userId: user.id,
          email: user.email,
          name: signedInDisplayName,
          avatarUrl: user.avatarUrl,
        });
        if (!res.ok) {
          showAppAlert(t('appName'), t('slotAlreadyClaimedError'), [{ text: 'OK' }], 'warning');
          return;
        }
      }
      setIsManualClaimPromptActive(false);
      setSelectedGuestId(existing.id);
      if (isParticipantEffectivelySettled(existing) && onOpenSummary) {
        DeepLinkService.saveGuestTabSession(bill.id, {
          participantId: existing.id,
          screen: 'summary',
        });
        onOpenSummary(bill.id, existing.id);
      } else {
        DeepLinkService.saveGuestTabSession(bill.id, {
          participantId: existing.id,
          screen: 'guest_claim',
        });
      }
      successNotification();
      return;
    }

    const newId = addParticipant(bill.id, {
      name: trimmed,
      isOrganizer: false,
      ...(isAuthenticated && user?.id
        ? { userId: user.id, email: user.email, avatarUrl: user.avatarUrl }
        : {}),
    });
    setIsManualClaimPromptActive(false);
    setSelectedGuestId(newId);
    DeepLinkService.saveGuestTabSession(bill.id, {
      participantId: newId,
      screen: 'guest_claim',
    });
    successNotification();
  };

  // Handle picking an existing participant chip (binds auth identity for signed-in users)
  const handleSelectExistingParticipant = (participantId: string) => {
    lightImpact();
    const chosen = bill.participants.find((p) => p.id === participantId);
    if (!chosen) return;

    if (isAuthenticated && user?.id) {
      if (chosen.userId && chosen.userId !== user.id) {
        showAppAlert(t('appName'), t('slotAlreadyClaimedError'), [{ text: 'OK' }], 'warning');
        return;
      }
      const res = claimParticipantSlot(bill.id, chosen.id, {
        userId: user.id,
        email: user.email,
        name: signedInDisplayName,
        avatarUrl: user.avatarUrl,
      });
      if (!res.ok) {
        showAppAlert(t('appName'), t('slotAlreadyClaimedError'), [{ text: 'OK' }], 'warning');
        return;
      }
      autoJoinedBillIdRef.current = bill.id;
      setAutoJoinToast(t('joinedTableAsToast', { name: signedInDisplayName }));
      setTimeout(() => setAutoJoinToast(null), 3500);
    }

    setIsManualClaimPromptActive(false);
    setSelectedGuestId(participantId);
    if (isParticipantEffectivelySettled(chosen) && onOpenSummary) {
      DeepLinkService.saveGuestTabSession(bill.id, {
        participantId,
        screen: 'summary',
      });
      onOpenSummary(bill.id, participantId);
    } else {
      DeepLinkService.saveGuestTabSession(bill.id, {
        participantId,
        screen: 'guest_claim',
      });
    }
    successNotification();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top Header - show back button for signed-in / native app users, keep anonymous web clean */}
      <Header
        title={bill.restaurantName}
        subtitle={t('guestClaimTitle')}
        showBack={Platform.OS === 'web' && canShowBackToApp}
        onBack={canShowBackToApp ? handleGoHome : undefined}
        rightAction={
          isAuthenticated ? (
            <AuthenticatedAccountMenu
              onNavigateToProfile={onNavigateToProfile}
              onNavigateToHome={onNavigateToHome || handleGoHome}
            />
          ) : undefined
        }
      />

      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={[
          styles.scrollContent,
          selectedGuestId && currentDiner && footerHeight > 0 ? { paddingBottom: footerHeight + SPACING.md } : undefined,
          isWideWeb && { paddingHorizontal: workspaceGutter, paddingTop: SPACING.xl },
        ]}
      >
        <View
          style={[
            isWideWeb && {
              maxWidth: !selectedGuestId || !currentDiner ? 520 : 860,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
        {/* Mobile-Web Fallback Pill: Open in QuotaPay App */}
        {isMobileWebBrowser && !openInAppDismissed && (
          <View
            testID="guest-open-in-app-pill"
            style={[
              styles.openInAppPill,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                lightImpact();
                const schemeUrl = DeepLinkService.getAppSchemeUri(
                  bill.id,
                  selectedGuestId || undefined
                );
                if (typeof window !== 'undefined') {
                  window.location.href = schemeUrl;
                } else {
                  Linking.openURL(schemeUrl).catch(() => {});
                }
              }}
              style={styles.openInAppMainBtn}
            >
              <Smartphone size={14} color={colors.accent} />
              <Text style={[styles.openInAppText, { color: colors.textPrimary }]}>
                {t('openInAppPill', 'Open in QuotaPay App')}
              </Text>
              <ArrowRight size={13} color={colors.accent} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setOpenInAppDismissed(true)}
              accessibilityLabel={t('close', 'Close')}
              style={styles.openInAppCloseBtn}
            >
              <X size={13} color={colors.textTertiary} />
            </TouchableOpacity>
          </View>
        )}

        {/* Non-blocking Auto-Join Confirmation Toast */}
        {autoJoinToast && (
          <View
            testID="guest-auto-join-toast"
            style={[
              styles.autoJoinToast,
              {
                backgroundColor: colors.successLight,
                borderColor: colors.success,
              },
            ]}
          >
            <CheckCircle2 size={15} color={colors.success} />
            <Text style={[styles.autoJoinToastText, { color: colors.success }]}>
              {autoJoinToast}
            </Text>
          </View>
        )}

        {/* Currency Conversion Info Banner */}
        <CurrencyConversionBanner
          originalCurrency={bill.originalCurrency}
          currency={bill.currency || 'EUR'}
          exchangeRate={bill.exchangeRate}
          convertedAt={bill.convertedAt}
          compact
        />

        {/* Organizer Settled Protection Banner — only shown once organizer actually settled */}
        {isOrganizerSettled && (
        <View
          style={[
            styles.organizerSettledCard,
            { backgroundColor: colors.accentLight, borderColor: colors.accent },
          ]}
        >
          <View style={styles.settledHeaderRow}>
            <View style={styles.settledBadge}>
              <CheckCircle2 size={16} color={colors.accent} />
              <Text style={[styles.settledBadgeText, { color: colors.accent }]}>
                {t('guestOrganizerPaidBanner', { amount: formatCurrency(organizerPaidAmount, bill.currency || 'EUR') })}
              </Text>
            </View>
            <View style={[styles.lockBadge, { backgroundColor: colors.accentSoft }]}>
              <Lock size={12} color={colors.accentSoftInk} />
              <Text numberOfLines={1} style={[styles.lockBadgeText, { color: colors.accentSoftInk }]}>
                {t('guestOrganizerShareLocked')}
              </Text>
            </View>
          </View>

          <Text style={[styles.settledDescription, { color: colors.textSecondary }]}>
            {t('guestOrganizerPaidDesc', {
              name: organizer?.name.split(' ')[0] || t('organizerBadge'),
              amount: formatCurrency(organizerPaidAmount, billCurrency),
              remaining: formatCurrency(remainingForFriends, billCurrency),
            })}
          </Text>

          {/* Quick Metrics Bar */}
          <View
            style={[
              styles.metricsRow,
              { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
            ]}
          >
            <View style={styles.metricCol}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.metricLabel, { color: colors.textTertiary }]}
              >
                {t('totalReceiptLabel')}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.metricValue, { color: colors.textPrimary }]}
              >
                {formatCurrency(grandTotal, bill.currency || 'EUR')}
              </Text>
            </View>
            {Boolean(bill.receiptImageUrl) && (
              <>
                <View style={[styles.metricDivider, { backgroundColor: colors.borderSubtle }]} />
                <TouchableOpacity
                  testID="guest-view-receipt-btn"
                  activeOpacity={0.78}
                  onPress={() => {
                    lightImpact();
                    setIsReceiptViewerOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('billPhotoTitle', 'Receipt Photo')}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: RADIUS.md,
                    backgroundColor: colors.accentLight,
                    borderWidth: 1,
                    borderColor: colors.accent + '40',
                  }}
                >
                  <FileText size={14} color={colors.accent} />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>
                    {t('billPhotoTitle', 'Receipt')}
                  </Text>
                </TouchableOpacity>
              </>
            )}
            <View style={[styles.metricDivider, { backgroundColor: colors.borderSubtle }]} />
            <View style={styles.metricCol}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.metricLabel, { color: colors.accent }]}
              >
                {t('remainingForTable')}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.metricValue, { color: colors.accent }]}
              >
                {formatCurrency(remainingForFriends, bill.currency || 'EUR')}
              </Text>
            </View>
          </View>
        </View>
        )}

        {/* STEP 1: Signed-in manual identity prompt OR anonymous name prompt */}
        {!selectedGuestId || !currentDiner ? (
          isAuthenticated && isManualClaimPromptActive && unclaimedManualSlots.length > 0 ? (
            <View
              testID="guest-manual-identity-prompt"
              style={[
                styles.namePromptCard,
                SHADOWS.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.namePromptHeader}>
                <View
                  style={[
                    styles.namePromptIconCircle,
                    { backgroundColor: colors.accentLight },
                  ]}
                >
                  <Users size={22} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.namePromptTitle, { color: colors.textPrimary }]}>
                    {t('areYouOneOfTheseTitle')}
                  </Text>
                  <Text style={[styles.namePromptSubtitle, { color: colors.textSecondary }]}>
                    {t('areYouOneOfTheseSubtitle')}
                  </Text>
                </View>
              </View>

              <View style={[styles.guestChipsRow, { marginBottom: SPACING.lg }]}>
                {unclaimedManualSlots.map((p, chipIdx) => {
                  const slotShare = getBillShareBreakdown(bill.id, p.id).totalDue;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      testID={`guest-claim-slot-${chipIdx}`}
                      activeOpacity={0.75}
                      onPress={() => handleSelectExistingParticipant(p.id)}
                      style={[
                        styles.guestChip,
                        {
                          backgroundColor: colors.surfaceElevated,
                          borderColor: colors.border,
                          paddingVertical: 10,
                          paddingHorizontal: 14,
                        },
                      ]}
                    >
                      <Avatar name={p.name} size={28} />
                      <View>
                        <Text style={[styles.guestChipName, { color: colors.textPrimary, fontWeight: '700' }]}>
                          {p.name}
                        </Text>
                        {slotShare > 0 && (
                          <Text style={{ fontSize: 11, color: colors.accent, fontWeight: '600' }}>
                            {formatCurrency(slotShare, bill.currency || 'EUR')}
                          </Text>
                        )}
                      </View>
                      {isParticipantEffectivelySettled(p) && (
                        <CheckCircle2 size={14} color="#FF5A1F" />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                testID="guest-join-as-new-btn"
                activeOpacity={0.85}
                onPress={handleJoinAsNewSignedInPerson}
                style={[
                  styles.joinBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderWidth: 1,
                    borderColor: colors.border,
                  },
                ]}
              >
                <UserPlus size={16} color={colors.accent} />
                <Text style={[styles.joinBtnText, { color: colors.textPrimary }]}>
                  {t('joinAsNewPersonBtn', { name: signedInDisplayName })}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
          <View
            style={[
              styles.namePromptCard,
              SHADOWS.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.namePromptHeader}>
              <View
                style={[
                  styles.namePromptIconCircle,
                  { backgroundColor: colors.accentLight },
                ]}
              >
                <UserPlus size={22} color={colors.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.namePromptTitle, { color: colors.textPrimary }]}>
                  {t('guestEnterNamePrompt')}
                </Text>
                <Text style={[styles.namePromptSubtitle, { color: colors.textSecondary }]}>
                  {t('guestEnterNameSubtitle')}
                </Text>
              </View>
            </View>

            {/* Name Input Form */}
            <View style={styles.inputContainer}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                {t('guestNameInputLabel')}
              </Text>
              <View
                style={[
                  styles.textInputWrapper,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <User size={18} color={colors.textTertiary} />
                <TextInput
                  testID="guest-name-input"
                  value={typedName}
                  onChangeText={setTypedName}
                  placeholder={t('guestNameInputPlaceholder')}
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.textInput, { color: colors.textPrimary }]}
                  returnKeyType="done"
                  onSubmitEditing={handleJoinWithTypedName}
                  autoCapitalize="words"
                />
              </View>
              <TouchableOpacity
                testID="guest-join-btn"
                activeOpacity={0.85}
                onPress={handleJoinWithTypedName}
                disabled={!typedName.trim()}
                style={[
                  styles.joinBtn,
                  isWideWeb && { alignSelf: 'flex-start', paddingHorizontal: SPACING.xxl },
                  {
                    backgroundColor: typedName.trim() ? colors.accent : colors.surfaceMuted,
                    opacity: typedName.trim() ? 1 : 0.6,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.joinBtnText,
                    { color: typedName.trim() ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  {t('guestJoinBtn')}
                </Text>
                <ArrowRight
                  size={16}
                  color={typedName.trim() ? '#FFFFFF' : colors.textTertiary}
                />
              </TouchableOpacity>
            </View>

            {/* Quick Pick Existing Unpaid Guests */}
            {guestParticipants.length > 0 && (
              <View style={styles.existingGuestsSection}>
                <Text style={[styles.existingPrompt, { color: colors.textSecondary }]}>
                  {t('guestSelectExistingPrompt')}
                </Text>
                <View style={styles.guestChipsRow}>
                  {guestParticipants.map((p, chipIdx) => (
                    <TouchableOpacity
                      key={p.id}
                      testID={`guest-existing-chip-${chipIdx}`}
                      activeOpacity={0.7}
                      onPress={() => handleSelectExistingParticipant(p.id)}
                      style={[
                        styles.guestChip,
                        {
                          backgroundColor: colors.surfaceElevated,
                          borderColor: colors.borderSubtle,
                        },
                      ]}
                    >
                      <Avatar name={p.name} size={24} />
                      <Text style={[styles.guestChipName, { color: colors.textPrimary }]}>
                        {p.name}
                      </Text>
                      {isParticipantEffectivelySettled(p) && (
                        <CheckCircle2 size={13} color="#FF5A1F" />
                      )}
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
          </View>
          )
        ) : (
          /* STEP 2: Name is set - Select dishes & consumables */
          <View>
            {/* Active Guest Bar */}
            <View
              style={[
                styles.activeDinerBar,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Avatar name={currentDiner?.name || t('fallbackSelfName')} size={36} />
              <View style={{ flex: 1 }}>
                <Text testID="guest-active-name" style={[styles.activeDinerGreeting, { color: colors.textPrimary }]}>
                  {t('guestHello', { name: currentDiner?.name || t('fallbackGuestName') })}
                </Text>
                {isCurrentDinerPaid ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                    <Lock size={12} color="#FF5A1F" />
                    <Text style={[styles.activeDinerPrompt, { color: '#FF5A1F', fontWeight: '600' }]}>
                      {t('paidAndSettledStatus')} • {t('guestOrganizerShareLocked')}
                    </Text>
                  </View>
                ) : (
                  <Text style={[styles.activeDinerPrompt, { color: colors.textSecondary }]}>
                    {t('guestChoosePrompt')}
                  </Text>
                )}
              </View>
              {isAuthenticated && canLeaveCurrentSeat ? (
                <TouchableOpacity
                  testID="guest-leave-table-btn"
                  onPress={handleLeaveCurrentTable}
                  style={[
                    styles.switchNameBtn,
                    { backgroundColor: colors.dangerLight, borderColor: colors.danger },
                  ]}
                >
                  <Text style={[styles.switchNameText, { color: colors.danger }]}>
                    {t('leaveTableBtn')}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  testID="guest-switch-name-btn"
                  onPress={() => {
                    lightImpact();
                    DeepLinkService.saveGuestTabSession(bill.id, {
                      participantId: null,
                      screen: 'guest_claim',
                    });
                    setSelectedGuestId(null);
                  }}
                  style={[
                    styles.switchNameBtn,
                    { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.switchNameText, { color: colors.accent }]}>
                    {t('guestSwitchName')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {bill.splitMode === 'even' ? (
              /* EQUAL SPLIT MODE VIEW FOR GUEST */
              <View style={styles.equalSplitGuestContainer}>
                <View
                  style={[
                    styles.equalSplitGuestCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    SHADOWS.card,
                  ]}
                >
                  <View style={styles.equalSplitGuestHeader}>
                    <View style={[styles.equalSplitIconBadge, { backgroundColor: colors.accentLight }]}>
                      <Users size={20} color={colors.accent} strokeWidth={2.5} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.equalSplitCardTitle, { color: colors.textPrimary }]}>
                        {t('equalSplitTableTitle')}
                      </Text>
                      <Text style={[styles.equalSplitCardDesc, { color: colors.textSecondary }]}>
                        {t('equalSplitTableDesc', { restaurant: bill.restaurantName })}
                      </Text>
                    </View>
                  </View>

                  <View
                    style={[
                      styles.equalSplitAmountBox,
                      { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.equalSplitAmountLabel, { color: colors.textSecondary }]}>
                      {t('yourCalculatedShareLabel')}
                    </Text>
                    <Text style={[styles.equalSplitAmountNumber, { color: colors.accent }]}>
                      {formatCurrency(displayedTotalDue, billCurrency)}
                    </Text>
                    <Text style={[styles.equalSplitDetailText, { color: colors.textTertiary }]}>
                      {t('totalTableBillMeta', {
                        total: formatCurrency(grandTotal, billCurrency),
                        count: includedIds.length,
                      })}
                    </Text>
                  </View>

                  {/* Live Participant List for Equal Split */}
                  <View testID="guest-even-split-participants" style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary, flex: 1 }}>
                        {t('evenSplitParticipantsTitle')}
                      </Text>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: colors.accent }}>
                        {includedIds.length}/{bill.participants.length}
                      </Text>
                    </View>
                    {bill.participants.map((p) => {
                      const isInc = includedIds.includes(p.id);
                      const isMe = p.id === currentDiner.id;
                      const isOrg = isOrganizerParticipant(bill, p);
                      const pShare = getBillShareBreakdown(bill.id, p.id);
                      return (
                        <View
                          key={p.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingVertical: 9,
                            paddingHorizontal: 10,
                            borderRadius: RADIUS.md,
                            backgroundColor: isMe ? colors.accentLight : colors.surfaceElevated,
                            borderWidth: 1,
                            borderColor: isMe ? colors.accent : colors.borderSubtle,
                            gap: 10,
                          }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                            <Avatar name={p.name} size={26} isSelected={isMe} status={p.status} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text
                                numberOfLines={1}
                                style={{ fontSize: 13.5, fontWeight: isMe ? '700' : '600', color: colors.textPrimary }}
                              >
                                {p.name}
                              </Text>
                              {isOrg && (
                                <Text style={{ fontSize: 10.5, fontWeight: '500', color: colors.textTertiary }}>
                                  {t('organizerBadge')}
                                </Text>
                              )}
                            </View>
                          </View>
                          <Text
                            style={{
                              fontSize: 13.5,
                              fontWeight: '700',
                              color: isInc ? colors.accent : colors.textTertiary,
                              flexShrink: 0,
                            }}
                          >
                            {formatCurrency(Math.max(0, pShare.totalDue), billCurrency)}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  {nonCopertoItems.length > 0 && (
                    <View style={{ borderTopWidth: 1, borderTopColor: colors.borderSubtle, paddingTop: 8 }}>
                      <TouchableOpacity
                        testID="guest-even-readonly-items-toggle"
                        activeOpacity={0.75}
                        onPress={() => {
                          lightImpact();
                          setShowEvenReadOnlyItems((prev) => !prev);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingVertical: 4,
                        }}
                      >
                        <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.textSecondary }}>
                          {showEvenReadOnlyItems
                            ? t('hideReceiptItemsReadOnly')
                            : t('showReceiptItemsReadOnly', { count: nonCopertoItems.length })}
                        </Text>
                        {showEvenReadOnlyItems ? (
                          <ChevronUp size={15} color={colors.textSecondary} />
                        ) : (
                          <ChevronDown size={15} color={colors.textSecondary} />
                        )}
                      </TouchableOpacity>
                      {showEvenReadOnlyItems && (
                        <View style={{ gap: 6, marginTop: 6 }}>
                          {nonCopertoItems.map((it) => (
                            <View
                              key={it.id}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                paddingVertical: 6,
                                paddingHorizontal: 10,
                                borderRadius: RADIUS.sm,
                                backgroundColor: colors.surfaceElevated,
                                gap: 8,
                              }}
                            >
                              <Text
                                numberOfLines={2}
                                style={{ flex: 1, fontSize: 12.5, fontWeight: '500', color: colors.textPrimary }}
                              >
                                {it.quantity > 1 ? `${it.quantity}x ` : ''}
                                {it.name}
                              </Text>
                              <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary, flexShrink: 0 }}>
                                {formatCurrency(it.totalPrice, billCurrency)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  )}

                  {/* Payment Status Pill */}
                  <View style={styles.equalStatusRow}>
                    <View
                      style={[
                        styles.equalStatusPill,
                        {
                          backgroundColor:
                            currentDiner.status === 'paid'
                              ? 'rgba(255, 90, 31, 0.12)'
                              : 'rgba(245, 158, 11, 0.12)',
                          borderColor:
                            currentDiner.status === 'paid' ? '#FF5A1F' : colors.amber,
                        },
                      ]}
                    >
                      {currentDiner.status === 'paid' ? (
                        <>
                          <CheckCircle2 size={15} color="#FF5A1F" />
                          <Text style={[styles.equalStatusText, { color: '#FF5A1F' }]}>
                            {t('paidAndSettledStatus')}
                          </Text>
                        </>
                      ) : currentDiner.status === 'pending_confirmation' ? (
                        <>
                          <Clock size={15} color={colors.amber} />
                          <Text style={[styles.equalStatusText, { color: colors.amber }]}>
                            {t('pendingVerificationStatus', 'Marked Paid — Verify')}
                          </Text>
                        </>
                      ) : (
                        <>
                          <Clock size={15} color={colors.amber} />
                          <Text style={[styles.equalStatusText, { color: colors.amber }]}>
                            {t('paymentPendingStatus')}
                          </Text>
                        </>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            ) : (
              /* ITEMIZED MODE FOR GUEST */
              <>
                {/* Automatic Italian Coperto Card (Dining receipts with coperto > 0 only) */}
                {showCopertoNotice && (
                  <View
                    style={[
                      styles.copertoNoticeCard,
                      { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                    ]}
                  >
                    <View style={styles.copertoNoticeRow}>
                      <UtensilsCrossed size={16} color={colors.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.copertoNoticeTitle, { color: colors.textPrimary }]}>
                          {t('restaurantCoverCharge')}
                        </Text>
                        <Text style={[styles.copertoNoticeSubtitle, { color: colors.textSecondary }]}>
                          {t('guestCopertoIncludedNote', {
                            coperto: formatCurrency(bill.copertoPerPerson, billCurrency),
                          })}
                        </Text>
                      </View>
                      <Text testID="guest-coperto-amount" style={[styles.copertoPricePill, { color: colors.accent }]}>
                        {formatCurrency(bill.copertoPerPerson, billCurrency)}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Bill-Wide Discount Info Banner */}
                {effectiveBillDiscountTotal > 0 && (
                  <View
                    testID="guest-bill-discount-banner"
                    style={{
                      marginBottom: SPACING.md,
                      paddingVertical: 8,
                      paddingHorizontal: 12,
                      borderRadius: RADIUS.md,
                      backgroundColor: colors.accentLight,
                      borderWidth: 1,
                      borderColor: colors.accent,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.accent }}>
                      {t('billDiscountAppliedBanner', {
                        amount: `-${formatCurrency(effectiveBillDiscountTotal, billCurrency)}`,
                      })}
                    </Text>
                  </View>
                )}

                {/* Filter Tabs (horizontally scrollable so pills never clip on narrow screens) */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={[styles.filterBarScroll, { borderBottomColor: colors.borderSubtle }]}
                  contentContainerStyle={styles.filterBarContent}
                >
                  <TouchableOpacity
                    testID="guest-filter-all"
                    activeOpacity={0.7}
                    onPress={() => {
                      lightImpact();
                      setActiveFilter('all');
                    }}
                    style={[
                      styles.filterChip,
                      activeFilter === 'all' && [
                        styles.filterChipActive,
                        { backgroundColor: colors.accentLight, borderColor: colors.accent },
                      ],
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.filterChipText,
                        { color: activeFilter === 'all' ? colors.accent : colors.textSecondary },
                      ]}
                    >
                      {t('filterAll')}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    testID="guest-filter-available"
                    activeOpacity={0.7}
                    onPress={() => {
                      lightImpact();
                      setActiveFilter('available');
                    }}
                    style={[
                      styles.filterChip,
                      activeFilter === 'available' && [
                        styles.filterChipActive,
                        { backgroundColor: colors.accentLight, borderColor: colors.accent },
                      ],
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.filterChipText,
                        { color: activeFilter === 'available' ? colors.accent : colors.textSecondary },
                      ]}
                    >
                      {t('filterRemaining')}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    testID="guest-filter-mine"
                    activeOpacity={0.7}
                    onPress={() => {
                      lightImpact();
                      setActiveFilter('mine');
                    }}
                    style={[
                      styles.filterChip,
                      activeFilter === 'mine' && [
                        styles.filterChipActive,
                        { backgroundColor: colors.accentLight, borderColor: colors.accent },
                      ],
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.filterChipText,
                        { color: activeFilter === 'mine' ? colors.accent : colors.textSecondary },
                      ]}
                    >
                      {t('filterMine')} ({shareBreakdown.claimedItemCount})
                    </Text>
                  </TouchableOpacity>
                </ScrollView>

            {/* Items List */}
            <View style={styles.itemsList}>
              {filteredItems.map((item, idx) => {
                const isMultiple = item.quantity > 1;

                // Organizer claims
                const organizerQty =
                  item.claimedQuantities?.[organizer?.id || ''] ??
                  item.claimedQuantities?.[bill.organizerId || ''] ??
                  item.claimedQuantities?.['user_me'] ??
                  ((organizer && item.assignedParticipantIds.includes(organizer.id)) ||
                  (bill.organizerId && item.assignedParticipantIds.includes(bill.organizerId)) ||
                  item.assignedParticipantIds.includes('user_me')
                    ? 1
                    : 0);
                const isOrganizerFullyClaimed =
                  item.quantity === 1 ? organizerQty > 0 : organizerQty >= item.quantity;

                // Check if this item is claimed & paid by ANY diner
                const paidClaimers = bill.participants.filter((p) => {
                  if (p.status !== 'paid') return false;
                  const q =
                    item.claimedQuantities?.[p.id] ??
                    (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
                  return q > 0;
                });

                const totalPaidClaimed = paidClaimers.reduce((sum, p) => {
                  const q =
                    item.claimedQuantities?.[p.id] ??
                    (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
                  return sum + q;
                }, 0);

                // Guest claims
                const myQty =
                  item.claimedQuantities?.[currentDiner.id] ??
                  (item.assignedParticipantIds.includes(currentDiner.id) ? 1 : 0);
                const isClaimedByMe = myQty > 0;

                const isFullyPaidByOthers =
                  item.quantity === 1
                    ? !isClaimedByMe && paidClaimers.some((p) => p.id !== currentDiner.id)
                    : totalPaidClaimed >= item.quantity && !isClaimedByMe;
                const isSharedLockedByPaidCoClaimer =
                  item.quantity === 1 &&
                  isClaimedByMe &&
                  paidClaimers.some((p) => p.id !== currentDiner.id);

                // Total claimed across everyone
                let totalClaimed = 0;
                if (item.claimedQuantities) {
                  Object.values(item.claimedQuantities).forEach((q) => (totalClaimed += q));
                } else {
                  totalClaimed = item.assignedParticipantIds.length;
                }

                const otherDinersClaimed = Math.max(totalClaimed - myQty, 0);
                const availableForMe = Math.max(item.quantity - otherDinersClaimed, 0);

                // Lock an item ONLY when claimed by a truly settled ('paid') participant
                // (never prematurely while the organizer or friends are still selecting items).
                if ((isOrganizerSettled && isOrganizerFullyClaimed) || isFullyPaidByOthers) {
                  const primaryClaimer =
                    isOrganizerSettled && isOrganizerFullyClaimed ? organizer : paidClaimers[0];
                  const lockLabel = primaryClaimer?.isOrganizer
                    ? t('guestItemOrganizerLocked')
                    : t('coveredByAlreadyPaid', { name: primaryClaimer?.name || t('fallbackGuestName') });

                  return (
                    <View
                      key={item.id}
                      testID={`guest-item-locked-${idx}`}
                      style={[
                        styles.itemCard,
                        styles.itemCardLocked,
                        {
                          backgroundColor: 'rgba(255, 90, 31, 0.05)',
                          borderColor: 'rgba(255, 90, 31, 0.25)',
                        },
                      ]}
                    >
                      <View style={styles.itemHeaderRow}>
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[
                              styles.itemName,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {item.quantity > 1 ? `${item.quantity}x ` : ''}
                            {item.name}
                          </Text>
                          <View style={styles.lockedBadgeRow}>
                            <CheckCircle2 size={12} color="#FF5A1F" />
                            <Text style={[styles.lockedBadgeText, { color: '#FF5A1F' }]}>
                              {lockLabel}
                            </Text>
                          </View>
                        </View>
                        <Text
                          style={[
                            styles.itemPrice,
                            { color: colors.textTertiary, textDecorationLine: 'none' },
                          ]}
                        >
                          {formatCurrency(item.totalPrice, bill.currency || 'EUR')}
                        </Text>
                      </View>
                    </View>
                  );
                }

                // If multiple with partial claims by others
                const hasPartialOtherClaims = otherDinersClaimed > 0 && isMultiple;

                return (
                  <View
                    key={item.id}
                    testID={`guest-item-card-${idx}`}
                    style={[
                      styles.itemCard,
                      {
                        backgroundColor: isClaimedByMe
                          ? colors.surfaceElevated
                          : colors.surface,
                        borderColor: isClaimedByMe ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <View style={styles.itemHeaderRow}>
                      <View style={{ flex: 1, minWidth: 0, paddingRight: SPACING.sm }}>
                        <Text
                          testID={`guest-item-name-${idx}`}
                          numberOfLines={2}
                          style={[
                            styles.itemName,
                            { color: isClaimedByMe ? colors.textPrimary : colors.textPrimary },
                          ]}
                        >
                          {item.quantity > 1 ? `${item.quantity}x ` : ''}
                          {item.name}
                        </Text>

                        {item.discountAmount !== undefined && item.discountAmount > 0 && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                            {item.originalPrice !== undefined && item.originalPrice > item.totalPrice && (
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '600',
                                  color: colors.textTertiary,
                                  textDecorationLine: 'line-through',
                                }}
                              >
                                {formatCurrency(item.originalPrice, billCurrency)}
                              </Text>
                            )}
                            <View
                              style={{
                                paddingHorizontal: 5,
                                paddingVertical: 1,
                                borderRadius: RADIUS.xs,
                                backgroundColor: colors.accentLight,
                                borderWidth: 1,
                                borderColor: colors.accent,
                              }}
                            >
                              <Text style={{ fontSize: 10, fontWeight: '700', color: colors.accent }}>
                                -{formatCurrency(item.discountAmount, billCurrency)}
                              </Text>
                            </View>
                          </View>
                        )}

                        {/* Partial other diners claim status */}
                        {hasPartialOtherClaims && (
                          <Text style={[styles.partialOrganizerText, { color: '#FF5A1F' }]}>
                            {t('claimedOfQtyAvailable', {
                              claimed: otherDinersClaimed,
                              qty: item.quantity,
                              avail: availableForMe,
                            })}
                          </Text>
                        )}

                        {/* Claimant Badges & Per-Person Split Price */}
                        {(() => {
                          const allClaimants = bill.participants.filter((p) => {
                            const q =
                              item.claimedQuantities?.[p.id] ??
                              (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
                            return q > 0;
                          });
                          if (allClaimants.length === 0) return null;
                          const perPerson = item.totalPrice / allClaimants.length;
                          return (
                            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                                {allClaimants.slice(0, 4).map((c) => {
                                  const initials = toLocaleInitials(c.name, language, '?');
                                  return (
                                    <View
                                      key={c.id}
                                      style={{
                                        paddingHorizontal: 5,
                                        paddingVertical: 1,
                                        borderRadius: 999,
                                        backgroundColor:
                                          c.id === currentDiner.id
                                            ? colors.accentLight
                                            : colors.surfaceElevated,
                                        borderWidth: 1,
                                        borderColor:
                                          c.id === currentDiner.id
                                            ? colors.accent
                                            : colors.borderSubtle,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          fontSize: 9.5,
                                          fontWeight: '700',
                                          color:
                                            c.id === currentDiner.id
                                              ? colors.accent
                                              : colors.textSecondary,
                                        }}
                                      >
                                        {initials}
                                      </Text>
                                    </View>
                                  );
                                })}
                                {allClaimants.length > 4 && (
                                  <Text style={{ fontSize: 10, fontWeight: '600', color: colors.textTertiary }}>
                                    +{allClaimants.length - 4}
                                  </Text>
                                )}
                              </View>
                              <Text style={{ fontSize: 10.5, fontWeight: '600', color: colors.textSecondary }}>
                                {allClaimants.length > 1
                                  ? `${formatCurrency(item.totalPrice, bill.currency || 'EUR')} ÷ ${allClaimants.length} = ${formatCurrency(perPerson, bill.currency || 'EUR')}`
                                  : !isClaimedByMe
                                  ? t('claimedByTapToJoin', { count: allClaimants.length })
                                  : ''}
                              </Text>
                            </View>
                          );
                        })()}

                        <Text style={[styles.unitPriceText, { color: colors.textTertiary }]}>
                          {t('unitEachTotalMeta', {
                            unit: formatAmount(item.unitPrice),
                            total: formatAmount(item.totalPrice),
                          })}
                        </Text>
                      </View>

                      {/* Controls: Stepper if multiple, toggle if single */}
                      {isMultiple ? (
                        <View style={styles.stepperContainer}>
                          <TouchableOpacity
                            testID={`guest-item-minus-${idx}`}
                            activeOpacity={0.7}
                            onPress={() => {
                              if (isCurrentDinerPaid) return;
                              if (myQty > 0) {
                                lightImpact();
                                setItemClaimedQuantity(
                                  bill.id,
                                  item.id,
                                  currentDiner.id,
                                  myQty - 1
                                );
                              }
                            }}
                            disabled={isCurrentDinerPaid || myQty === 0}
                            style={[
                              styles.stepperBtn,
                              {
                                backgroundColor: colors.surfaceElevated,
                                borderColor: colors.borderSubtle,
                                opacity: !isCurrentDinerPaid && myQty > 0 ? 1 : 0.35,
                              },
                            ]}
                          >
                            <Minus size={14} color={colors.textPrimary} />
                          </TouchableOpacity>

                          <View
                            style={[
                              styles.stepperValueBox,
                              {
                                backgroundColor: isClaimedByMe
                                  ? colors.accentLight
                                  : colors.surfaceElevated,
                              },
                            ]}
                          >
                            <Text
                              testID={`guest-item-qty-${idx}`}
                              style={[
                                styles.stepperValueText,
                                { color: isClaimedByMe ? colors.accent : colors.textPrimary },
                              ]}
                            >
                              {myQty}
                            </Text>
                          </View>

                          <TouchableOpacity
                            testID={`guest-item-plus-${idx}`}
                            activeOpacity={0.7}
                            onPress={() => {
                              if (isCurrentDinerPaid) return;
                              if (availableForMe > myQty) {
                                lightImpact();
                                setItemClaimedQuantity(
                                  bill.id,
                                  item.id,
                                  currentDiner.id,
                                  myQty + 1
                                );
                              }
                            }}
                            disabled={isCurrentDinerPaid || myQty >= availableForMe}
                            style={[
                              styles.stepperBtn,
                              {
                                backgroundColor: colors.surfaceElevated,
                                borderColor: colors.borderSubtle,
                                opacity: !isCurrentDinerPaid && availableForMe > myQty ? 1 : 0.35,
                              },
                            ]}
                          >
                            <Plus size={14} color={colors.textPrimary} />
                          </TouchableOpacity>
                        </View>
                      ) : (() => {
                        const otherClaimers = bill.participants.filter((p) => {
                          if (p.id === currentDiner.id) return false;
                          const q =
                            item.claimedQuantities?.[p.id] ??
                            (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
                          return q > 0;
                        });
                        const otherClaimerNames = otherClaimers
                          .map((p) => p.name.split(' ')[0])
                          .join(', ');

                        return (
                          <TouchableOpacity
                            testID={`guest-item-claim-btn-${idx}`}
                            activeOpacity={0.8}
                            disabled={isCurrentDinerPaid || isSharedLockedByPaidCoClaimer}
                            onPress={() => {
                              if (isCurrentDinerPaid || isSharedLockedByPaidCoClaimer) return;
                              lightImpact();
                              toggleItemAssignment(bill.id, item.id, currentDiner.id);
                            }}
                            style={[
                              styles.singleSelectBtn,
                              {
                                backgroundColor: isClaimedByMe
                                  ? colors.accent
                                  : colors.surfaceElevated,
                                borderColor: isClaimedByMe
                                  ? colors.accent
                                  : otherClaimers.length > 0
                                  ? colors.accent
                                  : colors.border,
                                opacity: isCurrentDinerPaid || isSharedLockedByPaidCoClaimer ? 0.65 : 1,
                              },
                            ]}
                          >
                            {isClaimedByMe ? (
                              <>
                                {isCurrentDinerPaid || isSharedLockedByPaidCoClaimer ? (
                                  <Lock size={13} color="#FFFFFF" strokeWidth={2.5} />
                                ) : (
                                  <Check size={14} color="#FFFFFF" strokeWidth={3} />
                                )}
                                <Text style={styles.singleSelectBtnTextActive}>{t('claimedBadge')}</Text>
                              </>
                            ) : otherClaimers.length > 0 ? (
                              <Text
                                style={[
                                  styles.singleSelectBtnTextInactive,
                                  { color: colors.accent, fontSize: 11 },
                                ]}
                              >
                                {t('joinSplitBadge', 'Join Split')}
                              </Text>
                            ) : (
                              <Text
                                style={[
                                  styles.singleSelectBtnTextInactive,
                                  { color: colors.textSecondary },
                                ]}
                              >
                                {t('claimBadge')}
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })()}
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </View>
    )}

    {onOpenLegal && <LegalFooter onOpenLegal={onOpenLegal} compact />}
        </View>
  </ScrollView>

  <ReceiptPhotoViewerModal
    visible={isReceiptViewerOpen}
    onClose={() => setIsReceiptViewerOpen(false)}
    imageUrl={bill.receiptImageUrl}
    aspectRatio={bill.receiptImageAspectRatio}
    title={t('billPhotoTitle', 'Receipt Photo')}
  />

  {/* Floating Bottom Settlement Bar (when diner is selected) */}
  {selectedGuestId && currentDiner && (
    <View
      onLayout={({ nativeEvent }) => setFooterHeight(Math.ceil(nativeEvent.layout.height))}
      style={[
        styles.bottomStickyBar,
        SHADOWS.floating,
        isWideWeb && { alignItems: 'center' },
        { backgroundColor: colors.surface, borderTopColor: colors.border },
        nativeBottomInset > 0 ? { paddingBottom: SPACING.md + nativeBottomInset } : undefined,
      ]}
    >
      <View
        style={[
          styles.bottomBarInner,
          !isWideWeb && styles.stackedFooter,
          isWideWeb && { maxWidth: 860 },
        ]}
      >
      <View style={styles.bottomInfo}>
        <Text testID="guest-share-total-text" style={[styles.bottomLabel, { color: colors.textSecondary }]}>
          {t('guestYourShareBreakdown', { total: formatCurrency(displayedTotalDue, billCurrency) })}
        </Text>
        <Text testID="guest-share-breakdown-text" style={[styles.bottomSubtext, { color: colors.textTertiary }]}>
          {bill.splitMode === 'even'
            ? t('dividedEvenlySubtext')
            : showFooterCoperto && myDiscountShare > 0
            ? t('itemizerBreakdownFullSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                coperto: formatCurrency(shareBreakdown.copertoShare, billCurrency),
                discount: formatCurrency(myDiscountShare, billCurrency),
              })
            : showFooterCoperto
            ? t('itemizerBreakdownSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                coperto: formatCurrency(shareBreakdown.copertoShare, billCurrency),
              })
            : myDiscountShare > 0
            ? t('itemizerBreakdownDiscountSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                discount: formatCurrency(myDiscountShare, billCurrency),
              })
            : t('itemsSubtotalOnlySubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
              })}
        </Text>
      </View>

          {currentDiner.status === 'paid' ? (
            <View
              testID="guest-paid-badge"
              style={[
                styles.payCtaBtn,
                isWideWeb && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: SPACING.xxl },
                {
                  backgroundColor: colors.accentLight,
                  borderColor: colors.accent,
                  borderWidth: 1,
                },
              ]}
            >
              <CheckCircle2 size={18} color={colors.accent} />
              <Text style={[styles.payCtaBtnText, { color: colors.accent }]}>
                {t('paidAndSettledStatus')}
              </Text>
            </View>
          ) : currentDiner.status === 'pending_confirmation' ? (
            <View
              testID="guest-pending-confirmation-badge"
              style={[
                styles.payCtaBtn,
                isWideWeb && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: SPACING.xxl },
                {
                  backgroundColor: colors.amberLight,
                  borderColor: colors.amber,
                  borderWidth: 1,
                },
              ]}
            >
              <Clock size={18} color={colors.amber} />
              <Text style={[styles.payCtaBtnText, { color: colors.amber }]}>
                {t('pendingVerificationStatus', 'Marked Paid — Verify')}
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              testID="guest-proceed-payment-btn"
              activeOpacity={0.85}
              onPress={() => {
                lightImpact();
                onProceedToPayment(bill.id, currentDiner.id);
              }}
              disabled={displayedTotalDue <= 0}
              style={[
                styles.payCtaBtn,
                isWideWeb && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: SPACING.xxl },
                {
                  backgroundColor:
                    displayedTotalDue > 0 ? colors.accent : colors.surfaceMuted,
                  opacity: displayedTotalDue > 0 ? 1 : 0.6,
                },
              ]}
            >
              <Text
                style={[
                  styles.payCtaBtnText,
                  { color: displayedTotalDue > 0 ? '#FFFFFF' : colors.textTertiary },
                ]}
              >
                {displayedTotalDue > 0
                  ? t('guestClaimCta', { amount: formatCurrency(displayedTotalDue, billCurrency) })
                  : t('guestChoosePromptCta')}
              </Text>
              <ArrowRight
                size={18}
                color={displayedTotalDue > 0 ? '#FFFFFF' : colors.textTertiary}
                strokeWidth={2.5}
              />
            </TouchableOpacity>
          )}
      </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  scrollContent: {
    padding: SPACING.lg,
    paddingBottom: 110,
  },
  organizerSettledCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    padding: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  settledHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs,
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  settledBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  settledBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FF5A1F',
  },
  lockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 90, 31, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
  },
  lockBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FF5A1F',
  },
  settledDescription: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: SPACING.md,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACING.sm,
  },
  metricCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  metricDivider: {
    width: 1,
    alignSelf: 'stretch',
    marginVertical: 4,
    marginHorizontal: SPACING.xs,
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  metricValue: {
    fontSize: 16,
    fontWeight: '700',
  },

  /* Name Prompt Card */
  namePromptCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
  },
  namePromptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.xl,
  },
  namePromptIconCircle: {
    width: 48,
    height: 48,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  namePromptTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 2,
  },
  namePromptSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  inputContainer: {
    marginBottom: SPACING.lg,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: SPACING.xs,
  },
  textInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    height: 48,
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
  },
  joinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
    gap: SPACING.sm,
  },
  joinBtnText: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  existingGuestsSection: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    paddingTop: SPACING.md,
  },
  existingPrompt: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: SPACING.sm,
  },
  guestChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  guestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    gap: 6,
  },
  guestChipName: {
    fontSize: 12,
    fontWeight: '500',
  },

  /* Active Diner Bar */
  activeDinerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  activeDinerGreeting: {
    fontSize: 16,
    fontWeight: '700',
  },
  activeDinerPrompt: {
    fontSize: 12,
  },
  switchNameBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  switchNameText: {
    fontSize: 12,
    fontWeight: '600',
  },

  /* Coperto Banner */
  copertoNoticeCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  copertoNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  copertoNoticeTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  copertoNoticeSubtitle: {
    fontSize: 11,
  },
  copertoPricePill: {
    fontSize: 15,
    fontWeight: '700',
  },

  /* Filter Bar */
  filterBarScroll: {
    flexGrow: 0,
    marginBottom: SPACING.md,
  },
  filterBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingBottom: SPACING.xs,
    paddingRight: SPACING.lg,
  },
  filterChip: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: 'transparent',
    flexShrink: 0,
  },
  filterChipActive: {
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },

  /* Items List */
  itemsList: {
    gap: SPACING.sm,
  },
  itemCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
  },
  itemCardLocked: {
    opacity: 0.85,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  itemName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    marginBottom: 2,
    flexShrink: 1,
  },
  lockedBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  lockedBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  partialOrganizerText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  unitPriceText: {
    fontSize: 12,
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 15,
    fontWeight: '700',
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValueBox: {
    minWidth: 28,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    borderRadius: RADIUS.md,
  },
  stepperValueText: {
    fontSize: 14,
    fontWeight: '700',
  },
  singleSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    gap: 4,
  },
  singleSelectBtnTextActive: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  singleSelectBtnTextInactive: {
    fontSize: 12,
    fontWeight: '600',
  },

  /* Floating Bottom Bar */
  bottomStickyBar: {
    flexShrink: 0,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    zIndex: 40,
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        } as any)
      : {
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
        }),
  },
  bottomBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    width: '100%',
  },
  stackedFooter: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  bottomInfo: {
    flexShrink: 1,
    minWidth: 0,
  },
  bottomLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  bottomSubtext: {
    fontSize: 11,
  },
  payCtaBtn: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.xl,
    gap: SPACING.xs,
  },
  payCtaBtnText: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },

  /* Equal Split Guest Styles */
  equalSplitGuestContainer: {
    paddingHorizontal: SPACING.md,
    marginTop: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  equalSplitGuestCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  equalSplitGuestHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  equalSplitIconBadge: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  equalSplitCardTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  equalSplitCardDesc: {
    fontSize: 13,
    marginTop: 2,
  },
  equalSplitAmountBox: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: SPACING.xs,
  },
  equalSplitAmountLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  equalSplitAmountNumber: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  equalSplitDetailText: {
    fontSize: 12,
    marginTop: 4,
  },
  equalStatusRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 2,
  },
  equalStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  equalStatusText: {
    fontSize: 13,
    fontWeight: '600',
  },
  openInAppPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: RADIUS.full,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 7,
    marginBottom: SPACING.sm,
    alignSelf: 'center',
  },
  openInAppMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 8,
  },
  openInAppText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  openInAppCloseBtn: {
    padding: 4,
  },
  autoJoinToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.sm,
  },
  autoJoinToastText: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
});
