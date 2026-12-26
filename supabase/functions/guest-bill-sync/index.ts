import type { BillSession, Participant } from '../../../src/types/bill.ts';
import { applySettlementInvalidation, calculateBillAllocation, isOrganizerParticipant,
  isParticipantEffectivelySettled, isParticipantSettledInCurrency } from '../../../src/utils/settlementIntegrity.ts';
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

type StoredBill = BillSession & { updatedAt?: string; expiresAt?: string };
type Actor = { id?: string; email?: string; keyHash?: string };
type Payload = Record<string, unknown>;
const methods = new Set(['paypal', 'wise', 'cash', 'sepa', 'revolut', 'apple_pay', 'google_pay', 'sepa_iban', 'card', 'satispay']);
const splitIdForSeat = (bill: BillSession, p: Participant) =>
  p.splitId || `split_${bill.id.replace(/^bill_/, '')}_${p.id.replace(/^part_/, '')}`;

async function identify(client: ReturnType<typeof createClient<any>>, req: Request, body: Payload): Promise<Actor> {
  const jwt = req.headers.get('authorization')?.replace(/^Bearer /i, '');
  if (jwt) {
    const { data } = await client.auth.getUser(jwt);
    if (data.user) return { id: data.user.id, email: data.user.email_confirmed_at ? data.user.email : undefined };
  }
  // An anonymous seat uses a client-held random capability. Only its digest
  // is stored in the shared snapshot. Participant and split IDs are public.
  if (typeof body.seatKey === 'string' && /^[a-f0-9]{64}$/.test(body.seatKey)) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.seatKey));
    return { keyHash: Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('') };
  }
  return {};
}

function ownsSeat(p: Participant, actor: Actor) {
  if (p.userId) return p.userId === actor.id;
  if (p.seatKeyHash) return p.seatKeyHash === actor.keyHash;
  if (p.email) return !!actor.id && p.email.toLowerCase() === actor.email?.toLowerCase();
  return p.id === actor.id;
}

