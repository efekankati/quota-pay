import { BillDiscount, BillSession, LineItemMeasurement, ReceiptCategory } from '../types/bill';
import {
  formatRawDecimal,
  fromScaledMinorUnits,
  getCurrencyDecimals,
  roundToCurrency,
  toScaledMinorUnits,
} from './formatCurrency';

export const VALID_RECEIPT_CATEGORIES: readonly ReceiptCategory[] = [
  'restaurant',
  'grocery',
  'fuel_travel',
  'activity',
  'retail',
  'other',
] as const;

/**
 * Validates and normalizes an optional raw string into a strongly typed ReceiptCategory.
 */
export function normalizeReceiptCategory(raw: unknown): ReceiptCategory | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!cleaned) return undefined;

  if ((VALID_RECEIPT_CATEGORIES as readonly string[]).includes(cleaned)) {
    return cleaned as ReceiptCategory;
  }
  if (cleaned === 'supermarket' || cleaned === 'supermercato' || cleaned === 'market') {
    return 'grocery';
  }
  if (
    cleaned === 'fuel' ||
    cleaned === 'gas' ||
    cleaned === 'travel' ||
    cleaned === 'transport' ||
    cleaned === 'fuel_and_travel'
  ) {
    return 'fuel_travel';
  }
  if (cleaned === 'dining' || cleaned === 'bar' || cleaned === 'cafe') {
    return 'restaurant';
  }
  if (
    cleaned === 'entertainment' ||
    cleaned === 'hotel' ||
    cleaned === 'tickets' ||
    cleaned === 'tour'
  ) {
    return 'activity';
  }
  if (cleaned === 'shopping' || cleaned === 'store') {
    return 'retail';
  }
  return undefined;
}

const GROCERY_MERCHANT_RE =
  /\b(?:SUPERMERCATO|SUPERMERCATI|IPERMERCATO|IPERMERCATI|MINIMARKET|SUPERMARKET|HYPERMARKET|GROCERY|GROCERIES|ESSELUNGA|CARREFOUR|LIDL|CONAD|COOP|IPERCOOP|UNICOOP|EUROSPIN|PENNY\s*MARKET|ALDI|TIGROS|BENNET|DESPAR|EUROSPAR|INTERSPAR|SPAR|FAMILA|CRAI|SIGMA|PAM\s+PANORAMA|PAM\s+LOCAL|PUNTO\s+SMA|AUCHAN|TODIS|NATURASI|NATURAS[IÌ]|MD\s+S\.?P\.?A|MIGROS|MACROCENTER|B[Iİ]M|A101|ŞOK\s+MARKET|SOK\s+MARKET|FILE\s+MARKET|REWE|EDEKA|KAUFLAND|NETTO|MERCADONA|MONOPRIX|FRANPRIX|INTERMARCH[EÉ]|LECLERC|TESCO|SAINSBURY|WAITROSE|ASDA|WHOLE\s+FOODS|TRADER\s+JOE|WALMART|COSTCO|ALIMENTARI|ORTOFRUTTA|MACELLERIA|PANETTERIA|PANIFICIO|SALUMERIA|MARKET)\b/i;

const FUEL_TRAVEL_MERCHANT_RE =
  /\b(?:ENI|AGIP|Q8|KUWAIT\s+PETROLEUM|TAMOIL|ESSO|SHELL|TOTALENERGIES|ARAL|OMV|PETROL\s*OF[Iİ]S[Iİ]|OPET|AYTEM[Iİ]Z|ALPET|LUKOIL|TURKUAZ|TP\s+PETROL|MO[Iİ]L|KADO[Iİ]L|REPSOL|CEPSA|AVIA|STAZIONE\s+DI\s+SERVIZIO|AREA\s+DI\s+SERVIZIO|DISTRIBUTORE|CARBURANTE|CARBURANTI|AKARYAKIT|BENZINA|BENZ[Iİ]N|GASOLIO|GAZOLE|GASOLEO|MOTOR[Iİ]N|D[Iİ]ZEL|FUEL|GAS\s+STATION|PETROL\s+STATION|AUTOSTRADE|TELEPASS|PEDAGGIO|TRENITALIA|ITALO\s+TRENO|FLIXBUS|RYANAIR|EASYJET|ITA\s+AIRWAYS|LUFTHANSA|AUTORIMESSA|PARCHEGGIO|PARKING)\b/i;

const FUEL_SHORT_BRAND_MERCHANT_RE = /\b(?:IP|BP)\b/;

const ACTIVITY_MERCHANT_RE =
  /\b(?:MUSEO|MUSEI|MUSEUM|GALLERIA|PINACOTECA|CINEMA|MULTISALA|TEATRO|THEATER|THEATRE|CONCERTO|CONCERT|STADIO|STADIUM|ARENA|BIGLIETTERIA|TICKET|TICKETS|BIGLIETTO|BIGLIETTI|TOUR|TOURS|EXCURSION|ESCURSIONE|ESCURSIONI|ACQUARIO|AQUARIUM|ZOO|PARCO\s+AVVENTURA|THEME\s+PARK|GARDALAND|MIRABILANDIA|TERME|SPA\s+RESORT|SKIPASS|BOWLING|ESCAPE\s+ROOM|HOTEL|ALBERGO|HOSTEL|OSTELLO|RESORT|CAMPING|VILLAGGIO\s+TURISTICO|AIRBNB|BOOKING)\b/i;

const RETAIL_MERCHANT_RE =
  /\b(?:ZARA|H&M|UNIQLO|BERSHKA|PULL\s*&\s*BEAR|MANGO|DECATHLON|IKEA|MEDIAWORLD|MEDIAMARKT|EURONICS|UNIEURO|TRONY|LEROY\s+MERLIN|BRICO|BRICOCENTER|OBI|SEPHORA|DOUGLAS|KIKO|FARMACIA|PARAFARMACIA|PHARMACY|APOTHEKE|FELTRINELLI|MONDADORI|LIBRERIA|BOOKSHOP|APPLE\s+STORE|ABBIGLIAMENTO|CALZATURE|PROFUMERIA|FERRAMENTA|CARTOLERIA|OTTICA|OUTLET|RETAIL)\b/i;

