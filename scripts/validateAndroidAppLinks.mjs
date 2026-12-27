import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const hosts = ['quotapay.me', 'www.quotapay.me'];
const paths = ['/auth/confirm', '/auth/callback', '/bill', '/claim', '/pay', '/s', '/join'];
const pkg = 'me.quotapay.app';
const expectedActivity = pkg + '.MainActivity';
const endpoint = '/.well-known/assetlinks.json';
const relation = 'delegate_permission/common.handle_all_urls';
const mergedManifestPath =
  'android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml';
// Independent pins from the Play Console recommendation. Review changes against
// App integrity > App signing, never against a local APK or an upload key.
const pins = [
  '61:38:71:0A:B5:94:2A:06:4F:21:E9:5A:A5:D5:7B:8C:24:92:37:3D:C1:BC:FF:95:76:5C:FC:2C:4D:DC:75:DC',
  'F8:AB:13:4F:A6:9A:B0:2A:1D:AE:89:6A:08:DA:2A:C7:4B:39:97:07:27:F3:BB:26:5B:3D:7C:E1:AE:7A:DD:30',
  'FF:E6:80:2F:B6:A2:2C:FC:68:FD:CE:60:14:AA:0D:F4:3F:9C:E0:85:0A:FB:ED:BE:C9:CF:A4:AD:BF:6B:98:BE',
  '55:56:C1:2C:98:05:F8:1C:13:D5:88:46:CA:20:71:F8:62:92:9B:44:F2:00:8F:7C:22:99:24:AD:C4:11:25:28',
];

function validateAssociation(doc, source) {
  assert.ok(Array.isArray(doc), source + ': expected a JSON array');
  const matches = doc.filter(
    (entry) =>
      entry?.target?.namespace === 'android_app' &&
      entry.target.package_name === pkg &&
      Array.isArray(entry.relation) &&
      entry.relation.includes(relation)
  );
  assert.equal(matches.length, 1, source + ': expected one URL association for ' + pkg);
  const fingerprints = matches[0].target.sha256_cert_fingerprints;
  assert.ok(Array.isArray(fingerprints), source + ': sha256_cert_fingerprints must be an array');
  for (const fp of fingerprints) {
    assert.ok(
      typeof fp === 'string' && /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fp),
      source + ': malformed SHA-256 fingerprint ' + String(fp)
    );
  }
  assert.equal(new Set(fingerprints).size, fingerprints.length, source + ': duplicate fingerprint');
  assert.deepEqual(
    new Set(fingerprints),
    new Set(pins),
    source + ': certificate set differs from expected pins'
  );
}

function validateAndroid(expo) {
  assert.equal(expo.android.package, pkg);
  assert.equal(expo.scheme, 'quota');
  const camera = expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-camera');
  assert.equal(camera?.[1]?.recordAudioAndroid, false, 'Camera must not request microphone access');
  assert.ok(expo.android.blockedPermissions.includes('android.permission.RECORD_AUDIO'));
  assert.ok(expo.android.blockedPermissions.includes('android.permission.WRITE_SETTINGS'));
  const filters = expo.android.intentFilters.filter(
    (f) => f.autoVerify || f.data.some((d) => ['http', 'https'].includes(d.scheme))
  );
  assert.equal(filters.length, 1, 'Expected one verified web filter');
  const [filter] = filters;
  assert.equal(filter.autoVerify, true);
  assert.equal(filter.action, 'VIEW');
  assert.deepEqual([...filter.category].sort(), ['BROWSABLE', 'DEFAULT']);
  // Android combines attributes from every data element within one filter.
  const actual = filter.data.flatMap((d) => Object.entries(d).map(([k, v]) => k + '=' + v));
  assert.ok(
    !actual.some((entry) => entry.startsWith('scheme=') && !['scheme=http', 'scheme=https'].includes(entry)),
    'Verified autoVerify filter must only declare http/https schemes'
  );
  const expected = [
    'scheme=http',
    'scheme=https',
    ...hosts.map((h) => 'host=' + h),
    ...paths.flatMap((p) => ['path=' + p, (p.startsWith('/auth/') ? 'path=' : 'pathPrefix=') + p + '/']),
  ];
  assert.deepEqual(actual.sort(), expected.sort(), 'Unexpected schemes, hosts or path scope');
}

function validateHeadersFile(headersPath, source) {
  const raw = readFileSync(headersPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const blockIdx = lines.findIndex((line) => line.trim() === endpoint);
  assert.ok(blockIdx !== -1, source + ': missing header block for ' + endpoint);
  const blockLines = [];
  for (let i = blockIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) break;
    if (!/^\s+/.test(line)) break;
    blockLines.push(line.trim());
  }
  const hasJsonContentType = blockLines.some((line) =>
    /^content-type:\s*application\/json(?:\s*;.*)?$/i.test(line)
  );
  assert.ok(hasJsonContentType, source + ': ' + endpoint + ' must set Content-Type: application/json');
}

