#!/usr/bin/env node
import { checkLocalRelease, checkProductionEnv } from './check-production-env.mjs';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const APPLY = process.argv.includes('--apply');

function runGit(cmd) {
  return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function getBaseRef() {
  try {
    const tag = runGit('git describe --tags --abbrev=0');
    if (tag) return { ref: tag, label: `tag ${tag}` };
  } catch {
    // No git tags found; fall back to last 20 commits.
  }

  try {
    const count = Number(runGit('git rev-list --count HEAD'));
    if (count > 20) {
      return { ref: 'HEAD~20', label: 'last 20 commits' };
    }
    const rootCommit = runGit('git rev-list --max-parents=0 HEAD').split(/\r?\n/)[0];
    return { ref: rootCommit, label: `initial commit (${count} commits)` };
  } catch {
    return null;
  }
}

function bumpSemver(version, type) {
  const parts = String(version || '1.0.0').split('.').map((n) => Number(n) || 0);
  while (parts.length < 3) parts.push(0);
  const [major, minor, patch] = parts;
  if (type === 'MINOR') return `${major}.${minor + 1}.0`;
  if (type === 'PATCH') return `${major}.${minor}.${patch + 1}`;
  return `${major}.${minor}.${patch}`;
}

function isDocOrTestOrScript(file) {
  const normalized = file.replace(/\\/g, '/').toLowerCase();
  if (normalized.endsWith('.md') || normalized.endsWith('.mdx') || normalized.endsWith('.txt')) {
    return true;
  }
  return (
    normalized.startsWith('docs/') ||
    normalized.startsWith('scripts/') ||
    normalized.startsWith('e2e/') ||
    normalized.startsWith('__tests__/') ||
    normalized.startsWith('tests/') ||
    normalized.includes('.test.') ||
    normalized.includes('.spec.')
  );
}

function isMobileSource(file) {
  const normalized = file.replace(/\\/g, '/');
  return normalized.startsWith('src/') || normalized.startsWith('app/') || normalized === 'App.tsx';
}

function hasPackageDependencyChange(baseRef) {
  try {
    const diff = runGit(`git diff ${baseRef}..HEAD -- package.json`);
    return /^\+[ \t]*"dependencies"|\+[ \t]*"[^"]+":\s*"[~^0-9]/m.test(diff);
  } catch {
    return false;
  }
}

function decideBump(files, commits, baseRef) {
  const nonTrivialFiles = files.filter((f) => !isDocOrTestOrScript(f));
  const nonTrivialCommits = commits.filter((line) => {
    const subject = line.replace(/^[0-9a-f]+\s+/i, '');
    return !/^(chore|docs|style)(\([^)]+\))?:/i.test(subject);
  });

  if (nonTrivialFiles.length === 0 || nonTrivialCommits.length === 0) {
    return {
      decision: 'SKIP',
      reason: 'Only docs, markdown, tests, scripts, or chore/docs/style commits changed.',
    };
  }

  const hasFeatOnMobile = commits.some((line) => {
    const subject = line.replace(/^[0-9a-f]+\s+/i, '');
    return /^feat(\([^)]+\))?:/i.test(subject);
  }) && files.some((f) => isMobileSource(f) || f === 'app.json');

  const depsChanged = files.includes('package.json') && hasPackageDependencyChange(baseRef);
  const appJsonChanged = files.includes('app.json');

  if (hasFeatOnMobile || depsChanged || appJsonChanged) {
    const reasons = [];
    if (hasFeatOnMobile) reasons.push('feat: commit touching mobile app code');
    if (depsChanged) reasons.push('package.json dependency changes');
    if (appJsonChanged) reasons.push('app.json configuration changes');
    return {
      decision: 'MINOR',
      reason: `Detected ${reasons.join(' and ')}.`,
    };
  }

  const hasFixCommit = commits.some((line) => {
    const subject = line.replace(/^[0-9a-f]+\s+/i, '');
    return /^fix(\([^)]+\))?:/i.test(subject);
  });

  const hasAppSrcChanges = files.some((f) => isMobileSource(f));

  if (hasFixCommit || hasAppSrcChanges) {
    return {
      decision: 'PATCH',
      reason: hasFixCommit
        ? 'Detected fix: commit in release range.'
        : 'Detected source code changes under app/ or src/.',
    };
  }

  return {
    decision: 'SKIP',
    reason: 'No mobile app source or release-relevant changes detected.',
  };
}