const RESTAURANT_MERCHANT_RE =
  /\b(?:RISTORANTE|TRATTORIA|OSTERIA|PIZZERIA|LOCANDA|ENOTECA|TAVERNA|BRACERIA|GRIGLIERIA|SPAGHETTERIA|PIADINERIA|PANINOTECA|FOCACCERIA|ROSTICCERIA|GELATERIA|PASTICCERIA|BAR|CAFF[EÈ]|CAF[EÉ]|CAFFETTERIA|BISTRO|BISTROT|BRASSERIE|PUB|BIRRERIA|STEAKHOUSE|SUSHI|RAMEN|IZAKAYA|KEBAP|KEBAB|KEBAPCI|MEYHANE|LOKANTA|LOKANTASI|RESTAURANT|RESTAURANTE|DINER|GASTHAUS|GASTHOF|WIRTSHAUS|BRAUHAUS|PIEROGARNIA|TAPAS|AGRITURISMO|CANTINA)\b/i;

const GROCERY_ITEM_SIGNAL_RE =
  /\b(?:DETERSIVO|DETERGENTE|AMMORBIDENTE|CARTA\s+CASA|CARTA\s+IGIENICA|ROTOLI|SACCHETTO\s+BIO|SHOPPER|CARTA\s+FIDELITY|PUNTI\s+FIDELITY|FIDATY|ORTOFRUTTA|SURGELATI|UOVA\s+BIO|UOVA\s+BIOLOGICHE|PASTA\s+DI\s+SEMOLA|PASSATA\s+DI\s+POMODORO|OLIO\s+EXTRA\s+VERGINE|LATTE\s+FRESCO|LATTE\s+INTERO|PARZIALMENTE\s+SCREMATO)\b/i;

const GROCERY_PACK_WEIGHT_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:G|GR|KG|ML|CL|PZ|ROTOLI)\b|\b\d+\s*[xX]\s*\d+\s*(?:G|GR|ML|L)\b/i;

const FUEL_ITEM_SIGNAL_RE =
  /\b(?:BENZINA|BENZ[Iİ]N|GASOLIO|GAZOLE|GASOLEO|DIESEL|D[Iİ]ZEL|EURO\s*D[Iİ]ESEL|MOTOR[Iİ]N|KUR[ŞS]UNSUZ|SENZA\s+PIOMBO|SUPER\s+95|SUPER\s+98|SP\s*95|SP\s*98|UNLEADED|CARBURANTE|AKARYAKIT|LPG|GPL|OTOGAZ|ADBLUE|METANO|LITRI\s+EROGATI|POMPA\s+\d|UTTS|PEDAGGIO)\b/i;

const ACTIVITY_ITEM_SIGNAL_RE =
  /\b(?:BIGLIETTO|BIGLIETTI|TICKET|TICKETS|INGRESSO|ADMISSION|ENTRANCE\s+FEE|AUDIOGUIDA|GUIDED\s+TOUR|ESCURSIONE|SKIPASS|NOLEGGIO\s+SCI|TASSA\s+DI\s+SOGGIORNO|CITY\s+TAX|CAMERA\s+DOPPIA|PERNOTTAMENTO)\b/i;

const RESTAURANT_RECEIPT_SIGNAL_RE =
  /\b(?:COPERTO|COPERTI|PANE\s+E\s+COPERTO|COPERTO\s+E\s+SERVIZIO|TAVOLO|CAMERIERE|KUVER|KÜVER|SERVIS\s+BEDEL[Iİ]|COVER\s+CHARGE|COUVERT\s+ET\s+PAIN|GEDECK|NOTE\s+DE\s+RESTAURANT|AD[Iİ]SYON)\b/i;

const RESTAURANT_DISH_SIGNAL_RE =
  /\b(?:CARBONARA|AMATRICIANA|CACIO\s+E\s+PEPE|MARGHERITA|DIAVOLA|TIRAMIS[UÙ]|RISOTTO|COTTOLETTA|OSSO\s*BUCO|SALTIMBOCCA|SCHNITZEL|SCHWEINEHAXE|CONFIT\s+DE\s+CANARD|STEAK\s+FRITES|ESPRESSO|CAPPUCCINO|SPRITZ|PROSECCO|CALICE|ANTIPASTO|CONTORNO|DOLCE|PRIMO|SECONDO|ADANA\s+KEBAP|ISKENDER|LAHMACUN|MEZE)\b/i;

export interface DetectReceiptCategoryInput {
  merchantName?: string | null;
  itemNames?: string[];
  rawLines?: string[];
  hintCategory?: unknown;
}

/**
 * Classifies a receipt into one of 6 universal categories using merchant name,
 * receipt header/footer lines, line-item cues, and an optional AI hint.
 */
