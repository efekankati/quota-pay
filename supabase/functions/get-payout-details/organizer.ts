/** The client may narrow a bill lookup, but can never choose a payout account. */
export function resolvePayoutOrganizer(
  billId: string,
  bill: Record<string, unknown>,
  columnOwner: unknown,
  expectedOrganizerId?: string
): string | null {
  const owner = typeof bill.organizerId === 'string' ? bill.organizerId.trim() : '';
  const storedOwner = typeof columnOwner === 'string' ? columnOwner.trim() : '';
  if (bill.id !== billId || !owner || owner === 'user_me') return null;
  if (storedOwner && storedOwner !== owner) return null;
  if (expectedOrganizerId !== undefined && expectedOrganizerId !== owner) return null;
  return owner;
}
