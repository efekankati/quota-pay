import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const modules = Module as any;
const load = modules._load;
modules._load = function (id: string, ...args: unknown[]) {
  if (id === 'react-native') return { Platform: { OS: 'android' }, NativeModules: {} };
  if (id === 'expo-constants') return { expoConfig: {} };
  return load.call(this, id, ...args);
};
process.env.EXPO_PUBLIC_DEEP_LINK_DOMAIN = 'quotapay.me';
const { DeepLinkService: links } = require('../src/services/deepLink/DeepLinkService') as
  typeof import('../src/services/deepLink/DeepLinkService');
modules._load = load;

for (const host of ['quotapay.me', 'www.quotapay.me']) {
  for (const scheme of ['http', 'https']) {
    const origin = scheme + '://' + host;
    for (const route of ['bill', 'claim', 's', 'join']) {
      const base = origin + '/' + route;
      test(base, () => {
        const guest = links.parseBillUrl(base + '/bill%2B1?lang=tr');
        assert.equal(guest.billId, 'bill+1');
        assert.ok(guest.isGuest);
        assert.equal(guest.lang, 'tr');

        const hostMode = links.parseBillUrl(base + '/bill%2B1?mode=host');
        assert.equal(hostMode.billId, 'bill+1');
        assert.equal(hostMode.isGuest, false);

        const seated = links.parseBillUrl(base + '?bill=bill%2B1&claim=p%262');
        assert.equal(seated.billId, 'bill+1');
        assert.equal(seated.claimId, 'p&2');
        assert.ok(seated.isGuest);

        assert.equal(links.parseBillUrl(base + '/one?bill=two').billId, null);
        assert.equal(links.parseBillUrl(base + '/%ZZ').billId, null);
      });
    }
    test(origin + '/pay', () => {
      assert.equal(links.parseBillUrl(origin + '/pay/sp%2B1').claimId, 'sp+1');
      assert.equal(links.parseBillUrl(origin + '/pay/sp%2B1?claim=other').claimId, null);
      const resolved = links.parseBillUrl(origin + '/pay?bill=B&claim=P');
      assert.equal(resolved.billId, 'B');
      assert.equal(resolved.claimId, 'P');
      assert.ok(resolved.isGuest);
    });
    test(origin + '/auth/confirm', () => {
      const url = origin + '/auth/confirm?token_hash=t%2B%26&type=signup&bill=ignored';
      assert.ok(links.isAuthConfirmUrl(url));
      const parsed = links.parseAuthConfirmUrl(url);
      assert.equal(parsed.tokenHash, 't+&');
      assert.equal(parsed.type, 'signup');
      assert.equal(links.parseBillUrl(url).billId, null);
    });
    test(origin + '/auth/callback', () => {
      const url = origin + '/auth/callback?code=abc%2B1&claim=p#state=x';
      assert.ok(links.isAuthCallbackUrl(url));
      assert.equal(links.parseBillUrl(url).claimId, null);
    });
  }
}

test('published URLs enter a verified route and round-trip raw IDs', () => {
  assert.equal(links.getUniversalLink('A+B'), 'https://quotapay.me/join?bill=A%2BB');
  assert.equal(links.getUniversalLink('B', 'P&1'), 'https://quotapay.me/pay?bill=B&claim=P%261');
  assert.equal(links.getPublicPayUrl('A+B'), 'https://quotapay.me/pay/A%2BB');
  assert.equal(links.parseBillUrl('https://quotapay.me/?bill=B').billId, 'B');
  assert.equal(links.parseBillUrl(links.getAppSchemeUri('B', 'P')).claimId, 'P');
  assert.equal(links.parseBillUrl('quota:///bill/B%2B1?claim=P%262').billId, 'B+1');
  assert.equal(links.parseBillUrl('quota:///bill/B%2B1?claim=P%262').claimId, 'P&2');
  assert.ok(links.isAuthConfirmUrl('quota://auth/confirm?confirmed=1'));
  assert.ok(links.isAuthConfirmUrl('quota:///auth/confirm?confirmed=1'));
  assert.ok(links.isAuthCallbackUrl('quota://auth/callback#access_token=mock'));
  assert.ok(links.isAuthCallbackUrl('quota:///auth/callback#access_token=mock'));
  assert.equal(links.parseBillUrl('quota://pay/split_1').claimId, 'split_1');
  assert.equal(links.parseBillUrl('quota:///pay/split_1').claimId, 'split_1');
});

