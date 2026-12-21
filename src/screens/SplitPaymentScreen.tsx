import React, { useEffect, useMemo, useState } from 'react';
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
import { PayoutDetailsRecord, PayoutSyncService } from '../services/sync/PayoutSyncService';
import { P2PPaymentMethod } from '../types/bill';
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

export const SplitPaymentScreen: React.FC<SplitPaymentScreenProps> = ({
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
    bills,
    setTipPercentage,
    setTipCustomAmount,
    upsertBill,
    getBillShareBreakdown,
    markParticipantPendingConfirmation,
  } = useBillStore();
  const { user, isAuthenticated } = useAuthStore();
  const { isVisible: isAlertVisible } = useAlertStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;
  const [ibanCopied, setIbanCopied] = useState(false);
  const [showSepaQrModal, setShowSepaQrModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedMethodUsed, setSelectedMethodUsed] = useState<P2PPaymentMethod>('sepa');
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

  const share = getBillShareBreakdown(billId, participantId);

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
  const participant = bill?.participants.find((p) => p.id === participantId);

  // Pull live bill on mount & subscribe to real-time updates
  React.useEffect(() => {
    if (!billId) return;
    let isMounted = true;
    BillSyncService.fetchBillFromCloud(billId)
      .then((cloudBill) => {
        if (cloudBill && isMounted) {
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
  }, [billId, upsertBill]);

  React.useEffect(() => {
    if (participant?.status === 'paid' && !isSubmittingSent && !isAlertVisible) {
      const timer = setTimeout(() => {
        onPaymentSuccess(billId);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [participant?.status, isSubmittingSent, isAlertVisible, billId, onPaymentSuccess]);
  const organizerParticipant = bill?.participants.find(
    (p) => Boolean(p.isOrganizer) || p.id === bill?.organizerId || p.id === 'user_me'
  );
  const isOrganizer =
    Boolean(participant?.isOrganizer) ||
    participantId === bill?.organizerId ||
    participantId === 'user_me';

  const [rpcPayout, setRpcPayout] = useState<PayoutDetailsRecord | null>(null);

  useEffect(() => {
    if (!bill?.id || !user?.id) {
      setRpcPayout(null);
      return;
    }
    let active = true;
    void PayoutSyncService.fetchOrganizerPayoutDetailsForBill(bill.id).then((res) => {
      if (active && res) {
        setRpcPayout(res);
      }
    });
    return () => {
      active = false;
    };
  }, [bill?.id, user?.id]);

  const organizerIban =
    rpcPayout?.iban ||
    (bill?.organizerIban !== undefined
      ? bill.organizerIban
      : user?.bankAccount?.iban || '');
  const organizerBankName =
    rpcPayout?.bankName ||
    bill?.organizerBankName ||
    user?.bankAccount?.bankName ||
    'SEPA Bank';
  const organizerHolderName =
    rpcPayout?.ibanHolderName ||
    bill?.organizerAccountHolder ||
    user?.bankAccount?.ibanHolderName ||
    user?.bankAccount?.accountHolder ||
    organizerParticipant?.name?.replace(/\s*\(Organizer\)/i, '') ||
    user?.fullName ||
    'Organizer';
  const organizerRevolutTag =
    rpcPayout?.revtag ?? bill?.organizerRevolutTag ?? user?.paymentHandles?.revolutTag;
  const organizerPaypalUsername =
    rpcPayout?.paypalUsername ?? bill?.organizerPaypalUsername ?? user?.paymentHandles?.paypalUsername;
  const organizerWiseTag =
    rpcPayout?.wiseTag ?? bill?.organizerWiseTag ?? user?.paymentHandles?.wiseTag;

  const hasAnyP2PMethod = Boolean(
    organizerRevolutTag ||
      organizerPaypalUsername ||
      organizerWiseTag ||
      organizerIban
  );

  const billNote = bill?.restaurantName
    ? `${bill.restaurantName} - Quota`
    : 'Quota Bill';

  const sepaQrMatrix = useMemo(() => {
    if (!organizerIban) return [];
    return P2PPaymentService.buildSepaEpcQrMatrix({
      beneficiaryName: organizerHolderName,
      iban: organizerIban,
      amount: share.totalDue,
      reference: billNote,
    });
  }, [organizerIban, organizerHolderName, share.totalDue, billNote]);

  const handleCopyOrganizerIban = async () => {
    if (!organizerIban) return;
    successNotification();
    setSelectedMethodUsed('sepa');
    await Clipboard.setStringAsync(`${organizerHolderName}\n${organizerIban}\nEUR ${share.totalDue.toFixed(2)}`);
    setIbanCopied(true);
    showToast(`IBAN copied — Transfer ${formatCurrency(share.totalDue, activeCurrency)}`);
    if (ibanCopyTimerRef.current) {
      clearTimeout(ibanCopyTimerRef.current);
    }
    ibanCopyTimerRef.current = setTimeout(() => setIbanCopied(false), 2400);
  };

  const activeCurrency = bill?.currency || 'EUR';

  const handleOpenRevolut = async () => {
    if (!organizerRevolutTag) return;
    lightImpact();
    setSelectedMethodUsed('revolut');
    await P2PPaymentService.openRevolut(
      organizerRevolutTag,
      share.totalDue,
      billNote,
      (msg) => showToast(msg),
      activeCurrency
    );
  };

  const handleOpenPayPal = async () => {
    if (!organizerPaypalUsername) return;
    lightImpact();
    setSelectedMethodUsed('paypal');
    await P2PPaymentService.openPayPal(organizerPaypalUsername, share.totalDue, activeCurrency);
  };

  const handleOpenWise = async () => {
    if (!organizerWiseTag) return;
    lightImpact();
    setSelectedMethodUsed('wise');
    await P2PPaymentService.openWise(
      organizerWiseTag,
      share.totalDue,
      billNote,
      (msg) => showToast(msg),
      activeCurrency
    );
  };

  const handleMarkSent = () => {
    if (isSubmittingSent) return;
    setIsSubmittingSent(true);
    successNotification();
    markParticipantPendingConfirmation(
      billId,
      participantId,
      selectedMethodUsed,
      share.totalDue
    );
    setIsSubmittingSent(false);
    showAppAlert(
      t('pendingVerificationStatus', 'Marked Paid — Verify'),
      t('waitingOrganizerConfirm', 'Waiting for organizer confirmation'),
      [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
      'success'
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title="Quota"
        subtitle={bill?.restaurantName || 'Restaurant'}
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
              <SplitCalculationSummary
                share={share}
                tipPercentage={bill?.tipPercentage || 0}
                tipCustomAmount={bill?.tipCustomAmount}
                currency={activeCurrency}
                onSelectTip={(tip) => setTipPercentage(billId, tip)}
                onSelectCustomTip={(amount) => setTipCustomAmount(billId, amount)}
                participantName={participant?.name || 'Guest'}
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

              {!hasAnyP2PMethod && (
                <View
                  style={[
                    styles.emptyP2PCard,
                    isWideWeb && { marginHorizontal: 0 },
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.emptyP2PText, { color: colors.textSecondary }]}>
                    {t(
                      'noPayoutMethodsConfigured',
                      'Organizer hasn’t configured P2P payout methods yet.'
                    )}
                  </Text>
                </View>
              )}

              {/* 1. Pay with Revolut */}
              {Boolean(organizerRevolutTag) && (
                <TouchableOpacity
                  testID="payment-revolut-btn"
                  activeOpacity={0.85}
                  onPress={handleOpenRevolut}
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
                        {t('payWithRevolut', 'Pay with Revolut')}
                      </Text>
                      <ExternalLink size={13} color={colors.textTertiary} />
                    </View>
                    <Text style={[styles.sepaPaySubtitle, { color: colors.textSecondary }]}>
                      {t(
                        'payWithRevolutNote',
                        'Friends without Revolut can pay by card or Apple/Google Pay on Revolut’s page'
                      )}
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
                  onPress={handleOpenPayPal}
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
                        {t('payWithPaypal', 'Pay with PayPal')}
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
                  onPress={handleOpenWise}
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
                        {t('payWithWise', 'Pay with Wise')}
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
              {Boolean(organizerIban) && (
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
                        {t('sepaBankTransferTitle', 'SEPA Bank Transfer (IBAN)')}
                      </Text>
                      <Text
                        style={[styles.organizerIbanHolder, { color: colors.textPrimary }]}
                        numberOfLines={1}
                      >
                        {organizerHolderName} • {organizerBankName}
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
                        {t('showSepaQrBtn', 'Show SEPA QR')}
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
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      {organizerIban}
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
                            {t('ibanAmountCopiedBtn', 'Copied IBAN & Amount!')}
                          </Text>
                        </>
                      ) : (
                        <>
                          <Copy size={14} color="#FFFFFF" strokeWidth={2.4} />
                          <Text numberOfLines={1} style={[styles.copyIbanBtnText, { color: '#FFFFFF' }]}>
                            {t('copyIbanAndAmountBtn', 'Copy IBAN & Amount')}
                          </Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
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
                      {t('pendingVerificationStatus', 'Marked Paid — Verify')}
                    </Text>
                    <Text style={[styles.pendingConfirmSub, { color: colors.textSecondary }]}>
                      {t('waitingOrganizerConfirm', 'Waiting for organizer confirmation')}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => onPaymentSuccess(billId)}
                    style={[styles.viewSummarySmallBtn, { backgroundColor: colors.amber }]}
                  >
                    <Text style={styles.viewSummarySmallBtnText}>OK</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  testID="p2p-ive-sent-btn"
                  activeOpacity={0.85}
                  onPress={handleMarkSent}
                  disabled={isSubmittingSent || share.totalDue <= 0}
                  style={[
                    styles.iveSentBtn,
                    isWideWeb && { marginHorizontal: 0 },
                    {
                      backgroundColor: colors.accent,
                      opacity: share.totalDue > 0 ? 1 : 0.5,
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
                        {t('legal_terms', 'Terms')}
                      </Text>
                      {' · '}
                      <Text
                        accessibilityRole="link"
                        onPress={() => onOpenLegal('refunds')}
                        style={{ color: colors.blue, textDecorationLine: 'underline', fontWeight: '600' }}
                      >
                        {t('legal_refunds', 'Refunds')}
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
        visible={showSepaQrModal}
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
                {t('sepaBankTransferTitle', 'SEPA Bank Transfer (IBAN)')}
              </Text>
              <TouchableOpacity
                onPress={() => setShowSepaQrModal(false)}
                style={[styles.qrModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={18} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.qrModalAmount, { color: colors.accent }]}>
              {formatCurrency(share.totalDue, 'EUR')}
            </Text>
            <Text style={[styles.qrModalSub, { color: colors.textSecondary }]}>
              {organizerHolderName} • {organizerIban}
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
              EPC069-12 v3.1 (SCT) • Scan with your banking app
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
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    letterSpacing: 0.4,
  },
  copyIbanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  copyIbanBtnText: {
    fontSize: 12,
    fontWeight: '800',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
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
