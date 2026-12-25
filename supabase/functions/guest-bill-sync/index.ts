import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isSafeId(val: unknown): val is string {
  return typeof val === 'string' && SAFE_ID_RE.test(val.trim());
}

/**
 * Strips any host-controlled/immutable fields from an incoming guest bill payload
 * so guests can only claim items, add their own guest participant row, and update
 * their own payment claim status — never hijack `organizerId`, delete the bill,
 * or rewrite receipt metadata.
 */
function sanitizeGuestBillPatch(
  existingBill: Record<string, unknown>,
  incomingBill: Record<string, unknown>
): Record<string, unknown> {
  const safe: Record<string, unknown> = {
    ...existingBill,
    updatedAt: new Date().toISOString(),
  };

  if (Array.isArray(incomingBill.participants)) {
    const existingParticipants = Array.isArray(existingBill.participants)
      ? (existingBill.participants as Array<Record<string, unknown>>)
      : [];
    const incomingParticipants = incomingBill.participants as Array<Record<string, unknown>>;

    const byId = new Map<string, Record<string, unknown>>();
    for (const p of existingParticipants) {
      if (p && typeof p.id === 'string') {
        byId.set(p.id, { ...p });
      }
    }

    for (const p of incomingParticipants) {
      if (!p || typeof p.id !== 'string' || !p.id.trim()) continue;
      const prev = byId.get(p.id);
      if (prev) {
        // Never allow guests to escalate someone to organizer or alter another participant's userId binding
        byId.set(p.id, {
          ...prev,
          name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : prev.name,
          status: typeof p.status === 'string' ? p.status : prev.status,
          paid: typeof p.paid === 'boolean' ? p.paid : prev.paid,
          paidAmount: typeof p.paidAmount === 'number' ? p.paidAmount : prev.paidAmount,
          paidAt: typeof p.paidAt === 'string' ? p.paidAt : prev.paidAt,
          paymentMethod:
            typeof p.paymentMethod === 'string' ? p.paymentMethod : prev.paymentMethod,
          owedAmount: typeof p.owedAmount === 'number' ? p.owedAmount : prev.owedAmount,
          userId: prev.userId ?? (typeof p.userId === 'string' ? p.userId : undefined),
          email: prev.email ?? (typeof p.email === 'string' ? p.email : undefined),
          avatarUrl: prev.avatarUrl ?? (typeof p.avatarUrl === 'string' ? p.avatarUrl : undefined),
          isOrganizer: Boolean(prev.isOrganizer),
        });
      } else {
        // Newly joined guest participant (cannot claim organizer role)
        byId.set(p.id, {
          ...p,
          isOrganizer: false,
        });
      }
    }

    safe.participants = Array.from(byId.values());
  }

  if (Array.isArray(incomingBill.items)) {
    const existingItems = Array.isArray(existingBill.items)
      ? (existingBill.items as Array<Record<string, unknown>>)
      : [];
    const incomingById = new Map<string, Record<string, unknown>>();
    for (const it of incomingBill.items as Array<Record<string, unknown>>) {
      if (it && typeof it.id === 'string') {
        incomingById.set(it.id, it);
      }
    }
    // Preserve host-defined item prices, names, quantities; allow only claim assignments
    safe.items = existingItems.map((it) => {
      const patch = typeof it.id === 'string' ? incomingById.get(it.id) : undefined;
      if (!patch) return it;
      return {
        ...it,
        assignedParticipantIds: Array.isArray(patch.assignedParticipantIds)
          ? patch.assignedParticipantIds.filter((id) => typeof id === 'string')
          : it.assignedParticipantIds,
        claimedQuantities:
          patch.claimedQuantities && typeof patch.claimedQuantities === 'object'
            ? patch.claimedQuantities
            : it.claimedQuantities,
      };
    });
  }

  if (Array.isArray(incomingBill.includedParticipantIds)) {
    safe.includedParticipantIds = incomingBill.includedParticipantIds.filter(
      (id) => typeof id === 'string'
    );
  }

  // Explicitly preserve host-owned immutable fields
  safe.id = existingBill.id;
  safe.organizerId = existingBill.organizerId;
  safe.organizerEmail = existingBill.organizerEmail;
  safe.createdAt = existingBill.createdAt;
  safe.deletedAt = undefined;
  safe.title = existingBill.title;
  safe.restaurantName = existingBill.restaurantName;
  safe.receiptCategory = existingBill.receiptCategory;
  safe.billDiscounts = existingBill.billDiscounts;
  safe.discountTotal = existingBill.discountTotal;
  safe.currency = existingBill.currency;
  safe.receiptImageUrl = existingBill.receiptImageUrl;

  return safe;
}