test('embedded snapshot payload cannot relabel another bill ID', () => {
  const mismatched = links.encodeBillData({
    id: 'bill_other',
    title: 'Other',
    totalAmount: 10,
    currency: 'EUR',
    participants: [],
    items: [],
    copertoPerPerson: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as any);
  const parsed = links.parseBillUrl('https://quotapay.me/bill/bill_target?d=' + encodeURIComponent(mismatched));
  assert.equal(parsed.billId, 'bill_target');
  assert.equal(parsed.billData, null);
});

test('reject unrelated paths and malformed invites', () => {
  for (const path of ['settings', 'shop', 'scan', 'summary', 'billing', 'payroll', 's/B/C', 's/%2F']) {
    const parsed = links.parseBillUrl('https://quotapay.me/' + path + '?bill=B');
    assert.equal(parsed.billId, null);
    assert.equal(parsed.claimId, null);
  }
});

test('an event arriving before getInitialURL cannot replay a launch or suppress a new link', () => {
  const url = links.getUniversalLink('B');
  assert.ok(links.shouldHandleIncomingUrl(url, false));
  links.markUrlHandled(url);
  assert.ok(!links.shouldHandleIncomingUrl(url, true));
  assert.ok(!links.shouldHandleIncomingUrl(url, false));
  assert.ok(links.shouldHandleIncomingUrl(links.getUniversalLink('C'), false));
});

function buildSyntheticMergedManifest(options: {
  pkg?: string;
  activity?: string;
  exported?: string;
  includeHttp?: boolean;
  includeWwwHost?: boolean;
  leakQuotaIntoAutoVerify?: boolean;
  overbroadSPrefix?: boolean;
} = {}): string {
  const pkg = options.pkg ?? 'me.quotapay.app';
  const activity = options.activity ?? 'me.quotapay.app.MainActivity';
  const exported = options.exported ?? 'true';
  const includeHttp = options.includeHttp ?? true;
  const includeWwwHost = options.includeWwwHost ?? true;
  const leakQuota = options.leakQuotaIntoAutoVerify ?? false;
  const overbroadS = options.overbroadSPrefix ?? false;
  const hosts = includeWwwHost ? ['quotapay.me', 'www.quotapay.me'] : ['quotapay.me'];
  const schemes = includeHttp ? ['http', 'https'] : ['https'];
  const routes = ['/auth/confirm', '/auth/callback', '/bill', '/claim', '/pay', '/s', '/join'];
  const dataLines = [
    ...schemes.map((s) => `                <data android:scheme="${s}" />`),
    ...hosts.map((h) => `                <data android:host="${h}" />`),
    ...routes.flatMap((r) => {
      if (r === '/s' && overbroadS) {
        return [`                <data android:pathPrefix="/s" />`];
      }
      const second = r.startsWith('/auth/')
        ? `                <data android:path="${r}/" />`
        : `                <data android:pathPrefix="${r}/" />`;
      return [`                <data android:path="${r}" />`, second];
    }),
    ...(leakQuota ? ['                <data android:scheme="quota" />'] : []),
  ].join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}">
    <uses-permission android:name="android.permission.CAMERA" />
    <application android:name="${pkg}.MainApplication">
        <activity android:name="${activity}" android:exported="${exported}" android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="quota" />
            </intent-filter>
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
${dataLines}
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
}

