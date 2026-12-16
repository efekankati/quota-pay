import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  Share,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  CheckCircle2,
  QrCode,
  Share2,
  Trash2,
  ShieldCheck,
  Clock,
  FileText,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { Header } from '../components/common/Header';
import { QrShareModal } from '../components/common/QrShareModal';
import { LiveStatusDeck } from '../components/summary/LiveStatusDeck';
import { NudgeDrawer } from '../components/summary/NudgeDrawer';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { BillSyncService } from '../services/sync/BillSyncService';
import { ShareService } from '../services/share/ShareService';
import { Participant } from '../types/bill';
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
  const { t } = useLanguageStore();
  const { bills, getBillShareBreakdown, deleteBill, upsertBill, markParticipantPaid } = useBillStore();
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
  const [isQrModalVisible, setIsQrModalVisible] = useState(false);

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

  const handleShareItemizedSummary = async () => {
    successNotification();
    const lines = bill.participants.map((p) => {
      const breakdown = getBillShareBreakdown(bill.id, p.id);
      const count = bill.items.reduce((acc, it) => {
        if (it.isCoperto) return acc;
        const qty = it.claimedQuantities?.[p.id] ?? (it.assignedParticipantIds.includes(p.id) ? 1 : 0);
        return acc + (qty > 0 ? qty : 0);
      }, 0);
      const isOrg = Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
      const settled = bill.isManual ? p.status === 'paid' : isOrg || p.status === 'paid';
      return `• ${p.name}: ${count} item${count === 1 ? '' : 's'} — €${breakdown.totalDue.toFixed(2)} (${settled ? 'Paid' : 'Pending'})`;
    });

    const summaryText = [
      `QuotaPay · ${bill.restaurantName} (Total: €${grandTotal.toFixed(2)})`,
      ...lines,
      universalLink ? `Split link: ${universalLink}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await Clipboard.setStringAsync(summaryText);
    } catch {}

    if (Platform.OS === 'web') {
      showAppAlert('Summary Copied', 'Itemized breakdown copied to clipboard.', [{ text: 'OK' }], 'success');
      return;
    }

    try {
      await Share.share({ message: summaryText });
    } catch {
      showAppAlert('Summary Copied', 'Itemized breakdown copied to clipboard.', [{ text: 'OK' }], 'success');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={bill.restaurantName}
        subtitle={bill.title}
        showBack={!isGuestBrowser}
        onBack={onBack}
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
          Platform.OS === 'web' && { flexGrow: 1 },
          isWideWeb && {
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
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

          {/* Action Row: Copy Link, QR Code & Re-Itemize */}
          <View style={[styles.actionRow, isWideWeb && styles.actionRowDesktop]}>
            <TouchableOpacity
              testID="summary-share-link-btn"
              onPress={handleCopyLink}
              style={[
                styles.smallActionBtn,
                isWideWeb && styles.smallActionBtnDesktop,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <Share2 size={13} color={colors.textPrimary} style={{ flexShrink: 0 }} />
              <Text
                style={[styles.smallActionText, { color: colors.textPrimary }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                {t('shareTableLink')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="summary-copy-breakdown-btn"
              onPress={handleShareItemizedSummary}
              style={[
                styles.smallActionBtn,
                isWideWeb && styles.smallActionBtnDesktop,
                {
                  backgroundColor: colors.accent,
                  borderColor: colors.accent,
                },
              ]}
            >
              <FileText size={13} color="#FFFFFF" style={{ flexShrink: 0 }} />
              <Text
                style={[styles.smallActionText, { color: '#FFFFFF' }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                Summary
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="summary-qr-btn"
              onPress={() => {
                lightImpact();
                setIsQrModalVisible(true);
              }}
              style={[
                styles.smallActionBtn,
                isWideWeb && styles.smallActionBtnDesktop,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <QrCode size={13} color={colors.textPrimary} style={{ flexShrink: 0 }} />
              <Text
                style={[styles.smallActionText, { color: colors.textPrimary }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                QR Code
              </Text>
            </TouchableOpacity>

            {!isGuestBrowser && (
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
                <Text
                  style={[styles.smallActionText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {t('modifyItemShares')}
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

        {isDesktopWeb && !isGuestBrowser && (
          <TouchableOpacity
            activeOpacity={0.7}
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
            style={[
              styles.deleteBillBtn,
              {
                marginHorizontal: 0,
                alignSelf: 'flex-start',
                paddingHorizontal: SPACING.xl,
                marginTop: SPACING.sm,
                backgroundColor: colors.crimsonLight,
                borderColor: colors.crimson,
              },
            ]}
          >
            <Trash2 size={16} color={colors.crimson} />
            <Text numberOfLines={1} style={[styles.deleteBillText, { color: colors.crimson }]}>
              {t('deleteReceipt')}
            </Text>
          </TouchableOpacity>
        )}
            </View>

            <View style={[isDesktopWeb && styles.desktopSummaryRightCol]}>
              {/* Live Status Deck with Diner Statuses and Nudge Buttons */}
              <LiveStatusDeck
                bill={bill}
                noHorizontalMargin={isWideWeb}
                onNudgeParticipant={(participant) => setNudgeTarget(participant)}
              />

              {/* Delete Receipt Option (Mobile / Tablet placement) */}
              {!isDesktopWeb && !isGuestBrowser && (
                <TouchableOpacity
                  activeOpacity={0.7}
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
                  style={[
                    styles.deleteBillBtn,
                    isWideWeb && {
                      marginHorizontal: 0,
                      alignSelf: 'flex-start',
                      paddingHorizontal: SPACING.xl,
                    },
                    { backgroundColor: colors.crimsonLight, borderColor: colors.crimson },
                  ]}
                >
                  <Trash2 size={16} color={colors.crimson} />
                  <Text numberOfLines={1} style={[styles.deleteBillText, { color: colors.crimson }]}>
                    {t('deleteReceipt')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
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
    gap: SPACING.sm,
  },
  actionRowDesktop: {
    flexWrap: 'wrap',
  },
  smallActionBtn: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 4,
  },
  smallActionBtnDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: SPACING.md + 2,
    gap: 6,
  },
  smallActionText: {
    fontSize: 11,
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
});