function validatePublicHeaders() {
  const headersPath = path.join(ROOT, 'public', '_headers');
  if (!fs.existsSync(headersPath)) {
    throw new Error('Missing public/_headers file.');
  }
  const raw = fs.readFileSync(headersPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const blocks = [];
  let currentBlock = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!/^\s/.test(line)) {
      if (trimmed.includes(':')) {
        throw new Error(`Invalid path matcher on line ${i + 1} in public/_headers: "${trimmed}"`);
      }
      currentBlock = { path: trimmed, headers: [] };
      blocks.push(currentBlock);
    } else {
      if (!currentBlock) {
        throw new Error(`Orphan header line ${i + 1} in public/_headers: "${trimmed}"`);
      }
      if (/\/\.well-known\//i.test(trimmed) || /(?:^|\s)\/\*(?:\s|$)/.test(trimmed)) {
        throw new Error(`Stray path matcher detected inside header line ${i + 1}: "${trimmed}"`);
      }
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) {
        throw new Error(`Malformed header line ${i + 1} in public/_headers: "${trimmed}"`);
      }
      const name = trimmed.slice(0, colonIdx).trim();
      const value = trimmed.slice(colonIdx + 1).trim();
      currentBlock.headers.push({ name, value, line: i + 1 });
    }
  }

  const rootBlock = blocks.find((b) => b.path === '/*');
  if (!rootBlock) {
    throw new Error('public/_headers must define a /* block.');
  }

  const hasRootContentType = rootBlock.headers.some(
    (h) => h.name.toLowerCase() === 'content-type'
  );
  if (hasRootContentType) {
    throw new Error('public/_headers /* block MUST NOT set a Content-Type header.');
  }

  const cspHeader = rootBlock.headers.find(
    (h) => h.name.toLowerCase() === 'content-security-policy'
  );
  if (!cspHeader) {
    throw new Error('public/_headers /* block is missing Content-Security-Policy.');
  }
  if (
    !cspHeader.value.includes('https://*.supabase.co') ||
    !cspHeader.value.includes('https://api.quotapay.me') ||
    cspHeader.value.includes('.well-known')
  ) {
    throw new Error(
      'public/_headers /* Content-Security-Policy is corrupted or missing required domains.'
    );
  }
}