test('merged manifest validator distinguishes missing build artifacts from genuine inconsistencies', async () => {
  const validatorPath = pathToFileURL(path.resolve('scripts/validateAndroidAppLinks.mjs')).href;
  const validator = await import(validatorPath) as {
    inspectMergedManifestArtifact: (manifestFile?: string) => { status: string; validated: boolean; manifestFile: string };
    validateMergedManifest: (manifestFile: string) => void;
  };
  const dir = mkdtempSync(path.join(tmpdir(), 'quota-manifest-test-'));
  try {
    const missingPath = path.join(dir, 'does-not-exist', 'AndroidManifest.xml');
    const missingResult = validator.inspectMergedManifestArtifact(missingPath);
    assert.equal(missingResult.status, 'missing_artifact');
    assert.equal(missingResult.validated, false);

    const validPath = path.join(dir, 'valid.xml');
    writeFileSync(validPath, buildSyntheticMergedManifest(), 'utf8');
    const validResult = validator.inspectMergedManifestArtifact(validPath);
    assert.equal(validResult.status, 'verified');
    assert.equal(validResult.validated, true);

    const permissionsPath = path.join(dir, 'permissions.xml');
    for (const tag of ['uses-permission', 'uses-permission-sdk-23']) {
      writeFileSync(permissionsPath, buildSyntheticMergedManifest().replace(
        '<application ', `<${tag} android:name="android.permission.RECORD_AUDIO" /><application `
      ));
      assert.throws(() => validator.validateMergedManifest(permissionsPath), /Unexpected RECORD_AUDIO/);
      writeFileSync(permissionsPath, buildSyntheticMergedManifest().replace(
        '<application ', `<${tag} android:name="android.permission.SYSTEM_ALERT_WINDOW" /><application `
      ));
      assert.throws(() => validator.validateMergedManifest(permissionsPath), /Unexpected SYSTEM_ALERT_WINDOW/);
      writeFileSync(permissionsPath, buildSyntheticMergedManifest().replace(
        '<application ', `<${tag} android:name="android.permission.WRITE_SETTINGS" /><application `
      ));
      assert.throws(() => validator.validateMergedManifest(permissionsPath), /Unexpected WRITE_SETTINGS/);
    }
    writeFileSync(permissionsPath, buildSyntheticMergedManifest().replace('permission.CAMERA', 'permission.INTERNET'));
    assert.throws(() => validator.validateMergedManifest(permissionsPath), /Missing CAMERA/);

    const wrongActivityPath = path.join(dir, 'wrong-activity.xml');
    writeFileSync(wrongActivityPath, buildSyntheticMergedManifest({ activity: 'eu.quotapay.app.MainActivity' }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(wrongActivityPath),
      /Merged manifest missing activity me\.quotapay\.app\.MainActivity/
    );

    const wrongPkgPath = path.join(dir, 'wrong-pkg.xml');
    writeFileSync(wrongPkgPath, buildSyntheticMergedManifest({ pkg: 'eu.quotapay.app' }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(wrongPkgPath),
      /Merged manifest application ID mismatch/
    );

    const notExportedPath = path.join(dir, 'not-exported.xml');
    writeFileSync(notExportedPath, buildSyntheticMergedManifest({ exported: 'false' }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(notExportedPath),
      /android:exported="true"/
    );

    const quotaLeakPath = path.join(dir, 'quota-leak.xml');
    writeFileSync(quotaLeakPath, buildSyntheticMergedManifest({ leakQuotaIntoAutoVerify: true }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(quotaLeakPath),
      /invalid non-HTTP\(S\) scheme: quota/
    );

    const missingHttpPath = path.join(dir, 'missing-http.xml');
    writeFileSync(missingHttpPath, buildSyntheticMergedManifest({ includeHttp: false }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(missingHttpPath),
      /must declare both http and https/
    );

    const missingWwwPath = path.join(dir, 'missing-www.xml');
    writeFileSync(missingWwwPath, buildSyntheticMergedManifest({ includeWwwHost: false }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(missingWwwPath),
      /host mismatch in merged manifest/
    );

    const overbroadSPath = path.join(dir, 'overbroad-s.xml');
    writeFileSync(overbroadSPath, buildSyntheticMergedManifest({ overbroadSPrefix: true }), 'utf8');
    assert.throws(
      () => validator.inspectMergedManifestArtifact(overbroadSPath),
      /Merged release manifest data scope mismatch/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
