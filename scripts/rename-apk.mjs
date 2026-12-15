#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const args = process.argv.slice(2);

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return null;
}

const isDryRun = args.includes('--dry-run');
const shouldCopy = args.includes('--copy');
const explicitIn = getArgValue('--in');
const explicitOut = getArgValue('--out');

const DEFAULT_OUTPUT = path.resolve(ROOT, explicitOut || 'quota-pay.apk');

function findCandidateApk() {
  if (explicitIn) {
    const resolved = path.resolve(ROOT, explicitIn);
    return fs.existsSync(resolved) ? resolved : null;
  }

  const searchDirs = [
    ROOT,
    path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release'),
    path.join(ROOT, 'build'),
  ];

  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const easApk = entries.find(
      (e) => e.isFile() && /^application-[a-z0-9-]+\.apk$/i.test(e.name)
    );
    if (easApk) return path.join(dir, easApk.name);

    const releaseApk = entries.find(
      (e) =>
        e.isFile() &&
        /^(quota-pay-release|app-release)\.apk$/i.test(e.name)
    );
    if (releaseApk) return path.join(dir, releaseApk.name);
  }

  return null;
}

function main() {
  const sourcePath = findCandidateApk();
  if (!sourcePath) {
    if (isDryRun) {
      console.log(
        `[apk:rename] Dry run OK: no APK artifact currently present; target output is ${path.relative(ROOT, DEFAULT_OUTPUT)}.`
      );
      process.exit(0);
    }
    console.error(
      '[apk:rename] No application-*.apk, quota-pay-release.apk, or app-release.apk found. Pass --in <path>.'
    );
    process.exit(1);
  }

  if (path.resolve(sourcePath) === DEFAULT_OUTPUT) {
    console.log(`[apk:rename] Artifact already named ${path.relative(ROOT, DEFAULT_OUTPUT)}.`);
    process.exit(0);
  }

  if (isDryRun) {
    console.log(
      `[apk:rename] Would ${shouldCopy ? 'copy' : 'rename'} ${path.relative(ROOT, sourcePath)} -> ${path.relative(ROOT, DEFAULT_OUTPUT)}`
    );
    process.exit(0);
  }

  fs.mkdirSync(path.dirname(DEFAULT_OUTPUT), { recursive: true });
  if (shouldCopy) {
    fs.copyFileSync(sourcePath, DEFAULT_OUTPUT);
    console.log(
      `[apk:rename] Copied ${path.relative(ROOT, sourcePath)} -> ${path.relative(ROOT, DEFAULT_OUTPUT)}`
    );
  } else {
    fs.renameSync(sourcePath, DEFAULT_OUTPUT);
    console.log(
      `[apk:rename] Renamed ${path.relative(ROOT, sourcePath)} -> ${path.relative(ROOT, DEFAULT_OUTPUT)}`
    );
  }
}

main();
