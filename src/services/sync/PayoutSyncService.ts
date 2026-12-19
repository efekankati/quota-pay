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

class PayoutSyncServiceImpl {
  private tableAvailable: boolean | null = null;
  private rpcAvailable: boolean | null = null;

  private isMissingResourceError(error: any): boolean {
    const code = String(error?.code || '');
    const msg = String(error?.message || '');
    return (
      code === 'PGRST205' ||
      code === 'PGRST202' ||
      code === 'PGRST116' ||
      code === '42P01' ||
      code === '42883' ||
      msg.includes('user_payout_details') ||
      msg.includes('get_organizer_payout_details')
    );
  }

  private normalizeRow(row: any): PayoutDetailsRecord | null {
    if (!row || typeof row !== 'object') return null;
    const iban = typeof row.iban === 'string' && row.iban.trim() ? row.iban.replace(/\s+/g, '').toUpperCase() : undefined;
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

    if (!iban && !ibanHolderName && !revtag && !paypalUsername && !wiseTag) {
      return null;
    }
    return { iban, ibanHolderName, bankName, revtag, paypalUsername, wiseTag, updatedAt };
  }

  /**
   * Pulls the authenticated user's own payout details from `public.user_payout_details`
   * (strictly scoped by RLS `auth.uid()::text = user_id`).
   */
  public async pullOwnPayoutDetails(userId: string): Promise<PayoutDetailsRecord | null> {
    if (!userId || this.tableAvailable === false) return null;
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id || sessionData.session.user.id !== userId) {
        return null;
      }

      const { data, error } = await supabase
        .from('user_payout_details')
        .select('iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag, updated_at')
        .eq('user_id', userId)
        .limit(1);

      if (error) {
        if (this.isMissingResourceError(error)) {
          this.tableAvailable = false;
        } else {
          console.warn('[PayoutSync] pullOwnPayoutDetails error:', error.message);
        }
        return null;
      }

      this.tableAvailable = true;
      return data && data.length > 0 ? this.normalizeRow(data[0]) : null;
    } catch (err) {
      console.warn('[PayoutSync] pullOwnPayoutDetails exception:', err);
      return null;
    }
  }

  /**
   * Immediately persists the authenticated user's own payout details to `public.user_payout_details`.
   */
  public async upsertOwnPayoutDetails(
    userId: string,
    details: PayoutDetailsRecord
  ): Promise<boolean> {
    if (!userId || this.tableAvailable === false) return false;
    const supabase = getSupabaseClient();
    if (!supabase) return false;

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id || sessionData.session.user.id !== userId) {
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
        if (this.isMissingResourceError(error)) {
          this.tableAvailable = false;
        } else {
          console.warn('[PayoutSync] upsertOwnPayoutDetails error:', error.message);
        }
        return false;
      }

      this.tableAvailable = true;
      return true;
    } catch (err) {
      console.warn('[PayoutSync] upsertOwnPayoutDetails exception:', err);
      return false;
    }
  }

  /**
   * Calls table-scoped SECURITY DEFINER RPC `get_organizer_payout_details(p_bill_id)`.
   * Returns organizer payout details ONLY if the caller is the organizer or a joined participant.
   */
  public async fetchOrganizerPayoutDetailsForBill(
    billId: string
  ): Promise<PayoutDetailsRecord | null> {
    if (!billId || this.rpcAvailable === false) return null;
    const supabase = getSupabaseClient();
    if (!supabase) return null;

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session?.user?.id) {
        return null;
      }

      const { data, error } = await supabase.rpc('get_organizer_payout_details', {
        p_bill_id: billId,
      });

      if (error) {
        if (this.isMissingResourceError(error)) {
          this.rpcAvailable = false;
        } else {
          console.warn('[PayoutSync] fetchOrganizerPayoutDetailsForBill error:', error.message);
        }
        return null;
      }

      this.rpcAvailable = true;
      const row = Array.isArray(data) ? data[0] : data;
      return this.normalizeRow(row);
    } catch (err) {
      console.warn('[PayoutSync] fetchOrganizerPayoutDetailsForBill exception:', err);
      return null;
    }
  }
}

export const PayoutSyncService = new PayoutSyncServiceImpl();
