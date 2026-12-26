import { storedSeatKey } from '../storage/guestSession';
import { getSupabaseClient } from '../supabase/supabaseClient';

export interface PayoutDetailsRecord {
  iban?: string;
  ibanHolderName?: string;
  bankName?: string;
  revtag?: string;
  paypalUsername?: string;
  wiseTag?: string;
  updatedAt?: string;
}

export type PayoutPullStatus = 'found' | 'empty' | 'error' | 'no_session' | 'unavailable';

export interface PayoutPullResult {
  record: PayoutDetailsRecord | null;
  status: PayoutPullStatus;
  error?: string;
}

const MISSING_RESOURCE_RETRY_COOLDOWN_MS = 30_000;

class PayoutSyncServiceImpl {
  private tableUnavailableUntilMs = 0;
  private lastPullStatus: PayoutPullStatus = 'empty';
  private lastSyncError: string | null = null;

  public resetAvailability(): void {
    this.tableUnavailableUntilMs = 0;
    this.lastSyncError = null;
  }

  public getLastPullStatus(): PayoutPullStatus {
    return this.lastPullStatus;
  }

  public getLastSyncError(): string | null {
    return this.lastSyncError;
  }

  private isMissingResourceError(error: any): boolean {
    const code = String(error?.code || '');
    const msg = String(error?.message || '').toLowerCase();
    // PGRST116 means "0 rows returned" on .single(), NOT a missing table/function.
    // Do NOT match bare table/function names either, or RLS/permission errors latch sync off.
    return (
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      code === '42P01' ||
      code === '42883' ||
      msg.includes('could not find the table') ||
      msg.includes('could not find the function') ||
      (msg.includes('does not exist') &&
        (msg.includes('user_payout_details') || msg.includes('get_organizer_payout_details')))
    );
  }

  public normalizeRow(row: any): PayoutDetailsRecord | null {
    if (!row || typeof row !== 'object') return null;
    const iban =
      typeof row.iban === 'string' && row.iban.trim()
        ? row.iban.replace(/\s+/g, '').toUpperCase()
        : undefined;
    const ibanHolderName =
      typeof row.iban_holder_name === 'string' && row.iban_holder_name.trim()
        ? row.iban_holder_name.trim()
        : undefined;
    const bankName =
      typeof row.bank_name === 'string' && row.bank_name.trim() ? row.bank_name.trim() : undefined;
    const revtag =
      typeof row.revtag === 'string' && row.revtag.trim() ? row.revtag.trim() : undefined;
    const paypalUsername =
      typeof row.paypal_username === 'string' && row.paypal_username.trim()
        ? row.paypal_username.trim()
        : undefined;
    const wiseTag =
      typeof row.wisetag === 'string' && row.wisetag.trim() ? row.wisetag.trim() : undefined;
    const updatedAt =
      typeof row.updated_at === 'string' && row.updated_at.trim() ? row.updated_at.trim() : undefined;

    // A row with all columns cleared is an explicit removal, not a missing row
    // to backfill from an older local profile.
    if (!['iban', 'iban_holder_name', 'bank_name', 'revtag', 'paypal_username', 'wisetag']
      .some((key) => key in row)) {
      return null;
    }
    return { iban, ibanHolderName, bankName, revtag, paypalUsername, wiseTag, updatedAt };
  }

  /**
   * Pulls the authenticated user's own payout details from `public.user_payout_details`
   * with detailed status so callers can distinguish empty rows from errors/missing sessions.
   */
  public async pullOwnPayoutDetailsWithStatus(userId: string): Promise<PayoutPullResult> {
    if (!userId) {
      this.lastPullStatus = 'no_session';
      return { record: null, status: 'no_session', error: 'Missing user id' };
    }
    if (Date.now() < this.tableUnavailableUntilMs) {
      this.lastPullStatus = 'unavailable';
      return { record: null, status: 'unavailable', error: this.lastSyncError || 'Payout table unavailable' };
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      this.lastPullStatus = 'unavailable';
      return { record: null, status: 'unavailable', error: 'Supabase not configured' };
    }

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        const msg = sessionErr.message || 'Session lookup failed';
        this.lastPullStatus = 'error';
        this.lastSyncError = msg;
        console.warn('[PayoutSync] pullOwnPayoutDetails getSession error:', msg);
        return { record: null, status: 'error', error: msg };
      }
      if (!sessionData?.session?.user?.id || sessionData.session.user.id !== userId) {
        this.lastPullStatus = 'no_session';
        return { record: null, status: 'no_session', error: 'No matching Supabase session' };
      }

      const { data, error } = await supabase
        .from('user_payout_details')
        .select('iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag, updated_at')
        .eq('user_id', userId)
        .limit(1);

