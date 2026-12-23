import { useLayoutEffect, useRef, useState } from 'react';
import { StripeService } from '../services/payment/StripeService';
import { BillSyncService } from '../services/sync/BillSyncService';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { useBillStore } from '../store/useBillStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { useCheckout } from './useCheckout';
import { useHaptics } from './useHaptics';

export function usePaymentSheet(billId: string, participantId: string) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { markParticipantPaid, getBillShareBreakdown, bills } = useBillStore();
  const { t } = useLanguageStore();
  const { successNotification, errorNotification, heavyImpact } = useHaptics();

  const bill = bills.find((b) => b.id === billId);
  const share = getBillShareBreakdown(billId, participantId);

  const checkout = useCheckout(bill, participantId, share.totalDue);
  const current = useRef<typeof checkout | null>(null);
  useLayoutEffect(() => {
    current.current = checkout;
    setIsProcessing(false);
    setErrorMessage(null);
    return () => { current.current = null; };
  }, [checkout]);

  const requireTransfer = () => {
    if (checkout !== current.current || !checkout.transfer) {
      throw new Error(t(checkout.notice || 'paymentRecipientUnavailable', { currency: checkout.currency }));
    }
    return checkout.transfer;
  };

  /**
   * Triggers Apple Pay Direct Transfer to Organizer's Bank / IBAN
   */
  const payWithApplePay = async (): Promise<boolean> => {
    setIsProcessing(true);
    setErrorMessage(null);
    heavyImpact();

    try {
      const { beneficiaryName: recipientName } = requireTransfer();
      await StripeService.initialize();
      requireTransfer();
      const idempotencyKey = StripeService.generateIdempotencyKey(billId, participantId);
      const amountInCents = Math.round(share.totalDue * 100);

      const intent = await StripeService.createPaymentIntent({
        billId,
        participantId,
        amountInCents,
        currency: 'EUR',
        idempotencyKey,
        statementDescriptor: `${recipientName.slice(0, 14).toUpperCase()}`,
      });

      const applePayConfig = StripeService.getApplePayConfig(
        [recipientName, checkout.bankName].filter(Boolean).join(' • '),
        share.totalDue
      );

      requireTransfer();
      const sheetResult = await StripeService.presentPaymentSheet(
        intent.clientSecret,
        applePayConfig,
        'apple_pay'
      );

      if (current.current !== checkout) return false;
      if (sheetResult.success) {
        const participant = bill?.participants.find((p) => p.id === participantId);
        DeepLinkService.saveGuestTabSession(billId, {
          participantId,
          screen: 'summary',
        });
        markParticipantPaid(billId, participantId, 'apple_pay', share.totalDue);
        BillSyncService.markSplitPaidInCloud(
          billId,
          participantId,
          participant?.splitId || '',
          share.totalDue,
          'apple_pay'
        ).catch(() => {});
        successNotification();
        return true;
      } else {
        throw new Error(sheetResult.error?.message || 'Apple Pay payment cancelled.');
      }
    } catch (error: any) {
      if (current.current !== checkout) return false;
      errorNotification();
      setErrorMessage(error.message || 'Error during Apple Pay transaction.');
      return false;
    } finally {
      if (current.current === checkout) setIsProcessing(false);
    }
  };

  /**
   * Triggers Google Pay Direct Transfer to Organizer's Bank / IBAN
   */
  const payWithGooglePay = async (): Promise<boolean> => {
    setIsProcessing(true);
    setErrorMessage(null);
    heavyImpact();

    try {
      const { beneficiaryName: recipientName } = requireTransfer();
      await StripeService.initialize();
      requireTransfer();
      const idempotencyKey = StripeService.generateIdempotencyKey(billId, participantId);
      const amountInCents = Math.round(share.totalDue * 100);

      const intent = await StripeService.createPaymentIntent({
        billId,
        participantId,
        amountInCents,
        currency: 'EUR',
        idempotencyKey,
        statementDescriptor: `${recipientName.slice(0, 14).toUpperCase()}`,
      });

      const applePayConfig = StripeService.getApplePayConfig(
        [recipientName, checkout.bankName].filter(Boolean).join(' • '),
        share.totalDue
      );

      requireTransfer();
      const sheetResult = await StripeService.presentPaymentSheet(
        intent.clientSecret,
        applePayConfig,
        'google_pay'
      );

      if (current.current !== checkout) return false;
      if (sheetResult.success) {
        const participant = bill?.participants.find((p) => p.id === participantId);
        DeepLinkService.saveGuestTabSession(billId, {
          participantId,
          screen: 'summary',
        });
        markParticipantPaid(billId, participantId, 'google_pay', share.totalDue);
        BillSyncService.markSplitPaidInCloud(
          billId,
          participantId,
          participant?.splitId || '',
          share.totalDue,
          'google_pay'
        ).catch(() => {});
        successNotification();
        return true;
      } else {
        throw new Error(sheetResult.error?.message || 'Google Pay payment cancelled.');
      }
    } catch (error: any) {
      if (current.current !== checkout) return false;
      errorNotification();
      setErrorMessage(error.message || 'Error during Google Pay transaction.');
      return false;
    } finally {
      if (current.current === checkout) setIsProcessing(false);
    }
  };

  // Bills have no organizer Satispay business ID. A beneficiary name is not that ID.
  const payWithSatispay = async (): Promise<boolean> => {
    setErrorMessage(t('paymentRecipientUnavailable'));
    return false;
  };

  /**
   * Triggers Direct SEPA IBAN Instant Transfer to Organizer's IBAN
   */
  const payWithSepaIban = async (_iban?: string): Promise<boolean> => {
    setIsProcessing(true);
    setErrorMessage(null);
    heavyImpact();

    try {
      requireTransfer();
      await new Promise((resolve) => setTimeout(resolve, 150));
      requireTransfer();
      const participant = bill?.participants.find((p) => p.id === participantId);
      DeepLinkService.saveGuestTabSession(billId, {
        participantId,
        screen: 'summary',
      });
      markParticipantPaid(billId, participantId, 'sepa_iban', share.totalDue);
      BillSyncService.markSplitPaidInCloud(
        billId,
        participantId,
        participant?.splitId || '',
        share.totalDue,
        'sepa_iban'
      ).catch(() => {});
      successNotification();
      return true;
    } catch (error: any) {
      if (current.current !== checkout) return false;
      errorNotification();
      setErrorMessage(error.message || 'Unable to execute SEPA instant transfer.');
      return false;
    } finally {
      if (current.current === checkout) setIsProcessing(false);
    }
  };

  return {
    isProcessing,
    errorMessage,
    share,
    payWithApplePay,
    payWithGooglePay,
    payWithSatispay,
    payWithSepaIban,
  };
}
