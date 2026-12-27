import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const LOCAL_PROJECT_ID = 'quota_phase45_local_rehearsal';
export const LOCAL_PORTS = {
  api: 54421,
  db: 54422,
  shadow: 54420,
  studio: 54423,
  mailpit: 54424,
  inspector: 8084,
} as const;

export interface LocalSupabaseEnv {
  workdir: string;
  apiUrl: string;
  restUrl: string;
  functionsUrl: string;
  dbUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  jwtSecret: string;
  dbContainer: string;
}

function augmentedEnv(): NodeJS.ProcessEnv {
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const extraDirs = [
    'C:\\Program Files\\Docker\\Docker\\resources\\bin',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Docker', 'Docker', 'resources', 'bin') : '',
  ].filter(Boolean);
  const current = process.env[pathKey] || '';
  const merged = [...extraDirs.filter((d) => !current.includes(d)), current].join(path.delimiter);

  // Strip any inherited hosted Supabase / production credentials so the local stack is 100% isolated.
  const clean: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(SUPABASE_|EXPO_PUBLIC_SUPABASE_|PGHOST|PGPASSWORD|PGUSER|PGDATABASE|DATABASE_URL|RESEND_|GEMINI_)/i.test(k)) {
      continue;
    }
    clean[k] = v;
  }
  clean[pathKey] = merged;
  return clean;
}