      if (error) {
        this.lastSyncError = error.message || 'Failed to load payout details';
        if (this.isMissingResourceError(error)) {
          this.tableUnavailableUntilMs = Date.now() + MISSING_RESOURCE_RETRY_COOLDOWN_MS;
          this.lastPullStatus = 'unavailable';
          return { record: null, status: 'unavailable', error: this.lastSyncError };
        }
        console.warn('[PayoutSync] pullOwnPayoutDetails error:', error.message);
        this.lastPullStatus = 'error';
        return { record: null, status: 'error', error: this.lastSyncError };
      }

      this.tableUnavailableUntilMs = 0;
      this.lastSyncError = null;
      const record = data && data.length > 0 ? this.normalizeRow(data[0]) : null;
      this.lastPullStatus = record ? 'found' : 'empty';
      return { record, status: this.lastPullStatus };
    } catch (err: any) {
      const msg = err?.message || 'Unexpected payout sync error';
      this.lastSyncError = msg;
      this.lastPullStatus = 'error';
      console.warn('[PayoutSync] pullOwnPayoutDetails exception:', err);
      return { record: null, status: 'error', error: msg };
    }
  }

  /**
   * Pulls the authenticated user's own payout details from `public.user_payout_details`
   * (strictly scoped by RLS `auth.uid()::text = user_id`).
   */
  public async pullOwnPayoutDetails(userId: string): Promise<PayoutDetailsRecord | null> {
    const result = await this.pullOwnPayoutDetailsWithStatus(userId);
    return result.record;
  }

  /**
   * Immediately persists the authenticated user's own payout details to `public.user_payout_details`.
   */
  public async upsertOwnPayoutDetails(
    userId: string,
    details: PayoutDetailsRecord
  ): Promise<boolean> {
    if (!userId || Date.now() < this.tableUnavailableUntilMs) return false;
    const supabase = getSupabaseClient();
    if (!supabase) return false;

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id || sessionData.session.user.id !== userId) {
        console.warn('[PayoutSync] upsertOwnPayoutDetails skipped: no matching Supabase session.');
        return false;
      }

      const payload = {
        user_id: userId,
        iban: details.iban ? details.iban.replace(/\s+/g, '').toUpperCase() : null,
        iban_holder_name: details.ibanHolderName?.trim() || null,
        bank_name: details.bankName?.trim() || null,
        revtag: details.revtag?.trim() || null,
        paypal_username: details.paypalUsername?.trim() || null,
        wisetag: details.wiseTag?.trim() || null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from('user_payout_details')
        .upsert(payload, { onConflict: 'user_id' });

      if (error) {
        this.lastSyncError = error.message || 'Failed to save payout details';
        if (this.isMissingResourceError(error)) {
          this.tableUnavailableUntilMs = Date.now() + MISSING_RESOURCE_RETRY_COOLDOWN_MS;
        } else {
          console.warn('[PayoutSync] upsertOwnPayoutDetails error:', error.message);
        }
        return false;
      }

      this.tableUnavailableUntilMs = 0;
      this.lastSyncError = null;
      return true;
    } catch (err: any) {
      this.lastSyncError = err?.message || 'Unexpected payout save error';
      console.warn('[PayoutSync] upsertOwnPayoutDetails exception:', err);
      return false;
    }
  }

  /** Dispose this lookup when the bill, organizer or viewer changes. */
  public requestOrganizerPayout(
    billId: string,
    organizerId: string,
    viewerId: string | undefined,
    publish: (result: PayoutDetailsRecord | null) => void
  ): () => void {
    let active = true;
    void this.fetchOrganizerPayoutDetailsForBill(billId, organizerId, viewerId).then(
      (record) => { if (active) publish(record); },
      () => { if (active) publish(null); }
    );
    return () => { active = false; };
  }

  /** Authenticated and guest checkouts both resolve the organizer through the bill. */
  public async fetchOrganizerPayoutDetailsForBill(
    billId: string,
    organizerId: string,
    viewerId?: string
  ): Promise<PayoutDetailsRecord | null> {
    if (!billId?.trim() || !organizerId?.trim() || organizerId === 'user_me') return null;
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    try {
      if (viewerId) {
        const { data: sessionData, error } = await supabase.auth.getSession();
        if (error || sessionData?.session?.user?.id !== viewerId) return null;
      }

      const seatKey = !viewerId && storedSeatKey(billId);
      const { data, error } = await supabase.functions.invoke('get-payout-details', {
        body: { billId: billId.trim(), expectedOrganizerId: organizerId, ...(seatKey ? { seatKey } : {}) },
      });

      if (error) {
        console.warn('[PayoutSync] fetchOrganizerPayoutDetailsForBill error:', error.message);
        return null;
      }

      return this.normalizeRow(data?.payout);
    } catch (err) {
      console.warn('[PayoutSync] fetchOrganizerPayoutDetailsForBill exception:', err);
      return null;
    }
  }
}

export const PayoutSyncService = new PayoutSyncServiceImpl();