function applyIntent(bill: StoredBill, body: Payload, actor: Actor): StoredBill | number {
  const legacy = body.action === 'mark_split_paid';
  const incoming = body.bill as StoredBill | undefined;
  const id = legacy ? body.participantId : body.actorParticipantId;
  if (!isSafeId(id) || id === 'user_me' || id === bill.organizerId || (!legacy && (incoming?.id !== bill.id || !Array.isArray(incoming.participants)))) return 400;
  const seat = bill.participants.find(p => p.id === id);
  const patch = legacy ? undefined : incoming?.participants.find(p => p?.id === id);
  if (bill.removedParticipantIds?.[id] || (seat && isOrganizerParticipant(bill, seat))) return 403;
  const owns = seat && ownsSeat(seat, actor);
  const unbound = !seat || (!seat.userId && !seat.email && !seat.seatKeyHash && !seat.joinedAt && seat.id.startsWith('part_'));
  const claiming = !owns && unbound && (actor.id || actor.keyHash) && patch &&
    (!seat || body.claimSeat === true || (actor.id && patch.userId === actor.id));
  if (!owns && !claiming) return 403;
  if (legacy && (!seat || body.splitId !== splitIdForSeat(bill, seat))) return 403;
  if (patch?.userId && patch.userId !== actor.id) return 403;
  const now = new Date().toISOString();
  const report = legacy || patch?.status === 'pending_confirmation';
  if (report) {
    if (!seat || !owns) return 403;
    const method = legacy ? body.paymentMethod : patch?.paymentMethodUsed ?? patch?.paymentMethod;
    const amount = legacy ? body.paidAmount : patch?.paidAmount;
    const due = calculateBillAllocation(bill).byParticipantId[id]?.totalDue ?? 0;
    if (typeof method !== 'string' || !methods.has(method) || !Number.isFinite(due) || due <= 0 ||
        typeof amount !== 'number' || amount !== due || (incoming?.currency && incoming.currency !== bill.currency) ||
        (patch?.splitId && patch.splitId !== splitIdForSeat(bill, seat))) return 422;
    if (seat.status === 'pending_confirmation') {
      if (seat.paidAmount !== due || (seat.paymentMethodUsed || seat.paymentMethod) !== method) return 422;
      return bill; // repair an interrupted split projection without a second parent mutation
    }
    if (bill.status === 'settled' || isParticipantEffectivelySettled(seat) ||
        (legacy && seat.needsAdjustment) ||
        (bill.structuralUpdatedAt && incoming && incoming.structuralUpdatedAt !== bill.structuralUpdatedAt)) return 422;
    const reported: Participant = {
      ...seat, status: 'pending_confirmation', paid: false, paidAmount: due, paidCurrency: bill.currency,
      owedAmount: due,
      needsAdjustment: false, adjustmentReason: undefined, paidAt: now,
      paymentMethod: method as Participant['paymentMethod'],
      paymentMethodUsed: ['paypal','wise','cash','sepa','revolut'].includes(method)
        ? method as Participant['paymentMethodUsed'] : undefined,
    };
    return { ...bill, status: 'collecting', updatedAt: now,
      participants: bill.participants.map(p => p === seat ? reported : p) };
  }
  if (bill.status === 'settled' || (seat && (isParticipantEffectivelySettled(seat) ||
      seat.status === 'pending_confirmation'))) return 422;
  const leaving = owns && !patch && incoming?.removedParticipantIds?.[id];
  if (!leaving && (!patch || patch.paid || patch.status === 'paid' || patch.isOrganizer)) return 422;
  if (!seat && (!/^part_[a-zA-Z0-9_-]+$/.test(id) || typeof patch?.name !== 'string' || !patch.name.trim())) return 422;
  const bound: Participant = {
    ...(seat || { id, name: patch!.name.trim().slice(0, 100), status: 'pending', isOrganizer: false }),
    ...(!owns || !seat?.userId && !seat?.seatKeyHash ? {
      userId: actor.id, email: actor.email, seatKeyHash: actor.keyHash, joinedAt: now,
    } : {}),
  };
  const participants = leaving ? bill.participants.filter(p => p !== seat)
    : seat ? bill.participants.map(p => p === seat ? bound : p) : [...bill.participants, bound];
  const included = bill.includedParticipantIds ?? bill.participants.map(p => p.id);
  const items = bill.items.map(item => {
    const delta = Array.isArray(incoming?.items) ? incoming.items.find(it => it?.id === item.id) : undefined;
    if (!leaving && (!delta || item.isCoperto || bill.splitMode === 'even')) return item;
    const claims = { ...item.claimedQuantities };
    const qty = leaving ? 0 : delta?.claimedQuantities?.[id] ?? 0;
    if (!Number.isInteger(qty) || qty < 0 || qty > item.quantity) return null;
    if (qty) claims[id] = qty;
    else delete claims[id];
    if (Object.values(claims).reduce((a,b) => a+b, 0) > item.quantity) return null;
    const assigned = item.assignedParticipantIds.filter(pid => pid !== id);
    if (!leaving && (qty || (Array.isArray(delta?.assignedParticipantIds) && delta.assignedParticipantIds.includes(id)))) assigned.push(id);
    return { ...item, claimedQuantities: claims, assignedParticipantIds: assigned };
  });
  if (items.includes(null)) return 422;
  const draft = { ...bill, participants, items: items as BillSession['items'], updatedAt: now,
    includedParticipantIds: leaving ? included.filter(pid => pid !== id) : seat ? included : [...included, id],
    removedParticipantIds: leaving ? { ...bill.removedParticipantIds, [id]: now } : bill.removedParticipantIds,
  };
  return applySettlementInvalidation(bill, draft, { nowIso: now }).bill;
}