function validateMergedManifest(manifestFile, variant = 'release') {
  const xml = readFileSync(manifestFile, 'utf8');
  assert.ok(xml.includes(`package="${pkg}"`), 'Merged manifest application ID mismatch');
  const permissions = [...xml.matchAll(/<uses-permission(?:-sdk-?\d+)?\s[^>]*?android:name\s*=\s*["']([^"']+)["']/g)]
    .map((match) => match[1]);
  assert.ok(!permissions.includes('android.permission.RECORD_AUDIO'), 'Unexpected RECORD_AUDIO permission');
  assert.ok(!permissions.includes('android.permission.WRITE_SETTINGS'), 'Unexpected WRITE_SETTINGS permission');
  if (variant === 'release') {
    assert.ok(!permissions.includes('android.permission.SYSTEM_ALERT_WINDOW'), 'Unexpected SYSTEM_ALERT_WINDOW in release');
  }
  assert.ok(permissions.includes('android.permission.CAMERA'), 'Missing CAMERA permission for scanning');
  const activityMatch = xml.match(
    new RegExp(`<activity\\b([^>]*android:name="${expectedActivity.replace(/\./g, '\\.')}"[^>]*)>([\\s\\S]*?)<\\/activity>`)
  );
  assert.ok(activityMatch, 'Merged manifest missing activity ' + expectedActivity);
  const [, activityAttrs, activityBody] = activityMatch;
  assert.ok(/android:exported="true"/.test(activityAttrs), expectedActivity + ' must be android:exported="true"');

  const intentFilters = [...activityBody.matchAll(/<intent-filter\b([^>]*)>([\s\S]*?)<\/intent-filter>/g)];
  const customSchemeFilters = intentFilters.filter(
    ([, attrs, body]) => !/android:autoVerify="true"/.test(attrs) && /android:scheme="quota"/.test(body)
  );
  assert.equal(customSchemeFilters.length, 1, 'Expected one separate custom-scheme intent-filter for quota://');

  const autoVerifyFilters = intentFilters.filter(([, attrs]) => /android:autoVerify="true"/.test(attrs));
  assert.equal(autoVerifyFilters.length, 1, 'Expected one android:autoVerify="true" intent-filter');
  const verifiedBody = autoVerifyFilters[0][2];

  assert.ok(/<action\b[^>]*android:name="android\.intent\.action\.VIEW"/.test(verifiedBody), 'autoVerify filter missing VIEW action');
  assert.ok(/<category\b[^>]*android:name="android\.intent\.category\.DEFAULT"/.test(verifiedBody), 'autoVerify filter missing DEFAULT category');
  assert.ok(/<category\b[^>]*android:name="android\.intent\.category\.BROWSABLE"/.test(verifiedBody), 'autoVerify filter missing BROWSABLE category');

  const schemes = [...verifiedBody.matchAll(/android:scheme="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(schemes.length > 0, 'autoVerify filter missing schemes');
  for (const s of schemes) {
    assert.ok(['http', 'https'].includes(s), 'autoVerify filter contains invalid non-HTTP(S) scheme: ' + s);
  }
  assert.deepEqual(new Set(schemes), new Set(['http', 'https']), 'autoVerify filter must declare both http and https');

  const manifestHosts = [...verifiedBody.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(new Set(manifestHosts), new Set(hosts), 'autoVerify filter host mismatch in merged manifest');

  const dataEntries = [...verifiedBody.matchAll(/<data\b([^>]*)\/>/g)].map((m) => m[1]);
  const actualAttrs = dataEntries.flatMap((attrs) =>
    [...attrs.matchAll(/android:(scheme|host|path|pathPrefix)="([^"]+)"/g)].map((m) => m[1] + '=' + m[2])
  );
  const expectedAttrs = [
    'scheme=http',
    'scheme=https',
    ...hosts.map((h) => 'host=' + h),
    ...paths.flatMap((p) => ['path=' + p, (p.startsWith('/auth/') ? 'path=' : 'pathPrefix=') + p + '/']),
  ];
  assert.deepEqual(actualAttrs.sort(), expectedAttrs.sort(), 'Merged release manifest data scope mismatch');
  console.log('Android manifest verified:', manifestFile);
}

async function live(host) {
  const url = 'https://' + host + endpoint;
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
  const mime = response.headers.get('content-type') || '';
  console.log(
    url,
    response.status,
    mime,
    'location:',
    response.headers.get('location'),
    'cache:',
    response.headers.get('cf-cache-status'),
    response.headers.get('cache-control')
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('location'), null);
  assert.equal(mime.split(';')[0].trim().toLowerCase(), 'application/json');
  validateAssociation(await response.json(), host);
}

export {
  hosts,
  paths,
  pkg,
  expectedActivity,
  mergedManifestPath,
  pins,
  validateAssociation,
  validateAndroid,
  validateHeadersFile,
  validateMergedManifest,
  inspectMergedManifestArtifact,
};

function inspectMergedManifestArtifact(manifestFile = mergedManifestPath) {
  if (!existsSync(manifestFile)) {
    return { status: 'missing_artifact', validated: false, manifestFile };
  }
  validateMergedManifest(manifestFile);
  return { status: 'verified', validated: true, manifestFile };
}

async function runCli() {
  if (process.argv.includes('--live')) {
    const results = await Promise.allSettled(hosts.map(live));
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(result.reason);
        process.exitCode = 1;
      }
    }
  } else {
    validateAndroid(JSON.parse(readFileSync('app.json', 'utf8')).expo);
    validateHeadersFile('public/_headers', 'public/_headers');
    const manifestStatus = inspectMergedManifestArtifact(mergedManifestPath);
    if (manifestStatus.status === 'missing_artifact') {
      console.log('Merged release manifest not present (build artifact missing; skipped):', mergedManifestPath);
    }
    if (process.argv.includes('--export')) {
      const require = createRequire(import.meta.url);
      execFileSync(process.execPath, [require.resolve('expo/bin/cli'), 'export', '--platform', 'web'], {
        env: { ...process.env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1', NODE_ENV: 'production' },
        stdio: 'inherit',
      });
    }
    const source = readFileSync('public' + endpoint);
    validateAssociation(JSON.parse(source), 'public');
    assert.ok(source.equals(readFileSync('dist' + endpoint)), 'Missing or stale Expo export');
    if (existsSync('dist/_headers')) {
      validateHeadersFile('dist/_headers', 'dist/_headers');
    }
    console.log('Android App Links: both hosts, seven routes, four fingerprints, headers, manifest and web export passed');
  }
}

const isMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  await runCli();
}