export function detectReceiptCategory(input: DetectReceiptCategoryInput): ReceiptCategory {
  const merchant = (input.merchantName || '').trim();
  const merchantUpper = merchant.toUpperCase();
  const itemNames = (input.itemNames || []).filter(Boolean);
  const rawLines = (input.rawLines || []).filter(Boolean);
  const combinedItems = itemNames.join('\n');
  const combinedBody = [...rawLines, ...itemNames].join('\n');
  const normalizedHint = normalizeReceiptCategory(input.hintCategory);

  // 1. Strong explicit merchant-level classification (highest authority)
  if (merchant) {
    if (GROCERY_MERCHANT_RE.test(merchant)) {
      return 'grocery';
    }
    if (
      FUEL_TRAVEL_MERCHANT_RE.test(merchant) ||
      (FUEL_SHORT_BRAND_MERCHANT_RE.test(merchantUpper) && !RESTAURANT_MERCHANT_RE.test(merchant))
    ) {
      return 'fuel_travel';
    }
    if (ACTIVITY_MERCHANT_RE.test(merchant) && !RESTAURANT_MERCHANT_RE.test(merchant)) {
      return 'activity';
    }
    if (RETAIL_MERCHANT_RE.test(merchant) && !RESTAURANT_MERCHANT_RE.test(merchant)) {
      return 'retail';
    }
    if (RESTAURANT_MERCHANT_RE.test(merchant)) {
      return 'restaurant';
    }
  }

  // 2. Score body & line-item signals across categories
  const scores: Record<ReceiptCategory, number> = {
    restaurant: 0,
    grocery: 0,
    fuel_travel: 0,
    activity: 0,
    retail: 0,
    other: 0,
  };

  const headerBlock = rawLines.slice(0, 4).join('\n');
  if (headerBlock) {
    if (GROCERY_MERCHANT_RE.test(headerBlock)) scores.grocery += 5;
    if (FUEL_TRAVEL_MERCHANT_RE.test(headerBlock)) scores.fuel_travel += 5;
    if (ACTIVITY_MERCHANT_RE.test(headerBlock)) scores.activity += 4;
    if (RETAIL_MERCHANT_RE.test(headerBlock)) scores.retail += 4;
    if (RESTAURANT_MERCHANT_RE.test(headerBlock)) scores.restaurant += 5;
  }

  if (FUEL_ITEM_SIGNAL_RE.test(combinedBody)) {
    scores.fuel_travel += 5;
  }
  if (ACTIVITY_ITEM_SIGNAL_RE.test(combinedBody)) {
    scores.activity += 4;
  }
  if (GROCERY_ITEM_SIGNAL_RE.test(combinedBody)) {
    scores.grocery += 4;
  }

  let packWeightMatches = 0;
  for (const name of itemNames) {
    if (GROCERY_PACK_WEIGHT_RE.test(name)) {
      packWeightMatches += 1;
    }
  }
  if (packWeightMatches >= 3) {
    scores.grocery += 4;
  } else if (packWeightMatches >= 2) {
    scores.grocery += 2;
  }

  if (RESTAURANT_RECEIPT_SIGNAL_RE.test(combinedBody)) {
    scores.restaurant += 5;
  }
  if (RESTAURANT_DISH_SIGNAL_RE.test(combinedItems)) {
    scores.restaurant += 3;
  }
  if (RETAIL_MERCHANT_RE.test(combinedBody)) {
    scores.retail += 2;
  }

  let bestCategory: ReceiptCategory = 'other';
  let bestScore = 0;
  for (const cat of ['grocery', 'fuel_travel', 'activity', 'retail', 'restaurant'] as const) {
    if (scores[cat] > bestScore) {
      bestScore = scores[cat];
      bestCategory = cat;
    }
  }

  if (bestScore >= 3) {
    return bestCategory;
  }

  if (normalizedHint) {
    return normalizedHint;
  }

  if (bestScore > 0) {
    return bestCategory;
  }

  return 'other';
}

/**
 * Resolves the effective category of an existing BillSession, safely handling
 * legacy synced/persisted bills that predate `receiptCategory`.
 */
export function resolveBillReceiptCategory(
  bill:
    | Pick<BillSession, 'receiptCategory' | 'restaurantName' | 'title' | 'items' | 'taxSummary'>
    | null
    | undefined
): ReceiptCategory {
  if (!bill) return 'restaurant';
  const explicit = normalizeReceiptCategory(bill.receiptCategory);
  if (explicit) return explicit;

  const detected = detectReceiptCategory({
    merchantName: bill.restaurantName || bill.title,
    itemNames: (bill.items || []).map((it) => it.name),
  });
  if (detected !== 'other') {
    return detected;
  }

  return 'restaurant';
}

const FORBIDDEN_SERVICE_CONTEXT_RE =
  /\b(?:SELF[\s-]*SERVICE|STAZIONE\s+DI\s+SERVIZIO|AREA\s+DI\s+SERVIZIO|SERVIZIO\s+CLIENTI|SERVIZIO\s+CONSEGNA|DELIVERY|DOMICILIO|CAR\s+WASH|LAVAGGIO)\b/i;

const EXPLICIT_COPERTO_OR_SERVICE_RE =
  /\b(?:COPERTO|COPERTI|PANE\s*(?:E|&)\s*COPERTO|COPERTO\s*(?:E|&)\s*(?:PANE|SERVIZIO)|SERVIZIO(?:\s+AL\s+TAVOLO)?|SERVICE\s+CHARGES?|COVER\s+CHARGES?|TABLE\s+COVER|KUVER|KÜVER|SERV[Iİ]S\s+BEDEL[Iİ]|SERV[Iİ]S\s+[ÜU]CRET[Iİ]|KUVER\s+VE\s+SERV[Iİ]S|COUVERT(?:\s+ET\s+PAIN)?|GEDECK(?:\s+UND\s+BREZEL)?|CUBIERTO|BEDIENUNG)\b/i;

/**
 * Strictly determines whether a line item represents a genuine restaurant cover
 * or table service fee.
 */
export function isExplicitCoverOrServiceFee(
  rawName: string | null | undefined,
  receiptCategory?: ReceiptCategory
): boolean {
  if (receiptCategory && receiptCategory !== 'restaurant') {
    return false;
  }
  const name = (rawName || '').trim();
  if (!name) return false;
  if (/\b(?:inclus[oa]|included|compris)\b/i.test(name) || FORBIDDEN_SERVICE_CONTEXT_RE.test(name)) {
    return false;
  }
  return EXPLICIT_COPERTO_OR_SERVICE_RE.test(name);
}

// ---------------------------------------------------------------------------
// Two-Tier Discount Detection & Normalization Engine
// ---------------------------------------------------------------------------

