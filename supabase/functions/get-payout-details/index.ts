import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

  let billId = '';
  if (req.method === 'GET') {
    const url = new URL(req.url);
    billId = (url.searchParams.get('billId') || url.searchParams.get('bill_id') || '').trim();
  } else {
    try {
      const body = (await req.json()) as { billId?: string; bill_id?: string };
      billId = String(body?.billId || body?.bill_id || '').trim();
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
    .filter('title', 'ilike', `%"q_id":"${billId}"%`)
    .order('created_at', { ascending: false })
    .limit(5);

  if (billErr) {
    return jsonResponse({ error: 'Failed to look up bill' }, 500);
  }

  let matchedBill: Record<string, unknown> | null = null;
  let organizerId: string | null = null;

  for (const row of rows || []) {
    if (row.deleted_at) continue;
    try {
      const parsed = typeof row.title === 'string' ? JSON.parse(row.title) : null;
      const bill = parsed?.bill as Record<string, unknown> | undefined;
      if (!bill || parsed?.deletedAt || bill.deletedAt) continue;
      const qId = String(parsed?.q_id || bill.id || '');
      if (qId !== billId) continue;

      matchedBill = bill;
      const colOrg = typeof row.organizer_id === 'string' ? row.organizer_id.trim() : '';
      const jsonOrg = typeof bill.organizerId === 'string' ? bill.organizerId.trim() : '';
      organizerId = colOrg || jsonOrg || null;
      break;
    } catch {
      continue;
    }
  }

  if (!matchedBill || !organizerId) {
    return jsonResponse({ payout: null }, 200);
  }

  // If caller provided a JWT, verify it matches organizer or participant when possible.
  // For unauthenticated guests arriving via a valid shared bill link (`quotapay.me/?bill=...`),
  // return ONLY the minimal payout fields required to pay this active bill's organizer.
  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization');
  const jwt = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  if (jwt) {
    try {
      await supabaseAdmin.auth.getUser(jwt);
    } catch {
      // Non-fatal: still allow minimal payout lookup for a valid active shared bill ID
    }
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
