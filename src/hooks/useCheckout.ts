import { useEffect, useMemo, useState } from 'react';
import { resolveCheckout } from '../services/payment/checkout';
import { payoutOrganizerId } from '../services/payment/organizerPayout';
import { isSupabaseConfigured } from '../services/supabase/supabaseClient';
import { PayoutDetailsRecord, PayoutSyncService } from '../services/sync/PayoutSyncService';
import { useAuthStore } from '../store/useAuthStore';
import { BillSession } from '../types/bill';

export function useCheckout(bill: BillSession | undefined, participantId: string, amount: number) {
  const viewerId = useAuthStore((s) => s.user?.id);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const organizerId = payoutOrganizerId(bill);
  const billId = bill?.id;
  const requiresLookup = signedIn || Boolean(viewerId) || isSupabaseConfigured();
  const canLookup = requiresLookup && signedIn === Boolean(viewerId);
  const scope = useMemo(() => ({ billId, organizerId, viewerId }), [
    billId, organizerId, viewerId, canLookup, participantId, bill?.organizerPayoutUpdatedAt,
  ]);
  const [response, setResponse] = useState<{ scope: typeof scope; record: PayoutDetailsRecord | null }>();

  useEffect(() => {
    if (!canLookup || !scope.billId || !scope.organizerId) return;
    return PayoutSyncService.requestOrganizerPayout(scope.billId, scope.organizerId, scope.viewerId, (record) => {
      setResponse({ scope, record });
    });
  }, [scope, canLookup]);

  const payout = response?.scope === scope ? response.record : undefined;
  return useMemo(() => resolveCheckout(
    bill, participantId, amount, requiresLookup, canLookup ? payout : null
  ), [bill, participantId, amount, requiresLookup, canLookup, payout]);
}
