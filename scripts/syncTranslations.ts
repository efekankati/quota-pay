import * as fs from 'fs';
import * as path from 'path';
import { TRANSLATIONS, SupportedLanguage } from '../src/i18n/translations';

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const CHECK_MODE = process.argv.includes('--check');

const CANONICAL_LANG: SupportedLanguage = 'en';
const SUPPORTED_LANGS: SupportedLanguage[] = ['en', 'it', 'tr', 'es', 'de', 'fr'];

/**
 * Explicit allowlist of intentional brand names, acronyms, template placeholders,
 * and genuine shared cognates across European languages that match English verbatim.
 */
const ALLOWED_IDENTICAL_TO_EN = new Set<string>([
  'appName',
  'themeAmber',
  'themeEmerald',
  'themeCobalt',
  'themePlum',
  'geminiApiKeyTitle',
  'notifParticipantPaidDesc',
  'notifBillSettledDesc',
  'revolutTagLabel',
  'sepaInstant',
  'passwordLabel',
  'homeNav',
  'quotasNav',
  'systemMode',
  'manual',
  'fabManual',
  'subtotal',
  'totalLabel',
  'qrCodeShort',
  'participantsLabel',
  'notificationsTitle',
  'pdfColTotal',
  'pdfColStatus',
  'pdfSectionParticipants',
  'pdfColParticipant',
]);

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function collectUsedStaticKeys(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const files = walkSourceFiles(SRC_DIR);
  const re = /\bt\(\s*['"]([a-zA-Z0-9_.-]+)['"]/g;

  for (const file of files) {
    // Skip doc comments inside useLanguageStore.ts
    if (file.endsWith(path.join('store', 'useLanguageStore.ts'))) {
      continue;
    }
    const content = fs.readFileSync(file, 'utf-8');
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      const key = match[1];
      if (!used.has(key)) {
        used.set(key, []);
      }
      used.get(key)!.push(path.relative(ROOT, file).replace(/\\/g, '/'));
    }
  }

  return used;
}

function runParityCheck(): { errors: string[]; summary: string } {
  const errors: string[] = [];
  const enDict = TRANSLATIONS[CANONICAL_LANG] as Record<string, string>;
  const enKeys = Object.keys(enDict);
  const enKeySet = new Set(enKeys);

  // 1. Ensure every supported locale matches canonical `en` schema with no missing, empty, or extra keys
  for (const lang of SUPPORTED_LANGS) {
    const dict = (TRANSLATIONS[lang] || {}) as Record<string, string>;
    const missingOrEmpty = enKeys.filter(
      (k) => typeof dict[k] !== 'string' || dict[k].trim().length === 0
    );
    const extraKeys = Object.keys(dict).filter((k) => !enKeySet.has(k));

    if (missingOrEmpty.length > 0) {
      errors.push(
        `[${lang}] Missing/empty keys (${missingOrEmpty.length}): ${missingOrEmpty.slice(0, 15).join(', ')}${missingOrEmpty.length > 15 ? ' ...' : ''}`
      );
    }
    if (extraKeys.length > 0) {
      errors.push(
        `[${lang}] Orphan extra keys not in en (${extraKeys.length}): ${extraKeys.slice(0, 15).join(', ')}${extraKeys.length > 15 ? ' ...' : ''}`
      );
    }

    // 2. Flag verbatim English duplicates & mismatched placeholders in non-English locales
    const doubleBraceKeys = enKeys.filter(
      (k) => typeof dict[k] === 'string' && /\{\{[^}]+\}\}/.test(dict[k])
    );
    if (doubleBraceKeys.length > 0) {
      errors.push(
        `[${lang}] Double-brace placeholders {{...}} found (use single-brace {...}): ${doubleBraceKeys.join(', ')}`
      );
    }

    if (lang !== CANONICAL_LANG) {
      const identical = enKeys.filter(
        (k) =>
          !ALLOWED_IDENTICAL_TO_EN.has(k) &&
          typeof dict[k] === 'string' &&
          dict[k].trim().length > 0 &&
          dict[k] === enDict[k]
      );
      if (identical.length > 0) {
        errors.push(
          `[${lang}] Verbatim English duplicates outside allowlist (${identical.length}): ${identical.slice(0, 15).join(', ')}${identical.length > 15 ? ' ...' : ''}`
        );
      }

      const extractPlaceholders = (s: string) =>
        Array.from(s.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1]).sort().join(',');

      const placeholderMismatches = enKeys.filter((k) => {
        if (typeof dict[k] !== 'string' || typeof enDict[k] !== 'string') return false;
        return extractPlaceholders(dict[k]) !== extractPlaceholders(enDict[k]);
      });
      if (placeholderMismatches.length > 0) {
        errors.push(
          `[${lang}] Placeholder mismatch vs en (${placeholderMismatches.length}): ${placeholderMismatches.slice(0, 15).join(', ')}`
        );
      }
    }
  }

  // 3. Ensure every static t('...') key referenced in src/ exists in canonical `en`
  const usedKeys = collectUsedStaticKeys();
  const missingReferenced: string[] = [];
  for (const [key, files] of usedKeys.entries()) {
    if (!enKeySet.has(key)) {
      missingReferenced.push(`${key} (${files[0]})`);
    }
  }
  if (missingReferenced.length > 0) {
    errors.push(
      `[src] Static t() keys missing from translations.en (${missingReferenced.length}): ${missingReferenced.slice(0, 20).join(', ')}${missingReferenced.length > 20 ? ' ...' : ''}`
    );
  }

  const summary = `Checked ${SUPPORTED_LANGS.length} locales (${enKeys.length} canonical en keys) and ${usedKeys.size} static t() keys in src/.`;
  return { errors, summary };
}

function main() {
  const { errors, summary } = runParityCheck();
  console.log(`i18n parity check: ${summary}`);

  if (errors.length > 0) {
    console.error('\nTranslation parity errors found:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    if (CHECK_MODE) {
      process.exit(1);
    }
    process.exit(1);
  }

  console.log('All supported locales (en, it, tr, es, de, fr) are at 100% parity with zero missing keys.');
}

main();