function validateAndroidReleaseConfig() {
  const appJsonPath = path.join(ROOT, 'app.json');
  if (!fs.existsSync(appJsonPath)) {
    throw new Error('Missing app.json file.');
  }
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const androidPkg = appJson?.expo?.android?.package;
  const versionCode = appJson?.expo?.android?.versionCode;

  if (androidPkg !== 'me.quotapay.app') throw new Error('Unexpected Play package.');
  if (versionCode !== undefined) throw new Error('Remove the local versionCode. EAS manages it remotely.');
  const version = appJson.expo.version;
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(version) || appJson.expo.runtimeVersion !== version ||
      [pkg.version, lock.version, lock.packages[''].version].some(value => value !== version)) {
    throw new Error('Expo app version, runtime and root package metadata must agree.');
  }

  const easJsonPath = path.join(ROOT, 'eas.json');
  if (!fs.existsSync(easJsonPath)) {
    throw new Error('Missing eas.json file.');
  }
  const easJson = JSON.parse(fs.readFileSync(easJsonPath, 'utf8'));
  if (easJson?.cli?.appVersionSource !== 'remote') {
    throw new Error(
      `eas.json cli.appVersionSource must be "remote" to prevent CI versionCode downgrades (found: ${JSON.stringify(easJson?.cli?.appVersionSource)}).`
    );
  }

  checkLocalRelease(ROOT);
  for (const profile of Object.values(easJson.build ?? {})) {
    if (!profile.developmentClient) checkProductionEnv(profile.env ?? {});
    if (profile.env?.EXPO_PUBLIC_APP_VERSION !== undefined) {
      throw new Error('Use expo.version for displayed metadata in every profile.');
    }
  }
  const apkProfiles = ['production', 'preview-cloud', 'preview-proxmox'];
  for (const profileName of apkProfiles) {
    const profile = easJson?.build?.[profileName];
    if (!profile) continue;
    if (profile.autoIncrement !== true) {
      throw new Error(`eas.json build.${profileName} must set "autoIncrement": true.`);
    }
    if (profile.credentialsSource !== 'remote') {
      throw new Error(`eas.json build.${profileName} must set "credentialsSource": "remote".`);
    }
  }
  if (!easJson?.build?.production) {
    throw new Error('eas.json is missing build.production profile.');
  }
  if (easJson.build.production?.android?.buildType !== 'app-bundle') {
    throw new Error(
      `eas.json build.production.android.buildType must be "app-bundle" for Google Play (found: ${JSON.stringify(easJson.build.production?.android?.buildType)}).`
    );
  }

  const blockedPerms = appJson?.expo?.android?.blockedPermissions;
  if (
    !Array.isArray(blockedPerms) ||
    !blockedPerms.includes('android.permission.READ_MEDIA_IMAGES') ||
    !blockedPerms.includes('android.permission.READ_MEDIA_VIDEO')
  ) {
    throw new Error(
      'app.json expo.android.blockedPermissions must include android.permission.READ_MEDIA_IMAGES and android.permission.READ_MEDIA_VIDEO.'
    );
  }

  for (const requiredHtml of ['public/delete-account.html', 'public/privacy.html']) {
    if (!fs.existsSync(path.join(ROOT, requiredHtml))) {
      throw new Error(`Missing required Play Store compliance page: ${requiredHtml}`);
    }
  }

  const secretScanFiles = ['src/config/env.ts', 'app.json', 'eas.json'];
  const forbiddenSecretPattern = /(service_role|sk_live_|AIza[0-9A-Za-z_-]{10,})/;
  for (const relPath of secretScanFiles) {
    const absPath = path.join(ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const content = fs.readFileSync(absPath, 'utf8');
    const match = content.match(forbiddenSecretPattern);
    if (match) {
      throw new Error(
        `Potential secret key pattern ("${match[0]}") detected in ${relPath}. Never expose secrets in client/EXPO_PUBLIC_ config.`
      );
    }
  }

  const assetlinksPath = path.join(ROOT, 'public', '.well-known', 'assetlinks.json');
  if (!fs.existsSync(assetlinksPath)) {
    throw new Error('Missing public/.well-known/assetlinks.json.');
  }
  let assetlinks;
  try {
    assetlinks = JSON.parse(fs.readFileSync(assetlinksPath, 'utf8'));
  } catch (err) {
    throw new Error(`public/.well-known/assetlinks.json is invalid JSON: ${err.message}`);
  }
  if (!Array.isArray(assetlinks) || assetlinks.length === 0) {
    throw new Error('public/.well-known/assetlinks.json must be a non-empty JSON array.');
  }

  const androidEntry = assetlinks.find(
    (entry) => entry?.target?.namespace === 'android_app'
  );
  if (!androidEntry) {
    throw new Error('public/.well-known/assetlinks.json is missing an android_app target entry.');
  }
  if (androidEntry.target.package_name !== androidPkg) {
    throw new Error(
      `assetlinks.json package_name ("${androidEntry.target.package_name}") does not match app.json expo.android.package ("${androidPkg}").`
    );
  }

  const fingerprints = androidEntry.target.sha256_cert_fingerprints;
  if (!Array.isArray(fingerprints) || fingerprints.length === 0) {
    throw new Error('assetlinks.json sha256_cert_fingerprints must be a non-empty array.');
  }
  const sha256Pattern = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
  for (const fp of fingerprints) {
    if (typeof fp !== 'string' || !sha256Pattern.test(fp)) {
      throw new Error(
        `assetlinks.json contains an invalid or placeholder SHA-256 fingerprint: "${fp}". Expected 64 uppercase hex chars separated by colons.`
      );
    }
  }
}

function validateTranslationParity() {
  const scriptPath = path.join(ROOT, 'scripts', 'syncTranslations.ts');
  if (!fs.existsSync(scriptPath)) {
    throw new Error('Missing scripts/syncTranslations.ts.');
  }
  const cmd = process.platform === 'win32' ? 'npx.cmd tsx scripts/syncTranslations.ts --check' : 'npx tsx scripts/syncTranslations.ts --check';
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
}

