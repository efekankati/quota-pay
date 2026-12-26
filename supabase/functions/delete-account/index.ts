import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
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

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  // Verify the caller's JWT and resolve their exact user ID
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt);
  if (userErr || !userData?.user?.id) {
    return jsonResponse({ error: 'Invalid or expired session token' }, 401);
  }

  const userId = userData.user.id;

  try {
    // Parent deletion cascades by sync_id. Never guess child IDs or account emails.
    const { error: billsError } = await supabaseAdmin.from('bills').delete().eq('organizer_id', userId);
    if (billsError) throw billsError;
    for (const table of ['user_account_state', 'user_push_tokens', 'quota_accounts']) {
      const { error } = await supabaseAdmin.from(table).delete().eq('user_id', userId);
      if (error) throw error;
    }

    // Permanently delete the user from auth.users
    const { error: deleteAuthErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (deleteAuthErr) {
      return jsonResponse(
        { error: deleteAuthErr.message || 'Failed to delete auth user' },
        500
      );
    }

    return jsonResponse({ deleted: true }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Account deletion failed';
    return jsonResponse({ error: message }, 500);
  }
});
