// Standalone Node test runner for Encrypted Credentials, Persistent APK Session & Test Bypass
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Stub react-native & expo-modules-core before loading app modules in Node
// eslint-disable-next-line @typescript-eslint/no-var-requires
const NodeModule = require('module');
const originalLoad = NodeModule._load;
NodeModule._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android' },
      NativeModules: {},
      AppState: {
        currentState: 'active',
        addEventListener: () => ({ remove: () => {} }),
      },
    };
  }
  if (request === 'expo-modules-core') {
    return {
      requireOptionalNativeModule: () => null,
    };
  }
  if (request === 'expo-web-browser') {
    return {
      maybeCompleteAuthSession: () => ({ type: 'dismiss' }),
      openAuthSessionAsync: async () => ({ type: 'cancel' }),
    };
  }
  if (request === 'expo-auth-session') {
    return {
      makeRedirectUri: ({ scheme, path: p }: { scheme?: string; path?: string }) =>
        `${scheme || 'quota'}://${p || 'auth/callback'}`,
    };
  }
  if (request === 'expo-constants') {
    return {
      default: { expoConfig: {} },
      expoConfig: {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

// Isolate unit tests by default; verify live crypto + storage + bypass deterministically
process.env.EXPO_PUBLIC_SUPABASE_URL = 'offline_test_mode';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = '';
process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';
// An old build environment must never override the release's displayed metadata.
process.env.EXPO_PUBLIC_APP_VERSION = '0.0.1';

function assertCondition(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function runSuite(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-auth-v3-test-'));
  console.log('=======================================================================');
  console.log('🧪 TESTING ENCRYPTED CREDENTIALS, PERSISTENT SESSION & UI TEST BYPASS');
  console.log('=======================================================================\n');

  try {
    // Seed a legacy pre-reset v1 session file to prove it gets wiped once so APK Sign-In starts active
    fs.writeFileSync(
      path.join(tempDir, 'quota_auth_storage.json'),
      JSON.stringify({ state: { isAuthenticated: true, user: { id: 'old_demo' } } }),
      'utf-8'
    );

    const cryptoMod = await import('../src/utils/passwordCrypto');
    const storageMod = await import('../src/services/storage/persistentStorage');
    storageMod.configureNodeTestStorageDir(tempDir, fs as any, path as any);

    const authServiceMod = await import('../src/services/auth/AuthService');
    const authStoreMod = await import('../src/store/useAuthStore');
    const otaMod = await import('../src/services/updates/OtaUpdateService');

    const {
      useAuthStore,
      reconcilePersistedAuthSlice,
      isTestAuthBypassActive,
      AUTH_STORAGE_KEY,
    } = authStoreMod;
    const {
      ACCOUNTS_VAULT_KEY,
      SESSION_COOKIE_BACKUP_KEY,
      SLIDING_SESSION_TTL_MS,
    } = authServiceMod;
    const { OtaUpdateService } = otaMod;
    const expo = JSON.parse(fs.readFileSync(path.resolve('app.json'), 'utf8')).expo;
    const diagnostics = OtaUpdateService.getDebugDiagnostics();
    assertCondition(diagnostics.appVersion === expo.version, 'Display the configured app version');
    assertCondition(diagnostics.runtimeVersion === expo.runtimeVersion, 'Use the configured fallback runtime');

    // [TEST 1] Cryptographic PBKDF2-HMAC-SHA256 hashing & Encrypt-then-MAC tamper protection
    console.log('[TEST 1] PBKDF2-HMAC-SHA256 salted password hashing & Encrypt-then-MAC...');
    const rawPass = 'MySuperSecret2026!';
    const hash1 = cryptoMod.hashPassword(rawPass);
    const hash2 = cryptoMod.hashPassword(rawPass);
    assertCondition(hash1.startsWith('pbkdf2_sha256$10000$'), 'Must use PBKDF2-SHA256 format');
    assertCondition(hash1 !== hash2, 'Random 128-bit salt must produce distinct hashes');
    assertCondition(!hash1.includes(rawPass), 'Hash must never contain raw password');
    assertCondition(cryptoMod.verifyPassword(rawPass, hash1), 'Correct password must verify');
    assertCondition(!cryptoMod.verifyPassword('WrongPass999', hash1), 'Wrong password must fail');

    const ciphertext = cryptoMod.encryptSensitivePayload(
      JSON.stringify({ iban: 'IT60X0542811101000000999888' }),
      'efekan@quotapay.me::' + hash1
    );
    assertCondition(ciphertext.startsWith('qenc_v1$'), 'Must use qenc_v1 envelope');
    assertCondition(
      !ciphertext.includes('IT60X0542811101000000999888'),
      'Ciphertext must never expose plaintext IBAN'
    );
    const decrypted = cryptoMod.decryptSensitivePayload(ciphertext, 'efekan@quotapay.me::' + hash1);
    assertCondition(
      Boolean(decrypted && decrypted.includes('IT60X0542811101000000999888')),
      'Valid key must decrypt IBAN'
    );
    const tampered = ciphertext.slice(0, -4) + 'ffff';
    assertCondition(
      cryptoMod.decryptSensitivePayload(tampered, 'efekan@quotapay.me::' + hash1) === null,
      'Tampered ciphertext MAC must be rejected'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 2] Legacy pre-reset session purged & APK starts with Sign-In page ACTIVE
    console.log('[TEST 2] Legacy pre-reset session cleared; APK starts on active Sign-In page...');
    assertCondition(
      !fs.existsSync(path.join(tempDir, 'quota_auth_storage.json')),
      'Legacy pre-v3 session file must be purged automatically'
    );
    assertCondition(
      useAuthStore.getState().isAuthenticated === false &&
        useAuthStore.getState().user === null,
      'APK must start unauthenticated so Sign-In page is active until first registration'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 3] First registration encrypts password & profile on disk/DB and keeps session ON
    console.log('[TEST 3] First registration stores encrypted credentials & keeps session ON...');
    const signUpRes = await useAuthStore
      .getState()
      .signUpWithEmail('efekan@quotapay.me', rawPass, 'Efekan Kati', '+39 340 1122334');
    assertCondition(signUpRes.success, 'First registration must succeed');
    assertCondition(useAuthStore.getState().isAuthenticated === true, 'Session must turn ON');

    await useAuthStore.getState().linkOrganizerIban({
      iban: 'IT60X0542811101000000999888',
      bankName: 'FinecoBank',
      accountHolder: 'Efekan Kati',
      isSepaInstantSupported: true,
    });

    const vaultPath = path.join(tempDir, `${ACCOUNTS_VAULT_KEY}.json`);
    const vaultRaw = fs.readFileSync(vaultPath, 'utf-8');
    assertCondition(!vaultRaw.includes(rawPass), 'Vault file must NEVER contain plaintext password');
    assertCondition(
      vaultRaw.includes('pbkdf2_sha256$') && vaultRaw.includes('qenc_v1$'),
      'Vault must store PBKDF2 password hash and encrypted profile envelope'
    );

    const activeSession = useAuthStore.getState().session;
    assertCondition(
      Boolean(activeSession && activeSession.expiresAt > Date.now() + SLIDING_SESSION_TTL_MS - 60000),
      'Session must carry a 365-day sliding cookie expiry'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 4] Subsequent APK launches stay signed in automatically (no re-entering credentials)
    console.log('[TEST 4] Cold APK restart keeps session ON without re-entering credentials...');
    storageMod.clearMemoryStorageCacheForTests();
    await (useAuthStore as any).persist.rehydrate();
    assertCondition(
      useAuthStore.getState().isAuthenticated === true &&
        useAuthStore.getState().user?.email === 'efekan@quotapay.me' &&
        useAuthStore.getState().user?.bankAccount?.iban === 'IT60X0542811101000000999888',
      'Registered session and IBAN must stay active across APK restarts'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 5] Crash-safe .bak recovery + OTA git-merge schema adaptation
    console.log('[TEST 5] Crash-safe .bak recovery & OTA git-merge schema adaptation...');
    const primaryFile = path.join(tempDir, `${AUTH_STORAGE_KEY}.json`);
    fs.writeFileSync(primaryFile, '{"truncated_json":', 'utf-8');
    storageMod.clearMemoryStorageCacheForTests();
    const recoveredRaw = storageMod.getPersistentItemSync(AUTH_STORAGE_KEY);
    assertCondition(
      typeof recoveredRaw === 'string' && recoveredRaw.includes('efekan@quotapay.me'),
      'Truncated primary file must recover from shadow .bak'
    );

    const adapted = reconcilePersistedAuthSlice({
      isAuthenticated: true,
      schemaVersion: 2,
      user: {
        id: 'u_merge',
        email: 'efekan@quotapay.me',
        fullName: 'Efekan Kati',
        futureBranchField: 'enabled',
      },
    });
    assertCondition(
      adapted.isAuthenticated === true &&
        adapted.user?.currency === 'EUR' &&
        (adapted.user as any)?.futureBranchField === 'enabled',
      'OTA git-merge schema adaptation must preserve forward fields & backfill defaults'
    );
    OtaUpdateService.reconcileCurrentRuntimeVersion();
    console.log('  ✅ PASSED!\n');

    // [TEST 6] Explicit Logout + Wrong Password Rejection + Encrypted DB Re-Login
    console.log('[TEST 6] Logout clears session, rejects wrong password & verifies encrypted hash...');
    await useAuthStore.getState().logout();
    storageMod.clearMemoryStorageCacheForTests();
    assertCondition(
      useAuthStore.getState().isAuthenticated === false &&
        !fs.existsSync(path.join(tempDir, `${SESSION_COOKIE_BACKUP_KEY}.json`)),
      'Logout must clear active session'
    );

    await useAuthStore.persist.rehydrate();
    assertCondition(!useAuthStore.getState().user, 'Restart after logout stays signed out');
    const originalTeardown = authServiceMod.AuthService.teardownActiveSessionBeforeSwitch;
    try {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      let calls = 0;
      authServiceMod.AuthService.teardownActiveSessionBeforeSwitch = async () => { calls++; await gate; };
      const first = useAuthStore.getState().switchAccount();
      const second = useAuthStore.getState().logout();
      release();
      await Promise.all([first, second]);
      assertCondition(calls === 1, 'Double tap must share one teardown');
      authServiceMod.AuthService.teardownActiveSessionBeforeSwitch = async () => { throw new Error('offline'); };
      let rejected = false;
      try { await useAuthStore.getState().switchAccount(); } catch { rejected = true; }
      assertCondition(rejected && !useAuthStore.getState().isAuthenticated, 'Failed switch fails closed');
    } finally {
      authServiceMod.AuthService.teardownActiveSessionBeforeSwitch = originalTeardown;
    }
    const badLogin = await useAuthStore
      .getState()
      .signInWithEmail('efekan@quotapay.me', 'WrongPassword123!');
    assertCondition(!badLogin.success, 'Wrong password must be rejected');

    const goodLogin = await useAuthStore
      .getState()
      .signInWithEmail('efekan@quotapay.me', rawPass);
    assertCondition(
      goodLogin.success &&
        useAuthStore.getState().user?.bankAccount?.iban === 'IT60X0542811101000000999888',
      'Correct password must verify against PBKDF2 hash and decrypt saved IBAN'
    );
    await useAuthStore.getState().logout();
    console.log('  ✅ PASSED!\n');

    // [TEST 7] Instant UI / E2E Test Bypass Flag (`EXPO_PUBLIC_BYPASS_AUTH` & `quota_bypass_auth.flag`)
    console.log('[TEST 7] UI/E2E bypass flag skips Sign-In instantly without polluting disk...');
    assertCondition(!isTestAuthBypassActive(), 'Bypass must be OFF by default');

    (globalThis as any).__DEV__ = true;
    // 7a. Device marker file (`quota_bypass_auth.flag` written by run_android_e2e)
    const flagPath = path.join(tempDir, 'quota_bypass_auth.flag');
    fs.writeFileSync(flagPath, '1', 'utf-8');
    (globalThis as any).__DEV__ = false;
    assertCondition(!isTestAuthBypassActive(), 'Device marker must be inert in production');
    (globalThis as any).__DEV__ = true;
    assertCondition(isTestAuthBypassActive(), 'Device marker file must activate bypass');
    const bypassedSlice = reconcilePersistedAuthSlice({});
    assertCondition(
      bypassedSlice.isAuthenticated === true && bypassedSlice.user !== null,
      'Bypass must immediately authenticate into HomeScreen for shown UI tests'
    );
    fs.unlinkSync(flagPath);
    assertCondition(!isTestAuthBypassActive(), 'Removing marker file turns bypass back OFF');

    // 7b. Environment variable (`EXPO_PUBLIC_BYPASS_AUTH=true`)
    process.env.EXPO_PUBLIC_BYPASS_AUTH = 'true';
    assertCondition(isTestAuthBypassActive(), 'EXPO_PUBLIC_BYPASS_AUTH=true must activate bypass');
    (globalThis as any).__DEV__ = false;
    assertCondition(!isTestAuthBypassActive(), 'Environment bypass must be inert in production');
    process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';
    assertCondition(
      reconcilePersistedAuthSlice({}).isAuthenticated === false,
      'Turning bypass OFF restores active Sign-In gate cleanly'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 8] Google OAuth Callback Parsing, User Hydration & Persistence + DeepLinkService Guard
    console.log('[TEST 8] Google OAuth callback parsing, hydration, persistence & DeepLink guard...');
    const { parseOAuthCallbackParams, AuthService } = authServiceMod;
    const { DeepLinkService } = await import('../src/services/deepLink/DeepLinkService');

    // 8a. PKCE (?code=...)
    const pkceParsed = parseOAuthCallbackParams(
      'quota://auth/callback?code=pkce_code_12345&state=xyz'
    );
    assertCondition(
      pkceParsed.code === 'pkce_code_12345' && pkceParsed.accessToken === null && pkceParsed.error === null,
      'PKCE callback URL must extract ?code='
    );

    // 8b. Implicit (#access_token=...&refresh_token=...)
    const implicitParsed = parseOAuthCallbackParams(
      'https://quotapay.me/auth/callback#access_token=at_999&refresh_token=rt_888&token_type=bearer'
    );
    assertCondition(
      implicitParsed.accessToken === 'at_999' &&
        implicitParsed.refreshToken === 'rt_888' &&
        implicitParsed.code === null,
      'Implicit callback URL must extract #access_token and #refresh_token'
    );

    // 8c. OAuth error / cancel params
    const errParsed = parseOAuthCallbackParams(
      'quota://auth/callback?error=access_denied&error_description=User+cancelled+login'
    );
    assertCondition(
      errParsed.error === 'access_denied' && errParsed.errorDescription === 'User cancelled login',
      'Error callback URL must extract error and error_description'
    );

    // 8d. Redirect URI determinism (never exp://)
    const nativeRedirect = AuthService.getGoogleOAuthRedirectUri();
    assertCondition(
      nativeRedirect === 'quota://auth/callback' && !nativeRedirect.startsWith('exp://'),
      `Native redirect URI must be quota://auth/callback, got ${nativeRedirect}`
    );

    // 8e. DeepLinkService ignores auth/callback without breaking bill-claim links
    assertCondition(
      DeepLinkService.isAuthCallbackUrl('quota://auth/callback?code=abc') &&
        DeepLinkService.isAuthCallbackUrl('https://quotapay.me/auth/callback#access_token=xyz'),
      'DeepLinkService must recognize auth/callback URLs'
    );
    const ignoredAuthLink = DeepLinkService.parseBillUrl('quota://auth/callback?code=abc&bill=123');
    assertCondition(
      ignoredAuthLink.billId === null && ignoredAuthLink.claimId === null && !ignoredAuthLink.isGuest,
      'auth/callback URLs must never be misrouted as bill-claim deep links'
    );
    const validBillLink = DeepLinkService.parseBillUrl('https://quotapay.me/?bill=bill_99&claim=part_2');
    assertCondition(
      validBillLink.billId === 'bill_99' && validBillLink.claimId === 'part_2' && validBillLink.isGuest,
      'Valid bill-claim deep links must continue to parse normally'
    );

    // 8f. Google user hydration into useAuthStore + persistence across reload
    const hydratedGoogle = await AuthService.syncSupabaseUserToQuotaAccount(
      {
        id: 'google_uid_42',
        app_metadata: { provider: 'google' },
        email: 'Efekan.Google@gmail.com',
        created_at: '2026-12-08T00:00:00.000Z',
        user_metadata: {
          full_name: 'Efekan Google',
          avatar_url: 'https://lh3.googleusercontent.com/a/avatar.png',
        },
      } as any,
      { access_token: 'sb_at_google', refresh_token: 'sb_rt_google' }
    );
    assertCondition(
      hydratedGoogle.success &&
        hydratedGoogle.user?.email === 'efekan.google@gmail.com' &&
        hydratedGoogle.user?.fullName === 'Efekan Google' &&
        hydratedGoogle.session?.provider === 'google',
      'Google user must hydrate into Quota account & session'
    );
    useAuthStore.setState({
      isAuthenticated: true,
      user: hydratedGoogle.user!,
      session: hydratedGoogle.session!,
      schemaVersion: 3,
    });
    storageMod.clearMemoryStorageCacheForTests();
    await (useAuthStore as any).persist.rehydrate();
    assertCondition(
      useAuthStore.getState().isAuthenticated === true &&
        useAuthStore.getState().user?.email === 'efekan.google@gmail.com' &&
        useAuthStore.getState().session?.provider === 'google',
      'Google-authenticated user must persist across app reloads'
    );
    await useAuthStore.getState().logout();
    console.log('  ✅ PASSED!\n');

    console.log('🎉 ALL 8 ENCRYPTED CREDENTIALS, GOOGLE OAUTH, SESSION & BYPASS TESTS PASSED!');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

runSuite().catch((err) => {
  console.error('❌ TEST SUITE FAILED:', err);
  process.exit(1);
});