const INFORMATIONAL_DISCOUNT_SUMMARY_RE =
  /\b(?:HAI\s+RISPARMIATO|YOU\s+SAVED|TOTALE\s+SCONTI|TOTALE\s+RISPARMIO|RISPARMIO\s+TOTALE|SCONTI\s+APPLICATI|TOTALE\s+PROMOZIONI|GESAMTERSPARNIS)\b/i;

const EXPLICIT_DISCOUNT_KEYWORD_RE =
  /\b(?:ABBUONO|SCONTO|SCONTI|DISCOUNT|DISCOUNTS|RABATT|REMISE|R[ÉE]DUCTION|DESCUENTO|İNDİRİM|INDIRIM|BUONO\s+SCONTO|COUPON\s+SCONTO|CARTA\s+FIDELITY|SCONTO\s+GRUPPO)\b/i;

const SECONDARY_DISCOUNT_PREFIX_RE =
  /^(?:PROMO|PROMOZIONE|OFFERTA|COUPON|VOUCHER|FIDELITY|BUONO)\b/i;

const SECONDARY_DISCOUNT_CONTEXT_RE =
  /\b(?:ABBUONO|SCONTO|SCONTI|DISCOUNT|OFF|COUPON|VOUCHER|FIDELITY|FEDELT[AÀ]|GRUPPO|RABATT|REMISE|İNDİRİM|INDIRIM)\b|\b\d{1,2}(?:[.,]\d{1,2})?\s*%/i;

const PERCENT_OFF_RE = /\b\d{1,2}(?:[.,]\d{1,2})?\s*%\s*OFF\b/i;

const EXPLICIT_BILL_WIDE_DISCOUNT_RE =
  /\b(?:FIDELITY|FEDELT[AÀ]|LOYALTY|CARTA\s+FIDELITY|TESSERA|SOCIO|SOCI|GRUPPO|GROUP|COMITIVA|TOTALE|SUBTOTALE|SCONTRINO|BUONO|VOUCHER|BENVENUTO|WELCOME|VIP|PUNTI|POINTS|CONVENZIONE)\b/i;

const DISCOUNT_META_STOPWORDS = new Set<string>([
  'SCONTO',
  'SCONTI',
  'SC',
  'DISCOUNT',
  'DISCOUNTS',
  'DISC',
  'PROMO',
  'PROMOZIONE',
  'PROMOZ',
  'OFFERTA',
  'OFF',
  'COUPON',
  'VOUCHER',
  'BUONO',
  'RABATT',
  'REMISE',
  'REDUCTION',
  'DESCUENTO',
  'DTO',
  'INDIRIM',
  'KAMPANYA',
  'BONUS',
  'MENO',
  'MINUS',
  'ART',
  'ARTICOLO',
  'PRODOTTO',
  'ITEM',
  'LINEA',
  'RIGA',
  'PREZZO',
  'SPECIALE',
  'EUR',
  'EURO',
  'TRY',
  'USD',
  'GBP',
  'CHF',
  'DI',
  'DEL',
  'DELLA',
  'DELLO',
  'DEI',
  'DEGLI',
  'DELLE',
  'SU',
  'SUL',
  'SULLA',
  'PER',
  'CON',
  'DA',
  'DAL',
  'AL',
  'ALLA',
  'ALLE',
  'ALL',
  'AGLI',
  'AI',
  'IL',
  'LO',
  'LA',
  'LE',
  'GLI',
  'UN',
  'UNA',
  'THE',
  'AND',
  'FOR',
  'WITH',
  'VON',
  'AUF',
  'MIT',
  'SUR',
  'POUR',
  'AVEC',
  'POR',
  'PARA',
  'VE',
  'ILE',
]);

/**
 * Returns true if the receipt line is a non-deducted informational savings recap
 * (e.g. "HAI RISPARMIATO 4,60" or "TOTALE SCONTI 4,60") that should be ignored.
 */
export function isInformationalDiscountSummary(rawText: string | null | undefined): boolean {
  const text = (rawText || '').trim();
  if (!text) return false;
  return INFORMATIONAL_DISCOUNT_SUMMARY_RE.test(text);
}

/**
 * Returns true if a line description / price represents a discount or negative deduction
 * that must never remain a claimable BillItem.
 */
export function isDiscountLineCandidate(
  rawName: string | null | undefined,
  signedPrice?: number
): boolean {
  const name = (rawName || '').trim();
  if (typeof signedPrice === 'number' && Number.isFinite(signedPrice) && signedPrice < 0) {
    return true;
  }
  if (!name || isInformationalDiscountSummary(name)) {
    return false;
  }
  if (/^(?:PROMO(?:ZIONE)?\s+\d+\s*(?:PEZZI|PCS|STÜCK|PI[EÈ]CES|UNIDADES|ADET)|MULTI[ -]?BUY|BUY \d+ SAVE|BUY ONE GET ONE|BOGO|\d+\s*[x×]\s*\d+$)/i.test(name)) return true;
  if (EXPLICIT_DISCOUNT_KEYWORD_RE.test(name) || PERCENT_OFF_RE.test(name)) {
    return true;
  }
  if (/^(?:COUPON|VOUCHER)\b/i.test(name)) {
    return true;
  }
  if (
    SECONDARY_DISCOUNT_PREFIX_RE.test(name) &&
    SECONDARY_DISCOUNT_CONTEXT_RE.test(name)
  ) {
    return true;
  }
  return false;
}