async function findActiveBillRow(
  supabaseAdmin: ReturnType<typeof createClient<any>>,
  billId: string
): Promise<{
  id: string | number;
  title: string;
  organizer_id: string | null;
  bill: StoredBill;
} | null> {
  const { data: rows, error } = await supabaseAdmin
    .from('bills')
    .select('id, title, organizer_id, deleted_at')
    .filter('title', 'ilike', `%"q_id":"${billId}"%`)
    .order('created_at', { ascending: false })
    .limit(5);

  if (error || !Array.isArray(rows)) throw new Error('Bill lookup failed');

  for (const row of rows) {

    try {
      const parsed = typeof row.title === 'string' ? JSON.parse(row.title) : null;
      const bill = parsed?.bill as StoredBill | undefined;
      if (!bill || bill.id !== billId) continue;
      if (row.deleted_at || parsed.deletedAt || parsed.bill.deletedAt ||
          (bill.expiresAt && !(Date.parse(bill.expiresAt) > Date.now())) ||
          (row.organizer_id && row.organizer_id !== bill.organizerId)) return null;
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

async function handleRequest(req: Request) {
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

  if (!body || typeof body !== 'object') return jsonResponse({ error: 'Invalid payload' }, 400);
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

    if (error) return jsonResponse({ error: 'Split lookup failed' }, 500);
    if (!splitRow?.bill_id) {
      return jsonResponse({ bill: null, participantId: null }, 200);
    }
    const found = await findActiveBillRow(supabaseAdmin, String(splitRow.bill_id));
    if (!found?.bill.participants.some(p => p.id === splitRow.participant_id &&
        splitIdForSeat(found.bill, p) === splitId && !found.bill.removedParticipantIds?.[p.id])) {
      return jsonResponse({ bill: null, participantId: null });
    }
    return jsonResponse(
      { bill: found?.bill ?? null, participantId: splitRow.participant_id ?? null },
      200
    );
  }

  if (action === 'claim_or_update' || action === 'mark_split_paid') {
    const billId = body.billId;
    if (!isSafeId(billId)) return jsonResponse({ error: 'Invalid bill' }, 400);
    let conflictedTitle: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await findActiveBillRow(supabaseAdmin, billId);
      if (!row) return jsonResponse({ error: 'Unavailable' }, 404);
      if (row.title === conflictedTitle) return jsonResponse({ error: 'Update refused' }, 500);
      const actor = await identify(supabaseAdmin, req, body);
      const next = applyIntent(row.bill, body, actor);
      if (typeof next === 'number') return jsonResponse({ error: 'Invalid or unauthorized intent' }, next);
      if (next !== row.bill) {
        const { data, error } = await supabaseAdmin.from('bills')
          .update({ title: JSON.stringify({ q_id: billId, bill: next }), updated_at: next.updatedAt,
            status: next.status === 'settled' ? 'completed' : 'pending' })
          .eq('id', row.id).eq('title', row.title).is('deleted_at', null).select('id');
        if (error) return jsonResponse({ error: 'Update failed' }, 500);
        if (!data?.length) {
          conflictedTitle = row.title;
          continue;
        }
      }
      // The title contains the full report. Keep the existing binary split
      // contract until the organizer confirms payment.
      const reportedId = action === 'mark_split_paid' ? body.participantId : body.actorParticipantId;
      const isReport = next.participants.some(p => p.id === reportedId && p.status === 'pending_confirmation');
      const nextAllocation = calculateBillAllocation(next);
      const rows = next.participants.filter(p => !isReport || p.id === reportedId).map(p => {
        const settled = isParticipantSettledInCurrency(p, nextAllocation.currency) &&
          nextAllocation.byParticipantId[p.id].remainingDueMinor === 0;
        return {
          id: splitIdForSeat(next, p), bill_id: billId, organizer_id: next.organizerId,
          participant_id: p.id, participant_name: p.name,
          owed_amount: nextAllocation.byParticipantId[p.id]?.totalDue ?? 0,
          status: settled ? 'paid' : 'unpaid',
          payment_method: settled ? p.paymentMethodUsed || p.paymentMethod || null : null,
          paid_at: settled ? p.paidAt || null : null,
        };
      });
      const { error } = await supabaseAdmin.from('bill_splits').upsert(rows, { onConflict: 'id' });
      if (error) return jsonResponse({ error: 'Split projection failed' }, 500);
      const removed = body.actorParticipantId;
      if (isSafeId(removed) && next.removedParticipantIds?.[removed] && !next.participants.some(p => p.id === removed)) {
        const { error: cleanup } = await supabaseAdmin.from('bill_splits').delete()
          .eq('bill_id', billId).eq('participant_id', removed);
        if (cleanup) return jsonResponse({ error: 'Split cleanup failed' }, 500);
      }
      return jsonResponse({ ok: true, bill: next });
    }
    return jsonResponse({ error: 'Concurrent update' }, 409);
  }

  return jsonResponse({ error: 'Unsupported action' }, 400);
}

Deno.serve(async (req: Request) => {
  try {
    return await handleRequest(req);
  } catch {
    return jsonResponse({ error: 'Sync unavailable' }, 500);
  }
});
