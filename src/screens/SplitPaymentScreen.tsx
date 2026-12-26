import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Platform,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import {
  ShieldCheck,
  UtensilsCrossed,
  Copy,
  Check,
  Building2,
  ExternalLink,
  QrCode,
  CheckCircle2,
  Clock,
  X,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleUpper } from '../utils/localeText';
import { calculateBillAllocation } from '../utils/settlementIntegrity';
import { formatCurrency } from '../utils/formatCurrency';
import { Header } from '../components/common/Header';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { SplitCalculationSummary } from '../components/payment/SplitCalculationSummary';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { useHaptics } from '../hooks/useHaptics';
import { showAppAlert, useAlertStore } from '../store/useAlertStore';
import { BillSyncService } from '../services/sync/BillSyncService';
import { P2PPaymentService } from '../services/payment/P2PPaymentService';
import { useCheckout } from '../hooks/useCheckout';
import { payoutOrganizerId } from '../services/payment/organizerPayout';
import { BillSession, P2PPaymentMethod } from '../types/bill';
import { RADIUS, SHADOWS, SPACING } from '../config/theme';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface SplitPaymentScreenProps {
  billId: string;
  participantId: string;
  isGuest?: boolean;
  onBack: () => void;
  onPaymentSuccess: (billId: string) => void;
  onOpenLegal?: (page: LegalPageTarget) => void;
}

export const SplitPaymentScreen: React.FC<SplitPaymentScreenProps> = (props) => {
  const bill = useBillStore((s) => s.bills.find((b) => b.id === props.billId));
  const viewerId = useAuthStore((s) => s.user?.id);
  const organizerId = payoutOrganizerId(bill);
  if (props.isGuest || bill?.viewer) {
    if (!props.isGuest || bill?.viewer?.role !== 'guest' || bill.viewer.account !== (viewerId ?? null) ||
        bill.viewer.participantId !== props.participantId || !bill.participants.some(p =>
          p.id === props.participantId && p.status !== 'paid' && p.status !== 'pending_confirmation' &&
          !p.isOrganizer && p.id !== 'user_me' && p.id !== organizerId)) return null;
  }
  // Remount before the next bill can render a previous lookup, open QR or copied state.
  const scope = JSON.stringify([props.billId, props.participantId, organizerId, viewerId]);
  return <BillPayment key={scope} {...props} bill={bill} organizerId={organizerId} />;
};

