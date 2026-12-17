import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Modal,
  TextInput,
  Platform,
} from 'react-native';
import {
  CheckCircle2,
  QrCode,
  Share2,
  Trash2,
  ShieldCheck,
  Clock,
  Pencil,
  Copy,
  Download,
  Printer,
  FolderPlus,
  X,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { Header } from '../components/common/Header';
import { NotificationBell } from '../components/common/NotificationBell';
import { QrShareModal } from '../components/common/QrShareModal';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { LiveStatusDeck } from '../components/summary/LiveStatusDeck';
import { NudgeDrawer } from '../components/summary/NudgeDrawer';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { BillSyncService } from '../services/sync/BillSyncService';
import { ShareService } from '../services/share/ShareService';
import { exportBillToCsv, exportBillToPrintablePdf } from '../utils/exportBillSummary';
import { Participant, UserShareBreakdown } from '../types/bill';
import { showAppAlert } from '../store/useAlertStore';
import { RADIUS, SHADOWS, SPACING } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface SessionSummaryScreenProps {
  billId: string;
  isGuest?: boolean;
  onBack: () => void;
  onItemizeAgain: (billId: string) => void;
}

export const SessionSummaryScreen: React.FC<SessionSummaryScreenProps> = ({
  billId,
  isGuest = false,
  onBack,
  onItemizeAgain,
}) => {
  const { colors } = useThemeStore();
  const { t, language } = useLanguageStore();
  const {
    bills,
    groups,
    getBillShareBreakdown,
    deleteBill,
    upsertBill,
    markParticipantPaid,
    confirmParticipantPaid,
    assignBillToGroup,
    createGroup,
    setActiveBill,
  } = useBillStore();
  const { lightImpact, heavyImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const isGuestBrowser =
    Boolean(isGuest) ||
    (Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      Boolean(
        window.location?.search?.includes('bill=') ||
          window.location?.search?.includes('claim=') ||
          window.location?.search?.includes('split=') ||
          window.location?.pathname?.includes('/pay/') ||
          window.location?.pathname?.includes('/bill/')
      ));

  const bill = bills.find((b) => b.id === billId) || bills[0];

  const [nudgeTarget, setNudgeTarget] = useState<Participant | null>(null);
  const [isDeleteHovered, setIsDeleteHovered] = useState(false);
  const [isQrModalVisible, setIsQrModalVisible] = useState(false);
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
    if (!isGuestBrowser && bill && !bill.isManual) {
      const orgParticipant = bill.participants.find(
        (p) => p.isOrganizer || p.id === 'user_me' || p.id === bill.organizerId
      );
      let didMarkOrganizerPaid = false;
      if (orgParticipant) {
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
  }, [billId, bill?.id, isGuestBrowser, upsertBill, markParticipantPaid]);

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
  let pendingAmount = 0;
  let paidCount = 0;
  let friendsRemainingTotal = 0;
  let friendsCollectedTotal = 0;

  bill.participants.forEach((p) => {
    const isOrg =
      Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
    const breakdown = getBillShareBreakdown(bill.id, p.id);
    const isParticipantSettled = bill.isManual
      ? p.status === 'paid'
      : isOrg || p.status === 'paid';
    const settledVal = isOrg
      ? bill.isManual
        ? p.status === 'paid' && p.paidAmount !== undefined
          ? p.paidAmount
          : 0
        : breakdown.totalDue
      : p.paidAmount || breakdown.totalDue;

    if (isParticipantSettled) {
      rawCollectedAmount += settledVal;
      paidCount++;
      if (!isOrg) {
        friendsCollectedTotal += settledVal;
      }
    } else {
      pendingAmount += breakdown.totalDue;
      if (!isOrg) {
        friendsRemainingTotal += breakdown.totalDue;
      }
    }
  });

  const grandTotal = bill.taxSummary.grandTotal;
  // Guard against any collection overflow display anomalies
  const collectedAmount = Math.min(grandTotal, Math.round(rawCollectedAmount * 100) / 100);

  // Don't change status to settled unless ALL the money has been covered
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
    ? (organizer?.status === 'paid'
        ? organizer.paidAmount || organizerBreakdown?.totalDue || 0
        : organizerBreakdown?.totalDue || 0)
    : (organizerBreakdown?.totalDue || 0);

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

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={bill.restaurantName}
        subtitle={bill.title}
        showBack={!isGuestBrowser}
        onBack={onBack}
        rightAction={
          !isGuestBrowser ? (
            <NotificationBell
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
            paddingBottom: 24,
          },
        ]}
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
            <View style={[isDesktopWeb && styles.desktopSummaryLeftCol]}>
              {/* Settlement Overview Card */}
              <View
                style={[
                  styles.heroCard,
                  SHADOWS.card,
                  isWideWeb && { marginHorizontal: 0 },
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
          <View style={styles.heroTop}>
            <View style={{ flex: 1, minWidth: 0, paddingRight: SPACING.sm }}>
              <Text style={[styles.heroLabel, { color: colors.textSecondary }]}>
                {t('collectedOfTotal')}
              </Text>
              <Text testID="summary-collected-text" style={[styles.heroAmount, { color: colors.accent }]} numberOfLines={1}>
                €{collectedAmount.toFixed(2)}{' '}
                <Text style={[styles.heroTotal, { color: colors.textTertiary }]}>
                  / €{grandTotal.toFixed(2)}
                </Text>
              </Text>
            </View>

            <View style={styles.heroTopRightCol}>
              <View
                testID="summary-status-badge"
                style={[
                  styles.statusBadgeLarge,
                  {
                    backgroundColor: isFullySettled
                      ? colors.accentLight
                      : colors.amberLight,
                    flexShrink: 0,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.statusBadgeText,
                    { color: isFullySettled ? colors.accent : colors.amber },
                  ]}
                >
                  {isFullySettled
                    ? t('statusFullySettled')
                    : bill.participants.length > 1
                    ? t('statusPaidRatio', {
                        paid: paidCount,
                        total: bill.participants.length,
                      })
                    : `${progressPercent}% • ${t('statusInCourse')}`}
                </Text>
              </View>

              <ActionTooltip
              label={t('tooltipCopySummary', 'Copy WhatsApp / Telegram breakdown')}
              style={!isWideWeb ? { flex: 1, minWidth: 0 } : undefined}
            >
              <Pressable
                testID="summary-copy-chat-btn"
                onPress={handleCopyChatSummary}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.smallActionBtn,
                  isWideWeb && styles.smallActionBtnDesktop,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                  pressed
                    ? { transform: [{ scale: 0.97 }], opacity: 0.85 }
                    : undefined,
                ]}
              >
                <Copy size={14} color={colors.textPrimary} style={{ flexShrink: 0 }} />
                <Text
                  style={[styles.smallActionText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.9}
                >
                  {t('copySummaryShort', 'Copy Summary')}
                </Text>
              </Pressable>
            </ActionTooltip>

            {!isGuestBrowser && (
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
                        styles.compactDeleteIconBtn,
                        {
                          backgroundColor: active ? colors.crimsonLight : colors.surfaceElevated,
                          borderColor: active ? colors.crimson : colors.borderSubtle,
                        },
                      ];
                    }}
                  >
                    {({ pressed }) => (
                      <Trash2
                        size={15}
                        color={isDeleteHovered || pressed ? colors.crimson : colors.textSecondary}
                      />
                    )}
                  </Pressable>
                </ActionTooltip>
              )}
            </View>
          </View>

          {/* Organizer Settled vs Remaining for Friends Breakdown */}
          {grandTotal > 0 && (bill.participants.length > 1 || !bill.isManual) && (
            <View
              style={[
                styles.splitBreakdownPill,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
              ]}
            >
              <View style={styles.splitSubcol}>
                <View style={styles.inlineBadge}>
                  <ShieldCheck size={12} color={colors.accent} />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[styles.splitSubcolLabel, { color: colors.textSecondary }]}
                  >
                    {t('myConsumedShare')}
                  </Text>
                </View>
                <Text testID="summary-organizer-share" style={[styles.splitSubcolValue, { color: colors.accent }]} numberOfLines={1}>
                  €{organizerSettledAmount.toFixed(2)}
                </Text>
              </View>
              <View
                style={[
                  styles.splitDivider,
                  { backgroundColor: colors.borderSubtle },
                ]}
              />
              <View style={styles.splitSubcol}>
                <View style={styles.inlineBadge}>
                  {isFullySettled || friendsRemainingTotal <= 0 ? (
                    <CheckCircle2 size={12} color={colors.accent} />
                  ) : (
                    <Clock size={12} color={colors.amber} />
                  )}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={[styles.splitSubcolLabel, { color: colors.textSecondary }]}
                  >
                    {isFullySettled || friendsRemainingTotal <= 0 ? t('settled') : t('remainingToCollect')}
                  </Text>
                </View>
                <Text
                  testID="summary-remaining-text"
                  style={[
                    styles.splitSubcolValue,
                    { color: isFullySettled || friendsRemainingTotal <= 0 ? colors.accent : colors.amber },
                  ]}
                  numberOfLines={1}
                >
                  €{friendsRemainingTotal.toFixed(2)}
                </Text>
              </View>
            </View>
          )}

          {/* Progress Bar */}
          <View
            style={[
              styles.progressTrack,
              { backgroundColor: colors.surfaceMuted },
            ]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: isFullySettled ? colors.accent : colors.blue,
                  width: `${isFullySettled ? 100 : progressPercent}%`,
                },
              ]}
            />
          </View>

          {/* Action Row: Share Link, QR Code & Edit Items */}
          <View style={[styles.actionRow, isWideWeb && styles.actionRowDesktop]}>
            <ActionTooltip
              label={t('tooltipShareLink', 'Copy & share payment link with participants')}
              style={!isWideWeb ? { flex: 1, minWidth: 0 } : undefined}
            >
              <Pressable
                testID="summary-share-link-btn"
                onPress={handleCopyLink}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.smallActionBtn,
                  isWideWeb && styles.smallActionBtnDesktop,
                  {
                    backgroundColor: colors.accent,
                    borderColor: colors.accent,
                  },
                  pressed
                    ? { transform: [{ scale: 0.97 }], opacity: 0.88 }
                    : Platform.OS === 'web'
                    ? ({ cursor: 'pointer' } as any)
                    : undefined,
                ]}
              >
                <Share2 size={15} color={colors.onAccent} style={{ flexShrink: 0 }} />
                <Text
                  style={[styles.smallActionText, { color: colors.onAccent }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.9}
                >
                  {t('shareLinkShort', 'Share Link')}
                </Text>
              </Pressable>
            </ActionTooltip>

            <ActionTooltip
              label={t('tooltipQrCode', 'Show scannable QR code for table')}
              style={!isWideWeb ? { flex: 1, minWidth: 0 } : undefined}
            >
              <Pressable
                testID="summary-qr-btn"
                onPress={() => {
                  lightImpact();
                  setIsQrModalVisible(true);
                }}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.smallActionBtn,
                  isWideWeb && styles.smallActionBtnDesktop,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                  pressed
                    ? { transform: [{ scale: 0.97 }], opacity: 0.85 }
                    : undefined,
                ]}
              >
                <QrCode size={15} color={colors.textPrimary} style={{ flexShrink: 0 }} />
                <Text
                  style={[styles.smallActionText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.9}
                >
                  {t('qrCodeShort', 'QR Code')}
                </Text>
              </Pressable>
            </ActionTooltip>

            <ActionTooltip
              label={t('tooltipCopySummary', 'Copy WhatsApp / Telegram breakdown')}
              style={!isWideWeb ? { flex: 1, minWidth: 0 } : undefined}
            >
              <Pressable
                testID="summary-copy-chat-btn"
                onPress={handleCopyChatSummary}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.smallActionBtn,
                  isWideWeb && styles.smallActionBtnDesktop,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                  pressed
                    ? { transform: [{ scale: 0.97 }], opacity: 0.85 }
                    : undefined,
                ]}
              >
                <Copy size={14} color={colors.textPrimary} style={{ flexShrink: 0 }} />
                <Text
                  style={[styles.smallActionText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.9}
                >
                  {t('copySummaryShort', 'Copy Summary')}
                </Text>
              </Pressable>
            </ActionTooltip>

            {!isGuestBrowser && (
              <ActionTooltip
                label={t('tooltipEditItems', 'Adjust who ordered each item')}
                style={!isWideWeb ? { flex: 1, minWidth: 0 } : undefined}
              >
                <TouchableOpacity
                  testID="summary-modify-btn"
                  onPress={() => onItemizeAgain(bill.id)}
                  style={[
                    styles.smallActionBtn,
                    isWideWeb && styles.smallActionBtnDesktop,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Pencil size={14} color={colors.textPrimary} style={{ flexShrink: 0 }} />
                  <Text
                    style={[styles.smallActionText, { color: colors.textPrimary }]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.9}
                  >
                    {t('editItemsShort', 'Edit Items')}
                  </Text>
                </TouchableOpacity>
              </ActionTooltip>
            )}
          </View>

          {summaryToast && (
            <View
              style={[
                styles.summaryToastBanner,
                { backgroundColor: colors.accentLight, borderColor: colors.accent },
              ]}
            >
              <CheckCircle2 size={14} color={colors.accent} />
              <Text style={[styles.summaryToastText, { color: colors.accent }]}>
                {summaryToast}
              </Text>
            </View>
          )}

          {/* Compact Export Row: CSV & Printable PDF */}
          <View style={styles.exportRow}>
            <TouchableOpacity
              testID="summary-export-csv-btn"
              activeOpacity={0.8}
              onPress={() => {
                lightImpact();
                void exportBillToCsv(bill);
              }}
              style={[
                styles.exportChipBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
              ]}
            >
              <Download size={13} color={colors.textSecondary} />
              <Text style={[styles.exportChipText, { color: colors.textSecondary }]}>
                {t('exportCsvBtn', 'Export CSV')}
              </Text>
            </TouchableOpacity>

            {Platform.OS === 'web' && (
              <TouchableOpacity
                testID="summary-export-pdf-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  exportBillToPrintablePdf(bill);
                }}
                style={[
                  styles.exportChipBtn,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                ]}
              >
                <Printer size={13} color={colors.textSecondary} />
                <Text style={[styles.exportChipText, { color: colors.textSecondary }]}>
                  {t('printPdfBtn', 'Print PDF')}
                </Text>
              </TouchableOpacity>
            )}

            {!isGuestBrowser && (
              <TouchableOpacity
                testID="summary-add-to-group-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsGroupPickerOpen(true);
                }}
                style={[
                  styles.exportChipBtn,
                  {
                    backgroundColor: bill.groupId ? colors.accentLight : colors.surfaceElevated,
                    borderColor: bill.groupId ? colors.accent : colors.borderSubtle,
                  },
                ]}
              >
                <FolderPlus size={13} color={bill.groupId ? colors.accent : colors.textSecondary} />
                <Text
                  style={[
                    styles.exportChipText,
                    { color: bill.groupId ? colors.accent : colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {bill.groupName || t('addToGroupChip', 'Add to Group')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {!isGuestBrowser &&
          organizer &&
          (organizer.status !== 'paid' ||
            Math.abs((organizer.paidAmount || 0) - organizerSettledAmount) > 0.005) && (
            <TouchableOpacity
              testID="summary-confirm-organizer-settlement-btn"
              activeOpacity={0.85}
              onPress={() => {
                lightImpact();
                const latestBreakdown = getBillShareBreakdown(bill.id, organizer.id);
                const settleAmount =
                  latestBreakdown.totalDue > 0 ? latestBreakdown.totalDue : organizerSettledAmount;
                markParticipantPaid(
                  bill.id,
                  organizer.id,
                  organizer.paymentMethod || 'card',
                  settleAmount
                );
                successNotification();
              }}
              style={[
                styles.payoutSection,
                isWideWeb && {
                  marginHorizontal: 0,
                  alignSelf: 'flex-start',
                  paddingHorizontal: SPACING.xl,
                },
                {
                  backgroundColor: colors.accentLight,
                  borderColor: colors.accent,
                  paddingVertical: SPACING.md,
                  marginBottom: SPACING.md,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                },
              ]}
            >
              <ShieldCheck size={18} color={colors.accent} />
              <Text numberOfLines={1} style={[styles.confirmShareBtnText, { color: colors.accent }]}>
                {t('confirmMySharePaidCta')} (€{organizerSettledAmount.toFixed(2)})
              </Text>
            </TouchableOpacity>
          )}
            </View>

            <View style={[isDesktopWeb && styles.desktopSummaryRightCol]}>
              {/* Organizer Verification Queue for P2P Pending Confirmations */}
              {!isGuestBrowser &&
                bill.participants
                  .filter(
                    (p) =>
                      !p.isOrganizer &&
                      p.id !== 'user_me' &&
                      p.id !== bill.organizerId &&
                      p.status === 'pending_confirmation'
                  )
                  .map((p) => {
                    const pAmount =
                      p.paidAmount && p.paidAmount > 0
                        ? p.paidAmount
                        : getBillShareBreakdown(bill.id, p.id).totalDue;
                    const methodLabel = (p.paymentMethodUsed || p.paymentMethod || 'p2p')
                      .toString()
                      .toUpperCase();
                    return (
                      <View
                        key={`verify_${p.id}`}
                        testID={`summary-verify-card-${p.id}`}
                        style={[
                          styles.verifyCard,
                          isWideWeb && { marginHorizontal: 0 },
                          {
                            backgroundColor: colors.amberLight,
                            borderColor: colors.amber,
                          },
                        ]}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={styles.verifyBadgeRow}>
                            <Clock size={13} color={colors.amber} />
                            <Text style={[styles.verifyBadgeText, { color: colors.amber }]}>
                              {t('pendingVerificationStatus', 'Marked Paid — Verify')}
                            </Text>
                          </View>
                          <Text
                            style={[styles.verifyParticipantName, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {p.name} • €{pAmount.toFixed(2)} ({methodLabel})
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
                          style={[styles.verifyConfirmBtn, { backgroundColor: colors.accent }]}
                        >
                          <CheckCircle2 size={14} color="#FFFFFF" />
                          <Text style={styles.verifyConfirmBtnText}>
                            {t('confirmPaidBtn', 'Confirm')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}

              {/* Live Status Deck with Diner Statuses and Nudge Buttons */}
              <LiveStatusDeck
                bill={bill}
                noHorizontalMargin={isWideWeb}
                isDesktopCard={isDesktopWeb}
                onNudgeParticipant={(participant) => setNudgeTarget(participant)}
              />
            </View>
          </View>

          {summaryToast && (
            <View
              style={[
                styles.summaryToastBanner,
                { backgroundColor: colors.accentLight, borderColor: colors.accent },
              ]}
            >
              <CheckCircle2 size={14} color={colors.accent} />
              <Text style={[styles.summaryToastText, { color: colors.accent }]}>
                {summaryToast}
              </Text>
            </View>
          )}

          {/* Compact Export Row: CSV & Printable PDF */}
          <View style={styles.exportRow}>
            <TouchableOpacity
              testID="summary-export-csv-btn"
              activeOpacity={0.8}
              onPress={() => {
                lightImpact();
                void exportBillToCsv(bill);
              }}
              style={[
                styles.exportChipBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
              ]}
            >
              <Download size={13} color={colors.textSecondary} />
              <Text style={[styles.exportChipText, { color: colors.textSecondary }]}>
                {t('exportCsvBtn', 'Export CSV')}
              </Text>
            </TouchableOpacity>

            {Platform.OS === 'web' && (
              <TouchableOpacity
                testID="summary-export-pdf-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  exportBillToPrintablePdf(bill);
                }}
                style={[
                  styles.exportChipBtn,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                ]}
              >
                <Printer size={13} color={colors.textSecondary} />
                <Text style={[styles.exportChipText, { color: colors.textSecondary }]}>
                  {t('printPdfBtn', 'Print PDF')}
                </Text>
              </TouchableOpacity>
            )}

            {!isGuestBrowser && (
              <TouchableOpacity
                testID="summary-add-to-group-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsGroupPickerOpen(true);
                }}
                style={[
                  styles.exportChipBtn,
                  {
                    backgroundColor: bill.groupId ? colors.accentLight : colors.surfaceElevated,
                    borderColor: bill.groupId ? colors.accent : colors.borderSubtle,
                  },
                ]}
              >
                <FolderPlus size={13} color={bill.groupId ? colors.accent : colors.textSecondary} />
                <Text
                  style={[
                    styles.exportChipText,
                    { color: bill.groupId ? colors.accent : colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {bill.groupName || t('addToGroupChip', 'Add to Group')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Social Nudge Drawer (WhatsApp / Telegram / SMS) */}
      <NudgeDrawer
        visible={!!nudgeTarget}
        participant={nudgeTarget}
        amountDue={
          nudgeTarget
            ? getBillShareBreakdown(bill.id, nudgeTarget.id).totalDue
            : 0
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
                style={[styles.groupModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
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
                      backgroundColor: isSelected ? colors.accentLight : colors.surfaceElevated,
                      borderColor: isSelected ? colors.accent : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.groupOptionText,
                      { color: isSelected ? colors.accent : colors.textPrimary },
                    ]}
                  >
                    {grp.emoji ? `${grp.emoji} ${grp.name}` : grp.name}
                  </Text>
                  {isSelected && <CheckCircle2 size={16} color={colors.accent} />}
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
                  { backgroundColor: colors.crimsonLight, borderColor: colors.crimson },
                ]}
              >
                <Text style={[styles.groupOptionText, { color: colors.crimson }]}>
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
    marginBottom: SPACING.md,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: SPACING.md,
  },
  heroTopRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  compactDeleteIconBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  heroAmount: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.8,
  },
  heroTotal: {
    fontSize: 18,
    fontWeight: '600',
  },
  statusBadgeLarge: {
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: SPACING.xxs + 2,
    borderRadius: RADIUS.full,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  splitBreakdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  splitSubcol: {
    flex: 1,
    minWidth: 0,
  },
  inlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  splitSubcolLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
    flexShrink: 1,
  },
  splitSubcolValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  splitDivider: {
    width: 1,
    alignSelf: 'stretch',
    marginVertical: 4,
    marginHorizontal: SPACING.md,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: SPACING.lg,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionRowDesktop: {
    flexWrap: 'wrap',
  },
  smallActionBtn: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    gap: 6,
  },
  smallActionBtnDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: SPACING.md + 4,
    gap: 6,
  },
  smallActionText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: -0.2,
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  confirmShareBtnText: {
    fontWeight: '800',
    fontSize: 14,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  payoutSection: {
    marginHorizontal: SPACING.lg,
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.xl,
  },
  payoutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
  },
  payoutTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  payoutSubtitle: {
    fontSize: 12,
  },
  sepaBtn: {
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sepaBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  deleteBillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  deleteBillText: {
    fontSize: 14,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  verifyCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1.2,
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
  summaryToastBanner: {
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryToastText: {
    fontSize: 12,
    fontWeight: '700',
  },
  exportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: SPACING.sm + 2,
    flexWrap: 'wrap',
  },
  exportChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  exportChipText: {
    fontSize: 11,
    fontWeight: '700',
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
