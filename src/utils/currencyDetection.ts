/**
 * Currency normalization and receipt text heuristic detection utilities.
 * Always resolves to uppercase 3-letter ISO 4217 currency codes.
 */

export interface SupportedCurrency {
  code: string;
  symbol: string;
  label: string;
}

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'TRY', symbol: '₺', label: 'TRY (₺)' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'CHF', symbol: 'CHF', label: 'CHF (CHF)' },
  { code: 'PLN', symbol: 'zł', label: 'PLN (zł)' },
  { code: 'CAD', symbol: 'CA$', label: 'CAD (CA$)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)' },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)' },
];

const DIRECT_CODE_OR_ALIAS_MAP: Record<string, string> = {
  EUR: 'EUR',
  EURO: 'EUR',
  '€': 'EUR',
  TRY: 'TRY',
  TL: 'TRY',
  YTL: 'TRY',
  '₺': 'TRY',
  'TURKISH LIRA': 'TRY',
  'TÜRK LİRASI': 'TRY',
  'TURK LIRASI': 'TRY',
  USD: 'USD',
  'US$': 'USD',
  USDOLLAR: 'USD',
  '$': 'USD',
  GBP: 'GBP',
  '£': 'GBP',
  POUND: 'GBP',
  STERLING: 'GBP',
  CHF: 'CHF',
  'FR.': 'CHF',
  SFR: 'CHF',
  'SWISS FRANC': 'CHF',
  PLN: 'PLN',
  'ZŁ': 'PLN',
  ZL: 'PLN',
  ZLOTY: 'PLN',
  'ZŁOTY': 'PLN',
  CAD: 'CAD',
  'CA$': 'CAD',
  'C$': 'CAD',
  AUD: 'AUD',
  'A$': 'AUD',
  'AU$': 'AUD',
  JPY: 'JPY',
  '¥': 'JPY',
  YEN: 'JPY',
  SEK: 'SEK',
  NOK: 'NOK',
  DKK: 'DKK',
};

const SWISS_HINT_REGEX =
  /\b(?:SCHWEIZ|SUISSE|SVIZZERA|SWITZERLAND|ZÜRICH|ZURICH|GENEVA|GENÈVE|BASEL|BERN|LAUSANNE|LUGANO|LUZERN|CH-\d{4}|CHF|MWST\.?\s*(?:8[.,]1|2[.,]6|3[.,]8|7[.,]7)%)\b/i;

/**
 * Normalizes a raw currency string, symbol, or alias into a 3-letter ISO 4217 code.
 * Returns null if the value cannot be recognized.
 */
export function normalizeCurrencyCode(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  if (DIRECT_CODE_OR_ALIAS_MAP[upper]) {
    return DIRECT_CODE_OR_ALIAS_MAP[upper];
  }

  // Strip punctuation/whitespace and re-check common patterns
  const compact = upper.replace(/[\s()[\]]+/g, '');
  if (DIRECT_CODE_OR_ALIAS_MAP[compact]) {
    return DIRECT_CODE_OR_ALIAS_MAP[compact];
  }

  // Extract 3-letter ISO code if embedded in a label like "TRY (₺)" or "EUR €"
  const isoMatch = upper.match(/\b(EUR|TRY|USD|GBP|CHF|PLN|CAD|AUD|JPY|SEK|NOK|DKK)\b/);
  if (isoMatch) {
    return isoMatch[1];
  }

  if (trimmed.includes('₺') || /\bY?TL\b/i.test(trimmed)) return 'TRY';
  if (trimmed.includes('€')) return 'EUR';
  if (trimmed.includes('£')) return 'GBP';
  if (/CA\$|C\$/i.test(trimmed)) return 'CAD';
  if (/A\$|AU\$/i.test(trimmed)) return 'AUD';
  if (trimmed.includes('$')) return 'USD';
  if (trimmed.includes('¥')) return 'JPY';
  if (/ZŁ/i.test(trimmed)) return 'PLN';

  // Accept any valid 3-letter uppercase ASCII ISO-like code as a fallback
  if (/^[A-Z]{3}$/.test(upper)) {
    return upper;
  }

  return null;
}