const BillPayment: React.FC<SplitPaymentScreenProps & {
  bill?: BillSession;
  organizerId?: string;
}> = ({
  bill,
  organizerId,
  billId,
  participantId,
  isGuest = false,
  onBack,
  onPaymentSuccess,
  onOpenLegal,
}) => {
  const { colors } = useThemeStore();
  const { t, language } = useLanguageStore();
  const {
    setTipPercentage,
    setTipCustomAmount,
    upsertBill,
    getBillShareBreakdown,
    markParticipantPendingConfirmation,
    pendingWrites, retryBill,
  } = useBillStore();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { isVisible: isAlertVisible } = useAlertStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;
  const [ibanCopied, setIbanCopied] = useState(false);
  const [showSepaQrModal, setShowSepaQrModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedMethodUsed, setSelectedMethodUsed] = useState<P2PPaymentMethod | null>(null);
  const [isSubmittingSent, setIsSubmittingSent] = useState(false);
  const ibanCopyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3200);
  };

  React.useEffect(() => {
    return () => {
      if (ibanCopyTimerRef.current) {
        clearTimeout(ibanCopyTimerRef.current);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const entry = calculateBillAllocation(bill).byParticipantId[participantId];
  const share = entry ? { ...entry, totalDue: entry.remainingDue } : getBillShareBreakdown(billId, participantId);

  const isGuestBrowser = Boolean(isGuest);

  const participant = bill?.participants.find((p) => p.id === participantId);

  // Pull live bill on mount & subscribe to real-time updates
  React.useEffect(() => {
    if (!billId || isGuest) return;
    let isMounted = true;
    BillSyncService.fetchBillFromCloud(billId)
      .then((cloudBill) => {
        if (cloudBill?.id === billId && isMounted) {
          upsertBill(cloudBill);
        }
      })
      .catch(() => {});

    const unsubscribe = BillSyncService.subscribeToBillUpdates((updated) => {
      if (updated?.id === billId && isMounted) {
        upsertBill(updated);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [billId, upsertBill, isGuest]);

  React.useEffect(() => {
    if (entry?.isSettledInBillCurrency && !isSubmittingSent && !isAlertVisible) {
      const timer = setTimeout(() => {
        onPaymentSuccess(billId);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [entry?.isSettledInBillCurrency, isSubmittingSent, isAlertVisible, billId, onPaymentSuccess]);
  const organizerParticipant = organizerId ? (
    bill?.participants.find((p) => p.id === organizerId || p.userId === organizerId) ||
    bill?.participants.find((p) => p.isOrganizer)
  ) : undefined;
  const isOrganizer = Boolean(participant?.isOrganizer) || participantId === bill?.organizerId;

  const checkout = useCheckout(bill, participantId, share.totalDue);
  const { currency: activeCurrency, note: billNote, transfer, handles, notice } = checkout;
  const organizerHolderName = transfer?.beneficiaryName ||
    organizerParticipant?.name?.replace(/\s*\(Organizer\)/i, '') || t('organizerBadge');
  const organizerRevolutTag = handles?.revolutTag;
  const organizerPaypalUsername = handles?.paypalUsername;
  const organizerWiseTag = handles?.wiseTag;
  const canReport = checkout.available(selectedMethodUsed) && !isSubmittingSent;
  const paymentAction = React.useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    paymentAction.current = controller;
    setSelectedMethodUsed(null);
    setShowSepaQrModal(false);
    setIbanCopied(false);
    setToastMessage(null);
    return () => controller.abort();
  }, [activeCurrency, share.totalDue, transfer?.clipboard, organizerRevolutTag,
    organizerPaypalUsername, organizerWiseTag]);

  const sepaQrMatrix = useMemo(() => {
    if (!transfer || !showSepaQrModal) return [];
    return P2PPaymentService.buildSepaEpcQrMatrix(transfer);
  }, [showSepaQrModal, transfer]);

  const handleCopyOrganizerIban = async () => {
    const signal = paymentAction.current?.signal;
    if (!transfer || !signal || signal.aborted) return;
    try {
      const copied = await Clipboard.setStringAsync(transfer.clipboard);
      if (signal.aborted) return;
      if (!copied) {
        showToast(t('paymentCopyFailed'));
        return;
      }
    } catch {
      if (!signal.aborted) showToast(t('paymentCopyFailed'));
      return;
    }
    successNotification();
    setSelectedMethodUsed('sepa');
    setIbanCopied(true);
    showToast(t('transferDetailsCopied', { amount: formatCurrency(transfer.amount, transfer.currency) }));
    if (ibanCopyTimerRef.current) clearTimeout(ibanCopyTimerRef.current);
    ibanCopyTimerRef.current = setTimeout(() => setIbanCopied(false), 2400);
  };

  const openMethod = async (method: 'paypal' | 'revolut' | 'wise') => {
    const signal = paymentAction.current?.signal;
    if (!signal || signal.aborted || !checkout.available(method)) return;
    lightImpact();
    const copied = () => showToast(t('paymentAmountCopied', {
      amount: formatCurrency(share.totalDue, activeCurrency),
      provider: method === 'revolut' ? 'Revolut' : 'Wise',
    }));
    let opened = false;
    try {
      if (method === 'paypal' && organizerPaypalUsername) {
        opened = await P2PPaymentService.openPayPal(organizerPaypalUsername, share.totalDue, activeCurrency);
      } else if (method === 'revolut' && organizerRevolutTag) {
        opened = await P2PPaymentService.openRevolut(
          organizerRevolutTag, share.totalDue, billNote, copied, activeCurrency, signal
        );
      } else if (method === 'wise' && organizerWiseTag) {
        opened = await P2PPaymentService.openWise(
          organizerWiseTag, share.totalDue, billNote, copied, activeCurrency, signal
        );
        if (!opened && !signal.aborted) {
          showToast(t('paymentCopyFailed'));
          return;
        }
      }
    } catch {
      // A rejected handoff must not select the method for reporting.
    }
    if (signal.aborted) return;
    if (opened) setSelectedMethodUsed(method);
    else showToast(t('paymentOpenFailed'));
  };

  const unsynced = pendingWrites[billId]?.actor === participantId;
  const handleMarkSent = async () => {
    if (!canReport || !selectedMethodUsed) return;
    setIsSubmittingSent(true);
    const signal = paymentAction.current?.signal;
    const saved = await markParticipantPendingConfirmation(
      billId,
      participantId,
      selectedMethodUsed,
      share.totalDue
    );
    if (signal?.aborted) return;
    setIsSubmittingSent(false);
    if (!saved) {
      showToast(t('syncErrorShort'));
      return;
    }
    successNotification();
    showAppAlert(
      t('pendingVerificationStatus'),
      t('waitingOrganizerConfirm'),
      [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
      'success'
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title="Quota"
        subtitle={bill?.restaurantName || t('ocrReceiptFallbackMerchant')}
        showBack={!isGuestBrowser}
        onBack={onBack}
        hideAccountMenu={isGuestBrowser && !isAuthenticated}
        onNavigateToHome={!isGuestBrowser && isAuthenticated ? onBack : undefined}
      />

      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && {
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
          },
          nativeBottomInset > 0 ? { paddingBottom: 100 + nativeBottomInset } : undefined,
        ]}
      >
        <View
          style={[
            isWideWeb && {
              maxWidth: isDesktopWeb ? 1020 : 540,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
          <View style={[isDesktopWeb && styles.desktopCheckoutGrid]}>
            {/* LEFT COLUMN: Bill Calculation & Tip Summary */}
            <View style={[isDesktopWeb && styles.desktopSummaryCol]}>
              <CurrencyConversionBanner
                originalCurrency={bill?.originalCurrency}
                currency={activeCurrency}
                exchangeRate={bill?.exchangeRate}
                convertedAt={bill?.convertedAt}
                compact
              />
              {isGuest && <Text style={{ color: colors.textPrimary }}>
                {t('myConsumedShare')} {formatCurrency(share.totalDue, activeCurrency)}
              </Text>}
              <SplitCalculationSummary
                share={share}
                tipPercentage={bill?.tipPercentage || 0}
                tipCustomAmount={bill?.tipCustomAmount}
                currency={activeCurrency}
                receiptCategory={bill?.receiptCategory}
                onSelectTip={(tip) => setTipPercentage(billId, tip)}
                onSelectCustomTip={(amount) => setTipCustomAmount(billId, amount)}
                participantName={participant?.name || t('fallbackGuestName')}
                isOrganizer={isOrganizer}
                noHorizontalMargin={isWideWeb}
              />

              {/* Cover charge notice card letting the diner know the exact amount included at checkout */}
              {share.copertoShare > 0 && bill && (
                <View
                  style={[
                    styles.copertoNoticeCard,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.accentLight,
                      borderColor: colors.accent,
                    },
                  ]}
                >
                  <View style={styles.copertoNoticeRow}>
                    <View style={[styles.copertoIconBadge, { backgroundColor: colors.accent }]}>
                      <UtensilsCrossed size={16} color="#FFFFFF" strokeWidth={2.5} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.copertoNoticeTitle, { color: colors.accent }]}>
                        {t('checkoutCopertoTitle', { amount: formatCurrency(share.copertoShare, activeCurrency) })}
                      </Text>
                      <Text style={[styles.copertoNoticeDesc, { color: colors.textPrimary }]}>
                        {t('checkoutCopertoDesc', {
                          amount: formatCurrency(share.copertoShare, activeCurrency),
                          total: formatCurrency(bill.taxSummary.copertoTotal, activeCurrency),
                        })}
                      </Text>
                    </View>
                  </View>
                </View>
              )}
            </View>

            {/* RIGHT COLUMN: Scoped Elevated Checkout Card on Desktop */}
            <View
              style={[
                isDesktopWeb && styles.desktopCheckoutCol,
                isWideWeb && [
                  styles.desktopCheckoutCard,
                  SHADOWS.card,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ],
              ]}
            >
              {/* Toast notification for clipboard / universal-link fallbacks */}
              {toastMessage && (
                <View
                  style={[
                    styles.toastBanner,
                    isWideWeb && { marginHorizontal: 0 },
                    { backgroundColor: colors.accentLight, borderColor: colors.accent },
                  ]}
                >
                  <Check size={14} color={colors.accent} strokeWidth={2.6} />
                  <Text style={[styles.toastText, { color: colors.accent }]}>{toastMessage}</Text>
                </View>
              )}

              {/* Payment Methods Section Header (Zero-Fee P2P to Organizer) */}
              <View style={[styles.paymentSectionHeader, isWideWeb && { marginHorizontal: 0 }]}>
                <Text style={[styles.paymentTitle, { color: colors.textSecondary }]}>
                  {t('instantPaymentMethodHeader')} • {toLocaleUpper(organizerHolderName, language)}
                </Text>
              </View>

              {notice && (
                <View
                  style={[
                    styles.emptyP2PCard,
                    isWideWeb && { marginHorizontal: 0 },
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.emptyP2PText, { color: colors.textSecondary }]}>
                    {t(notice, { currency: activeCurrency })}
                  </Text>
                </View>
              )}

              {/* 1. Pay with Revolut */}
              {Boolean(organizerRevolutTag) && (
                <TouchableOpacity
                  testID="payment-revolut-btn"
                  activeOpacity={0.85}
                  onPress={() => void openMethod('revolut')}
                  style={[
                    styles.p2pMethodCard,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor:
                        selectedMethodUsed === 'revolut' ? '#0075EB' : colors.border,
                    },
                  ]}
                >
                  <View style={[styles.p2pBrandBadge, { backgroundColor: '#0075EB' }]}>
                    <Text style={styles.p2pBrandBadgeText}>R</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.p2pTitleRow}>
                      <Text style={[styles.sepaPayTitle, { color: colors.textPrimary }]}>
                        {t('payWithRevolut')}
                      </Text>
                      <ExternalLink size={13} color={colors.textTertiary} />
                    </View>
                    <Text style={[styles.sepaPaySubtitle, { color: colors.textSecondary }]}>
                      {t('payWithRevolutNote')}
                    </Text>
                  </View>
                  <Text style={[styles.sepaPayAmount, { color: '#0075EB' }]}>
                    {formatCurrency(share.totalDue, activeCurrency)}
                  </Text>
                </TouchableOpacity>
              )}

              {/* 2. Pay with PayPal */}
              {Boolean(organizerPaypalUsername) && (
                <TouchableOpacity
                  testID="payment-paypal-btn"
                  activeOpacity={0.85}
                  onPress={() => void openMethod('paypal')}
                  style={[
                    styles.p2pMethodCard,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor:
                        selectedMethodUsed === 'paypal' ? '#003087' : colors.border,
                    },
                  ]}
                >
                  <View style={[styles.p2pBrandBadge, { backgroundColor: '#003087' }]}>
                    <Text style={styles.p2pBrandBadgeText}>P</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.p2pTitleRow}>
                      <Text style={[styles.sepaPayTitle, { color: colors.textPrimary }]}>
                        {t('payWithPaypal')}
                      </Text>
                      <ExternalLink size={13} color={colors.textTertiary} />
                    </View>
                    <Text style={[styles.sepaPaySubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                      paypal.me/{organizerPaypalUsername}
                    </Text>
                  </View>
                  <Text style={[styles.sepaPayAmount, { color: '#0070BA' }]}>
                    {formatCurrency(share.totalDue, activeCurrency)}
                  </Text>
                </TouchableOpacity>
              )}

              {/* 3. Pay with Wise */}
              {Boolean(organizerWiseTag) && (
                <TouchableOpacity
                  testID="payment-wise-btn"
                  activeOpacity={0.85}
                  onPress={() => void openMethod('wise')}
                  style={[
                    styles.p2pMethodCard,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor:
                        selectedMethodUsed === 'wise' ? '#163300' : colors.border,
                    },
                  ]}
                >
                  <View style={[styles.p2pBrandBadge, { backgroundColor: '#9FE870' }]}>
                    <Text style={[styles.p2pBrandBadgeText, { color: '#163300' }]}>W</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.p2pTitleRow}>
                      <Text style={[styles.sepaPayTitle, { color: colors.textPrimary }]}>
                        {t('payWithWise')}
                      </Text>
                      <ExternalLink size={13} color={colors.textTertiary} />
                    </View>
                    <Text style={[styles.sepaPaySubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                      {organizerHolderName} • Wise
                    </Text>
                  </View>
                  <Text style={[styles.sepaPayAmount, { color: colors.accent }]}>
                    {formatCurrency(share.totalDue, activeCurrency)}
                  </Text>
                </TouchableOpacity>
              )}

              {/* 4. SEPA Bank Transfer (IBAN + EPC069-12 QR + Copy IBAN & Amount) */}
              {transfer && (
                <View
                  style={[
                    styles.organizerIbanCard,
                    isWideWeb && { marginHorizontal: 0, marginBottom: SPACING.md },
                    {
                      backgroundColor: isWideWeb ? colors.background : colors.surface,
                      borderColor:
                        selectedMethodUsed === 'sepa' ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <View style={styles.organizerIbanHeader}>
                    <View style={[styles.ibanIconCircle, { backgroundColor: colors.surfaceElevated }]}>
                      <Building2 size={16} color={colors.accent} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.organizerIbanLabel, { color: colors.textSecondary }]}>
                        {t('sepaBankTransferTitle')}
                      </Text>
                      <Text style={[styles.organizerIbanHolder, { color: colors.textPrimary }]}>
                        {[transfer.beneficiaryName, checkout.bankName].filter(Boolean).join(' • ')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      testID="payment-sepa-qr-toggle-btn"
                      onPress={() => {
                        lightImpact();
                        setSelectedMethodUsed('sepa');
                        setShowSepaQrModal(true);
                      }}
                      style={[
                        styles.sepaQrChip,
                        { backgroundColor: colors.accentLight, borderColor: colors.accent },
                      ]}
                    >
                      <QrCode size={14} color={colors.accent} />
                      <Text style={[styles.sepaQrChipText, { color: colors.accent }]}>
                        {t('showSepaQrBtn')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <View
                    style={[
                      styles.ibanCopyRow,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: ibanCopied ? colors.accent : colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.ibanValueText, { color: colors.textPrimary }]}
                      selectable
                    >
                      {transfer.iban}
                    </Text>

                    <TouchableOpacity
                      testID="payment-copy-iban-btn"
                      activeOpacity={0.8}
                      onPress={handleCopyOrganizerIban}
                      style={[
                        styles.copyIbanBtn,
                        {
                          backgroundColor: ibanCopied ? colors.accentLight : colors.accent,
                          borderColor: colors.accent,
                        },
                      ]}
                    >
                      {ibanCopied ? (
                        <>
                          <Check size={14} color={colors.accent} strokeWidth={2.8} />
                          <Text numberOfLines={1} style={[styles.copyIbanBtnText, { color: colors.accent }]}>
                            {t('ibanAmountCopiedBtn')}
                          </Text>
                        </>
                      ) : (
                        <>
                          <Copy size={14} color="#FFFFFF" strokeWidth={2.4} />
                          <Text numberOfLines={1} style={[styles.copyIbanBtnText, { color: '#FFFFFF' }]}>
                            {t('copyIbanAndAmountBtn')}
                          </Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {!selectedMethodUsed && (transfer || handles) && participant?.status !== 'pending_confirmation' && (
                <Text style={[styles.paymentHint, { color: colors.textSecondary }]}>
                  {t('paymentMethodPrompt')}
                </Text>
              )}

              {/* Guest "I've Sent €XX.XX" -> Organizer Confirmation Loop */}
              {participant?.status === 'pending_confirmation' ? (
                <View
                  testID="p2p-pending-confirmation-card"
                  style={[
                    styles.pendingConfirmCard,
                    isWideWeb && { marginHorizontal: 0 },
                    { backgroundColor: colors.amberLight, borderColor: colors.amber },
                  ]}
                >
                  <Clock size={18} color={colors.amber} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pendingConfirmTitle, { color: colors.amber }]}>
                      {t('pendingVerificationStatus')}
                    </Text>
                    <Text style={[styles.pendingConfirmSub, { color: colors.textSecondary }]}>
                      {unsynced ? t('guestQueued') : t('waitingOrganizerConfirm')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    disabled={isSubmittingSent}
                    onPress={async () => {
                      if (!unsynced) return onPaymentSuccess(billId);
                      setIsSubmittingSent(true);
                      if (!await retryBill(billId)) showToast(t('syncErrorShort'));
                      setIsSubmittingSent(false);
                    }}
                    style={[styles.viewSummarySmallBtn, { backgroundColor: colors.amber }]}
                  >
                    <Text style={styles.viewSummarySmallBtnText}>{unsynced ? t('tryAgainBtn') : t('acknowledge')}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  testID="p2p-ive-sent-btn"
                  activeOpacity={0.85}
                  onPress={handleMarkSent}
                  disabled={!canReport}
                  style={[
                    styles.iveSentBtn,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.accent,
                      opacity: canReport ? 1 : 0.5,
                    },
                  ]}
                >
                  <CheckCircle2 size={20} color="#FFFFFF" strokeWidth={2.4} />
                  <Text style={styles.iveSentBtnText}>
                    {t('iveSentPaymentCta', { amount: formatCurrency(share.totalDue, activeCurrency) })}
                  </Text>
                </TouchableOpacity>
              )}

              {/* Compliance & Checkout Legal Notice */}
              <View style={[styles.complianceRow, isWideWeb && { marginHorizontal: 0 }]}>
                <ShieldCheck size={16} color={colors.textSecondary} aria-hidden={true} />
                <Text style={[styles.complianceNote, { color: colors.textSecondary }]}>
                  {t('securityBadgeText')}{' '}
                  {onOpenLegal ? (
                    <>
                      <Text
                        accessibilityRole="link"
                        onPress={() => onOpenLegal('terms')}
                        style={{ color: colors.blue, textDecorationLine: 'underline', fontWeight: '600' }}
                      >
                        {t('legal_terms')}
                      </Text>
                      {' · '}
                      <Text
                        accessibilityRole="link"
                        onPress={() => onOpenLegal('refunds')}
                        style={{ color: colors.blue, textDecorationLine: 'underline', fontWeight: '600' }}
                      >
                        {t('legal_refunds')}
                      </Text>
                    </>
                  ) : null}
                </Text>
              </View>
            </View>
          </View>

          {onOpenLegal && <LegalFooter onOpenLegal={onOpenLegal} compact />}
        </View>
      </ScrollView>

      {/* Expandable SEPA EPC069-12 QR Code Modal */}
      <Modal
        visible={Boolean(transfer && showSepaQrModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setShowSepaQrModal(false)}
      >
        <View style={styles.qrModalBackdrop}>
          <View
            style={[
              styles.qrModalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.qrModalHeader}>
              <Text style={[styles.qrModalTitle, { color: colors.textPrimary }]}>
                {t('sepaBankTransferTitle')}
              </Text>
              <TouchableOpacity
                onPress={() => setShowSepaQrModal(false)}
                style={[styles.qrModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={18} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.qrModalAmount, { color: colors.accent }]}>
              {transfer && formatCurrency(transfer.amount, transfer.currency)}
            </Text>
            <Text style={[styles.qrModalSub, { color: colors.textSecondary }]}>
              {transfer && `${transfer.beneficiaryName} • ${transfer.iban}`}
            </Text>
            <View style={styles.qrWhiteFrame}>
              {sepaQrMatrix.length > 0 && (
                <View style={{ width: 200, height: 200 }}>
                  {sepaQrMatrix.map((row, rIdx) => (
                    <View key={rIdx} style={{ flexDirection: 'row', flex: 1 }}>
                      {row.map((dark, cIdx) => (
                        <View
                          key={cIdx}
                          style={{
                            flex: 1,
                            backgroundColor: dark ? '#0F172A' : '#FFFFFF',
                          }}
                        />
                      ))}
                    </View>
                  ))}
                </View>
              )}
            </View>
            <Text style={[styles.qrModalHint, { color: colors.textTertiary }]}>
              {t('sepaScanHint')}
            </Text>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACING.md,
    paddingBottom: Platform.OS === 'web' ? 110 : SPACING.xxxl,
  },
  desktopCheckoutGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.xl,
  },
  desktopSummaryCol: {
    flex: 1.05,
    minWidth: 0,
  },
  desktopCheckoutCol: {
    flex: 0.95,
    maxWidth: 460,
    width: '100%',
    minWidth: 0,
  },
  desktopCheckoutCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    marginBottom: SPACING.xl,
  },
  paymentSectionHeader: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
  },
  paymentTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  errorCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  copertoNoticeCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.lg,
    padding: SPACING.md,
    borderRadius: 12,
    borderWidth: 1,
  },
  copertoNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm + 2,
  },
  copertoIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copertoNoticeTitle: {
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  copertoNoticeDesc: {
    fontSize: 11,
    lineHeight: 15,
  },
  complianceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: SPACING.xl,
    marginTop: SPACING.sm,
  },
  complianceNote: {
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 14,
  },
  sepaPayButton: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sepaIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sepaPayTitle: {
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  sepaPaySubtitle: {
    fontSize: 11,
    lineHeight: 14,
  },
  sepaPayAmount: {
    fontSize: 16,
    fontWeight: '900',
  },
  organizerIbanCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
  },
  organizerIbanHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  ibanIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  organizerIbanLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  organizerIbanHolder: {
    fontSize: 13,
    fontWeight: '700',
  },
  ibanCopyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    gap: 8,
  },
  ibanValueText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 230,
    minWidth: 0,
    maxWidth: '100%',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    letterSpacing: 0.4,
  },
  copyIbanBtn: {
    flexDirection: 'row',
    flexGrow: 1,
    maxWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  copyIbanBtnText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '800',
  },
  toastBanner: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  emptyP2PCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  emptyP2PText: {
    fontSize: 13,
    textAlign: 'center',
  },
  p2pMethodCard: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: 16,
    borderWidth: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  p2pBrandBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  p2pBrandBadgeText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  p2pTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sepaQrChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  sepaQrChipText: {
    fontSize: 11,
    fontWeight: '800',
  },
  paymentHint: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  iveSentBtn: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.xs,
    marginBottom: SPACING.md,
    minHeight: 52,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
  },
  iveSentBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  pendingConfirmCard: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.xs,
    marginBottom: SPACING.md,
    padding: SPACING.md,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pendingConfirmTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  pendingConfirmSub: {
    fontSize: 11,
    marginTop: 2,
  },
  viewSummarySmallBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
  },
  viewSummarySmallBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  qrModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  qrModalCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    alignItems: 'center',
  },
  qrModalHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  qrModalTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  qrModalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrModalAmount: {
    fontSize: 26,
    fontWeight: '900',
    marginBottom: 4,
  },
  qrModalSub: {
    fontSize: 11,
    textAlign: 'center',
    marginBottom: SPACING.md,
  },
  qrWhiteFrame: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.lg,
    marginBottom: SPACING.md,
  },
  qrModalHint: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
});
