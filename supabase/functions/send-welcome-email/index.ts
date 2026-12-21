import { createClient } from 'jsr:@supabase/supabase-js@2';

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const DEFAULT_WELCOME_TEMPLATE_ID = '438dcbef-05af-4280-9866-679a13d6b350';

interface WelcomePayload {
  user_id?: unknown;
  email?: unknown;
  email_confirmed_at?: unknown;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Constant-time string comparison to protect webhook secret verification
 * against timing attacks.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  if (aBytes.length !== bBytes.length) {
    // Still perform a dummy fold over aBytes to avoid short-circuit timing leaks
    let diff = aBytes.length ^ bBytes.length;
    for (let i = 0; i < aBytes.length; i++) {
      diff |= aBytes[i] ^ (bBytes[i % Math.max(1, bBytes.length)] ?? 0);
    }
    return diff === 0 && aBytes.length === bBytes.length;
  }

  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedSecret = (Deno.env.get('WELCOME_WEBHOOK_SECRET') ?? '').trim();
  if (!expectedSecret) {
    console.error('[send-welcome-email] Missing WELCOME_WEBHOOK_SECRET');
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  const providedSecret = (req.headers.get('x-welcome-secret') ?? '').trim();
  if (!providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const resendApiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const fromEmail = (Deno.env.get('RESEND_FROM_EMAIL') ?? '').trim();
  const replyToEmail = (Deno.env.get('RESEND_REPLY_TO') ?? '').trim();
  const templateId = (
    Deno.env.get('RESEND_WELCOME_TEMPLATE_ID') ?? DEFAULT_WELCOME_TEMPLATE_ID
  ).trim();

  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !fromEmail || !templateId) {
    console.error('[send-welcome-email] Missing required environment variables');
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  let payload: WelcomePayload;
  try {
    payload = (await req.json()) as WelcomePayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const userId = typeof payload.user_id === 'string' ? payload.user_id.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailConfirmedAt =
    typeof payload.email_confirmed_at === 'string' ? payload.email_confirmed_at.trim() : '';

  if (!userId || !isValidUuid(userId)) {
    return jsonResponse({ error: 'Invalid or missing user_id' }, 400);
  }
  if (!email || !isValidEmail(email)) {
    return jsonResponse({ error: 'Invalid or missing email' }, 400);
  }
  if (!emailConfirmedAt) {
    return jsonResponse({ error: 'email_confirmed_at is required' }, 400);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Atomically claim the row so duplicate triggers/retries cannot send two welcome emails.
  const { error: claimError } = await supabaseAdmin
    .from('welcome_email_log')
    .insert({
      user_id: userId,
      email,
      status: 'pending',
    });

  if (claimError) {
    const code = (claimError as { code?: string }).code;
    if (code === '23505') {
      return jsonResponse({ ok: true, skipped: true, reason: 'already_claimed' }, 200);
    }
    console.error('[send-welcome-email] Failed to claim log row:', claimError.message);
    return jsonResponse({ error: 'Failed to claim welcome email log' }, 500);
  }

  try {
    const resendBody: Record<string, unknown> = {
      from: fromEmail,
      to: [email],
      template: {
        id: templateId,
      },
    };
    if (replyToEmail) {
      resendBody.reply_to = replyToEmail;
    }

    const resendRes = await fetch(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `welcome-${userId}`,
      },
      body: JSON.stringify(resendBody),
    });

    const resendJson = (await resendRes.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };

    if (!resendRes.ok) {
      await supabaseAdmin
        .from('welcome_email_log')
        .update({ status: 'failed' })
        .eq('user_id', userId);

      console.error(
        '[send-welcome-email] Resend API error:',
        resendRes.status,
        resendJson.message || resendJson.name || 'Unknown error'
      );
      return jsonResponse(
        { error: resendJson.message || 'Failed to send welcome email' },
        502
      );
    }

    await supabaseAdmin
      .from('welcome_email_log')
      .update({
        status: 'sent',
        resend_id: resendJson.id ?? null,
        sent_at: new Date().toISOString(),
      })
      .eq('user_id', userId);

    return jsonResponse({ ok: true, resend_id: resendJson.id ?? null }, 200);
  } catch (err) {
    await supabaseAdmin
      .from('welcome_email_log')
      .update({ status: 'failed' })
      .eq('user_id', userId);

    console.error('[send-welcome-email] Unexpected error:', err);
    return jsonResponse({ error: 'Unexpected error sending welcome email' }, 500);
  }
});
