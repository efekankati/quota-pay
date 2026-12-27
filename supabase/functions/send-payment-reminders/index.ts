import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { BillSession } from '../../../src/types/bill.ts';

interface UnsettledSplitRow {
  id: string;
  bill_id: string;
  participant_id: string;
  bills: { title: string; deleted_at: string | null };
  owed_amount: number | string;
}

interface PushTokenRow {
  id: string;
  user_id: string;
  expo_push_token: string;
  platform: string;
}

interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

const DEFAULT_EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH_SIZE = 100;

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const customPushUrl = Deno.env.get('EXPO_PUSH_API_URL')?.trim() || '';
  const isLocalGateway =
    typeof supabaseUrl === 'string' &&
    /^http:\/\/(kong|supabase_kong|127\.0\.0\.1|localhost)(:|\/|$)/i.test(supabaseUrl);
  if (isLocalGateway && !customPushUrl) {
    return new Response(
      JSON.stringify({ error: 'EXPO_PUSH_API_URL local test double required in local Supabase' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
  const expoPushUrl = customPushUrl || DEFAULT_EXPO_PUSH_URL;

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (req.headers.get('authorization') !== 'Bearer ' + serviceRoleKey) {
    return new Response('Forbidden', { status: 403 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Query all unsettled/pending splits from `bill_splits`
  const { data: splits, error: splitsError } = await supabase
    .from('bill_splits')
    .select('id, bill_id, participant_id, owed_amount, bills!inner(title, deleted_at)')
    .eq('status', 'unpaid')
    .gt('owed_amount', 0);

  if (splitsError) {
    console.error('[send-payment-reminders] Failed to query bill_splits:', splitsError.message);
    return new Response(JSON.stringify({ error: splitsError.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rows = (splits || []) as unknown as UnsettledSplitRow[];
  if (rows.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, sent: 0, cleanedTokens: 0, reason: 'No unsettled splits' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 2. Aggregate unsettled count and target deep-link bill per debtor user_id
  const debtByUser = new Map<
    string,
    { count: number; billId: string; claimId: string }
  >();

  for (const row of rows) {
    // Seat IDs need not be account IDs. Pending reports are still unpaid in SQL.
    const envelope = JSON.parse(row.bills.title);
    const bill = envelope.bill as BillSession & { expiresAt?: string; deletedAt?: string };
    if (row.bills.deleted_at || envelope.deletedAt || bill.deletedAt ||
        (bill.expiresAt && !(Date.parse(bill.expiresAt) > Date.now())) ||
        bill.removedParticipantIds?.[row.participant_id]) continue;
    const seat = bill.participants.find(p => p.id === row.participant_id);
    if (!seat || seat.isOrganizer || seat.paid || seat.status === 'paid' ||
        seat.status === 'pending_confirmation') continue;
    const userId = seat.userId;
    const amount = Number(row.owed_amount) || 0;
    if (!userId || amount <= 0) continue;

    const existing = debtByUser.get(userId);
    if (existing) {
      existing.count += 1;
    } else {
      debtByUser.set(userId, {
        count: 1,
        billId: row.bill_id,
        claimId: row.id,
      });
    }
  }

  const debtorIds = Array.from(debtByUser.keys());
  if (debtorIds.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, sent: 0, cleanedTokens: 0, reason: 'No valid debtor IDs' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 3. Join against `user_push_tokens` for users who have not muted reminders
  const { data: tokenRows, error: tokenError } = await supabase
    .from('user_push_tokens')
    .select('id, user_id, expo_push_token, platform')
    .eq('reminders_enabled', true)
    .in('user_id', debtorIds);

  if (tokenError) {
    console.error('[send-payment-reminders] Failed to query user_push_tokens:', tokenError.message);
    return new Response(JSON.stringify({ error: tokenError.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const tokens = (tokenRows || []) as PushTokenRow[];
  if (tokens.length === 0) {
    return new Response(
      JSON.stringify({ ok: true, sent: 0, cleanedTokens: 0, reason: 'No subscribed push tokens' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // 4. Build Expo push notification payloads
  const messages = tokens.flatMap((t) => {
    const summary = debtByUser.get(t.user_id);
    if (!summary) return [];

    const shareLabel = summary.count === 1 ? '1 unsettled share' : `${summary.count} unsettled shares`;
    const body = 'Open Quota Pay to review your outstanding shares.';
    const deepLinkUrl = `https://quotapay.me/pay?bill=${encodeURIComponent(summary.billId)}&claim=${encodeURIComponent(summary.claimId)}`;

    return [
      {
        to: t.expo_push_token,
        sound: 'default',
        channelId: 'payment-reminders',
        title: shareLabel,
        body,
        data: {
          route: 'pay',
          billId: summary.billId,
          claimId: summary.claimId,
          url: deepLinkUrl,
        },
      },
    ];
  });

  // 5. Send in batches of 100 and collect any DeviceNotRegistered tokens for cleanup
  let sentCount = 0;
  const invalidTokens: string[] = [];

  for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
    const batch = messages.slice(i, i + EXPO_BATCH_SIZE);
    const expoRes = await fetch(expoPushUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(batch),
    });

    if (!expoRes.ok) {
      const errText = await expoRes.text();
      console.warn('[send-payment-reminders] Expo push API error:', expoRes.status, errText);
      continue;
    }

    const parsed = (await expoRes.json()) as { data?: ExpoPushTicket[] };
    const tickets = parsed?.data || [];
    tickets.forEach((ticket, idx) => {
      if (ticket.status === 'ok') {
        sentCount += 1;
      } else if (ticket.details?.error === 'DeviceNotRegistered') {
        const badToken = batch[idx]?.to;
        if (badToken) invalidTokens.push(badToken);
      }
    });
  }

  // 6. Clean up unregistered Expo tokens
  let cleanedTokens = 0;
  if (invalidTokens.length > 0) {
    const { error: deleteErr } = await supabase
      .from('user_push_tokens')
      .delete()
      .in('expo_push_token', invalidTokens);
    if (!deleteErr) {
      cleanedTokens = invalidTokens.length;
    } else {
      console.warn('[send-payment-reminders] Failed to clean invalid tokens:', deleteErr.message);
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      debtors: debtorIds.length,
      targetedDevices: messages.length,
      sent: sentCount,
      cleanedTokens,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
