import type { SupportedLanguage } from '../i18n/translations';

/**
 * Canonical BCP-47 locale mapping for every supported Quota Pay language.
 * Used for all locale-sensitive string casing so that the app's selected
 * language (not the device OS locale) governs uppercase/lowercase rules.
 *
 * Example: On an Android phone set to Turkish OS locale, calling
 * `textTransform: 'uppercase'` or `.toLocaleUpperCase()` turns English "i"
 * into Turkish "İ". Passing `'en-US'` produces standard English "I".
 */
export const LOCALE_BCP47_MAP: Record<SupportedLanguage, string> = {
  en: 'en-US',
  it: 'it-IT',
  tr: 'tr-TR',
  es: 'es-ES',
  de: 'de-DE',
  fr: 'fr-FR',
};

/**
 * Resolves a SupportedLanguage code to its canonical BCP-47 locale tag.
 * Defaults to `'en-US'` when omitted or unrecognized.
 */
export function getBcp47Locale(lang?: SupportedLanguage | string | null): string {
  if (!lang) return LOCALE_BCP47_MAP.en;
  const normalized = String(lang).split(/[-_]/)[0]?.toLowerCase() as SupportedLanguage;
  return LOCALE_BCP47_MAP[normalized] || LOCALE_BCP47_MAP.en;
}

/**
 * Uppercases user-facing text using the active app language's BCP-47 locale.
 * Never leaks OS-locale characters (e.g., Turkish `İ` in English UI).
 */
export function toLocaleUpper(
  text: string | null | undefined,
  lang?: SupportedLanguage | string | null
): string {
  if (!text) return '';
  return String(text).toLocaleUpperCase(getBcp47Locale(lang));
}

/**
 * Lowercases user-facing text using the active app language's BCP-47 locale.
 */
export function toLocaleLower(
  text: string | null | undefined,
  lang?: SupportedLanguage | string | null
): string {
  if (!text) return '';
  return String(text).toLocaleLowerCase(getBcp47Locale(lang));
}

/**
 * Extracts 1-2 character avatar/monogram initials uppercased under the active
 * app language's BCP-47 locale.
 */
export function toLocaleInitials(
  name: string | null | undefined,
  lang?: SupportedLanguage | string | null,
  fallback = 'QU'
): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  let raw: string;
  if (parts.length >= 2) {
    raw = `${parts[0].charAt(0)}${parts[1].charAt(0)}`;
  } else if (parts[0].length >= 2) {
    raw = parts[0].slice(0, 2);
  } else {
    raw = parts[0];
  }
  return toLocaleUpper(raw, lang);
}
