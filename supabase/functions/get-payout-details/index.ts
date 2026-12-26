import { identify, ownsSeat } from '../_shared/actor.ts';
import type { BillSession } from '../../../src/types/bill.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { resolvePayoutOrganizer } from './organizer.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function normalizePayoutRow(row: Record<string, unknown> | null | undefined) {
  if (!row || typeof row !== 'object') return null;
  const pick = (k: string) =>
    typeof row[k] === 'string' && (row[k] as string).trim()
      ? (row[k] as string).trim()
      : null;

  const ibanRaw = pick('iban');
  const payout = {
    iban: ibanRaw ? ibanRaw.replace(/\s+/g, '').toUpperCase() : null,
    iban_holder_name: pick('iban_holder_name'),
    bank_name: pick('bank_name'),
    revtag: pick('revtag'),
    paypal_username: pick('paypal_username'),
    wisetag: pick('wisetag'),
  };

  if (
    !payout.iban &&
    !payout.iban_holder_name &&
    !payout.bank_name &&
    !payout.revtag &&
    !payout.paypal_username &&
    !payout.wisetag
  ) {
    return null;
  }
  return payout;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  let seatKey: unknown;
  let billId = '';
  let expectedOrganizerId: string | undefined;
  if (req.method === 'GET') {
    const url = new URL(req.url);
    billId = (url.searchParams.get('billId') || url.searchParams.get('bill_id') || '').trim();
  } else {
    try {
      const body = (await req.json()) as { billId?: string; bill_id?: string; expectedOrganizerId?: string; seatKey?: string };
      seatKey = body.seatKey;
      billId = String(body?.billId || body?.bill_id || '').trim();
      expectedOrganizerId = body?.expectedOrganizerId;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }
  }

  if (!billId || !SAFE_ID_RE.test(billId)) {
    return jsonResponse({ error: 'Invalid bill identifier' }, 400);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Resolve exact active bill by q_id (no wildcards or enumeration)
  const { data: rows, error: billErr } = await supabaseAdmin
    .from('bills')
    .select('id, title, organizer_id, deleted_at')
    .eq('sync_id', billId)
    .order('created_at', { ascending: false })
    .limit(5);

  if (billErr) {
    return jsonResponse({ error: 'Failed to look up bill' }, 500);
  }

  const actor = await identify(supabaseAdmin, req, { seatKey });
  let organizerId: string | null = null;

  for (const row of rows || []) {
    if (row.deleted_at) continue;
    try {
      const parsed = typeof row.title === 'string' ? JSON.parse(row.title) : null;
      const bill = parsed?.bill as Record<string, unknown> | undefined;
      if (!bill || parsed?.deletedAt || bill.deletedAt) continue;
      const qId = String(parsed?.q_id || bill.id || '');
      if (qId !== billId) continue;

      const session = bill as unknown as BillSession & { expiresAt?: string };
      if (!row.organizer_id || (session.expiresAt && !(Date.parse(session.expiresAt) > Date.now()))) continue;
      if (actor.id !== row.organizer_id) {
        const seats = session.participants.filter(p => !p.isOrganizer && p.id !== session.organizerId &&
          !session.removedParticipantIds?.[p.id] && ownsSeat(p, actor));
        if (seats.length !== 1) continue;
      }
      organizerId = resolvePayoutOrganizer(billId, bill, row.organizer_id, expectedOrganizerId);
      break;
    } catch {
      continue;
    }
  }

  if (!organizerId) {
    return jsonResponse({ payout: null }, 200);
  }

  const { data: payoutRow, error: payoutErr } = await supabaseAdmin
    .from('user_payout_details')
    .select('iban, iban_holder_name, bank_name, revtag, paypal_username, wisetag')
    .eq('user_id', organizerId)
    .limit(1)
    .maybeSingle();

  if (payoutErr) {
    return jsonResponse({ error: 'Failed to load payout details' }, 500);
  }

  return jsonResponse(
    { payout: normalizePayoutRow(payoutRow as Record<string, unknown> | null) },
    200
  );
});