async function findActiveBillRow(
  supabaseAdmin: ReturnType<typeof createClient>,
  billId: string
): Promise<{
  id: string | number;
  title: string;
  organizer_id: string | null;
  bill: Record<string, unknown>;
} | null> {
  const { data: rows, error } = await supabaseAdmin
    .from('bills')
    .select('id, title, organizer_id, deleted_at')
    .filter('title', 'ilike', `%"q_id":"${billId}"%`)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error || !Array.isArray(rows)) return null;

  for (const row of rows) {
    if (row.deleted_at) continue;
    try {
      const parsed = typeof row.title === 'string' ? JSON.parse(row.title) : null;
      const bill = parsed?.bill as Record<string, unknown> | undefined;
      if (!bill || parsed?.deletedAt || bill.deletedAt) continue;
      const qId = String(parsed?.q_id || bill.id || '');
      if (qId !== billId) continue;

      return {
        id: row.id,
        title: row.title,
        organizer_id: typeof row.organizer_id === 'string' ? row.organizer_id : null,
        bill,
      };
    } catch {
      continue;
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const action = String(body.action || '').trim();
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  if (action === 'fetch_bill') {
    const billId = String(body.billId || '').trim();
    if (!isSafeId(billId)) {
      return jsonResponse({ error: 'Invalid billId' }, 400);
    }
    const found = await findActiveBillRow(supabaseAdmin, billId);
    if (!found) {
      return jsonResponse({ bill: null }, 200);
    }
    return jsonResponse({ bill: found.bill }, 200);
  }

  if (action === 'fetch_bill_by_split') {
    const splitId = String(body.splitId || '').trim();
    if (!isSafeId(splitId)) {
      return jsonResponse({ error: 'Invalid splitId' }, 400);
    }
    const { data: splitRow, error } = await supabaseAdmin
      .from('bill_splits')
      .select('bill_id, participant_id')
      .eq('id', splitId)
      .limit(1)
      .maybeSingle();

    if (error || !splitRow?.bill_id) {
      return jsonResponse({ bill: null, participantId: null }, 200);
    }
    const found = await findActiveBillRow(supabaseAdmin, String(splitRow.bill_id));
    return jsonResponse(
      { bill: found?.bill ?? null, participantId: splitRow.participant_id ?? null },
      200
    );
  }

  if (action === 'claim_or_update') {
    const billId = String(body.billId || '').trim();
    const incomingBill = body.bill as Record<string, unknown> | undefined;
    if (!isSafeId(billId) || !incomingBill || typeof incomingBill !== 'object') {
      return jsonResponse({ error: 'Invalid claim_or_update payload' }, 400);
    }

    const found = await findActiveBillRow(supabaseAdmin, billId);
    if (!found) {
      return jsonResponse({ error: 'Bill not found or closed' }, 404);
    }

    const merged = sanitizeGuestBillPatch(found.bill, incomingBill);
    const payloadStr = JSON.stringify({ q_id: billId, bill: merged });
    const organizerId =
      found.organizer_id ||
      (typeof found.bill.organizerId === 'string' ? found.bill.organizerId : null);

    // Atomic optimistic compare-and-swap on `bills.title`
    const { data: updated, error: updErr } = await supabaseAdmin
      .from('bills')
      .update({
        title: payloadStr,
        updated_at: new Date().toISOString(),
        ...(organizerId && !found.organizer_id ? { organizer_id: organizerId } : {}),
      })
      .eq('id', found.id)
      .eq('title', found.title)
      .select('id');

    if (updErr) {
      return jsonResponse({ error: 'Failed to update bill' }, 500);
    }
    if (!updated || updated.length === 0) {
      return jsonResponse({ error: 'Concurrent update conflict, please retry' }, 409);
    }

    // Sync participant rows into `bill_splits` preserving organizer_id
    if (Array.isArray(merged.participants)) {
      const splitRows = (merged.participants as Array<Record<string, unknown>>)
        .filter((p) => p && typeof p.id === 'string')
        .map((p) => {
          const splitId =
            typeof p.splitId === 'string' && p.splitId.trim()
              ? p.splitId.trim()
              : `split_${billId.replace(/^bill_/, '')}_${String(p.id).replace(/^part_/, '')}`;
          const isSettled = !p.needsAdjustment && (p.status === 'paid' || p.paid === true);
          return {
            id: splitId,
            bill_id: billId,
            organizer_id: organizerId,
            participant_id: String(p.id),
            participant_name: String(p.name || 'Guest'),
            owed_amount: typeof p.owedAmount === 'number' ? p.owedAmount : 0,
            status: isSettled ? 'paid' : 'unpaid',
            payment_method: isSettled && typeof p.paymentMethod === 'string' ? p.paymentMethod : null,
            paid_at: isSettled && typeof p.paidAt === 'string' ? p.paidAt : null,
          };
        });

      if (splitRows.length > 0) {
        await supabaseAdmin.from('bill_splits').upsert(splitRows, { onConflict: 'id' });
      }
    }

    return jsonResponse({ ok: true, bill: merged }, 200);
  }

  if (action === 'mark_split_paid') {
    const billId = String(body.billId || '').trim();
    const participantId = String(body.participantId || '').trim();
    const splitId = String(body.splitId || '').trim();
    const paidAmount = Number(body.paidAmount);
    const paymentMethod = String(body.paymentMethod || 'cash').trim().slice(0, 64);

    if (
      !isSafeId(billId) ||
      !participantId ||
      !isSafeId(splitId) ||
      !Number.isFinite(paidAmount) ||
      paidAmount < 0
    ) {
      return jsonResponse({ error: 'Invalid mark_split_paid payload' }, 400);
    }

    const found = await findActiveBillRow(supabaseAdmin, billId);
    if (!found) {
      return jsonResponse({ error: 'Bill not found or closed' }, 404);
    }

    const paidAt = new Date().toISOString();
    const { error: updErr } = await supabaseAdmin
      .from('bill_splits')
      .update({
        status: 'paid',
        owed_amount: Math.round(paidAmount * 100) / 100,
        payment_method: paymentMethod,
        paid_at: paidAt,
      })
      .eq('bill_id', billId)
      .eq('participant_id', participantId);

    if (updErr) {
      return jsonResponse({ error: 'Failed to mark split paid' }, 500);
    }
    return jsonResponse({ ok: true, paidAt }, 200);
  }

  return jsonResponse({ error: 'Unsupported action' }, 400);
});
