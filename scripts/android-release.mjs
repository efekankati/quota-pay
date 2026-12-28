import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkLocalRelease } from './check-production-env.mjs';

const javaSource = fileURLToPath(new URL('./VerifyUpload.java', import.meta.url));

function expected() {
  const sha = process.env.QUOTA_UPLOAD_SHA256 ?? '';
  if (!/^([a-f0-9]{64}|([a-f0-9]{2}:){31}[a-f0-9]{2})$/i.test(sha))
    throw new Error('Set QUOTA_UPLOAD_SHA256 to the Play upload certificate SHA-256.');
  return sha.replaceAll(':', '').toLowerCase();
}

function java(args) {
  const exe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw new Error('JDK 17 or newer required for signing verification.');
  if (result.status !== 0) {
    // Surface only our fixed diagnostics. Never echo arbitrary tool output.
    const reason = result.stderr?.split(/\r?\n/).find(s => s.startsWith('Upload verification failed: '));
    throw new Error(args[0] === javaSource && reason ? reason : 'Android signature verification failed. Check tools and signature.');
  }
  return result.stdout;
}

export function preflight(root) {
  checkLocalRelease(root);
  expected();
  java([javaSource, 'preflight', path.join(root, 'android')]);
}

function apkTool() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (sdk) {
    const dir = path.join(sdk, 'build-tools');
    const versions = fs.existsSync(dir) ? fs.readdirSync(dir).filter(v => /^\d+\.\d+\.\d+$/.test(v)) : [];
    for (const version of versions.sort((a,b) => b.localeCompare(a, 'en', { numeric: true }))) {
      const file = path.join(dir, version, 'lib', 'apksigner.jar');
      if (fs.existsSync(file)) return file;
    }
  }
  throw new Error('Install Android build-tools with apksigner and set ANDROID_HOME.');
}

export function verifyArtifact(file) {
  const sha = expected();
  if (!fs.statSync(file).isFile()) throw new Error('Missing artifact.');
  if (file.endsWith('.aab')) {
    java([javaSource, 'bundle', file]);
  } else if (file.endsWith('.apk')) {
    const output = java(['-jar', apkTool(), 'verify', '--verbose', '--print-certs', file]);
    const digests = [...output.matchAll(/^(?:Signer #\d+|V\d+(?:\.\d+)? Signer:) certificate SHA-256 digest: ([a-f0-9]{64})\r?$/gmi)];
    if (!/^Number of signers: 1\r?$/m.test(output) || digests.length !== 1 || digests[0][1].toLowerCase() !== sha ||
        /(?:^|[,\s])CN\s*=\s*Android Debug(?:,|\s*$)/im.test(output))
      throw new Error('APK requires exactly one matching non-debug upload signer.');
  } else {
    throw new Error('Expected an APK or AAB.');
  }
}

export function promote(source, destination, copy = true) {
  source = path.resolve(source);
  destination = path.resolve(destination);
  if (path.extname(source) !== path.extname(destination)) throw new Error('Artifact formats must match.');
  verifyArtifact(source);
  if (source === destination) return;
  const dir = path.dirname(destination);
  fs.mkdirSync(dir, { recursive: true });
  const stage = fs.mkdtempSync(path.join(dir, '.verification-'));
  const temp = path.join(stage, 'candidate' + path.extname(source));
  try {
    fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
    verifyArtifact(temp);
    fs.renameSync(temp, destination);
    if (!copy) fs.unlinkSync(source);
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmdirSync(stage);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, input, out] = process.argv;
  if (mode === 'preflight') preflight(process.cwd());
  else if (mode === 'verify') verifyArtifact(path.resolve(input));
  else if (mode === 'promote' && input && out) promote(input, out);
  else throw new Error('Use preflight, verify <file>, or promote <file> <destination>.');
}
