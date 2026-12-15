import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ShieldCheck, UtensilsCrossed, Zap, Copy, Check, Building2 } from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { useConsentStore } from '../store/useConsentStore';
import { StripeService } from '../services/payment/StripeService';
import { Header } from '../components/common/Header';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { SplitCalculationSummary } from '../components/payment/SplitCalculationSummary';
import { ApplePayButton } from '../components/payment/ApplePayButton';
import { GooglePayButton } from '../components/payment/GooglePayButton';
import { SatispayButton } from '../components/payment/SatispayButton';
import { usePaymentSheet } from '../hooks/usePaymentSheet';
import { useHaptics } from '../hooks/useHaptics';
import { showAppAlert, useAlertStore } from '../store/useAlertStore';
import { BillSyncService } from '../services/sync/BillSyncService';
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
  const { t } = useLanguageStore();
  const { bills, setTipPercentage, setTipCustomAmount, upsertBill } = useBillStore();
  const { user } = useAuthStore();
  const { paymentSdksAllowed } = useConsentStore();
  const { isVisible: isAlertVisible } = useAlertStore();
  const { successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceGutter } = useResponsiveLayout();
  const [ibanCopied, setIbanCopied] = useState(false);
  const ibanCopyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (Platform.OS !== 'web' || paymentSdksAllowed) {
      StripeService.initialize().catch((err) =>
        console.warn('[Stripe] Checkout initialization notice:', err)
      );
    }
    return () => {
      if (ibanCopyTimerRef.current) {
        clearTimeout(ibanCopyTimerRef.current);
      }
    };
  }, [paymentSdksAllowed]);
  const {
    isProcessing,
    errorMessage,
    share,
    payWithApplePay,
    payWithGooglePay,
    payWithSatispay,
    payWithSepaIban,
  } = usePaymentSheet(billId, participantId);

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
  const participant = bill?.participants.find((p) => p.id === participantId);

  // Pull live bill on mount & auto-route already-paid participants to Table Summary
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
    return () => {
      isMounted = false;
    };
  }, [billId, upsertBill]);

  React.useEffect(() => {
    if (participant?.status === 'paid' && !isProcessing && !isAlertVisible) {
      const timer = setTimeout(() => {
        onPaymentSuccess(billId);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [participant?.status, isProcessing, isAlertVisible, billId, onPaymentSuccess]);
  const organizerParticipant = bill?.participants.find(
    (p) => Boolean(p.isOrganizer) || p.id === bill?.organizerId || p.id === 'user_me'
  );
  const isOrganizer =
    Boolean(participant?.isOrganizer) ||
    participantId === bill?.organizerId ||
    participantId === 'user_me';

  const organizerIban =
    bill?.organizerIban ||
    user?.bankAccount?.iban ||
    'IT60X0542811101000000123456';
  const organizerBankName =
    bill?.organizerBankName ||
    user?.bankAccount?.bankName ||
    'Intesa Sanpaolo S.p.A.';
  const organizerHolderName =
    bill?.organizerAccountHolder ||
    organizerParticipant?.name?.replace(/\s*\(Organizer\)/i, '') ||
    user?.bankAccount?.accountHolder ||
    user?.fullName ||
    'Organizer';

  const handleCopyOrganizerIban = async () => {
    successNotification();
    await Clipboard.setStringAsync(organizerIban);
    setIbanCopied(true);
    if (ibanCopyTimerRef.current) {
      clearTimeout(ibanCopyTimerRef.current);
    }
    ibanCopyTimerRef.current = setTimeout(() => setIbanCopied(false), 2400);
  };

  const directRecipientSummary = `€${share.totalDue.toFixed(2)} → ${organizerHolderName} (${organizerBankName} • ${organizerIban.slice(0, 10)}...)`;

  const handleApplePay = async () => {
    const success = await payWithApplePay();
    if (success) {
      showAppAlert(
        t('applePaySuccessTitle'),
        directRecipientSummary,
        [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
        'success'
      );
    }
  };

  const handleGooglePay = async () => {
    const success = await payWithGooglePay();
    if (success) {
      showAppAlert(
        t('googlePaySuccessTitle'),
        directRecipientSummary,
        [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
        'success'
      );
    }
  };

  const handleSatispay = async () => {
    const success = await payWithSatispay();
    if (success) {
      showAppAlert(
        t('satispaySuccessTitle'),
        directRecipientSummary,
        [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
        'success'
      );
    }
  };

  const handleSepaTransfer = async () => {
    const success = await payWithSepaIban(organizerIban);
    if (success) {
      showAppAlert(
        t('sepaTransferSentTitle'),
        directRecipientSummary,
        [{ text: t('viewTableSummaryCta'), onPress: () => onPaymentSuccess(billId) }],
        'zap'
      );
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title="Quota"
        subtitle={bill?.restaurantName || 'Restaurant'}
        showBack={!isGuestBrowser}
        onBack={onBack}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && {
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
          },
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
              <SplitCalculationSummary
                share={share}
                tipPercentage={bill?.tipPercentage || 0}
                tipCustomAmount={bill?.tipCustomAmount}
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
                        {t('checkoutCopertoTitle', { amount: `€${share.copertoShare.toFixed(2)}` })}
                      </Text>
                      <Text style={[styles.copertoNoticeDesc, { color: colors.textPrimary }]}>
                        {t('checkoutCopertoDesc', {
                          amount: `€${share.copertoShare.toFixed(2)}`,
                          total: `€${bill.taxSummary.copertoTotal.toFixed(2)}`,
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
              {/* Error message banner if any */}
              {errorMessage && (
                <View
                  style={[
                    styles.errorCard,
                    isWideWeb && { marginHorizontal: 0 },
                    { backgroundColor: colors.crimsonLight, borderColor: colors.crimson },
                  ]}
                >
                  <Text style={[styles.errorText, { color: colors.crimson }]}>
                    {errorMessage}
                  </Text>
                </View>
              )}

              {/* Payment Methods Section Header (Direct to Organizer's Bank / IBAN) */}
              <View style={[styles.paymentSectionHeader, isWideWeb && { marginHorizontal: 0 }]}>
                <Text style={[styles.paymentTitle, { color: colors.textSecondary }]}>
                  {t('instantPaymentMethodHeader')} • {organizerHolderName.toUpperCase()} ({organizerBankName})
                </Text>
              </View>

              {/* Native Apple Pay Button (Guideline 3.1.5 Compliant) */}
              {(Platform.OS === 'ios' || Platform.OS === 'web') && (
                <ApplePayButton
                  amount={share.totalDue}
                  onPress={handleApplePay}
                  isLoading={isProcessing}
                  noHorizontalMargin={isWideWeb}
                />
              )}

              {/* Native Google Pay Button */}
              {(Platform.OS === 'android' || Platform.OS === 'web') && (
                <GooglePayButton
                  testID="payment-google-pay-btn"
                  amount={share.totalDue}
                  onPress={handleGooglePay}
                  isLoading={isProcessing}
                  noHorizontalMargin={isWideWeb}
                />
              )}

              {/* Direct Italian Satispay deep link fallback */}
              <SatispayButton
                testID="payment-satispay-btn"
                amount={share.totalDue}
                onPress={handleSatispay}
                isLoading={isProcessing}
                noHorizontalMargin={isWideWeb}
              />

              {/* SEPA Instant IBAN Bank Transfer Option */}
              <TouchableOpacity
                testID="payment-sepa-btn"
                activeOpacity={0.85}
                onPress={handleSepaTransfer}
                disabled={isProcessing}
                style={[
                  styles.sepaPayButton,
                  isWideWeb && { marginHorizontal: 0 },
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <View style={[styles.sepaIconCircle, { backgroundColor: colors.accentLight }]}>
                  <Zap size={18} color={colors.accent} strokeWidth={2.5} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sepaPayTitle, { color: colors.textPrimary }]}>
                    {t('sepaInstantBtnTitle')}
                  </Text>
                  <Text style={[styles.sepaPaySubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                    {organizerHolderName} • {organizerBankName}
                  </Text>
                </View>
                <Text style={[styles.sepaPayAmount, { color: colors.accent }]}>
                  €{share.totalDue.toFixed(2)}
                </Text>
              </TouchableOpacity>

              {/* Organizer IBAN Direct Copy Card underneath the payment options */}
              <View
                style={[
                  styles.organizerIbanCard,
                  isWideWeb && { marginHorizontal: 0, marginBottom: SPACING.sm },
                  {
                    backgroundColor: isWideWeb ? colors.background : colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.organizerIbanHeader}>
                  <View style={[styles.ibanIconCircle, { backgroundColor: colors.surfaceElevated }]}>
                    <Building2 size={16} color={colors.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.organizerIbanLabel, { color: colors.textSecondary }]}>
                      {t('organizerIbanLabel')}
                    </Text>
                    <Text
                      style={[styles.organizerIbanHolder, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {organizerHolderName} • {organizerBankName}
                    </Text>
                  </View>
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
                          {t('ibanCopiedBtn')}
                        </Text>
                      </>
                    ) : (
                      <>
                        <Copy size={14} color="#FFFFFF" strokeWidth={2.4} />
                        <Text numberOfLines={1} style={[styles.copyIbanBtnText, { color: '#FFFFFF' }]}>
                          {t('copyIbanBtn')}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </View>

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
});