function runCmd(cmd: string, args: string[], options: { cwd?: string; input?: string; timeoutMs?: number; allowFail?: boolean } = {}) {
  const isWin = process.platform === 'win32';
  const bin = isWin && cmd === 'npx' ? 'npx.cmd' : cmd;
  const res = spawnSync(bin, args, {
    cwd: options.cwd || process.cwd(),
    env: augmentedEnv(),
    input: options.input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeoutMs ?? 240_000,
    shell: isWin && bin.endsWith('.cmd'),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdout = String(res.stdout || '');
  const stderr = String(res.stderr || '');
  if (res.status === 0 && !res.error) {
    return { status: 0, stdout, stderr };
  }
  if (options.allowFail) {
    return {
      status: Number(res.status ?? 1),
      stdout,
      stderr: stderr || String(res.error?.message || ''),
    };
  }
  const detail = [stdout, stderr, res.error?.message].filter(Boolean).join('\n');
  throw new Error(`Command failed (${bin} ${args.join(' ')}):\n${detail.slice(0, 4000)}`);
}

export function assertLocalUrl(label: string, rawUrl: string): void {
  const u = new URL(rawUrl);
  const host = u.hostname.toLowerCase();
  assert.ok(
    host === '127.0.0.1' || host === 'localhost' || host === '::1',
    `SAFETY ABORT: ${label} is not local (${rawUrl})`
  );
  assert.equal(host.includes('supabase.co'), false, `SAFETY ABORT: ${label} references supabase.co`);
}

function writeIsolatedWorkspace(repoRoot: string): string {
  const workdir = mkdtempSync(path.join(tmpdir(), 'quota-phase45-rehearsal-'));
  const supabaseDir = path.join(workdir, 'supabase');
  mkdirSync(path.join(supabaseDir, 'migrations'), { recursive: true });
  mkdirSync(path.join(supabaseDir, 'functions'), { recursive: true });

  // Copy ONLY Edge Functions + minimal shared src/types + src/utils needed by Deno.
  // Never copy .env files, historical migrations, or private backups.
  cpSync(path.join(repoRoot, 'supabase', 'functions'), path.join(supabaseDir, 'functions'), { recursive: true });
  mkdirSync(path.join(workdir, 'src'), { recursive: true });
  cpSync(path.join(repoRoot, 'src', 'types'), path.join(workdir, 'src', 'types'), { recursive: true });
  cpSync(path.join(repoRoot, 'src', 'utils'), path.join(workdir, 'src', 'utils'), { recursive: true });

  const configToml = `
project_id = "${LOCAL_PROJECT_ID}"

[api]
enabled = true
port = ${LOCAL_PORTS.api}
schemas = ["public", "storage", "graphql_public"]
extra_search_path = ["public", "extensions"]
max_rows = 1000

[db]
port = ${LOCAL_PORTS.db}
shadow_port = ${LOCAL_PORTS.shadow}
major_version = 17

[studio]
enabled = false
port = ${LOCAL_PORTS.studio}

[local_smtp]
enabled = false
port = ${LOCAL_PORTS.mailpit}

[storage]
enabled = true
file_size_limit = "10MiB"

[auth]
enabled = true
site_url = "http://127.0.0.1:3000"
additional_redirect_urls = ["http://127.0.0.1:3000"]
jwt_expiry = 3600
enable_refresh_token_rotation = true
enable_signup = true
enable_anonymous_sign_ins = false

[auth.email]
enabled = true
double_confirm_changes = false
enable_confirmations = false

[realtime]
enabled = true

[edge_runtime]
enabled = true
policy = "per_worker"
inspector_port = ${LOCAL_PORTS.inspector}

[analytics]
enabled = false

[functions.guest-bill-sync]
verify_jwt = true
import_map = "./functions/guest-bill-sync/deno.json"

[functions.get-payout-details]
verify_jwt = true

[functions.send-payment-reminders]
verify_jwt = true

[functions.delete-account]
verify_jwt = true
`.trimStart();

  writeFileSync(path.join(supabaseDir, 'config.toml'), configToml, 'utf8');
  return workdir;
}

export function startLocalSupabase(repoRoot = process.cwd(), existingWorkdir?: string): LocalSupabaseEnv {
  const workdir = existingWorkdir || writeIsolatedWorkspace(repoRoot);
  if (!existingWorkdir) {
    console.log(`[harness] Starting isolated local Supabase in ${workdir}`);
    try {
      const startRes = runCmd(
        'npx',
        ['--yes', 'supabase', 'start', '--workdir', workdir, '--exclude', 'studio,mailpit,logflare,vector,edge-runtime'],
        { timeoutMs: 360_000 }
      );
      if (startRes.status !== 0) {
        throw new Error(`supabase start failed:\n${startRes.stdout}\n${startRes.stderr}`);
      }
    } catch (err) {
      try { rmSync(workdir, { recursive: true, force: true }); } catch {}
      throw err;
    }
  }

  const statusRes = runCmd('npx', ['--yes', 'supabase', 'status', '--workdir', workdir, '--output-format', 'json']);
  const rawStatus = JSON.parse(statusRes.stdout) as Record<string, any>;

  const apiUrl = String(rawStatus.API_URL || rawStatus.api_url || rawStatus.api?.url || '');
  const dbUrl = String(rawStatus.DB_URL || rawStatus.db_url || rawStatus.db?.url || '');
  const anonKey = String(rawStatus.ANON_KEY || rawStatus.anon_key || rawStatus.auth?.anon_key || '');
  const serviceRoleKey = String(
    rawStatus.SERVICE_ROLE_KEY || rawStatus.service_role_key || rawStatus.auth?.service_role_key || ''
  );
  const jwtSecret = String(rawStatus.JWT_SECRET || rawStatus.jwt_secret || rawStatus.auth?.jwt_secret || '');
  const functionsUrl = String(
    rawStatus.FUNCTIONS_URL || rawStatus.functions_url || rawStatus.api?.functions_url || `${apiUrl}/functions/v1`
  );
  const restUrl = `${apiUrl.replace(/\/+$/, '')}/rest/v1`;

  assertLocalUrl('API_URL', apiUrl);
  assertLocalUrl('DB_URL', dbUrl);
  assertLocalUrl('FUNCTIONS_URL', functionsUrl);
  assert.ok(anonKey && serviceRoleKey && jwtSecret, 'Missing local Supabase keys from supabase status');

  const psRes = runCmd('docker', ['ps', '--format', '{{.Names}}']);
  const dbContainer = psRes.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((n) => n.startsWith(`supabase_db_${LOCAL_PROJECT_ID}`));
  assert.ok(dbContainer, `Could not find local DB container for ${LOCAL_PROJECT_ID}. Running:\n${psRes.stdout}`);

  return {
    workdir,
    apiUrl: apiUrl.replace(/\/+$/, ''),
    restUrl,
    functionsUrl: functionsUrl.replace(/\/+$/, ''),
    dbUrl,
    anonKey,
    serviceRoleKey,
    jwtSecret,
    dbContainer,
  };
}

export function stopLocalSupabase(workdir: string): void {
  if (!workdir || !existsSync(workdir)) return;
  try {
    console.log(`[harness] Stopping isolated local Supabase in ${workdir}`);
    runCmd('npx', ['--yes', 'supabase', 'stop', '--workdir', workdir, '--no-backup'], {
      timeoutMs: 120_000,
      allowFail: true,
    });
  } finally {
    try {
      rmSync(workdir, { recursive: true, force: true });
    } catch {}
  }
}

export function runPsql(
  env: LocalSupabaseEnv,
  sqlText: string,
  options: { dbName?: string; allowFail?: boolean; tuplesOnly?: boolean; onErrorStop?: boolean } = {}
) {
  const args = [
    'exec',
    '-i',
    env.dbContainer,
    'psql',
    '-U',
    'postgres',
    '-d',
    options.dbName || 'postgres',
    '-X',
    ...(options.onErrorStop === false ? [] : ['-v', 'ON_ERROR_STOP=1']),
    ...(options.tuplesOnly ? ['-t', '-A'] : []),
  ];
  return runCmd('docker', args, { input: sqlText, allowFail: options.allowFail, timeoutMs: 120_000 });
}

export function spawnPsqlSession(env: LocalSupabaseEnv, dbName = 'postgres'): ChildProcessWithoutNullStreams {
  return spawn(
    'docker',
    ['exec', '-i', env.dbContainer, 'psql', '-U', 'postgres', '-d', dbName, '-X', '-v', 'ON_ERROR_STOP=1'],
    { env: augmentedEnv() }
  );
}

export function signLocalJwt(
  jwtSecret: string,
  payload: Record<string, unknown>,
  expiresInSeconds = 3600
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      iss: 'supabase-demo',
      iat: now - 10,
      exp: now + expiresInSeconds,
      ...payload,
    })
  ).toString('base64url');
  const sig = createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export async function provisionSyntheticUser(
  env: LocalSupabaseEnv,
  opts: { email: string; password: string; fullName?: string }
): Promise<{ id: string; email: string; accessToken: string }> {
  assertLocalUrl('Auth Admin API', env.apiUrl);
  const createRes = await fetch(`${env.apiUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: env.serviceRoleKey,
      Authorization: `Bearer ${env.serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: opts.email,
      password: opts.password,
      email_confirm: true,
      user_metadata: { full_name: opts.fullName || opts.email.split('@')[0] },
    }),
  });
  const created = (await createRes.json()) as any;
  assert.ok(createRes.ok && created?.id, `Failed to create synthetic user ${opts.email}: ${JSON.stringify(created)}`);

  const tokenRes = await fetch(`${env.apiUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: env.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: opts.email, password: opts.password }),
  });
  const session = (await tokenRes.json()) as any;
  assert.ok(
    tokenRes.ok && session?.access_token,
    `Failed to sign in synthetic user ${opts.email}: ${JSON.stringify(session)}`
  );

  return { id: String(created.id), email: opts.email, accessToken: String(session.access_token) };
}

export function startFunctionsServe(
  env: LocalSupabaseEnv,
  extraEnv: Record<string, string>
): { process: ChildProcessWithoutNullStreams; envFilePath: string; stop: () => void } {
  const envFilePath = path.join(env.workdir, 'functions.local.env');
  // Supabase CLI 3.8.0 injects SUPABASE_* automatically and rejects/warns on overriding them.
  const lines = Object.entries(extraEnv)
    .filter(([k]) => !/^SUPABASE_/i.test(k))
    .map(([k, v]) => `${k}=${v}`);
  const envContent = lines.join('\n') + (lines.length ? '\n' : '');
  writeFileSync(envFilePath, envContent, 'utf8');
  writeFileSync(path.join(env.workdir, 'supabase', 'functions', '.env'), envContent, 'utf8');

  const isWin = process.platform === 'win32';
  const child = spawn(
    isWin ? 'npx.cmd' : 'npx',
    ['--yes', 'supabase', 'functions', 'serve', '--workdir', env.workdir, '--env-file', envFilePath],
    { env: augmentedEnv(), shell: isWin }
  );

  const stop = () => {
    try {
      if (!child.killed) {
        if (isWin && child.pid) {
          execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
          child.kill('SIGTERM');
        }
      }
    } catch {}
  };

  return { process: child, envFilePath, stop };
}

export function getPgVersion(env: LocalSupabaseEnv): string {
  const res = runPsql(env, 'show server_version;', { tuplesOnly: true });
  return res.stdout.trim();
}

export function saveSharedState(env: LocalSupabaseEnv, filePath: string): void {
  writeFileSync(filePath, JSON.stringify(env, null, 2), 'utf8');
}

export function loadSharedState(filePath: string): LocalSupabaseEnv {
  return JSON.parse(readFileSync(filePath, 'utf8')) as LocalSupabaseEnv;
}
