import type { BillSession, P2PPaymentMethod } from '../../types/bill';
import type { PayoutDetailsRecord } from '../sync/PayoutSyncService';
import { normalizePaymentHandles } from '../auth/AuthService';
import { isExactPaymentAmount, sepaInstructions } from './P2PPaymentService';
import { billPayout, payoutOrganizerId } from './organizerPayout';

/**
 * The bill-scoped lookup is authoritative for connected checkouts, including guests.
 * Only a standalone guest without a configured backend uses the bill snapshot.
 */
export function resolveCheckout(
  bill: BillSession | undefined,
  participantId: string,
  amount: number,
  requiresLookup: boolean,
  lookup: PayoutDetailsRecord | null | undefined
) {
  const currency = typeof bill?.currency === 'string' ? bill.currency.trim().toUpperCase() : '';
  const note = bill?.restaurantName ? `${bill.restaurantName} - Quota` : 'Quota Bill';
  const hasRecipient = bill?.id && participantId && payoutOrganizerId(bill) &&
    bill.participants.some((p) => p.id === participantId);
  const recipient = hasRecipient ? (requiresLookup ? lookup : billPayout(bill)) : null;
  const exact = isExactPaymentAmount(amount, currency);
  const handles = recipient && exact ? normalizePaymentHandles({
    revolutTag: recipient.revtag,
    paypalUsername: recipient.paypalUsername,
    wiseTag: recipient.wiseTag,
  }) : undefined;
  const transfer = recipient?.iban && recipient.ibanHolderName
    ? sepaInstructions({
        iban: recipient.iban,
        beneficiaryName: recipient.ibanHolderName,
        currency,
        amount,
        reference: note,
      })
    : null;

  function notice() {
    if (recipient === undefined) return 'paymentRecipientLoading';
    if (!recipient) return 'paymentRecipientUnavailable';
    if (!exact) return 'paymentAmountUnavailable';
    if (currency !== 'EUR') return 'sepaEuroOnly';
    if (!recipient.iban && !handles) return 'noPayoutMethodsConfigured';
    if (!transfer) return 'sepaDetailsMissing';
    return null;
  }

  function available(method: P2PPaymentMethod | null) {
    switch (method) {
      case 'revolut': return Boolean(handles?.revolutTag);
      case 'paypal': return Boolean(handles?.paypalUsername);
      case 'wise': return Boolean(handles?.wiseTag);
      case 'sepa': return Boolean(transfer);
      default: return false;
    }
  }

  return { currency, note, handles, transfer, bankName: recipient?.bankName, notice: notice(), available };
}
