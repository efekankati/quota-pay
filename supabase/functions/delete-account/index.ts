import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECEIPT_IMAGES_BUCKET = 'receipt-images';
const STORAGE_REMOVE_BATCH_SIZE = 100;
const DEFAULT_STORAGE_LIST_PAGE_SIZE = 100;
const DEFAULT_STORAGE_MAX_DEPTH = 5;
const MAX_STORAGE_PAGES_PER_PREFIX = 1000;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isMissingBucketError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { message?: unknown; code?: unknown };
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return e.code === 'NoSuchBucket' || msg === 'bucket not found';
}

async function listUserStoragePaths(
  bucket: any,
  userId: string,
  pageSize: number,
  maxDepth: number
): Promise<string[]> {
  const paths = new Set<string>();
  const visitedPrefixes = new Set<string>();

  async function collectPrefix(prefix: string, depth: number): Promise<void> {
    if (depth > maxDepth) {
      throw new Error(`Storage folder nesting exceeded max depth (${maxDepth}) for user cleanup`);
    }
    if (visitedPrefixes.has(prefix)) return;
    visitedPrefixes.add(prefix);

    let offset = 0;
    for (let page = 0; page < MAX_STORAGE_PAGES_PER_PREFIX; page++) {
      const { data: entries, error } = await bucket.list(prefix, {
        limit: pageSize,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      if (error) {
        if (isMissingBucketError(error)) return;
        throw error;
      }
      if (!Array.isArray(entries)) throw new Error('Invalid storage listing');
      const list = entries;
      if (list.length === 0) break;

      for (const entry of list) {
        const name = typeof entry?.name === 'string' ? entry.name : '';
        if (!name || name === '.' || name === '..' || name.includes('/') || entry.id === undefined) {
          throw new Error('Invalid storage entry');
        }
        const fullPath = `${prefix}/${name}`;
        if (!fullPath.startsWith(`${userId}/`)) continue;
        // Folders in Supabase Storage list responses have id === null
        if (entry.id === null) {
          await collectPrefix(fullPath, depth + 1);
        } else {
          paths.add(fullPath);
        }
      }

      if (list.length < pageSize) break;
      offset += list.length;
      if (page === MAX_STORAGE_PAGES_PER_PREFIX - 1) {
        throw new Error(`Storage listing exceeded page limit (${MAX_STORAGE_PAGES_PER_PREFIX}) for prefix`);
      }
    }
  }

  await collectPrefix(userId, 0);
  return Array.from(paths);
}

async function cleanupUserStorageObjects(
  supabaseAdmin: ReturnType<typeof createClient<any>>,
  userId: string,
  pageSize: number,
  maxDepth: number
): Promise<number> {
  const storageApi = supabaseAdmin.storage;
  if (!storageApi || typeof storageApi.from !== 'function') {
    throw new Error('Storage unavailable');
  }
  const bucket = storageApi.from(RECEIPT_IMAGES_BUCKET);
  const pathsToRemove = await listUserStoragePaths(bucket, userId, pageSize, maxDepth);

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

async function hasRemainingUserStorageObjects(
  supabaseAdmin: ReturnType<typeof createClient<any>>,
  userId: string,
  pageSize: number,
  maxDepth: number
): Promise<boolean> {
  const storageApi = supabaseAdmin.storage;
  if (!storageApi || typeof storageApi.from !== 'function') {
    throw new Error('Storage unavailable');
  }
  const bucket = storageApi.from(RECEIPT_IMAGES_BUCKET);
  const remaining = await listUserStoragePaths(bucket, userId, pageSize, maxDepth);
  return remaining.length > 0;
}

export interface DeleteAccountHandlerDeps {
  createClientFn?: (url: string, key: string, options: any) => any;
  getEnv?: (name: string) => string | undefined;
  storageListPageSize?: number;
  storageMaxDepth?: number;
}

export function createDeleteAccountHandler(deps: DeleteAccountHandlerDeps = {}) {
  const makeClient = deps.createClientFn ?? createClient;
  const readEnv =
    deps.getEnv ??
    ((name: string) => (typeof Deno !== 'undefined' ? Deno.env.get(name) : undefined));
  const storageListPageSize =
    deps.storageListPageSize && deps.storageListPageSize > 0
      ? Math.floor(deps.storageListPageSize)
      : DEFAULT_STORAGE_LIST_PAGE_SIZE;
  const storageMaxDepth =
    deps.storageMaxDepth && deps.storageMaxDepth > 0
      ? Math.floor(deps.storageMaxDepth)
      : DEFAULT_STORAGE_MAX_DEPTH;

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
      //    (paginated across >1 page and nested folders up to storageMaxDepth).
      const removedObjects = await cleanupUserStorageObjects(
        supabaseAdmin,
        userId,
        storageListPageSize,
        storageMaxDepth
      );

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

      // 3. Verify zero residual rows AND zero residual Storage objects remain BEFORE
      //    permanently deleting auth.users so any partial failure leaves Auth intact for retry.
      if (
        await hasRemainingUserStorageObjects(
          supabaseAdmin,
          userId,
          storageListPageSize,
          storageMaxDepth
        )
      ) {
        return jsonResponse(
          { error: 'Incomplete storage cleanup; retry deletion' },
          500
        );
      }

      const residualChecks: Array<{ table: string; column: string }> = [
        { table: 'bill_splits', column: 'organizer_id' },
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
        if (count !== 0) {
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
