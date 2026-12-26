import type { Participant } from '../../../src/types/bill.ts';
import type { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export type Actor = { id?: string; email?: string; keyHash?: string };

export async function identify(client: ReturnType<typeof createClient<any>>, req: Request, body: Record<string, unknown>): Promise<Actor> {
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

export function ownsSeat(p: Participant, actor: Actor) {
  if (p.userId) return p.userId === actor.id;
  if (p.seatKeyHash) return p.seatKeyHash === actor.keyHash;
  return p.id === actor.id;
}