/**
 * Detects the most likely ISO 4217 currency code from receipt OCR text,
 * merchant address, tax/VAT labels, and language cues.
 *
 * Priority:
 * 1. Explicit currency symbols / ISO codes
 * 2. Regional tax/VAT & fiscal cues (KDV -> TRY, P.IVA/IVA -> EUR, MwSt/TVA -> CHF or EUR, NIP/PTU -> PLN)
 * 3. Default fallback ('EUR')
 */
export function detectCurrencyFromText(text: string): string {
  if (!text || typeof text !== 'string') return 'EUR';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'EUR';

  // 1. Explicit currency symbols & unambiguous codes
  if (
    /₺/.test(normalized) ||
    /\bTRY\b/i.test(normalized) ||
    /(?:^|[\s\d.,:\-*])Y?TL(?:[\s.,;:)/*]|$)/i.test(normalized)
  ) {
    return 'TRY';
  }
  if (/€/.test(normalized) || /\b(?:EUR|EURO)\b/i.test(normalized)) {
    return 'EUR';
  }
  if (/£/.test(normalized) || /\bGBP\b/i.test(normalized)) {
    return 'GBP';
  }
  if (/\b(?:CHF|SFR)\b/i.test(normalized)) {
    return 'CHF';
  }
  if (/zł/i.test(normalized) || /\bPLN\b/i.test(normalized)) {
    return 'PLN';
  }
  if (/\bCAD\b/i.test(normalized) || /(?:CA|C)\$\s*\d/i.test(normalized)) {
    return 'CAD';
  }
  if (/\bAUD\b/i.test(normalized) || /(?:AU|A)\$\s*\d/i.test(normalized)) {
    return 'AUD';
  }
  if (/¥/.test(normalized) || /\bJPY\b/i.test(normalized)) {
    return 'JPY';
  }
  if (/\bUSD\b/i.test(normalized) || /US\$\s*\d/i.test(normalized) || /\$\s*\d/.test(normalized)) {
    return 'USD';
  }

  // 2. Tax/VAT & fiscal cues (checked when explicit symbol/code wasn't printed)
  if (/\b(?:KDV|TOPKDV|FİŞ|FIS\s*NO|VERGİ\s*DAİRESİ|MERSİS|VKN|TOPLAM|ARA\s*TOPLAM|GENEL\s*TOPLAM|ADİSYON|KUVER)\b/i.test(normalized)) {
    return 'TRY';
  }
  if (/\b(?:NIP|PTU|PARAGON\s*FISKALNY|DO\s*ZAPŁATY|RAZEM|PLN)\b/i.test(normalized)) {
    return 'PLN';
  }
  if (/\bMWST\b/i.test(normalized)) {
    return SWISS_HINT_REGEX.test(normalized) ? 'CHF' : 'EUR';
  }
  if (/\bTVA\b/i.test(normalized)) {
    return SWISS_HINT_REGEX.test(normalized) ? 'CHF' : 'EUR';
  }
  if (
    /\b(?:P\.?\s*IVA|PARTITA\s+IVA|IVA|SCONTRINO|DOCUMENTO\s+COMMERCIALE|COPERTO|COPERTI|RICEVUTA\s+FISCALE)\b/i.test(
      normalized
    )
  ) {
    return 'EUR';
  }
  if (SWISS_HINT_REGEX.test(normalized)) {
    return 'CHF';
  }
  if (/\b(?:UNITED\s+KINGDOM|LONDON|MANCHESTER|BIRMINGHAM|VAT\s+REG|SCOTLAND|WALES)\b/i.test(normalized)) {
    return 'GBP';
  }
  if (/\b(?:SALES\s+TAX|TIP\s+SUGGESTION|GRATUITY|USD|NEW\s+YORK|CALIFORNIA|TEXAS|FLORIDA|USA)\b/i.test(normalized)) {
    return 'USD';
  }
  if (/\b(?:GST\/HST|ONTARIO|TORONTO|VANCOUVER|MONTREAL|QUEBEC|CANADA)\b/i.test(normalized)) {
    return 'CAD';
  }
  if (/\b(?:SYDNEY|MELBOURNE|BRISBANE|AUSTRALIA|ABN\s+\d{2})\b/i.test(normalized)) {
    return 'AUD';
  }
  if (/\b(?:İSTANBUL|ISTANBUL|ANKARA|İZMİR|IZMIR|ANTALYA|BURSA|TÜRKİYE|TURKIYE|TURKEY)\b/i.test(normalized)) {
    return 'TRY';
  }

  return 'EUR';
}
