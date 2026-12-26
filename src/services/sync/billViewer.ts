import type { BillSession } from '../../types/bill';
import { calculateBillAllocation, isOrganizerParticipant } from '../../utils/settlementIntegrity';

export type Viewer =
  | { role: 'unresolved' | 'unavailable' | 'expired' | 'unbound' }
  | { role: 'organizer' }
  | { role: 'guest'; participantId: string; share: number; due: number };

export type ViewerScope = { id: string; account: string | null; sequence: number };

// Only call with a live response from the authenticated lookup. The scope is
// held in memory and invalidated before navigation, never restored from disk.
export function resolveViewer(bill: BillSession | undefined | null, scope: ViewerScope | null,
  expected: ViewerScope): Viewer {
  if (!scope || scope.id !== expected.id || scope.account !== expected.account ||
      scope.sequence !== expected.sequence) return { role: 'unresolved' };
  if (!bill || bill.id !== scope.id || ('deletedAt' in bill && bill.deletedAt)) return { role: 'unavailable' };
  if ('expiresAt' in bill && bill.expiresAt && !(Date.parse(String(bill.expiresAt)) > Date.now())) {
    return { role: 'expired' };
  }
  if (!bill.viewer) return { role: scope.account && scope.account === bill.organizerId &&
    scope.account !== 'user_me' ? 'organizer' : 'unavailable' };
  if (bill.viewer.account !== scope.account || scope.account === bill.organizerId) return { role: 'unavailable' };
  if (bill.viewer.role === 'unbound') return { role: 'unbound' };
  const id = bill.viewer.participantId;
  const seat = bill.participants.find(p => p.id === id);
  if (!id || !seat || isOrganizerParticipant(bill, seat) || bill.removedParticipantIds?.[id] ||
      (seat.userId && seat.userId !== scope.account)) return { role: 'unavailable' };
  const amount = calculateBillAllocation(bill).byParticipantId[id];
  return { role: 'guest', participantId: id, share: amount.totalDue, due: amount.remainingDue };
}

export function invitationRoute(viewer: Viewer, bill: BillSession, paymentHint?: string) {
  if (viewer.role === 'organizer') return 'summary';
  if (viewer.role === 'unbound') return 'guest_claim';
  if (viewer.role !== 'guest') return null;
  const seat = bill.participants.find(p => p.id === viewer.participantId);
  if (seat?.status === 'paid' || seat?.status === 'pending_confirmation') return 'summary';
  return paymentHint === viewer.participantId && viewer.due > 0 ? 'payment' : 'guest_claim';
}
