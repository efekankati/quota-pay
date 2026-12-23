import type { BillSession } from '../../types/bill';
import type { PayoutDetailsRecord } from '../sync/PayoutSyncService';
import { organizerIban } from './SepaPayoutService';

/** A seat alias, a matching email or membership alone cannot establish payout ownership. */
export function payoutOrganizerId(bill?: BillSession): string | undefined {
  if (!bill || typeof bill.organizerId !== 'string') return undefined;
  const id = bill.organizerId.trim();
  if (!id || id === 'user_me' || !Array.isArray(bill.participants)) return undefined;
  const hosts = bill.participants.filter((p) => p.isOrganizer);
  // A compact 'user_me' seat can coexist with its cloud seat after a merge.
  // Every explicit account must still match the bill's one canonical organizer.
  const consistent = hosts.length > 0 && hosts.every((host) =>
    host.userId ? host.userId === id : host.id === id || host.id === 'user_me'
  );
  return consistent ? id : undefined;
}

/** Replace the entire destination, including explicitly removed fields, as a unit. */
export function organizerPayoutFields(details: PayoutDetailsRecord) {
  const iban = organizerIban(details.iban);
  return {
    organizerIban: iban,
    organizerAccountHolder: iban ? details.ibanHolderName?.trim() || undefined : undefined,
    organizerBankName: iban ? details.bankName?.trim() || undefined : undefined,
    organizerRevolutTag: details.revtag?.trim() || undefined,
    organizerPaypalUsername: details.paypalUsername?.trim() || undefined,
    organizerWiseTag: details.wiseTag?.trim() || undefined,
  };
}

export function billPayout(bill: BillSession): PayoutDetailsRecord {
  if (!payoutOrganizerId(bill)) return {};
  return {
    iban: bill.organizerIban,
    ibanHolderName: bill.organizerAccountHolder,
    bankName: bill.organizerBankName,
    revtag: bill.organizerRevolutTag,
    paypalUsername: bill.organizerPaypalUsername,
    wiseTag: bill.organizerWiseTag,
  };
}
