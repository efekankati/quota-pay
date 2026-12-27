import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECEIPT_IMAGES_BUCKET = 'receipt-images';
const STORAGE_REMOVE_BATCH_SIZE = 100;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isMissingBucketError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { message?: unknown; statusCode?: unknown; status?: unknown };
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  const code = Number(e.statusCode ?? e.status ?? 0);
  return code === 404 || msg.includes('bucket not found') || msg.includes('not found');
}

async function cleanupUserStorageObjects(
  supabaseAdmin: ReturnType<typeof createClient<any>>,
  userId: string
): Promise<number> {
  const storageApi = supabaseAdmin.storage;
  if (!storageApi || typeof storageApi.from !== 'function') {
    return 0;
  }
  const bucket = storageApi.from(RECEIPT_IMAGES_BUCKET);
  const pathsToRemove: string[] = [];

  async function collectPrefix(prefix: string, depth: number): Promise<void> {
    if (depth > 3) return;
    const { data: entries, error } = await bucket.list(prefix, { limit: 1000 });
    if (error) {
      if (isMissingBucketError(error)) return;
      throw error;
    }
    for (const entry of entries || []) {
      const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
      if (!name || name === '.' || name === '..') continue;
      const fullPath = `${prefix}/${name}`;
      if (!fullPath.startsWith(`${userId}/`)) continue;
      // Folders in Supabase Storage list responses have id === null
      if (entry?.id === null || entry?.id === undefined) {
        await collectPrefix(fullPath, depth + 1);
      } else {
        pathsToRemove.push(fullPath);
      }
    }
  }

  await collectPrefix(userId, 0);

  if (pathsToRemove.length === 0) return 0;

  for (let i = 0; i < pathsToRemove.length; i += STORAGE_REMOVE_BATCH_SIZE) {
    const batch = pathsToRemove.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
    const { error: removeErr } = await bucket.remove(batch);
    if (removeErr && !isMissingBucketError(removeErr)) {
      throw removeErr;
    }
  }
  return pathsToRemove.length;
}

export interface DeleteAccountHandlerDeps {
  createClientFn?: (url: string, key: string, options: any) => any;
  getEnv?: (name: string) => string | undefined;
}

export function createDeleteAccountHandler(deps: DeleteAccountHandlerDeps = {}) {
  const makeClient = deps.createClientFn ?? createClient;
  const readEnv =
    deps.getEnv ??
    ((name: string) => (typeof Deno !== 'undefined' ? Deno.env.get(name) : undefined));

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') {
      return new Response('ok', { headers: corsHeaders });
    }

    if (req.method !== 'POST' && req.method !== 'DELETE') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const authHeader = req.headers.get('Authorization') || req.headers.get('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization bearer token' }, 401);
    }
    const jwt = authHeader.slice('Bearer '.length).trim();
    if (!jwt) {
      return jsonResponse({ error: 'Empty Authorization bearer token' }, 401);
    }

    const supabaseUrl = readEnv('SUPABASE_URL') ?? '';
    const serviceRoleKey = readEnv('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: 'Server configuration error' }, 500);
    }

    const supabaseAdmin = makeClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    // Verify the caller's JWT and resolve their exact canonical Auth user ID
    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
    if (userErr || !userData?.user?.id) {
      return jsonResponse({ error: 'Invalid or expired session token' }, 401);
    }

    const userId = String(userData.user.id).trim();
    if (!UUID_RE.test(userId)) {
      return jsonResponse({ error: 'Invalid user identifier' }, 400);
    }

    try {
      // 1. Delete user-scoped Storage objects under receipt-images/<userId>/...
      const removedObjects = await cleanupUserStorageObjects(supabaseAdmin, userId);

      // 2. Explicitly delete relational records strictly scoped to this userId
      //    (bill_splits first, then bills, then payout & account tables with no Auth FK).
      const { error: splitsError } = await supabaseAdmin
        .from('bill_splits')
        .delete()
        .eq('organizer_id', userId);
      if (splitsError) throw splitsError;

      const { error: billsError } = await supabaseAdmin
        .from('bills')
        .delete()
        .eq('organizer_id', userId);
      if (billsError) throw billsError;

      const userIdTables = [
        'user_payout_details',
        'user_account_state',
        'user_push_tokens',
        'quota_accounts',
      ] as const;

      for (const table of userIdTables) {
        const { error } = await supabaseAdmin.from(table).delete().eq('user_id', userId);
        if (error) throw error;
      }

      // 3. Verify zero residual rows remain BEFORE permanently deleting auth.users
      //    so any partial failure leaves the Auth account intact for idempotent retry.
      const residualChecks: Array<{ table: string; column: string }> = [
        { table: 'bills', column: 'organizer_id' },
        { table: 'user_payout_details', column: 'user_id' },
        { table: 'user_account_state', column: 'user_id' },
        { table: 'user_push_tokens', column: 'user_id' },
        { table: 'quota_accounts', column: 'user_id' },
      ];

      for (const check of residualChecks) {
        const { count, error } = await supabaseAdmin
          .from(check.table)
          .select('*', { head: true, count: 'exact' })
          .eq(check.column, userId);
        if (error) throw error;
        if ((count ?? 0) > 0) {
          return jsonResponse(
            { error: `Incomplete cleanup in ${check.table}; retry deletion` },
            500
          );
        }
      }

      // 4. Permanently delete the Auth user only after required application cleanup succeeded
      const { error: deleteAuthErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (deleteAuthErr) {
        return jsonResponse(
          { error: deleteAuthErr.message || 'Failed to delete auth user' },
          500
        );
      }

      return jsonResponse({ deleted: true, removedObjects }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Account deletion failed';
      return jsonResponse({ error: message }, 500);
    }
  };
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve(createDeleteAccountHandler());
}
