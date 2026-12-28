import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { preflight, promote, verifyArtifact } from './android-release.mjs';
import { checkProductionEnv } from './check-production-env.mjs';
import modifiers from '../plugins/withAndroidModifiers.js';

const root = fs.mkdtempSync(path.resolve('scripts/temporary signing test '));
const android = path.join(root, 'android');
const props = path.join(android, 'key.properties');
const store = path.join(android, 'fixture key.jks');
const env = process.env;
env.EXPO_PUBLIC_AI_PROXY_URL = 'https://api.quotapay.me';
env.EXPO_PUBLIC_DISABLE_AUTH = env.EXPO_PUBLIC_BYPASS_AUTH = env.EXPO_PUBLIC_ENABLE_LOCAL_OCR = 'false';
env.TEST_STORE_PASS = randomBytes(18).toString('hex');
env.TEST_KEY_PASS = randomBytes(18).toString('hex');
const cli = path.resolve('scripts/android-release.mjs');
function tool(name, args) {
  const result = spawnSync(name, args, { cwd: root, windowsHide: true });
  assert.equal(result.status, 0, 'Fixture tool failed: ' + path.basename(name));
  return result.stdout;
}
let count = 0;
function passed(message) { console.log('PASS', ++count, message); }
try {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  const dir = path.join(sdk, 'build-tools');
  const version = fs.readdirSync(dir).filter(v => /^\d+\.\d+\.\d+$/.test(v)).sort((a,b) => b.localeCompare(a,'en',{numeric:true}))[0];
  const tools = path.join(dir, version);
  const apkJar = path.join(tools, 'lib', 'apksigner.jar');
  fs.mkdirSync(path.join(android, 'app'), { recursive: true });
  fs.writeFileSync(path.join(root, 'credentials.json'), '{"android":{"keystore":{"keystorePath":"stale"}}}');
  delete env.QUOTA_UPLOAD_SHA256;
  assert.throws(() => preflight(root), /QUOTA_UPLOAD_SHA256/);
  passed('independent fingerprint required');
  env.QUOTA_UPLOAD_SHA256 = 'a'.repeat(64);
  assert.throws(() => preflight(root), /key.properties/);
  assert.equal(fs.existsSync(props), false);
  passed('missing properties never substituted from stale credentials');
  const config = ['storeFile=../fixture key.jks', 'keyAlias=fixture',
    'storePassword=' + env.TEST_STORE_PASS, 'keyPassword=' + env.TEST_KEY_PASS].join('\n');
  fs.writeFileSync(props, config);
  assert.throws(() => preflight(root), /missing keystore/);
  passed('missing store');
  const auth = ['-keystore', store, '-storepass:env', 'TEST_STORE_PASS'];
  tool('keytool', ['-genkeypair', ...auth, '-keypass:env', 'TEST_KEY_PASS', '-alias', 'fixture',
    '-storetype', 'JKS', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '2', '-dname', 'CN=Synthetic Test']);
  const correct = createHash('sha256').update(tool('keytool', ['-exportcert', ...auth, '-alias', 'fixture'])).digest('hex');
  assert.throws(() => preflight(root), /unexpected upload/);
  passed('wrong selected certificate');
  env.QUOTA_UPLOAD_SHA256 = correct.match(/../g).join(':');
  preflight(root);
  passed('separate passwords, correct identity and paths with spaces');
  for (const [alias, pattern] of [['wrong', /alias/], ['androiddebugkey', /debug/]]) {
    fs.writeFileSync(props, config.replace('keyAlias=fixture', 'keyAlias=' + alias));
    assert.throws(() => preflight(root), pattern);
    passed('reject ' + alias);
  }
  fs.writeFileSync(props, config.replace(env.TEST_KEY_PASS, 'incorrect'));
  const failed = spawnSync(process.execPath, [cli, 'preflight'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(failed.status, 0);
  for (const secret of [env.TEST_STORE_PASS, env.TEST_KEY_PASS, 'incorrect']) {
    assert.ok(!(failed.stdout + failed.stderr).includes(secret));
  }
  passed('bad key password rejected without leaking secrets');
  fs.writeFileSync(props, config);

  // Dummy ZIP payloads only. No Quota Pay assets, Gradle build or real credentials.
  const aab = path.join(root, 'empty fixture.aab');
  const apk = path.join(root, 'empty fixture.apk');
  fs.mkdirSync(path.join(root, 'base/manifest'), { recursive: true });
  fs.writeFileSync(path.join(root, 'base/manifest/AndroidManifest.xml'), '<manifest package="example.synthetic"/>');
  fs.writeFileSync(path.join(root, 'BundleConfig.pb'), 'fixture');
  tool('jar', ['cf', aab, 'BundleConfig.pb', 'base']);
  assert.throws(() => verifyArtifact(aab), /unsigned/);
  tool('jarsigner', [...auth, '-keypass:env', 'TEST_KEY_PASS', aab, 'fixture']);
  tool(path.join(tools, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2'),
    ['link', '--manifest', 'base/manifest/AndroidManifest.xml', '-o', 'unsigned.apk']);
  tool('java', ['-jar', apkJar, 'sign', '--ks', store, '--ks-key-alias', 'fixture',
    '--ks-pass', 'env:TEST_STORE_PASS', '--key-pass', 'env:TEST_KEY_PASS', '--out', apk, 'unsigned.apk']);
  for (const file of [apk, aab]) {
    const target = path.join(root, 'approved', path.basename(file));
    env.QUOTA_UPLOAD_SHA256 = '0'.repeat(64);
    assert.throws(() => promote(file, target), /upload/);
    assert.equal(fs.existsSync(target), false);
    passed(path.extname(file) + ' mismatch prevents promotion');
    env.QUOTA_UPLOAD_SHA256 = correct;
    promote(file, target);
    assert.ok(fs.readFileSync(file).equals(fs.readFileSync(target)));
    assert.ok(!fs.readdirSync(path.dirname(target)).some(n => n.startsWith('.verification-')));
    passed(path.extname(file) + ' verified promotion');
  }
  const destination = path.join(root, 'approved', 'blocked.apk');
  fs.writeFileSync(destination, 'unchanged');
  const rename = spawnSync(process.execPath, [path.resolve('scripts/rename-apk.mjs'), '--in', apk, '--out', destination],
    { cwd: root, env: { ...env, QUOTA_UPLOAD_SHA256: 'a'.repeat(64) } });
  assert.notEqual(rename.status, 0);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'unchanged');
  assert.ok(fs.existsSync(apk));
  passed('rename CLI preserves source and destination on failure');
  fs.writeFileSync(path.join(root, 'unsigned.txt'), 'extra');
  tool('jar', ['uf', aab, 'unsigned.txt']);
  assert.throws(() => verifyArtifact(aab), /unsigned/);
  passed('unsigned extra bundle entry rejected');
  fs.mkdirSync(path.join(root, 'approved', 'directory.apk'));
  const before = fs.readdirSync(path.join(root, 'approved')).sort();
  assert.throws(() => promote(apk, path.join(root, 'approved', 'directory.apk')), /EISDIR|EPERM|EACCES|ENOTEMPTY/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'approved')).sort(), before);
  passed('staged output removed after promotion failure');
  env.ANDROID_HOME = root;
  assert.throws(() => verifyArtifact(apk), /build-tools/);
  assert.ok(fs.readFileSync(props, 'utf8') === config);
  passed('missing verifier fails closed and properties preserved');
  const template = 'signingConfigs { }\nbuildTypes { release { signingConfig signingConfigs.debug } }\n';
  const installed = modifiers.installSigningGuard(template);
  assert.ok(installed.includes('quotaVerify(["preflight"])') && installed.includes('quotaVerify(["verify"'));
  assert.equal(modifiers.installSigningGuard(installed), installed);
  assert.throws(() => modifiers.installSigningGuard('unknown'));
  passed('prebuild installs and retains guard');
  for (const name of ['EXPO_PUBLIC_BYPASS_AUTH','EXPO_PUBLIC_DISABLE_AUTH','EXPO_PUBLIC_ENABLE_LOCAL_OCR']) {
    assert.throws(() => checkProductionEnv({ [name]: 'true' }));
  }
  assert.throws(() => checkProductionEnv({ EXPO_PUBLIC_AI_PROXY_URL: 'http://localhost' }));
  checkProductionEnv({ EXPO_PUBLIC_AI_PROXY_URL: 'https://api.quotapay.me' });
  passed('production configuration gates');
} finally {
  if (path.dirname(root) === path.resolve('scripts') && path.basename(root).startsWith('temporary signing test '))
    fs.rmSync(root, { recursive: true, force: true });
}
assert.equal(fs.existsSync(root), false);
passed('disposable workspace removed');
