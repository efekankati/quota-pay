import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Pressable,
  Modal,
  TextInput,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckCircle2,
  QrCode,
  Share2,
  Trash2,
  ShieldCheck,
  Clock,
  Pencil,
  Copy,
  Printer,
  FolderPlus,
  FileText,
  X,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useAuthStore } from '../store/useAuthStore';
import { useBillStore } from '../store/useBillStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleUpper } from '../utils/localeText';
import { formatCurrency } from '../utils/formatCurrency';
import { Header } from '../components/common/Header';
import { AuthenticatedAccountMenu } from '../components/common/AuthenticatedAccountMenu';
import { QrShareModal } from '../components/common/QrShareModal';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { ReceiptPhotoViewerModal } from '../components/scanner/ReceiptPhotoViewerModal';
import { LiveStatusDeck } from '../components/summary/LiveStatusDeck';
import { NudgeDrawer } from '../components/summary/NudgeDrawer';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { BillSyncService } from '../services/sync/BillSyncService';
import { ShareService } from '../services/share/ShareService';
import { exportBillToPrintablePdf } from '../utils/exportBillSummary';
import { Participant, UserShareBreakdown } from '../types/bill';
import { showAppAlert } from '../store/useAlertStore';
import {
  findMatchingUserParticipant,
  isBillHost,
  isOrganizerAutoSettled,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
} from '../utils/settlementIntegrity';
import { LogOut } from 'lucide-react-native';
import { RADIUS, SHADOWS, SPACING } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface SessionSummaryScreenProps {
  billId: string;
  isGuest?: boolean;
  onBack: () => void;
  onItemizeAgain: (billId: string) => void;
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
}

function normalizeHeaderCompare(value?: string): string {
  if (!value) return '';
  return value
    .toLowerCase()
    .replace(/^(bill|conto|hesap|rechnung|facture|cuenta)\s*[:\-–—]\s*/i, '')
    .replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ')
    .trim();
}