function foldAsciiAccentsUpper(text: string): string {
  return text
    .replace(/[İı]/g, 'I')
    .replace(/[Şş]/g, 'S')
    .replace(/[Ğğ]/g, 'G')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function extractDiscountMultiplier(
  rawLabel: string,
  fallbackQty?: number
): number | null {
  const folded = foldAsciiAccentsUpper(rawLabel || '');
  const m1 = folded.match(/(?:^|\b)([2-9]|1[0-9])\s*[X*](?:\b|(?=\s)|$)/);
  if (m1) return parseInt(m1[1], 10);
  const m2 = folded.match(/(?:^|\b)[X*]\s*([2-9]|1[0-9])\b/);
  if (m2) return parseInt(m2[1], 10);
  const m3 = folded.match(/\b([2-9]|1[0-9])\s+(?:PZ|PEZZI|PCS)\b/);
  if (m3) return parseInt(m3[1], 10);
  if (typeof fallbackQty === 'number' && fallbackQty >= 2 && fallbackQty <= 20) {
    return Math.round(fallbackQty);
  }
  return null;
}

export function extractDiscountProductTokens(rawLabel: string): string[] {
  const folded = foldAsciiAccentsUpper(rawLabel || '');
  const rawTokens = folded.split(/[^A-Z0-9]+/).filter(Boolean);
  return rawTokens.filter((tok) => {
    if (tok.length < 3) return false;
    if (DISCOUNT_META_STOPWORDS.has(tok)) return false;
    if (/^\d+$/.test(tok)) return false;
    if (/^\d+[X*]$/.test(tok) || /^[X*]\d+$/.test(tok)) return false;
    if (/^\d+(?:G|GR|KG|MG|ML|CL|DL|L|LT|PZ|PEZZI|PCS|PK|PACK|ROTOLI)$/.test(tok)) {
      return false;
    }
    return true;
  });
}

function tokenizeItemForMatching(rawName: string): string[] {
  const folded = foldAsciiAccentsUpper(rawName || '');
  return folded
    .split(/[^A-Z0-9]+/)
    .filter((tok) => tok.length >= 3 && !/^\d+$/.test(tok));
}

function tokensOverlapForPromo(promoTokens: string[], itemTokens: string[]): boolean {
  for (const pt of promoTokens) {
    for (const it of itemTokens) {
      if (pt === it) return true;
      if (pt.length >= 4 && it.length >= 4 && Math.abs(pt.length - it.length) <= 2) {
        const stemLen = Math.min(pt.length, it.length) - 1;
        if (stemLen >= 4 && pt.slice(0, stemLen) === it.slice(0, stemLen)) {
          return true;
        }
      }
      if (pt.length >= 5 && it.length >= 5 && (it.startsWith(pt) || pt.startsWith(it))) {
        return true;
      }
    }
  }
  return false;
}

function formatCleanDiscountLabel(rawLabel: string): string {
  const cleaned = (rawLabel || '')
    .replace(/[\s\-:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Discount';
  // Retain original receipt spelling across languages.
  return cleaned;
}

/**
 * Overflow-safe largest-remainder integer allocator: distributes `poolMinor`
 * proportionally across `buckets` so allocated integer minor units sum to `poolMinor`.
 * Tie-breaking uses deterministic ASCII code-point order (never OS locale).
 */
export function allocateProportionalCents(
  poolCents: number,
  buckets: ReadonlyArray<{ id: string; weight: number; sortPriority?: number }>
): Map<string, number> {
  const result = new Map<string, number>();
  for (const b of buckets) {
    result.set(b.id, 0);
  }
  const safePool = Math.max(0, Math.round(poolCents));
  if (safePool <= 0 || buckets.length === 0) {
    return result;
  }

  const positiveBuckets = buckets.filter((b) => Number.isFinite(b.weight) && b.weight > 0);
  const totalWeight = positiveBuckets.reduce((sum, b) => sum + Math.round(b.weight), 0);
  if (totalWeight <= 0) {
    return result;
  }

  const bigPool = BigInt(safePool);
  const bigTotalWeight = BigInt(totalWeight);

  const entries = positiveBuckets.map((b, originalIdx) => {
    const w = BigInt(Math.round(b.weight));
    const num = bigPool * w;
    const floorVal = Number(num / bigTotalWeight);
    const remVal = num % bigTotalWeight;
    return {
      id: b.id,
      floorVal,
      remVal,
      sortPriority: b.sortPriority ?? 0,
      originalIdx,
    };
  });

  let allocated = 0;
  for (const e of entries) {
    allocated += e.floorVal;
  }
  let remainderCents = Math.max(0, safePool - allocated);

  const ranked = [...entries].sort((a, b) => {
    if (b.remVal !== a.remVal) return b.remVal > a.remVal ? 1 : -1;
    if (a.sortPriority !== b.sortPriority) return a.sortPriority - b.sortPriority;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.originalIdx - b.originalIdx;
  });

  for (let i = 0; i < ranked.length && remainderCents > 0; i++) {
    ranked[i].floorVal += 1;
    remainderCents -= 1;
  }

  for (const e of entries) {
    result.set(e.id, (result.get(e.id) || 0) + e.floorVal);
  }
  return result;
}

export const allocateProportionalMinorUnits = allocateProportionalCents;

export const MEASUREMENT_UNIT_MAP: Record<string, string> = {
  l: 'L',
  lt: 'L',
  ltr: 'L',
  litre: 'L',
  litres: 'L',
  liter: 'L',
  liters: 'L',
  litri: 'L',
  litro: 'L',
  ml: 'mL',
  cl: 'cL',
  gal: 'gal',
  kg: 'kg',
  kgs: 'kg',
  kilogram: 'kg',
  g: 'g',
  gr: 'g',
  m: 'm',
  mt: 'm',
  metre: 'm',
  meter: 'm',
  cm: 'cm',
  kwh: 'kWh',
  lb: 'lb',
  lbs: 'lb',
  oz: 'oz',
};

/**
 * Normalizes a raw measurement unit token (e.g. "LT", "LİTRE", "kg", "mt", "kWh")
 * to its canonical short SI/display unit symbol.
 */
export function normalizeMeasurementUnit(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLocaleLowerCase('tr-TR').replace(/[./]/g, '');
  if (!key) return null;
  if (key === 'li̇tre' || key === 'litre') return 'L';
  return MEASUREMENT_UNIT_MAP[key] || MEASUREMENT_UNIT_MAP[raw.trim().toLowerCase().replace(/[./]/g, '')] || null;
}

/**
 * Parses a measurement quantity string with locale-aware decimal handling.
 * Crucial for fuel/weight/length receipts: "10,000" -> { value: 10, precision: 3 },
 * "12,456" -> { value: 12.456, precision: 3 }, "0,850" -> { value: 0.85, precision: 3 }.
 */
export function parseMeasurementNumber(raw: string | null | undefined): { value: number; precision: number } | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  let precision = 0;

  if (hasComma && hasDot) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
      precision = cleaned.length - lastComma - 1;
    } else {
      normalized = cleaned.replace(/,/g, '');
      precision = cleaned.length - lastDot - 1;
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
    normalized = `${parts[0]}.${parts[1]}`;
    precision = parts[1].length;
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
    normalized = cleaned;
    precision = parts[1].length;
  } else if (!/^\d+$/.test(cleaned)) {
    return null;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value > 100000) return null;
  return { value, precision: Math.min(4, Math.max(0, precision)) };
}

/**
 * Parses common receipt date formats (YYYY-MM-DD, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YYYY)
 * into a validated ISO date string `YYYY-MM-DD`.
 */
export function normalizeReceiptDateIso(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  let year = 0;
  let month = 0;
  let day = 0;

  const isoMatch = trimmed.match(/\b(20\d{2}|19\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const dmyMatch = trimmed.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|19\d{2})\b/);
    if (!dmyMatch) return undefined;
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const UNRELIABLE_MERCHANT_EXACT_RE =
  /^(?:UTTS|TTBS|TSI|TTS|ULUSAL\s+TA[ŞS]IT\s+TANIMA(?:\s+S[Iİ]STEM[Iİ])?|TA[ŞS]IT\s+TANIMA(?:\s+S[Iİ]STEM[Iİ])?|E[\s-]*AR[ŞS][Iİ]V(?:\s+FATURA)?|E[\s-]*FATURA|B[Iİ]LG[Iİ]\s+F[Iİ][ŞS][Iİ]|MAL[Iİ]\s+DE[ĞG]ER[Iİ]\s+YOKTUR|SCONTRINO(?:\s+FISCALE)?|DOCUMENTO\s+COMMERCIALE|RICEVUTA(?:\s+FISCALE)?|RECEIPT|EXPENSE|NEW\s+EXPENSE|BILL|INVOICE|UNKNOWN|N\/A|MERCHANT|STORE|RESTAURANT|VENUE|HOST|OTHER|F[Iİ][ŞS]|FATURA)$/i;

const LICENSE_PLATE_RE = /^\d{2}\s*[A-ZÇĞİÖŞÜ]{1,3}\s*\d{2,4}$/i;
const SENSITIVE_MERCHANT_RE = /(?:https?:\/\/|quota:\/\/|[?&](?:token|claim|seat)=|\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/**
 * Returns true if a candidate merchant string is empty, a vehicle/fiscal label
 * (e.g. UTTS), a generic placeholder, a license plate, or sensitive metadata.
 */
export function isUnreliableMerchantName(name: string | null | undefined): boolean {
  if (typeof name !== 'string') return true;
  const cleaned = stripRedundantBillPrefixes(name);
  if (!cleaned || cleaned.length < 2) return true;
  if (!/[a-zA-ZÀ-žĞğİıŞşÖöÜüÇç]/.test(cleaned)) return true;
  if (UNRELIABLE_MERCHANT_EXACT_RE.test(cleaned)) return true;
  if (/\b(?:UTTS|ULUSAL\s+TA[ŞS]IT\s+TANIMA|MAL[Iİ]\s+DE[ĞG]ER[Iİ]\s+YOKTUR)\b/i.test(cleaned) && cleaned.length <= 40) return true;
  if (LICENSE_PLATE_RE.test(cleaned)) return true;
  if (SENSITIVE_MERCHANT_RE.test(cleaned)) return true;
  return false;
}

const REDUNDANT_BILL_PREFIX_RE =
  /^(?:bill|expense|receipt|conto|spesa|ricevuta|hesap|harcama|fi[şs]|factura|gasto|rechnung|ausgabe|addition|d[eé]pense)\s*:\s*/i;

/**
 * Iteratively strips redundant app-generated prefixes like "Bill: Expense:".
 */
export function stripRedundantBillPrefixes(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  let current = raw.trim().replace(/\s+/g, ' ');
  for (let i = 0; i < 4; i++) {
    const next = current.replace(REDUNDANT_BILL_PREFIX_RE, '').trim();
    if (next === current) break;
    current = next;
  }
  return current;
}

export interface NormalizableReceiptItemInput {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  promotionGroup?: string;
  measurement?: LineItemMeasurement;
  vatRate?: number | null;
  isCoperto?: boolean;
  rawLine?: string;
  confidence?: number;
}

export interface NormalizedReceiptItemOutput {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  promotionGroup?: string;
  measurement?: LineItemMeasurement;
  vatRate?: number | null;
  isCoperto: boolean;
  rawLine: string;
  confidence: number;
}

export interface NormalizeReceiptItemsResult {
  items: NormalizedReceiptItemOutput[];
  billDiscounts: BillDiscount[];
  discountTotal: number;
  copertoTotal: number;
  copertoCount: number;
}

/**
 * Deterministic, idempotent Two-Tier Discount & Coperto Normalizer:
 * - Tier A (Item-Linked Discounts): Merges item promos (e.g. "SCONTO PROMO OLIO -1.50"
 *   or "SCONTO 2X PATATINE -0.60") directly into the matched preceding item(s) with
 *   cent-safe splitting and transparent `originalPrice` / `discountAmount` metadata.
 * - Tier B (Bill-Wide Discounts): Extracts loyalty/group/coupon discounts (e.g.
 *   "SCONTO CARTA FIDELITY -2.50", "SCONTO GRUPPO -10.00") into `billDiscounts`
 *   so negative/discount lines NEVER appear as claimable items.
 */
export function normalizeReceiptItemsAndDiscounts(input: {
  items: NormalizableReceiptItemInput[];
  existingBillDiscounts?: ReadonlyArray<{
    id?: string;
    label: string;
    amount: number;
    rawText?: string;
  }>;
  receiptCategory?: ReceiptCategory;
  afterSubtotalStartIndex?: number;
  currency?: string;
}): NormalizeReceiptItemsResult {
  const category = input.receiptCategory;
  const allowCoperto = category === 'restaurant';
  const afterSubtotalIdx = input.afterSubtotalStartIndex;
  const currency = input.currency || 'EUR';
  const decimals = getCurrencyDecimals(currency);

  const activeItems: NormalizedReceiptItemOutput[] = [];
  const extractedBillDiscounts: BillDiscount[] = [];

  const pushBillDiscount = (label: string, discountMinor: number, rawText?: string) => {
    if (discountMinor <= 0) return;
    const cleanLabel = formatCleanDiscountLabel(label);
    extractedBillDiscounts.push({
      id: `disc_${extractedBillDiscounts.length + 1}`,
      label: cleanLabel,
      amount: fromScaledMinorUnits(discountMinor, currency),
      ...(rawText ? { rawText } : {}),
    });
  };

  for (let rawIdx = 0; rawIdx < (input.items || []).length; rawIdx++) {
    const cand = input.items[rawIdx];
    if (!cand || !cand.name) continue;
    const name = String(cand.name).trim();
    if (!name || isInformationalDiscountSummary(name)) {
      continue;
    }

    const rawTotal = Number(cand.totalPrice);
    const rawUnit = Number(cand.unitPrice);
    const signedPrice = Number.isFinite(rawTotal)
      ? rawTotal
      : Number.isFinite(rawUnit)
      ? rawUnit
      : 0;

    if (isDiscountLineCandidate(name, signedPrice)) {
      const magnitude =
        Math.abs(signedPrice) > 0
          ? Math.abs(signedPrice)
          : Math.abs(Number.isFinite(rawUnit) ? rawUnit : 0);
      const discountCents = toScaledMinorUnits(magnitude, currency);
      if (discountCents <= 0) continue;

      const isAfterSubtotal =
        afterSubtotalIdx !== undefined && rawIdx >= afterSubtotalIdx;
      const isExplicitBillWide = isAfterSubtotal || EXPLICIT_BILL_WIDE_DISCOUNT_RE.test(name);
      const productTokens = extractDiscountProductTokens(name);
      const multiplier = extractDiscountMultiplier(name, cand.quantity);

      let absorbedByTierA = false;

      if (!isExplicitBillWide && productTokens.length > 0 && activeItems.length > 0) {
        const neededUnits = multiplier && multiplier > 1 ? multiplier : 1;
        let accumulatedUnits = 0;
        const matchedIndices: number[] = [];

        for (let i = activeItems.length - 1; i >= 0; i--) {
          const item = activeItems[i];
          if (item.isCoperto) continue;
          const itemCents = toScaledMinorUnits(item.totalPrice, currency);
          if (itemCents <= 0) continue;

          const itemTokens = tokenizeItemForMatching(item.name);
          if (tokensOverlapForPromo(productTokens, itemTokens)) {
            matchedIndices.unshift(i);
            accumulatedUnits += Math.max(1, item.quantity || 1);
            if (accumulatedUnits >= neededUnits) {
              break;
            }
          }
        }

        if (matchedIndices.length > 0) {
          const availCents = matchedIndices.reduce(
            (sum, idx) => sum + toScaledMinorUnits(activeItems[idx].totalPrice, currency),
            0
          );

          if (availCents > 0) {
            const appliedCents = Math.min(discountCents, availCents);
            const buckets = matchedIndices.map((idx, pos) => ({
              id: String(idx),
              weight: Math.max(1, activeItems[idx].quantity || 1),
              sortPriority: pos,
            }));
            const alloc = allocateProportionalCents(appliedCents, buckets);
            const cleanPromoLabel = formatCleanDiscountLabel(name);

            for (const idx of matchedIndices) {
              const target = activeItems[idx];
              const curTotalCents = toScaledMinorUnits(target.totalPrice, currency);
              const deductCents = Math.min(curTotalCents, alloc.get(String(idx)) || 0);
              if (deductCents <= 0) continue;

              const prevOriginalPrice =
                target.originalPrice !== undefined ? target.originalPrice : target.totalPrice;
              const prevOriginalUnit =
                target.originalUnitPrice !== undefined
                  ? target.originalUnitPrice
                  : target.unitPrice;
              const prevDiscountCents = toScaledMinorUnits(target.discountAmount || 0, currency);

              const nextTotalCents = Math.max(0, curTotalCents - deductCents);
              const qty = Math.max(1, target.quantity || 1);
              const nextTotalPrice = fromScaledMinorUnits(nextTotalCents, currency);
              const nextUnitPrice = roundToCurrency(nextTotalPrice / qty, currency);

              activeItems[idx] = {
                ...target,
                originalPrice: roundToCurrency(prevOriginalPrice, currency),
                originalUnitPrice: roundToCurrency(prevOriginalUnit, currency),
                discountAmount: fromScaledMinorUnits(prevDiscountCents + deductCents, currency),
                discountLabel: target.discountLabel
                  ? `${target.discountLabel}; ${cleanPromoLabel}`
                  : cleanPromoLabel,
                totalPrice: nextTotalPrice,
                unitPrice: nextUnitPrice,
              };
            }

            const overflowCents = discountCents - appliedCents;
            if (overflowCents > 0) {
              pushBillDiscount(name, overflowCents, cand.rawLine);
            }
            absorbedByTierA = true;
          }
        }
      }

      // Tier A exact-percentage immediate-follow fallback (e.g. "SCONTO 20% -0.30" right below item)
      if (
        !absorbedByTierA &&
        !isExplicitBillWide &&
        !isAfterSubtotal &&
        productTokens.length === 0 &&
        activeItems.length > 0
      ) {
        const pctMatch = name.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
        const prevIdx = activeItems.length - 1;
        const prevItem = activeItems[prevIdx];
        if (pctMatch && !prevItem.isCoperto) {
          const pct = parseFloat(pctMatch[1].replace(',', '.'));
          const prevCents = toScaledMinorUnits(prevItem.totalPrice, currency);
          const expectedCents = Math.round(prevCents * (pct / 100));
          if (
            pct > 0 &&
            pct <= 100 &&
            discountCents <= prevCents &&
            expectedCents === discountCents
          ) {
            const prevOriginalPrice =
              prevItem.originalPrice !== undefined ? prevItem.originalPrice : prevItem.totalPrice;
            const prevOriginalUnit =
              prevItem.originalUnitPrice !== undefined
                ? prevItem.originalUnitPrice
                : prevItem.unitPrice;
            const prevDiscountCents = toScaledMinorUnits(prevItem.discountAmount || 0, currency);
            const nextTotalCents = Math.max(0, prevCents - discountCents);
            const qty = Math.max(1, prevItem.quantity || 1);
            const nextTotalPrice = fromScaledMinorUnits(nextTotalCents, currency);
            const nextUnitPrice = roundToCurrency(nextTotalPrice / qty, currency);

            activeItems[prevIdx] = {
              ...prevItem,
              originalPrice: roundToCurrency(prevOriginalPrice, currency),
              originalUnitPrice: roundToCurrency(prevOriginalUnit, currency),
              discountAmount: fromScaledMinorUnits(prevDiscountCents + discountCents, currency),
              discountLabel: formatCleanDiscountLabel(name),
              totalPrice: nextTotalPrice,
              unitPrice: nextUnitPrice,
            };
            absorbedByTierA = true;
          }
        }
      }

      if (!absorbedByTierA) {
        pushBillDiscount(name, discountCents, cand.rawLine);
      }
      continue;
    }

    // Positive regular item
    const qty = Math.max(1, Math.round(Number(cand.quantity) || 1));
    const posTotal =
      Number.isFinite(rawTotal) && rawTotal >= 0
        ? roundToCurrency(rawTotal, currency)
        : Number.isFinite(rawUnit) && rawUnit > 0
        ? roundToCurrency(rawUnit * qty, currency)
        : 0;
    if (posTotal === 0 && rawTotal !== 0) continue;

    // Contradictions belong in review. Keep the printed unit as evidence.
    const posUnit = Number.isFinite(rawUnit) && rawUnit >= 0
      ? roundToCurrency(rawUnit, currency)
      : roundToCurrency(posTotal / qty, currency);

    const genuineCoperto =
      allowCoperto && isExplicitCoverOrServiceFee(name, category);

    activeItems.push({
      name,
      quantity: qty,
      unitPrice: posUnit,
      totalPrice: posTotal,
      ...(cand.originalUnitPrice !== undefined && cand.originalUnitPrice > posUnit
        ? { originalUnitPrice: roundToCurrency(cand.originalUnitPrice, currency) }
        : {}),
      ...(cand.originalPrice !== undefined && cand.originalPrice > posTotal
        ? { originalPrice: roundToCurrency(cand.originalPrice, currency) }
        : {}),
      ...(cand.discountAmount !== undefined && cand.discountAmount > 0
        ? { discountAmount: roundToCurrency(cand.discountAmount, currency) }
        : {}),
      ...(cand.discountLabel ? { discountLabel: cand.discountLabel } : {}),
      ...(cand.promotionGroup ? { promotionGroup: cand.promotionGroup } : {}),
      ...(cand.measurement ? { measurement: { ...cand.measurement } } : {}),
      vatRate: cand.vatRate,
      isCoperto: genuineCoperto,
      rawLine: cand.rawLine || `${qty > 1 ? `${qty}x ` : ''}${name} ${formatRawDecimal(posTotal, decimals)}`,
      confidence: typeof cand.confidence === 'number' ? cand.confidence : 0.92,
    });
  }

  // Merge any pre-extracted billDiscounts without double-counting identical lines
  const existing = input.existingBillDiscounts || [];
  const seenSignatures = new Set<string>(
    extractedBillDiscounts.map(
      (d) => `${foldAsciiAccentsUpper(d.label)}::${toScaledMinorUnits(d.amount, currency)}`
    )
  );
  for (const d of existing) {
    if (!d || typeof d.amount !== 'number' || !Number.isFinite(d.amount)) continue;
    const amtCents = toScaledMinorUnits(Math.abs(d.amount), currency);
    if (amtCents <= 0) continue;
    const cleanLabel = formatCleanDiscountLabel(d.label || 'Discount');
    if (isInformationalDiscountSummary(cleanLabel)) continue;
    const sig = `${foldAsciiAccentsUpper(cleanLabel)}::${amtCents}`;
    if (seenSignatures.has(sig)) continue;
    // Repeated printed coupons in the same source are distinct.
    extractedBillDiscounts.push({
      id: d.id || `disc_${extractedBillDiscounts.length + 1}`,
      label: cleanLabel,
      amount: fromScaledMinorUnits(amtCents, currency),
      ...(d.rawText ? { rawText: d.rawText } : {}),
    });
  }

  let copertoTotalCents = 0;
  let copertoCount = 0;
  for (const item of activeItems) {
    if (item.isCoperto) {
      copertoTotalCents += toScaledMinorUnits(item.totalPrice, currency);
      copertoCount += item.quantity;
    }
  }

  const discountTotalCents = extractedBillDiscounts.reduce(
    (sum, d) => sum + toScaledMinorUnits(d.amount, currency),
    0
  );

  return {
    items: activeItems,
    billDiscounts: extractedBillDiscounts,
    discountTotal: fromScaledMinorUnits(discountTotalCents, currency),
    copertoTotal: fromScaledMinorUnits(copertoTotalCents, currency),
    copertoCount: copertoCount > 0 ? copertoCount : copertoTotalCents > 0 ? 1 : 0,
  };
}