function validateAndroidOtaConfig() {
  const appJsonPath = path.join(ROOT, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const updates = appJson?.expo?.updates;
  const runtimeVersion = String(appJson?.expo?.runtimeVersion || '').trim();
  const expectedChannel = String(updates?.requestHeaders?.['expo-channel-name'] || '').trim();

  if (!updates || updates.enabled !== true) {
    throw new Error('app.json expo.updates.enabled must be true for OTA updates.');
  }
  if (!updates.url || !String(updates.url).startsWith('https://u.expo.dev/')) {
    throw new Error(`app.json expo.updates.url is missing or invalid: "${updates?.url}".`);
  }
  if (!runtimeVersion) {
    throw new Error('app.json expo.runtimeVersion must be a non-empty string.');
  }
  if (!expectedChannel) {
    throw new Error(
      'app.json expo.updates.requestHeaders["expo-channel-name"] is missing. Local Gradle builds require this header to receive EAS OTA updates.'
    );
  }

  const gradlePath = path.join(ROOT, 'android', 'app', 'build.gradle');
  if (fs.existsSync(gradlePath)) {
    const gradle = fs.readFileSync(gradlePath, 'utf8');
    const nativeVersion = gradle.match(/\bversionName\s+["']([^"']+)["']/)?.[1];
    const nativeId = gradle.match(/\bapplicationId\s+["']([^"']+)["']/)?.[1];
    if (nativeVersion !== appJson.expo.version || nativeId !== appJson.expo.android.package) {
      throw new Error('Generated Android identity is stale. Verify a fresh prebuild in a disposable checkout.');
    }
  }
  const manifestPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    const manifest = fs.readFileSync(manifestPath, 'utf8');
    if (!/android:name="expo\.modules\.updates\.ENABLED"\s+android:value="true"/.test(manifest)) {
      throw new Error('AndroidManifest.xml must set expo.modules.updates.ENABLED="true".');
    }
    if (!manifest.includes(`android:value="${updates.url}"`)) {
      throw new Error(
        `AndroidManifest.xml expo.modules.updates.EXPO_UPDATE_URL does not match app.json ("${updates.url}").`
      );
    }
    if (!/android:name="expo\.modules\.updates\.EXPO_RUNTIME_VERSION"\s+android:value="@string\/expo_runtime_version"/.test(manifest)) {
      throw new Error('AndroidManifest.xml must use the generated Expo runtime version.');
    }
    const headersMatch = manifest.match(
      /android:name="expo\.modules\.updates\.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY"\s+android:value="([^"]+)"/
    );
    if (!headersMatch) {
      throw new Error(
        'AndroidManifest.xml is missing expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY (expo-channel-name).'
      );
    }
    const decodedHeaders = headersMatch[1].replace(/&quot;/g, '"');
    let parsedHeaders;
    try {
      parsedHeaders = JSON.parse(decodedHeaders);
    } catch {
      throw new Error(
        `AndroidManifest.xml UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY is not valid JSON: ${decodedHeaders}`
      );
    }
    if (parsedHeaders['expo-channel-name'] !== expectedChannel) {
      throw new Error(
        `AndroidManifest.xml expo-channel-name ("${parsedHeaders['expo-channel-name']}") does not match app.json ("${expectedChannel}").`
      );
    }
  }

  const stringsPath = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsPath)) {
    const stringsXml = fs.readFileSync(stringsPath, 'utf8');
    const rtMatch = stringsXml.match(
      /<string\s+name="expo_runtime_version"[^>]*>([^<]+)<\/string>/
    );
    if (!rtMatch || rtMatch[1].trim() !== runtimeVersion) {
      throw new Error(
        `strings.xml expo_runtime_version ("${rtMatch ? rtMatch[1].trim() : 'missing'}") does not match app.json runtimeVersion ("${runtimeVersion}").`
      );
    }
  }
}

function main() {
  validatePublicHeaders();
  validateAndroidReleaseConfig();
  validateAndroidOtaConfig();
  validateTranslationParity();
  const base = getBaseRef();
  if (!base) {
    console.error('Unable to determine git history range.');
    process.exit(1);
  }

  const diffOutput = runGit(`git diff --name-only ${base.ref}..HEAD`);
  const files = diffOutput ? diffOutput.split(/\r?\n/).filter(Boolean) : [];

  const logOutput = runGit(`git log --oneline ${base.ref}..HEAD`);
  const commits = logOutput ? logOutput.split(/\r?\n/).filter(Boolean) : [];

  const appJsonPath = path.join(ROOT, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const currentVersion = appJson?.expo?.version ?? '1.0.0';

  const { decision, reason } = decideBump(files, commits, base.ref);
  const proposedVersion = bumpSemver(currentVersion, decision);

  console.log(`Range: ${base.label}..HEAD (${commits.length} commits, ${files.length} files)`);
  console.log(`Decision: ${decision}`);
  console.log(`Reason: ${reason}`);
  console.log(`Configured app and runtime: ${currentVersion}`);
  console.log(`Advisory next bump from commit history: ${proposedVersion}`);
  console.log('Android versionCode managed remotely by EAS with production auto-increment.');
  console.log('Commits:');
  if (commits.length === 0) {
    console.log('  (none)');
  } else {
    for (const commit of commits) {
      console.log(`  - ${commit}`);
    }
  }

  if (APPLY && decision !== 'SKIP') {
    appJson.expo.version = proposedVersion;
    appJson.expo.runtimeVersion = proposedVersion;
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    pkg.version = lock.version = lock.packages[''].version = proposedVersion;
    for (const [file, contents] of [['app.json', appJson], ['package.json', pkg], ['package-lock.json', lock]]) {
      fs.writeFileSync(path.join(ROOT, file), `${JSON.stringify(contents, null, 2)}\n`, 'utf8');
    }
    console.log('Updated local version metadata. No APK manifest or remote build number was generated.');
  } else if (APPLY && decision === 'SKIP') {
    console.log('\n--apply skipped because decision is SKIP.');
  }
}

main();
