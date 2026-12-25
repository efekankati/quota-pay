import { BillSession, ReceiptCategory } from '../types/bill';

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
  /\b(?:ENI|AGIP|Q8|KUWAIT\s+PETROLEUM|TAMOIL|ESSO|SHELL|TOTALENERGIES|ARAL|OMV|PETROL\s*OF[Iİ]S[Iİ]|OPET|AYTEM[Iİ]Z|STAZIONE\s+DI\s+SERVIZIO|AREA\s+DI\s+SERVIZIO|DISTRIBUTORE|CARBURANTE|CARBURANTI|BENZINA|GASOLIO|FUEL|GAS\s+STATION|PETROL\s+STATION|AUTOSTRADE|TELEPASS|PEDAGGIO|TRENITALIA|ITALO\s+TRENO|FLIXBUS|RYANAIR|EASYJET|ITA\s+AIRWAYS|LUFTHANSA|AUTORIMESSA|PARCHEGGIO|PARKING)\b/i;

const FUEL_SHORT_BRAND_MERCHANT_RE = /\b(?:IP|BP)\b/;

const ACTIVITY_MERCHANT_RE =
  /\b(?:MUSEO|MUSEI|MUSEUM|GALLERIA|PINACOTECA|CINEMA|MULTISALA|TEATRO|THEATER|THEATRE|CONCERTO|CONCERT|STADIO|STADIUM|ARENA|BIGLIETTERIA|TICKET|TICKETS|BIGLIETTO|BIGLIETTI|TOUR|TOURS|EXCURSION|ESCURSIONE|ESCURSIONI|ACQUARIO|AQUARIUM|ZOO|PARCO\s+AVVENTURA|THEME\s+PARK|GARDALAND|MIRABILANDIA|TERME|SPA\s+RESORT|SKIPASS|BOWLING|ESCAPE\s+ROOM|HOTEL|ALBERGO|HOSTEL|OSTELLO|RESORT|CAMPING|VILLAGGIO\s+TURISTICO|AIRBNB|BOOKING)\b/i;

const RETAIL_MERCHANT_RE =
  /\b(?:ZARA|H&M|UNIQLO|BERSHKA|PULL\s*&\s*BEAR|MANGO|DECATHLON|IKEA|MEDIAWORLD|MEDIAMARKT|EURONICS|UNIEURO|TRONY|LEROY\s+MERLIN|BRICO|BRICOCENTER|OBI|SEPHORA|DOUGLAS|KIKO|FARMACIA|PARAFARMACIA|PHARMACY|APOTHEKE|FELTRINELLI|MONDADORI|LIBRERIA|BOOKSHOP|APPLE\s+STORE|ABBIGLIAMENTO|CALZATURE|PROFUMERIA|FERRAMENTA|CARTOLERIA|OTTICA|OUTLET|RETAIL)\b/i;

const RESTAURANT_MERCHANT_RE =
  /\b(?:RISTORANTE|TRATTORIA|OSTERIA|PIZZERIA|LOCANDA|ENOTECA|TAVERNA|BRACERIA|GRIGLIERIA|SPAGHETTERIA|PIADINERIA|PANINOTECA|FOCACCERIA|ROSTICCERIA|GELATERIA|PASTICCERIA|BAR|CAFF[EÈ]|CAF[EÉ]|CAFFETTERIA|BISTRO|BISTROT|BRASSERIE|PUB|BIRRERIA|STEAKHOUSE|SUSHI|RAMEN|IZAKAYA|KEBAP|KEBAB|KEBAPCI|MEYHANE|LOKANTA|LOKANTASI|RESTAURANT|RESTAURANTE|DINER|GASTHAUS|GASTHOF|WIRTSHAUS|BRAUHAUS|PIEROGARNIA|TAPAS|AGRITURISMO|CANTINA)\b/i;

const GROCERY_ITEM_SIGNAL_RE =
  /\b(?:DETERSIVO|DETERGENTE|AMMORBIDENTE|CARTA\s+CASA|CARTA\s+IGIENICA|ROTOLI|SACCHETTO\s+BIO|SHOPPER|CARTA\s+FIDELITY|PUNTI\s+FIDELITY|FIDATY|ORTOFRUTTA|SURGELATI| UOVA\s+BIO|UOVA\s+BIOLOGICHE|PASTA\s+DI\s+SEMOLA|PASSATA\s+DI\s+POMODORO|OLIO\s+EXTRA\s+VERGINE|LATTE\s+FRESCO|LATTE\s+INTERO|PARZIALMENTE\s+SCREMATO)\b/i;

const GROCERY_PACK_WEIGHT_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:G|GR|KG|ML|CL|PZ|ROTOLI)\b|\b\d+\s*[xX]\s*\d+\s*(?:G|GR|ML|L)\b/i;

const FUEL_ITEM_SIGNAL_RE =
  /\b(?:BENZINA|GASOLIO|DIESEL|SENZA\s+PIOMBO|SUPER\s+95|SUPER\s+98|UNLEADED|CARBURANTE|GPL|METANO|LITRI\s+EROGATI|POMPA\s+\d|PEDAGGIO)\b/i;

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

  // Header lines (first 4 raw lines) can carry merchant descriptors when merchantName was truncated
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
  bill: Pick<BillSession, 'receiptCategory' | 'restaurantName' | 'title' | 'items' | 'taxSummary'> | null | undefined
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

  // Legacy bills without category metadata default safely to 'restaurant'
  return 'restaurant';
}

const FORBIDDEN_SERVICE_CONTEXT_RE =
  /\b(?:SELF[\s-]*SERVICE|STAZIONE\s+DI\s+SERVIZIO|AREA\s+DI\s+SERVIZIO|SERVIZIO\s+CLIENTI|SERVIZIO\s+CONSEGNA|DELIVERY|DOMICILIO|CAR\s+WASH|LAVAGGIO)\b/i;

const EXPLICIT_COPERTO_OR_SERVICE_RE =
  /\b(?:COPERTO|COPERTI|PANE\s*(?:E|&)\s*COPERTO|COPERTO\s*(?:E|&)\s*(?:PANE|SERVIZIO)|SERVIZIO(?:\s+AL\s+TAVOLO)?|SERVICE\s+CHARGES?|COVER\s+CHARGES?|TABLE\s+COVER|KUVER|KÜVER|SERV[Iİ]S\s+BEDEL[Iİ]|SERV[Iİ]S\s+[ÜU]CRET[Iİ]|KUVER\s+VE\s+SERV[Iİ]S|COUVERT(?:\s+ET\s+PAIN)?|GEDECK(?:\s+UND\s+BREZEL)?|CUBIERTO|BEDIENUNG)\b/i;

/**
 * Strictly determines whether a line item represents a genuine restaurant cover
 * or table service fee.
 *
 * Guarantees:
 * - ALWAYS returns `false` when `receiptCategory` is known and `!== 'restaurant'`.
 * - NEVER matches standalone bread items ("PANE", "PANE INTEGRALE 400G",
 *   "PANE CASERECCIO", "PANINO", "PANETTONE", "PAIN").
 * - Only matches explicit cover/service fee terms ("coperto", "coperti",
 *   "pane e coperto", "servizio", "service charge", "cover charge", "kuver",
 *   "servis bedeli", "servis ücreti", "couvert", "gedeck", "cubierto").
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
  if (FORBIDDEN_SERVICE_CONTEXT_RE.test(name)) {
    return false;
  }
  return EXPLICIT_COPERTO_OR_SERVICE_RE.test(name);
}