export const SessionSummaryScreen: React.FC<SessionSummaryScreenProps> = ({
  billId,
  isGuest = false,
  onBack,
  onItemizeAgain,
  onNavigateToProfile,
  onNavigateToHome,
}) => {
  const { colors } = useThemeStore();
  const { user, isAuthenticated } = useAuthStore();
  const { t, language } = useLanguageStore();
  const {
    bills,
    groups,
    getBillShareBreakdown,
    deleteBill,
    removeParticipant,
    leaveTable,
    upsertBill,
    markParticipantPaid,
    confirmParticipantPaid,
    assignBillToGroup,
    createGroup,
    setActiveBill,
  } = useBillStore();
  const { lightImpact, heavyImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;
  const [refreshing, setRefreshing] = useState(false);

  const handleRefreshSession = async () => {
    const targetId = billId || bill?.id;
    if (!targetId) return;
    lightImpact();
    setRefreshing(true);
    try {
      const cloudBill = await BillSyncService.fetchBillFromCloud(targetId);
      if (cloudBill) {
        upsertBill(cloudBill);
      }
    } catch (err) {
      console.warn('[SessionSummaryScreen] Refresh failed:', err);
    } finally {
      setRefreshing(false);
    }
  };

  // Never treat `/bill/<id>` as a guest route — `/bill/<id>` is the host's own summary URL on web!
  const isGuestBrowser =
    Boolean(isGuest) ||
    (Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      Boolean(
        window.location?.search?.includes('bill=') ||
          window.location?.search?.includes('claim=') ||
          window.location?.search?.includes('split=') ||
          window.location?.pathname?.includes('/pay/')
      ));

  const bill = bills.find((b) => b.id === billId) || bills[0];
  const isHost = isBillHost(bill, user, isGuestBrowser);
  const currentUserParticipant = findMatchingUserParticipant(bill, user);
  const canLeaveTable = Boolean(
    !isHost &&
      currentUserParticipant &&
      !isOrganizerParticipant(bill, currentUserParticipant)
  );

  const [nudgeTarget, setNudgeTarget] = useState<Participant | null>(null);
  const [isDeleteHovered, setIsDeleteHovered] = useState(false);
  const [hoveredUtility, setHoveredUtility] = useState<'group' | 'pdf' | null>(null);
  const [hoveredAction, setHoveredAction] = useState<'share' | 'qr' | 'copy' | 'edit' | null>(null);
  const [isQrModalVisible, setIsQrModalVisible] = useState(false);
  const [isReceiptViewerOpen, setIsReceiptViewerOpen] = useState(false);
  const [summaryToast, setSummaryToast] = useState<string | null>(null);
  const [isGroupPickerOpen, setIsGroupPickerOpen] = useState(false);
  const [inlineGroupName, setInlineGroupName] = useState('');
  const summaryToastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (summaryToastTimerRef.current) {
        clearTimeout(summaryToastTimerRef.current);
      }
    };
  }, []);

  // Real-time synchronization & polling so guest payments immediately reflect on mobile app & web
  React.useEffect(() => {
    let isMounted = true;
    const targetId = billId || bill?.id;
    if (!targetId) return;

    // Only the organizer device auto-marks the organizer's share for non-manual scanned receipts
    // (and never silently overrides an invalidated `needsAdjustment` state!)
    if (isHost && bill && !bill.isManual) {
      const orgParticipant = bill.participants.find((p) => isOrganizerParticipant(bill, p));
      let didMarkOrganizerPaid = false;
      if (orgParticipant && !orgParticipant.needsAdjustment) {
        const orgDue = getBillShareBreakdown(bill.id, orgParticipant.id).totalDue;
        if (
          orgParticipant.status !== 'paid' ||
          Math.abs((orgParticipant.paidAmount || 0) - orgDue) > 0.005
        ) {
          markParticipantPaid(
            bill.id,
            orgParticipant.id,
            orgParticipant.paymentMethod || 'card',
            orgDue
          );
          didMarkOrganizerPaid = true;
        }
      }

      if (!didMarkOrganizerPaid) {
        const latestBill = useBillStore.getState().bills.find((b) => b.id === bill.id) || bill;
        BillSyncService.saveBillToCloud(latestBill);
      }
    }

    const pullFromCloud = async () => {
      if (
        Platform.OS === 'web' &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      try {
        const cloudBill = await BillSyncService.fetchBillFromCloud(targetId);
        if (cloudBill && isMounted) {
          upsertBill(cloudBill);
        }
      } catch {}
    };

    pullFromCloud();
    const interval = setInterval(pullFromCloud, 2500);

    const handleVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        isMounted
      ) {
        pullFromCloud();
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    const unsubscribe = BillSyncService.subscribeToBillUpdates((updated) => {
      if (updated?.id === targetId && isMounted) {
        upsertBill(updated);
      }
    });

    const unsubscribeSplits = BillSyncService.subscribeToBillSplits(targetId, (splitRow) => {
      if (splitRow && splitRow.bill_id === targetId && isMounted) {
        if (splitRow.status === 'paid') {
          const latestBill = useBillStore.getState().bills.find((b) => b.id === targetId);
          const matched = latestBill?.participants.find(
            (p) => p.id === splitRow.participant_id || p.splitId === splitRow.id
          );
          if (matched && matched.status !== 'paid') {
            const method = (splitRow.payment_method || 'other') as NonNullable<Participant['paymentMethod']>;
            const amount = Number(splitRow.owed_amount) || 0;
            markParticipantPaid(targetId, matched.id, method, amount);
            successNotification();
          }
        }
      }
    });

    return () => {
      isMounted = false;
      clearInterval(interval);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      unsubscribe();
      unsubscribeSplits();
    };
  }, [billId, bill?.id, isHost, upsertBill, markParticipantPaid]);

  const headerSubtitle = useMemo(() => {
    if (!bill) return undefined;
    const normRest = normalizeHeaderCompare(bill.restaurantName);
    const normTitle = normalizeHeaderCompare(bill.title);
    const isRedundant =
      !normTitle ||
      normTitle === normRest ||
      (normRest.length >= 4 && normTitle.includes(normRest));

    if (!isRedundant) {
      return bill.title;
    }

    let dateLabel = '';
    if (bill.createdAt) {
      const parsed = new Date(bill.createdAt);
      if (!Number.isNaN(parsed.getTime())) {
        try {
          dateLabel = parsed.toLocaleDateString(language || 'en', {
            month: 'short',
            day: 'numeric',
          });
        } catch {
          dateLabel = parsed.toISOString().slice(5, 10);
        }
      }
    }

    const nonCopertoItems = (bill.items || []).filter((it) => !it.isCoperto);
    const itemCount =
      nonCopertoItems.length > 0 ? nonCopertoItems.length : (bill.items || []).length;
    const countLabel =
      itemCount > 0
        ? `${itemCount} ${itemCount === 1 ? t('itemSingular', 'item') : t('itemsPlural', 'items')}`
        : `${bill.participants.length} ${
            bill.participants.length === 1
              ? t('participantSingular', 'person')
              : t('participantsPlural', 'people')
          }`;

    return dateLabel ? `${dateLabel} · ${countLabel}` : countLabel;
  }, [bill, language, t]);

  if (!bill) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title="Quota" showBack onBack={onBack} />
        <View style={styles.empty}>
          <Text style={{ color: colors.textPrimary }}>{t('noQuotasFound')}</Text>
        </View>
      </View>
    );
  }

  // Calculate live collection totals
  let rawCollectedAmount = 0;
  let paidCount = 0;
  let friendsRemainingTotal = 0;
  let friendsCollectedTotal = 0;

  bill.participants.forEach((p) => {
    const isOrg = isOrganizerParticipant(bill, p);
    const breakdown = getBillShareBreakdown(bill.id, p.id);
    const isParticipantSettled =
      !p.needsAdjustment &&
      (isParticipantEffectivelySettled(p) || isOrganizerAutoSettled(bill, p));
    const settledVal = isOrg
      ? bill.isManual
        ? isParticipantSettled && p.paidAmount !== undefined
          ? p.paidAmount
          : 0
        : isParticipantSettled
        ? breakdown.totalDue
        : 0
      : p.paidAmount || breakdown.totalDue;

    if (isParticipantSettled) {
      rawCollectedAmount += settledVal;
      paidCount++;
      if (!isOrg) {
        friendsCollectedTotal += settledVal;
      }
    } else if (!isOrg) {
      friendsRemainingTotal += breakdown.totalDue;
    }
  });

  const grandTotal = bill.taxSummary.grandTotal;
  const collectedAmount = Math.min(grandTotal, Math.round(rawCollectedAmount * 100) / 100);

  const allMoneyCovered =
    grandTotal > 0 &&
    Math.round(collectedAmount * 100) >= Math.round(grandTotal * 100);
  const isFullySettled =
    (bill.status === 'settled' || (paidCount === bill.participants.length && bill.participants.length > 0)) &&
    allMoneyCovered;
  const progressPercent =
    grandTotal > 0
      ? Math.min(100, Math.round((collectedAmount / grandTotal) * 100))
      : 0;
  const devUrl = DeepLinkService.getBrowserDevUrl(bill);
  const universalLink = DeepLinkService.getUniversalLink(bill);

  // Organizer consumed share details
  const organizer =
    bill.participants.find((p) => p.isOrganizer || p.id === 'user_me') ||
    bill.participants[0];
  const organizerBreakdown = organizer
    ? getBillShareBreakdown(bill.id, organizer.id)
    : null;
  const organizerSettledAmount = bill.isManual
    ? (isParticipantEffectivelySettled(organizer)
        ? organizer?.paidAmount || organizerBreakdown?.totalDue || 0
        : organizerBreakdown?.totalDue || 0)
    : (organizerBreakdown?.totalDue || 0);
  const isOrganizerShareSettled = Boolean(
    organizer &&
      !organizer.needsAdjustment &&
      (!bill.isManual || isParticipantEffectivelySettled(organizer))
  );

  if (isFullySettled) {
    friendsRemainingTotal = 0;
  } else {
    const unassignedRemainder = Math.max(
      0,
      grandTotal - organizerSettledAmount - friendsCollectedTotal - friendsRemainingTotal
    );
    friendsRemainingTotal = Math.round((friendsRemainingTotal + unassignedRemainder) * 100) / 100;
  }

  const handleCopyLink = async () => {
    lightImpact();
    await ShareService.shareTableLink(bill, devUrl);
  };

  const handleCopyChatSummary = async () => {
    lightImpact();
    const breakdowns: Record<string, UserShareBreakdown> = {};
    bill.participants.forEach((p) => {
      breakdowns[p.id] = getBillShareBreakdown(bill.id, p.id);
    });
    const outcome = await ShareService.copyOrShareChatSummary(
      bill,
      universalLink,
      language,
      breakdowns
    );
    if (outcome === 'copied') {
      successNotification();
      setSummaryToast(t('summaryCopiedToast', 'Summary copied for WhatsApp / Telegram!'));
      if (summaryToastTimerRef.current) {
        clearTimeout(summaryToastTimerRef.current);
      }
      summaryToastTimerRef.current = setTimeout(() => setSummaryToast(null), 2600);
    }
  };

  const statusPillLabel = isFullySettled
    ? `100% · ${t('settled', 'Settled')}`
    : `${progressPercent}% · ${t('openSplitLabel', 'Open split')}`;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={bill.restaurantName}
        subtitle={headerSubtitle}
        showBack={!isGuestBrowser || isAuthenticated}
        onBack={onBack}
        hideAccountMenu={isGuestBrowser && !isAuthenticated}
        rightAction={
          isAuthenticated ? (
            <AuthenticatedAccountMenu
              embedNotifications={!isGuestBrowser}
              onNavigateToProfile={onNavigateToProfile}
              onNavigateToIban={onNavigateToProfile}
              onNavigateToHome={onNavigateToHome || onBack}
              onNavigateToBill={(targetId) => {
                setActiveBill(targetId);
              }}
            />
          ) : undefined
        }
      />

      <ScrollView
        style={[
          styles.scrollView,
          Platform.OS === 'web' &&
            ({
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
            } as any),
        ]}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && {
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
            paddingBottom: 32,
          },
          nativeBottomInset > 0 ? { paddingBottom: 40 + nativeBottomInset } : undefined,
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefreshSession}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        nestedScrollEnabled={true}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={true}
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
          <View style={[isDesktopWeb && styles.desktopSummaryGrid]}>
            {/* LEFT COLUMN: Hero Settlement Card */}
            <View style={[isDesktopWeb && styles.desktopSummaryLeftCol]}>
              <View style={isWideWeb ? undefined : { marginHorizontal: SPACING.lg }}>
                <CurrencyConversionBanner
                  originalCurrency={bill.originalCurrency}
                  currency={bill.currency || 'EUR'}
                  exchangeRate={bill.exchangeRate}
                  convertedAt={bill.convertedAt}
                  compact
                />
              </View>
              <View
                style={[
                  styles.heroCard,
                  SHADOWS.card,
                  isWideWeb && { marginHorizontal: 0 },
                  isDesktopWeb && { marginBottom: SPACING.md },
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                {/* 1. Stacked Two-Row Hero Header (prevents label truncation & 4+ digit collision) */}
                <View style={styles.heroHeaderRow}>
                  <Text
                    style={[styles.heroLabel, { color: colors.textMuted }]}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {toLocaleUpper(t('collectedOfTotal'), language)}
                  </Text>

                  <View style={styles.heroTopRightCluster}>
                    {Boolean(bill.receiptImageUrl) && (
                      <ActionTooltip label={t('billPhotoTitle', 'Receipt Photo')}>
                        <Pressable
                          testID="summary-view-receipt-btn"
                          onPress={() => {
                            lightImpact();
                            setIsReceiptViewerOpen(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={t('billPhotoTitle', 'Receipt Photo')}
                          style={({ pressed }) => [
                            styles.trashIconBtn,
                            {
                              backgroundColor: colors.surfaceElevated,
                              borderColor: pressed ? colors.textSecondary : colors.border,
                              opacity: pressed ? 0.82 : 1,
                            },
                          ]}
                        >
                          {({ pressed }) => (
                            <FileText
                              size={15}
                              color={pressed ? colors.textPrimary : colors.textMuted}
                            />
                          )}
                        </Pressable>
                      </ActionTooltip>
                    )}

                    {isHost && (
                      <ActionTooltip label={t('deleteReceipt', 'Delete receipt')}>
                        <Pressable
                          testID="summary-delete-receipt-btn"
                          onPress={() => {
                            heavyImpact();
                            showAppAlert(
                              t('confirmDeleteTitle'),
                              t('confirmDeleteDesc'),
                              [
                                { text: t('cancel'), style: 'cancel' },
                                {
                                  text: t('confirmDelete'),
                                  onPress: () => {
                                    deleteBill(bill.id);
                                    onBack();
                                  },
                                },
                              ],
                              'warning'
                            );
                          }}
                          onHoverIn={() => setIsDeleteHovered(true)}
                          onHoverOut={() => setIsDeleteHovered(false)}
                          accessibilityRole="button"
                          accessibilityLabel={t('deleteReceipt', 'Delete receipt')}
                          style={({ pressed }) => {
                            const active = isDeleteHovered || pressed;
                            return [
                              styles.trashIconBtn,
                              {
                                backgroundColor: colors.dangerLight,
                                borderColor: colors.danger,
                                opacity: pressed ? 0.82 : active ? 0.92 : 1,
                              },
                            ];
                          }}
                        >
                          <Trash2 size={16} color={colors.danger} />
                        </Pressable>
                      </ActionTooltip>
                    )}
                  </View>
                </View>

                <View style={styles.heroAmountRow}>
                  <Text
                    testID="summary-collected-text"
                    style={[styles.heroAmount, { color: colors.textPrimary }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.68}
                  >
                    {formatCurrency(collectedAmount, bill.currency || 'EUR')}{' '}
                    <Text style={[styles.heroTotal, { color: colors.textSecondary }]}>
                      / {formatCurrency(grandTotal, bill.currency || 'EUR')}
                    </Text>
                  </Text>

                  <View
                    testID="summary-status-badge"
                    style={[
                      styles.statusBadgePill,
                      {
                        backgroundColor: isFullySettled
                          ? colors.successLight
                          : colors.warningLight,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.statusBadgeText,
                        { color: isFullySettled ? colors.success : colors.warning },
                      ]}
                    >
                      {statusPillLabel}
                    </Text>
                  </View>
                </View>

                {/* 2. Clean 2-Column Inset Share Strip */}
                {grandTotal > 0 && (bill.participants.length > 1 || !bill.isManual) && (
                  <View
                    style={[
                      styles.splitBreakdownStrip,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <View
                      style={styles.splitSubcol}
                      accessibilityLabel={`${t('myConsumedShareFull', 'My Consumed Share')}: ${formatCurrency(organizerSettledAmount, bill.currency || 'EUR')}`}
                      {...(Platform.OS === 'web' ? ({ title: t('myConsumedShareFull', 'My Consumed Share') } as any) : {})}
                    >
                      <View style={styles.inlineBadge}>
                        <ShieldCheck
                          size={13}
                          color={isOrganizerShareSettled ? colors.success : colors.textSecondary}
                          aria-hidden={true}
                        />
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          style={[styles.splitSubcolLabel, { color: colors.textSecondary }]}
                        >
                          {t('myConsumedShare', 'My Share')}
                        </Text>
                      </View>
                      <Text
                        testID="summary-organizer-share"
                        style={[
                          styles.splitSubcolValue,
                          {
                            color: isOrganizerShareSettled
                              ? colors.success
                              : colors.textPrimary,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {formatCurrency(organizerSettledAmount, bill.currency || 'EUR')}
                      </Text>
                    </View>

                    <View
                      style={[styles.splitDivider, { backgroundColor: colors.border }]}
                    />

                    <View
                      style={styles.splitSubcol}
                      accessibilityLabel={`${
                        isFullySettled || friendsRemainingTotal <= 0
                          ? t('settled')
                          : t('remainingToCollectFull', 'Remaining to Collect')
                      }: ${formatCurrency(friendsRemainingTotal, bill.currency || 'EUR')}`}
                      {...(Platform.OS === 'web'
                        ? ({
                            title:
                              isFullySettled || friendsRemainingTotal <= 0
                                ? t('settled')
                                : t('remainingToCollectFull', 'Remaining to Collect'),
                          } as any)
                        : {})}
                    >
                      <View style={styles.inlineBadge}>
                        {isFullySettled || friendsRemainingTotal <= 0 ? (
                          <CheckCircle2 size={13} color={colors.success} aria-hidden={true} />
                        ) : (
                          <Clock size={13} color={colors.warning} aria-hidden={true} />
                        )}
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          style={[styles.splitSubcolLabel, { color: colors.textSecondary }]}
                        >
                          {isFullySettled || friendsRemainingTotal <= 0
                            ? t('settled')
                            : t('remainingToCollect', 'Remaining')}
                        </Text>
                      </View>
                      <Text
                        testID="summary-remaining-text"
                        style={[
                          styles.splitSubcolValue,
                          {
                            color:
                              isFullySettled || friendsRemainingTotal <= 0
                                ? colors.success
                                : colors.warning,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {formatCurrency(friendsRemainingTotal, bill.currency || 'EUR')}
                      </Text>
                    </View>
                  </View>
                )}

                {/* 3. Theme-Synced Progress Bar */}
                <View
                  style={[
                    styles.progressTrack,
                    { backgroundColor: colors.surfaceElevated },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        backgroundColor: isFullySettled ? colors.success : colors.accent,
                        width: `${isFullySettled ? 100 : progressPercent}%`,
                      },
                    ]}
                  />
                </View>

                {/* 4. Minimalist 2-Tier Action Hierarchy */}
                {/* Tier 1: Primary Row (Share Link + QR Code) */}
                <View style={styles.primaryActionRow}>
                  <ActionTooltip
                    label={t('tooltipShareLink', 'Copy & share payment link with participants')}
                    style={styles.flexActionWrapper}
                  >
                    <Pressable
                      testID="summary-share-link-btn"
                      onPress={handleCopyLink}
                      onHoverIn={() => setHoveredAction('share')}
                      onHoverOut={() =>
                        setHoveredAction((prev) => (prev === 'share' ? null : prev))
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.primaryActionBtn,
                        {
                          backgroundColor:
                            hoveredAction === 'share' ? colors.accentHover : colors.accent,
                          borderColor:
                            hoveredAction === 'share' ? colors.accentHover : colors.accent,
                        },
                        pressed
                          ? { transform: [{ scale: 0.985 }], opacity: 0.9 }
                          : Platform.OS === 'web'
                          ? ({ cursor: 'pointer' } as any)
                          : undefined,
                      ]}
                    >
                      <Share2 size={16} color={colors.onAccent} style={styles.noShrink} />
                      <Text
                        style={[styles.primaryActionText, { color: colors.onAccent }]}
                        numberOfLines={1}
                      >
                        {t('shareLinkShort', 'Share Link')}
                      </Text>
                    </Pressable>
                  </ActionTooltip>

                  <ActionTooltip
                    label={t('tooltipQrCode', 'Show scannable QR code for table')}
                    style={styles.flexActionWrapper}
                  >
                    <Pressable
                      testID="summary-qr-btn"
                      onPress={() => {
                        lightImpact();
                        setIsQrModalVisible(true);
                      }}
                      onHoverIn={() => setHoveredAction('qr')}
                      onHoverOut={() =>
                        setHoveredAction((prev) => (prev === 'qr' ? null : prev))
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.primaryActionBtn,
                        {
                          backgroundColor:
                            hoveredAction === 'qr'
                              ? colors.surfaceMuted
                              : colors.surfaceElevated,
                          borderColor: colors.border,
                        },
                        pressed
                          ? { transform: [{ scale: 0.985 }], opacity: 0.88 }
                          : Platform.OS === 'web'
                          ? ({ cursor: 'pointer' } as any)
                          : undefined,
                      ]}
                    >
                      <QrCode size={16} color={colors.textPrimary} style={styles.noShrink} />
                      <Text
                        style={[styles.primaryActionText, { color: colors.textPrimary }]}
                        numberOfLines={1}
                      >
                        {t('qrCodeShort', 'QR Code')}
                      </Text>
                    </Pressable>
                  </ActionTooltip>
                </View>

                {/* Tier 2: Secondary Row (Copy Summary + Edit Items) */}
                <View style={styles.secondaryActionRow}>
                  <ActionTooltip
                    label={t('tooltipCopySummary', 'Copy WhatsApp / Telegram breakdown')}
                    style={styles.flexActionWrapper}
                  >
                    <Pressable
                      testID="summary-copy-chat-btn"
                      onPress={handleCopyChatSummary}
                      onHoverIn={() => setHoveredAction('copy')}
                      onHoverOut={() =>
                        setHoveredAction((prev) => (prev === 'copy' ? null : prev))
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.secondaryActionBtn,
                        {
                          backgroundColor:
                            hoveredAction === 'copy'
                              ? colors.surfaceElevated
                              : 'transparent',
                          borderColor: colors.border,
                        },
                        pressed
                          ? { transform: [{ scale: 0.985 }], opacity: 0.85 }
                          : Platform.OS === 'web'
                          ? ({ cursor: 'pointer' } as any)
                          : undefined,
                      ]}
                    >
                      <Copy size={14} color={colors.textSecondary} style={styles.noShrink} />
                      <Text
                        style={[styles.secondaryActionText, { color: colors.textPrimary }]}
                        numberOfLines={1}
                      >
                        {t('copySummaryShort', 'Copy Summary')}
                      </Text>
                    </Pressable>
                  </ActionTooltip>

                  {isHost && (
                    <ActionTooltip
                      label={t('tooltipEditItems', 'Adjust who ordered each item')}
                      style={styles.flexActionWrapper}
                    >
                      <Pressable
                        testID="summary-modify-btn"
                        onPress={() => onItemizeAgain(bill.id)}
                        onHoverIn={() => setHoveredAction('edit')}
                        onHoverOut={() =>
                          setHoveredAction((prev) => (prev === 'edit' ? null : prev))
                        }
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.secondaryActionBtn,
                          {
                            backgroundColor:
                              hoveredAction === 'edit'
                                ? colors.surfaceElevated
                                : 'transparent',
                            borderColor: colors.border,
                          },
                          pressed
                            ? { transform: [{ scale: 0.985 }], opacity: 0.85 }
                            : Platform.OS === 'web'
                            ? ({ cursor: 'pointer' } as any)
                            : undefined,
                        ]}
                      >
                        <Pencil size={14} color={colors.textSecondary} style={styles.noShrink} />
                        <Text
                          style={[styles.secondaryActionText, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {t('editItemsShort', 'Edit Items')}
                        </Text>
                      </Pressable>
                    </ActionTooltip>
                  )}

                  {!isHost && !bill.isManual && currentUserParticipant && !isParticipantEffectivelySettled(currentUserParticipant) && (
                    <ActionTooltip
                      label={t('editMyItemsBtn')}
                      style={styles.flexActionWrapper}
                    >
                      <Pressable
                        testID="summary-edit-my-items-btn"
                        onPress={() => onItemizeAgain(bill.id)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.secondaryActionBtn,
                          {
                            backgroundColor: 'transparent',
                            borderColor: colors.border,
                          },
                          pressed && { opacity: 0.85 },
                        ]}
                      >
                        <Pencil size={14} color={colors.textSecondary} style={styles.noShrink} />
                        <Text
                          style={[styles.secondaryActionText, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {t('editMyItemsBtn')}
                        </Text>
                      </Pressable>
                    </ActionTooltip>
                  )}
                </View>

                {summaryToast && (
                  <View
                    style={[
                      styles.summaryToastBanner,
                      {
                        backgroundColor: colors.successLight,
                        borderColor: colors.success,
                      },
                    ]}
                  >
                    <CheckCircle2 size={14} color={colors.success} />
                    <Text style={[styles.summaryToastText, { color: colors.success }]}>
                      {summaryToast}
                    </Text>
                  </View>
                )}

                {/* Tier 3: Minimalist Card Footer Utility Strip */}
                <View
                  style={[
                    styles.cardFooterUtilityStrip,
                    { borderTopColor: colors.border },
                  ]}
                >
                  {isHost ? (
                    <Pressable
                      testID="summary-add-to-group-btn"
                      onPress={() => {
                        lightImpact();
                        setIsGroupPickerOpen(true);
                      }}
                      onHoverIn={() => setHoveredUtility('group')}
                      onHoverOut={() =>
                        setHoveredUtility((prev) => (prev === 'group' ? null : prev))
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.ghostUtilityLink,
                        bill.groupId && [
                          styles.assignedGroupChip,
                          {
                            backgroundColor: colors.surfaceElevated,
                            borderColor: colors.border,
                          },
                        ],
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      <FolderPlus
                        size={13}
                        color={
                          bill.groupId || hoveredUtility === 'group'
                            ? colors.textPrimary
                            : colors.textSecondary
                        }
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.ghostUtilityText,
                          {
                            color:
                              bill.groupId || hoveredUtility === 'group'
                                ? colors.textPrimary
                                : colors.textSecondary,
                          },
                        ]}
                      >
                        {bill.groupName
                          ? bill.groupName
                          : `+ ${t('addToGroupChip', 'Add to Group').replace(/^\+\s*/, '')}`}
                      </Text>
                    </Pressable>
                  ) : canLeaveTable && currentUserParticipant ? (
                    <Pressable
                      testID="summary-leave-table-btn"
                      onPress={() => {
                        lightImpact();
                        const isSettledOrPending =
                          isParticipantEffectivelySettled(currentUserParticipant) ||
                          currentUserParticipant.status === 'pending_confirmation';
                        const settledAmt =
                          currentUserParticipant.paidAmount && currentUserParticipant.paidAmount > 0
                            ? currentUserParticipant.paidAmount
                            : getBillShareBreakdown(bill.id, currentUserParticipant.id).totalDue;
                        showAppAlert(
                          t('leaveTableConfirmTitle'),
                          isSettledOrPending
                            ? t('leaveTableSettledWarning', { amount: settledAmt.toFixed(2) })
                            : t('leaveTableConfirmDesc'),
                          [
                            { text: t('cancel'), style: 'cancel' },
                            {
                              text: t('leaveTableBtn'),
                              style: 'destructive',
                              onPress: () => {
                                void (async () => {
                                  await leaveTable(bill.id, currentUserParticipant.id);
                                  successNotification();
                                  onBack();
                                })();
                              },
                            },
                          ],
                          'warning'
                        );
                      }}
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.ghostUtilityLink,
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      <LogOut size={13} color={colors.danger} />
                      <Text
                        numberOfLines={1}
                        style={[styles.ghostUtilityText, { color: colors.danger }]}
                      >
                        {t('leaveTableBtn')}
                      </Text>
                    </Pressable>
                  ) : (
                    <View />
                  )}

                  <View style={styles.footerExportCluster}>
                    <Pressable
                      testID="summary-export-pdf-btn"
                      onPress={() => {
                        lightImpact();
                        void exportBillToPrintablePdf(bill, { language, t });
                      }}
                      onHoverIn={() => setHoveredUtility('pdf')}
                      onHoverOut={() =>
                        setHoveredUtility((prev) => (prev === 'pdf' ? null : prev))
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.ghostUtilityLink,
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      <Printer
                        size={13}
                        color={
                          hoveredUtility === 'pdf'
                            ? colors.textPrimary
                            : colors.textSecondary
                        }
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.ghostUtilityText,
                          {
                            color:
                              hoveredUtility === 'pdf'
                                ? colors.textPrimary
                                : colors.textSecondary,
                          },
                        ]}
                      >
                        {t('printPdfBtn', 'Print PDF')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>

              {isHost &&
                organizer &&
                (!isParticipantEffectivelySettled(organizer) ||
                  Math.abs((organizer.paidAmount || 0) - organizerSettledAmount) > 0.005) && (
                  <TouchableOpacity
                    testID="summary-confirm-organizer-settlement-btn"
                    activeOpacity={0.85}
                    onPress={() => {
                      lightImpact();
                      const latestBreakdown = getBillShareBreakdown(bill.id, organizer.id);
                      const settleAmount =
                        latestBreakdown.totalDue > 0
                          ? latestBreakdown.totalDue
                          : organizerSettledAmount;
                      markParticipantPaid(
                        bill.id,
                        organizer.id,
                        organizer.paymentMethod || 'card',
                        settleAmount
                      );
                      successNotification();
                    }}
                    style={[
                      styles.confirmOrganizerShareBtn,
                      isWideWeb && { marginHorizontal: 0 },
                      {
                        backgroundColor: colors.successLight,
                        borderColor: colors.success,
                      },
                    ]}
                  >
                    <ShieldCheck size={17} color={colors.success} />
                    <Text
                      numberOfLines={1}
                      style={[styles.confirmShareBtnText, { color: colors.success }]}
                    >
                      {t('confirmMySharePaidCta')} ({formatCurrency(organizerSettledAmount, bill.currency || 'EUR')})
                    </Text>
                  </TouchableOpacity>
                )}
            </View>

            {/* RIGHT COLUMN: Pending Verification Queue + Real-Time Settlement Status */}
            <View style={[isDesktopWeb && styles.desktopSummaryRightCol]}>
              {isHost &&
                bill.participants
                  .filter(
                    (p) =>
                      !isOrganizerParticipant(bill, p) &&
                      p.status === 'pending_confirmation'
                  )
                  .map((p) => {
                    const pAmount =
                      p.paidAmount && p.paidAmount > 0
                        ? p.paidAmount
                        : getBillShareBreakdown(bill.id, p.id).totalDue;
                    const methodLabel = toLocaleUpper(
                      (p.paymentMethodUsed || p.paymentMethod || 'p2p').toString(),
                      language
                    );
                    return (
                      <View
                        key={`verify_${p.id}`}
                        testID={`summary-verify-card-${p.id}`}
                        style={[
                          styles.verifyCard,
                          isWideWeb && { marginHorizontal: 0 },
                          isDesktopWeb && { marginTop: 0 },
                          {
                            backgroundColor: colors.warningLight,
                            borderColor: colors.warning,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={styles.verifyBadgeRow}>
                            <Clock size={13} color={colors.warning} />
                            <Text style={[styles.verifyBadgeText, { color: colors.warning }]}>
                              {t('pendingVerificationStatus', 'Marked Paid — Verify')}
                            </Text>
                          </View>
                          <Text
                            style={[styles.verifyParticipantName, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {p.name} · {formatCurrency(pAmount, bill.currency || 'EUR')} ({methodLabel})
                          </Text>
                        </View>
                        <TouchableOpacity
                          testID={`summary-confirm-paid-${p.id}`}
                          activeOpacity={0.85}
                          onPress={() => {
                            lightImpact();
                            confirmParticipantPaid(bill.id, p.id, pAmount);
                            successNotification();
                          }}
                          style={[
                            styles.verifyConfirmBtn,
                            { backgroundColor: colors.success },
                          ]}
                        >
                          <CheckCircle2 size={14} color="#FFFFFF" />
                          <Text style={styles.verifyConfirmBtnText}>
                            {t('confirmPaidBtn', 'Confirm')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}

              <LiveStatusDeck
                bill={bill}
                noHorizontalMargin={isWideWeb}
                isDesktopCard={isDesktopWeb}
                canRemoveParticipant={
                  isHost ? (p) => !isOrganizerParticipant(bill, p) : undefined
                }
                onRemoveParticipant={
                  isHost
                    ? (participant) => {
                        const isSettledOrPending =
                          isParticipantEffectivelySettled(participant) ||
                          participant.status === 'pending_confirmation';
                        const settledAmt =
                          participant.paidAmount && participant.paidAmount > 0
                            ? participant.paidAmount
                            : getBillShareBreakdown(bill.id, participant.id).totalDue;
                        showAppAlert(
                          t('removeParticipantConfirmTitle', { name: participant.name }),
                          isSettledOrPending
                            ? t('removeParticipantSettledWarning', {
                                name: participant.name,
                                amount: settledAmt.toFixed(2),
                              })
                            : t('removeParticipantConfirmDesc', { name: participant.name }),
                          [
                            { text: t('cancel'), style: 'cancel' },
                            {
                              text: t('confirmDelete'),
                              style: 'destructive',
                              onPress: () => {
                                removeParticipant(bill.id, participant.id);
                                successNotification();
                              },
                            },
                          ],
                          'warning'
                        );
                      }
                    : undefined
                }
                onNudgeParticipant={(participant) => setNudgeTarget(participant)}
              />
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Social Nudge Drawer (WhatsApp / Telegram / SMS) */}
      <NudgeDrawer
        visible={!!nudgeTarget}
        participant={nudgeTarget}
        amountDue={
          nudgeTarget ? getBillShareBreakdown(bill.id, nudgeTarget.id).totalDue : 0
        }
        restaurantName={bill.restaurantName}
        billId={bill.id}
        onClose={() => setNudgeTarget(null)}
      />

      {/* Screen-Centered Max-Brightness QR Code Share Modal */}
      <QrShareModal
        visible={isQrModalVisible}
        onClose={() => setIsQrModalVisible(false)}
        value={universalLink}
        bill={bill}
        title={bill.title || bill.restaurantName}
        subtitle={t('qrModalDefaultSubtitle')}
        amount={grandTotal}
      />

      {/* Uploaded Receipt Photo Viewer Modal */}
      <ReceiptPhotoViewerModal
        visible={isReceiptViewerOpen}
        onClose={() => setIsReceiptViewerOpen(false)}
        imageUrl={bill.receiptImageUrl}
        aspectRatio={bill.receiptImageAspectRatio}
        title={t('billPhotoTitle', 'Receipt Photo')}
      />

      {/* Lightweight Assign to Group Modal */}
      <Modal
        visible={isGroupPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsGroupPickerOpen(false)}
      >
        <View style={styles.groupModalBackdrop}>
          <View
            style={[
              styles.groupModalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.groupModalHeader}>
              <Text style={[styles.groupModalTitle, { color: colors.textPrimary }]}>
                {t('selectGroupTitle', 'Assign to Group')}
              </Text>
              <TouchableOpacity
                onPress={() => setIsGroupPickerOpen(false)}
                style={[
                  styles.groupModalCloseBtn,
                  { backgroundColor: colors.surfaceElevated },
                ]}
              >
                <X size={16} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            {(groups || []).map((grp) => {
              const isSelected = bill.groupId === grp.id;
              return (
                <TouchableOpacity
                  key={grp.id}
                  activeOpacity={0.85}
                  onPress={() => {
                    lightImpact();
                    assignBillToGroup(bill.id, grp.id);
                    setIsGroupPickerOpen(false);
                  }}
                  style={[
                    styles.groupOptionRow,
                    {
                      backgroundColor: isSelected
                        ? colors.successLight
                        : colors.surfaceElevated,
                      borderColor: isSelected ? colors.success : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.groupOptionText,
                      { color: isSelected ? colors.success : colors.textPrimary },
                    ]}
                  >
                    {grp.emoji ? `${grp.emoji} ${grp.name}` : grp.name}
                  </Text>
                  {isSelected && <CheckCircle2 size={16} color={colors.success} />}
                </TouchableOpacity>
              );
            })}

            {bill.groupId && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => {
                  lightImpact();
                  assignBillToGroup(bill.id, undefined);
                  setIsGroupPickerOpen(false);
                }}
                style={[
                  styles.groupOptionRow,
                  { backgroundColor: colors.dangerLight, borderColor: colors.danger },
                ]}
              >
                <Text style={[styles.groupOptionText, { color: colors.danger }]}>
                  {t('removeFromGroupBtn', 'Remove from Group')}
                </Text>
              </TouchableOpacity>
            )}

            <View style={styles.inlineCreateGroupRow}>
              <TextInput
                value={inlineGroupName}
                onChangeText={setInlineGroupName}
                placeholder={t('groupNamePlaceholder', 'e.g. Rome Trip, Housemates')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.inlineGroupInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!inlineGroupName.trim()}
                onPress={() => {
                  if (!inlineGroupName.trim()) return;
                  lightImpact();
                  const newId = createGroup(inlineGroupName.trim());
                  assignBillToGroup(bill.id, newId);
                  setInlineGroupName('');
                  setIsGroupPickerOpen(false);
                }}
                style={[
                  styles.inlineCreateBtn,
                  {
                    backgroundColor: colors.accent,
                    opacity: inlineGroupName.trim() ? 1 : 0.5,
                  },
                ]}
              >
                <Text style={styles.inlineCreateBtnText}>{t('save', 'Save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    height: Platform.OS === 'web' ? '100%' : undefined,
    maxHeight: Platform.OS === 'web' ? '100%' : undefined,
    overflow: 'hidden',
  },
  scrollView: {
    flex: 1,
    minHeight: 0,
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxxl,
    ...(Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as any) : {}),
  },
  desktopSummaryGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.xl,
  },
  desktopSummaryLeftCol: {
    flex: 1,
    minWidth: 0,
  },
  desktopSummaryRightCol: {
    flex: 1,
    minWidth: 0,
  },
  heroCard: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: 0,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  heroAmountRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: SPACING.md,
  },
  heroLabel: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  heroAmount: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'web'
      ? ({
          whiteSpace: 'nowrap',
          fontSize: 'clamp(16px, 4.9vw, 26px)',
        } as any)
      : {}),
  },
  heroTotal: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  heroTopRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  statusBadgePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    flexShrink: 0,
    alignSelf: 'center',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums'],
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  trashIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  splitBreakdownStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  splitSubcol: {
    flex: 1,
    minWidth: 0,
  },
  inlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
    minWidth: 0,
  },
  splitSubcolLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  splitSubcolValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  splitDivider: {
    width: 1,
    alignSelf: 'stretch',
    marginHorizontal: 10,
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  flexActionWrapper: {
    flex: 1,
    minWidth: 0,
  },
  noShrink: {
    flexShrink: 0,
  },
  primaryActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  primaryActionBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    gap: 7,
  },
  primaryActionText: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  secondaryActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  secondaryActionBtn: {
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    gap: 7,
  },
  secondaryActionText: {
    fontSize: 13,
    fontWeight: '500',
    letterSpacing: -0.1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  summaryToastBanner: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryToastText: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  cardFooterUtilityStrip: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  footerExportCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  ghostUtilityLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  assignedGroupChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  ghostUtilityText: {
    fontSize: 12.5,
    fontWeight: '500',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  confirmOrganizerShareBtn: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    paddingVertical: 12,
    paddingHorizontal: SPACING.lg,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  confirmShareBtnText: {
    fontWeight: '700',
    fontSize: 13.5,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  verifyCard: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  verifyBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 2,
  },
  verifyBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  verifyParticipantName: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  verifyConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.full,
  },
  verifyConfirmBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  groupModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  groupModalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    gap: 10,
  },
  groupModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  groupModalTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  groupModalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  groupOptionText: {
    fontSize: 14,
    fontWeight: '700',
  },
  inlineCreateGroupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  inlineGroupInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  inlineCreateBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  inlineCreateBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
