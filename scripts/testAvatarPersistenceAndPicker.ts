import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Stub React Native and Expo native modules for Node test execution
// eslint-disable-next-line @typescript-eslint/no-var-requires
const NodeModule = require('module');
const originalLoad = NodeModule._load;
NodeModule._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'web' },
      NativeModules: {},
      AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    };
  }
  if (request === 'expo-image-picker') {
    return {
      CameraType: { front: 'front', back: 'back' },
      launchImageLibraryAsync: async () => ({ canceled: true, assets: null }),
      launchCameraAsync: async () => ({ canceled: true, assets: null }),
    };
  }
  if (request === 'expo-modules-core') {
    return { requireOptionalNativeModule: () => null };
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
    return { default: { expoConfig: {} }, expoConfig: {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

process.env.EXPO_PUBLIC_SUPABASE_URL = 'offline_test_mode';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = '';
process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function runTests(): Promise<void> {
  console.log('Testing avatar persistence, cache-busting, reconciliation, and web gallery picker...');

  const {
    isTransientAvatarUri,
    isPersistentRemoteAvatarUrl,
    isCustomUploadedAvatarUrl,
    appendAvatarCacheBuster,
    reconcileAvatarState,
  } = await import('../src/utils/avatarUtils');

  const { buildWebFileInputAttributes } = await import('../src/utils/imagePicker');

  // 1. URI classification
  assert(isTransientAvatarUri('blob:https://quotapay.me/abc-123'), 'blob: must be transient');
  assert(isTransientAvatarUri('file:///data/user/0/me.quotapay.app/cache/a.jpg'), 'file:// must be transient');
  assert(isTransientAvatarUri('content://media/picker/0/com.android/media/123'), 'content:// must be transient');
  assert(isTransientAvatarUri('data:image/jpeg;base64,/9j/4AAQ'), 'data: must be transient');
  assert(!isTransientAvatarUri('https://xyz.supabase.co/storage/v1/object/public/receipt-images/u1/avatar/1.jpg'), 'https must not be transient');

  assert(isPersistentRemoteAvatarUrl('https://xyz.supabase.co/storage/v1/object/public/receipt-images/u1/avatar/1.jpg'), 'https must be persistent');
  assert(!isPersistentRemoteAvatarUrl('blob:https://quotapay.me/abc'), 'blob must not be persistent');

  const customUrl1 = 'https://abc.supabase.co/storage/v1/object/public/receipt-images/u1/avatar/1700000001.jpg';
  const customUrl2 = 'https://abc.supabase.co/storage/v1/object/public/receipt-images/u1/avatar/1700000002.jpg?v=1700000002';
  const googleUrl = 'https://lh3.googleusercontent.com/a/ACg8ocSamplePhoto=s96-c';

  assert(isCustomUploadedAvatarUrl(customUrl1), 'Quota storage avatar must be detected as custom');
  assert(!isCustomUploadedAvatarUrl(googleUrl), 'Google OAuth photo must not be detected as custom');

  // 2. Cache busting
  assert(
    appendAvatarCacheBuster(customUrl1, 12345) === `${customUrl1}?v=12345`,
    'appendAvatarCacheBuster should append ?v='
  );
  assert(
    appendAvatarCacheBuster(`${customUrl1}?v=111`, 222) === `${customUrl1}?v=222`,
    'appendAvatarCacheBuster should replace existing ?v='
  );
  assert(
    appendAvatarCacheBuster(`${customUrl1}?token=abc&v=111#frag`, 999) ===
      `${customUrl1}?token=abc&v=999#frag`,
    'appendAvatarCacheBuster should preserve other query params and hash'
  );

  // 3. Reconciliation: never revert newer custom avatar to stale Google OAuth photo
  {
    const res = reconcileAvatarState({
      localAvatarUrl: customUrl2,
      localAvatarUpdatedAt: '2026-12-21T12:00:00.000Z',
      cloudAvatarUrl: googleUrl,
      cloudAvatarUpdatedAt: '2026-12-20T12:00:00.000Z',
      oauthFallbackAvatarUrl: googleUrl,
    });
    assert(res.avatarUrl === customUrl2, 'Newer custom avatar must beat older Google photo');
  }

  // 4. Reconciliation: tie / missing timestamps prefer custom upload over Google photo
  {
    const res = reconcileAvatarState({
      localAvatarUrl: customUrl1,
      cloudAvatarUrl: googleUrl,
      oauthFallbackAvatarUrl: googleUrl,
    });
    assert(res.avatarUrl === customUrl1, 'Custom uploaded avatar must beat Google photo when timestamps absent');
  }

  // 5. Reconciliation: refresh with missing/null cloud avatar never wipes saved avatar
  {
    const res = reconcileAvatarState({
      localAvatarUrl: customUrl2,
      localAvatarUpdatedAt: '2026-12-21T12:00:00.000Z',
      cloudAvatarUrl: null,
      cloudAvatarUpdatedAt: null,
      cloudExplicitlyRemoved: false,
    });
    assert(res.avatarUrl === customUrl2, 'Null cloud avatar without explicit removal must preserve saved avatar');
  }

  // 6. Reconciliation: explicit cloud removal clears avatar only when newer/equal
  {
    const cleared = reconcileAvatarState({
      localAvatarUrl: customUrl1,
      localAvatarUpdatedAt: '2026-12-21T10:00:00.000Z',
      cloudAvatarUrl: null,
      cloudAvatarUpdatedAt: '2026-12-21T11:00:00.000Z',
      cloudExplicitlyRemoved: true,
    });
    assert(cleared.avatarUrl === undefined, 'Newer explicit removal must clear avatar');

    const kept = reconcileAvatarState({
      localAvatarUrl: customUrl2,
      localAvatarUpdatedAt: '2026-12-21T12:00:00.000Z',
      cloudAvatarUrl: null,
      cloudAvatarUpdatedAt: '2026-12-21T11:00:00.000Z',
      cloudExplicitlyRemoved: true,
    });
    assert(kept.avatarUrl === customUrl2, 'Stale removal must not wipe newer upload');
  }

  // 7. Reconciliation: transient URIs are rejected and never win
  {
    const res = reconcileAvatarState({
      localAvatarUrl: 'blob:https://quotapay.me/dead-blob',
      localAvatarUpdatedAt: '2026-12-22T00:00:00.000Z',
      cloudAvatarUrl: customUrl1,
      cloudAvatarUpdatedAt: '2026-12-21T00:00:00.000Z',
    });
    assert(res.avatarUrl === customUrl1, 'Transient blob URL must be ignored in favor of persistent remote URL');
  }

  // 8. Reconciliation: newer cloud upload from another device wins over older local avatar
  {
    const res = reconcileAvatarState({
      localAvatarUrl: customUrl1,
      localAvatarUpdatedAt: '2026-12-21T10:00:00.000Z',
      cloudAvatarUrl: customUrl2,
      cloudAvatarUpdatedAt: '2026-12-21T15:00:00.000Z',
    });
    assert(res.avatarUrl === customUrl2, 'Newer cloud avatar must replace older local avatar');
  }

  // 9. AuthService.updateUserProfile rejects transient URIs and persists valid remote URLs
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-avatar-test-'));
  try {
    const storageMod = await import('../src/services/storage/persistentStorage');
    storageMod.configureNodeTestStorageDir(tempDir, fs as any, path as any);
    const { AuthService, adaptUserProfileToCurrentSchema } = await import('../src/services/auth/AuthService');

    const baseUser = adaptUserProfileToCurrentSchema({
      id: 'user-test-avatar',
      fullName: 'Test User',
      email: 'avatar-test@quotapay.me',
      phoneNumber: '+393471112233',
      avatarUrl: customUrl1,
      avatarUpdatedAt: '2026-12-21T10:00:00.000Z',
    });

    for (const badUri of [
      'blob:https://quotapay.me/123',
      'file:///tmp/cache/avatar.jpg',
      'content://media/picker/0/123',
    ]) {
      const rejected = await AuthService.updateUserProfile(baseUser, { avatarUrl: badUri });
      assert(!rejected.success, `updateUserProfile must reject transient URI: ${badUri}`);
      assert(rejected.user.avatarUrl === customUrl1, 'Rejected update must keep previous avatar');
    }

    const updatedTs = '2026-12-21T16:00:00.000Z';
    const accepted = await AuthService.updateUserProfile(baseUser, {
      avatarUrl: customUrl2,
      avatarUpdatedAt: updatedTs,
    });
    assert(accepted.success, 'updateUserProfile must accept valid https avatar URL');
    assert(accepted.user.avatarUrl === customUrl2, 'Updated user must hold new cache-busted URL');
    assert(accepted.user.avatarUpdatedAt === updatedTs, 'Updated user must store avatarUpdatedAt');

    const adaptedFromTransient = adaptUserProfileToCurrentSchema({
      ...baseUser,
      avatarUrl: 'blob:https://quotapay.me/stale',
    });
    assert(
      adaptedFromTransient.avatarUrl === undefined,
      'adaptUserProfileToCurrentSchema must strip transient URIs'
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  // 10. Web file input attributes for Gallery vs Camera
  {
    const gallery = buildWebFileInputAttributes('gallery');
    assert(gallery.type === 'file', 'Gallery input type must be file');
    assert(gallery.accept === 'image/*', 'Gallery accept must be strictly image/* with no leading comma');
    assert(gallery.capture === undefined, 'Gallery input must NOT set capture attribute');

    const camBack = buildWebFileInputAttributes('camera', 'back');
    assert(camBack.accept === 'image/*', 'Camera accept must be image/*');
    assert(camBack.capture === 'environment', 'Back camera capture must be environment');

    const camFront = buildWebFileInputAttributes('camera', 'front');
    assert(camFront.accept === 'image/*', 'Front camera accept must be image/*');
    assert(camFront.capture === 'user', 'Front camera capture must be user');
  }

  console.log('PASS: All avatar persistence, reconciliation, and gallery picker assertions passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
