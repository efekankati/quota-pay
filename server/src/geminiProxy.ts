import { GeminiUsageMetadata, SupabaseTokenLedger, TokenUsageRecord } from './supabaseLedger';

export type ServerReceiptCategory =
  | 'restaurant'
  | 'grocery'
  | 'fuel_travel'
  | 'activity'
  | 'retail'
  | 'other';

export interface ServerBillDiscount {
  id: string;
  label: string;
  amount: number;
}

export interface GeminiParsedItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  isCoperto: boolean;
  vatRate?: number;
}

export interface GeminiReceiptResult {
  restaurantName: string;
  receiptCategory?: ServerReceiptCategory;
  currency: string;
  items: GeminiParsedItem[];
  billDiscounts?: ServerBillDiscount[];
  discountTotal?: number;
  copertoTotal: number;
  subtotal: number;
  vatAmount: number;
  total: number;
}

const DEFAULT_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
];

const LANGUAGE_NAMES: Record<string, string> = {
  it: 'Italian',
  tr: 'Turkish',
  en: 'English',
  es: 'Spanish',
  de: 'German',
  fr: 'French',
};

const CURRENCY_ALIAS_MAP: Record<string, string> = {
  EUR: 'EUR',
  EURO: 'EUR',
  '€': 'EUR',
  TRY: 'TRY',
  TL: 'TRY',
  YTL: 'TRY',
  '₺': 'TRY',
  USD: 'USD',
  'US$': 'USD',
  '$': 'USD',
  GBP: 'GBP',
  '£': 'GBP',
  CHF: 'CHF',
  'FR.': 'CHF',
  SFR: 'CHF',
  PLN: 'PLN',
  'ZŁ': 'PLN',
  ZL: 'PLN',
  CAD: 'CAD',
  'CA$': 'CAD',
  AUD: 'AUD',
  'A$': 'AUD',
  JPY: 'JPY',
  '¥': 'JPY',
};

function normalizeServerCurrency(raw: unknown, fallbackText: string): string {
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    const upper = trimmed.toUpperCase();
    if (CURRENCY_ALIAS_MAP[upper]) return CURRENCY_ALIAS_MAP[upper];
    const isoMatch = upper.match(/\b(EUR|TRY|USD|GBP|CHF|PLN|CAD|AUD|JPY|SEK|NOK|DKK)\b/);
    if (isoMatch) return isoMatch[1];
    if (trimmed.includes('₺') || /\bY?TL\b/i.test(trimmed)) return 'TRY';
    if (trimmed.includes('€')) return 'EUR';
    if (trimmed.includes('£')) return 'GBP';
    if (/CA\$|C\$/i.test(trimmed)) return 'CAD';
    if (/A\$|AU\$/i.test(trimmed)) return 'AUD';
    if (trimmed.includes('$')) return 'USD';
    if (trimmed.includes('¥')) return 'JPY';
    if (/zł/i.test(trimmed)) return 'PLN';
    if (/^[A-Z]{3}$/.test(upper)) return upper;
  }

  const text = (fallbackText || '').trim();
  if (/₺|\b(?:TRY|Y?TL|KDV|TOPKDV|FİŞ|VERGİ|MERSİS|ADİSYON|KUVER|TOPLAM|İSTANBUL|ANKARA|İZMİR|TÜRKİYE)\b/i.test(text)) {
    return 'TRY';
  }
  if (/€|\b(?:EUR|EURO|P\.?\s*IVA|IVA|SCONTRINO|COPERTO|COPERTI)\b/i.test(text)) return 'EUR';
  if (/£|\b(?:GBP|LONDON|UNITED KINGDOM)\b/i.test(text)) return 'GBP';
  if (/\b(?:CHF|ZÜRICH|ZURICH|GENEVA|GENÈVE|BASEL|BERN|SCHWEIZ|SUISSE|SVIZZERA)\b/i.test(text)) return 'CHF';
  if (/zł|\b(?:PLN|NIP|PTU|PARAGON)\b/i.test(text)) return 'PLN';
  if (/\b(?:CAD|CANADA|TORONTO|VANCOUVER)\b/i.test(text)) return 'CAD';
  if (/\b(?:AUD|AUSTRALIA|SYDNEY|MELBOURNE)\b/i.test(text)) return 'AUD';
  if (/¥|\bJPY\b/i.test(text)) return 'JPY';
  if (/\bUSD\b|\$\s*\d/i.test(text)) return 'USD';
  return 'EUR';
}

const SERVER_VALID_CATEGORIES: readonly ServerReceiptCategory[] = [
  'restaurant',
  'grocery',
  'fuel_travel',
  'activity',
  'retail',
  'other',
];

function classifyServerReceiptCategory(
  merchantName: string,
  itemNames: string[],
  hint: unknown
): ServerReceiptCategory {
  const merchant = (merchantName || '').trim();
  if (
    /\b(?:SUPERMERCATO|SUPERMERCATI|IPERMERCATO|MINIMARKET|SUPERMARKET|GROCERY|ESSELUNGA|CARREFOUR|LIDL|CONAD|COOP|IPERCOOP|EUROSPIN|PENNY|ALDI|TIGROS|BENNET|DESPAR|EUROSPAR|INTERSPAR|SPAR|FAMILA|CRAI|PAM|AUCHAN|TODIS|NATURASI|MIGROS|MACROCENTER|BIM|A101|REWE|EDEKA|KAUFLAND|MERCADONA|MONOPRIX|LECLERC|TESCO|SAINSBURY|WHOLE\s+FOODS|WALMART|COSTCO|ALIMENTARI|ORTOFRUTTA|PANETTERIA|PANIFICIO|MARKET)\b/i.test(
      merchant
    )
  ) {
    return 'grocery';
  }
  const restMerchant =
    /\b(?:RISTORANTE|TRATTORIA|OSTERIA|PIZZERIA|LOCANDA|ENOTECA|TAVERNA|BRACERIA|BAR|CAFF[EÈ]|CAF[EÉ]|CAFFETTERIA|BISTRO|BISTROT|BRASSERIE|PUB|BIRRERIA|STEAKHOUSE|SUSHI|RAMEN|KEBAP|KEBAB|MEYHANE|LOKANTA|LOKANTASI|RESTAURANT|RESTAURANTE|DINER|GASTHAUS|GASTHOF|WIRTSHAUS|BRAUHAUS|TAPAS|AGRITURISMO)\b/i.test(
      merchant
    );
  if (
    /\b(?:ENI|AGIP|Q8|TAMOIL|ESSO|SHELL|TOTALENERGIES|ARAL|OMV|STAZIONE\s+DI\s+SERVIZIO|DISTRIBUTORE|CARBURANT[EI]|BENZINA|GASOLIO|FUEL|GAS\s+STATION|AUTOSTRADE|TELEPASS|PEDAGGIO|TRENITALIA|ITALO|FLIXBUS|RYANAIR|EASYJET|PARCHEGGIO|PARKING)\b/i.test(
      merchant
    ) ||
    (/\b(?:IP|BP)\b/.test(merchant.toUpperCase()) && !restMerchant)
  ) {
    return 'fuel_travel';
  }
  if (
    !restMerchant &&
    /\b(?:MUSEO|MUSEUM|GALLERIA|CINEMA|TEATRO|THEATER|THEATRE|CONCERTO|CONCERT|BIGLIETTERIA|TICKETS?|BIGLIETT[OI]|TOUR|EXCURSION|ESCURSIONE|ACQUARIO|ZOO|TERME|SPA|SKIPASS|BOWLING|HOTEL|ALBERGO|HOSTEL|OSTELLO|RESORT|CAMPING|AIRBNB|BOOKING)\b/i.test(
      merchant
    )
  ) {
    return 'activity';
  }
  if (
    !restMerchant &&
    /\b(?:ZARA|H&M|UNIQLO|DECATHLON|IKEA|MEDIAWORLD|MEDIAMARKT|EURONICS|UNIEURO|LEROY\s+MERLIN|BRICO|SEPHORA|FARMACIA|PARAFARMACIA|PHARMACY|APOTHEKE|FELTRINELLI|MONDADORI|LIBRERIA|ABBIGLIAMENTO|CALZATURE|PROFUMERIA|FERRAMENTA|OUTLET|RETAIL)\b/i.test(
      merchant
    )
  ) {
    return 'retail';
  }
  if (restMerchant) {
    return 'restaurant';
  }

  const body = itemNames.join('\n');
  if (/\b(?:BENZINA|GASOLIO|DIESEL|SENZA\s+PIOMBO|UNLEADED|CARBURANTE|PEDAGGIO)\b/i.test(body)) {
    return 'fuel_travel';
  }
  if (/\b(?:BIGLIETT[OI]|TICKETS?|INGRESSO|ADMISSION|SKIPASS|TASSA\s+DI\s+SOGGIORNO)\b/i.test(body)) {
    return 'activity';
  }
  const weightHits = itemNames.filter((n) =>
    /\b\d+(?:[.,]\d+)?\s*(?:G|GR|KG|ML|CL|PZ|ROTOLI)\b|\b\d+\s*[xX]\s*\d+\s*(?:G|GR|ML|L)\b/i.test(n)
  ).length;
  if (
    weightHits >= 3 ||
    /\b(?:DETERSIVO|CARTA\s+CASA|CARTA\s+IGIENICA|CARTA\s+FIDELITY|FIDATY|ORTOFRUTTA)\b/i.test(body)
  ) {
    return 'grocery';
  }
  if (
    /\b(?:COPERTO|COPERTI|PANE\s+E\s+COPERTO|KUVER|KÜVER|COVER\s+CHARGE|COUVERT|GEDECK)\b/i.test(
      body
    )
  ) {
    return 'restaurant';
  }

  if (typeof hint === 'string') {
    const cleaned = hint.trim().toLowerCase().replace(/[\s-]+/g, '_') as ServerReceiptCategory;
    if (SERVER_VALID_CATEGORIES.includes(cleaned)) {
      return cleaned;
    }
  }
  return 'other';
}

function isServerExplicitCoverOrServiceFee(
  rawName: string,
  category: ServerReceiptCategory
): boolean {
  if (category !== 'restaurant') return false;
  const name = (rawName || '').trim();
  if (!name) return false;
  if (
    /\b(?:SELF[\s-]*SERVICE|STAZIONE\s+DI\s+SERVIZIO|AREA\s+DI\s+SERVIZIO|SERVIZIO\s+CLIENTI|DELIVERY|DOMICILIO)\b/i.test(
      name
    )
  ) {
    return false;
  }
  return /\b(?:COPERTO|COPERTI|PANE\s*(?:E|&)\s*COPERTO|COPERTO\s*(?:E|&)\s*(?:PANE|SERVIZIO)|SERVIZIO(?:\s+AL\s+TAVOLO)?|SERVICE\s+CHARGES?|COVER\s+CHARGES?|TABLE\s+COVER|KUVER|KÜVER|SERV[Iİ]S\s+BEDEL[Iİ]|SERV[Iİ]S\s+[ÜU]CRET[Iİ]|KUVER\s+VE\s+SERV[Iİ]S|COUVERT(?:\s+ET\s+PAIN)?|GEDECK(?:\s+UND\s+BREZEL)?|CUBIERTO|BEDIENUNG)\b/i.test(
    name
  );
}

const GEMINI_VISION_TIMEOUT_MS = 25000;
const GEMINI_TRANSLATE_TIMEOUT_MS = 8000;

export class ServerGeminiProxy {
  // Pre-seeded with gemini-3.5-flash-lite so the hot path skips ListModels round-trip latency
  private static cachedWorkingModel: string | null = 'gemini-3.5-flash-lite';
  private static cachedAvailableModels: string[] = [...DEFAULT_FALLBACK_MODELS];

  public static getServerApiKey(): string {
    return (
      process.env.GEMINI_API_KEY ||
      process.env.EXPO_PUBLIC_GEMINI_API_KEY ||
      ''
    ).trim();
  }

  public static async parseReceipt(
    base64Data: string,
    mimeType: string = 'image/jpeg'
  ): Promise<{ result: GeminiReceiptResult; usage: TokenUsageRecord; modelUsed: string }> {
    const apiKey = this.getServerApiKey();
    if (!apiKey) {
      throw new Error('Server GEMINI_API_KEY is not configured.');
    }

    let cleanBase64 = base64Data;
    let detectedMime = mimeType || 'image/jpeg';

    const dataUriMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (dataUriMatch) {
      detectedMime = dataUriMatch[1];
      cleanBase64 = dataUriMatch[2];
    } else {
      cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z]+;base64,/, '').trim();
    }

    const promptText = `You are a high-accuracy universal receipt, bill, and expense slip parser (supermarket/grocery receipts, dining/restaurant bills, fuel/travel receipts, activity/hotel tickets, and retail receipts).
Analyze the provided receipt photo or bill and extract the merchant name, receipt category, currency, and ALL billed line items.

Return a JSON object with this EXACT structure:
{
  "restaurantName": "Name of the merchant, store, venue, or restaurant at top",
  "receiptCategory": "One of: 'restaurant' | 'grocery' | 'fuel_travel' | 'activity' | 'retail' | 'other'",
  "currency": "ISO 4217 3-letter currency code (e.g. 'EUR', 'TRY', 'USD', 'GBP', 'CHF', 'PLN', 'CAD', 'AUD', 'JPY')",
  "items": [
    {
      "name": "Clean, clear item name (e.g. 'Pizza Margherita', 'Pane Integrale 400g', 'Acqua Naturale')",
      "quantity": 1,
      "unitPrice": 7.50,
      "totalPrice": 7.50,
      "isCoperto": false,
      "vatRate": 10
    }
  ],
  "billDiscounts": [
    {
      "label": "Sconto Carta Fidelity",
      "amount": 2.50
    }
  ],
  "discountTotal": 0.00,
  "copertoTotal": 0.00,
  "subtotal": 0.00,
  "vatAmount": 0.00,
  "total": 0.00
}

IMPORTANT EXTRACTION RULES:
1. RECEIPT CATEGORY ("receiptCategory"):
   - "grocery": supermarkets, grocery stores, food markets (e.g. SUPERMERCATO, ESSELUNGA, CARREFOUR, LIDL, CONAD, COOP, MIGROS, REWE, ALDI, MARKET).
   - "restaurant": restaurants, osterie, trattorie, pizzerie, bars, cafes, bistros, pubs.
   - "fuel_travel": gas/petrol stations, tolls, parking, transit (e.g. ENI, Q8, IP, SHELL, ESSO, BENZINA, GASOLIO, FUEL).
   - "activity": museums, tickets, tours, cinemas, hotels, leisure activities.
   - "retail": clothing, electronics, pharmacies, home/retail stores.
   - "other": any other general bill or slip.
2. CURRENCY DETECTION (CRITICAL): Always return the exact 3-letter ISO 4217 code in "currency". Do NOT blindly default to "EUR"!
   - Explicit symbols/codes: "€"/"EUR" -> "EUR", "₺"/"TL"/"YTL"/"TRY" -> "TRY", "$"/"US$"/"USD" -> "USD", "£"/"GBP" -> "GBP", "CHF"/"Fr." -> "CHF", "zł"/"PLN" -> "PLN", "CA$"/"CAD" -> "CAD", "A$"/"AUD" -> "AUD", "¥"/"JPY" -> "JPY".
   - Tax/VAT hints: "KDV", "TOPKDV", "FİŞ", "VKN", "MERSİS", "VERGİ DAİRESİ" -> "TRY"; "P.IVA", "IVA", "SCONTRINO", "COPERTO" -> "EUR"; "MwSt" -> "CHF" if Swiss address/canton/CH-postal code, else "EUR"; "TVA" -> "CHF" if Switzerland, else "EUR"; "NIP"/"PTU"/"PARAGON" -> "PLN".
   - Also inspect the merchant address, country, city, phone prefix (+90 -> TRY, +39 -> EUR, +41 -> CHF, +44 -> GBP, +48 -> PLN, +1 -> USD/CAD), and receipt language.
3. COPERTO / COVER CHARGE RULES (ZERO FALSE POSITIVES):
   - ONLY when "receiptCategory" is "restaurant" AND the line explicitly says a table cover/service fee ("coperto", "coperti", "pane e coperto", "servizio", "service charge", "cover charge", "kuver", "servis bedeli", "servis ücreti"), set "isCoperto": true and include its total in "copertoTotal".
   - NEVER mark bread or bakery products ("PANE INTEGRALE", "PANE CASERECCIO", "PANINO", "PANE") as "isCoperto"!
   - When "receiptCategory" is NOT "restaurant", EVERY item MUST have "isCoperto": false and "copertoTotal" MUST be 0.
4. DISCOUNTS & PROMOS (TWO-TIER NORMALIZATION — CRITICAL):
   - NEVER output a discount or negative line ("SCONTO", "DISCOUNT", "PROMO", "COUPON", "FIDELITY", "GRUPPO", "RABATT", "REMISE", "İNDİRİM", or negative amounts) as a standalone item in "items"!
   - Tier A (Item-linked promos): If a discount line immediately follows matching product line(s) above it (e.g. "SCONTO PROMO OLIO -1.50" below "OLIO EXTRA VERGINE 1L 8.90", or "SCONTO 2X PATATINE -0.60" below two "PATATINE 1.95" lines), deduct the discount directly from the matched item(s) so "totalPrice" and "unitPrice" are the NET discounted amounts (e.g. 7.40 or 1.65 each), and include "originalPrice" (pre-discount price), "discountAmount" (positive deduction), and "discountLabel" on the item.
   - Tier B (Bill-wide discounts): If a discount is loyalty/group/coupon/subtotal-level (e.g. "SCONTO CARTA FIDELITY -2.50", "SCONTO GRUPPO -10.00"), place it in "billDiscounts" with a positive "amount" (e.g. 2.50 or 10.00) and sum them in "discountTotal".
5. Extract all ordered positive line items with their quantity and net price.
6. If the document shows only a single overall charge or summary total without individual items, extract that single charge into "items" with its total amount so the bill is not empty.
7. "total" MUST be the final net grand total shown on the bill/receipt (after all item and bill-wide discounts).
`;

    const modelsToTry: string[] = [];
    if (this.cachedWorkingModel) {
      modelsToTry.push(this.cachedWorkingModel);
    }
    for (const m of this.cachedAvailableModels) {
      if (!modelsToTry.includes(m)) modelsToTry.push(m);
    }

    let lastError: Error | null = null;

    for (const model of modelsToTry) {
      try {
        const { result, usageMetadata } = await this.callGeminiVisionModel(
          model,
          apiKey,
          promptText,
          cleanBase64,
          detectedMime
        );

        if (!result.items || result.items.length === 0) {
          throw new Error('Nessuna voce rilevata nello scontrino.');
        }

        this.cachedWorkingModel = model;
        const usage = SupabaseTokenLedger.parseUsageAndCost(usageMetadata);
        return { result, usage, modelUsed: model };
      } catch (err: any) {
        lastError = err;
        const errMsg = String(err?.message || err);
        console.warn(`[ServerGeminiProxy] Model "${model}" attempt failed:`, errMsg);

        if (
          errMsg.includes('API_KEY_INVALID') ||
          errMsg.includes('API key not valid') ||
          errMsg.includes('PERMISSION_DENIED')
        ) {
          throw new Error('La chiave API Gemini sul server non è valida o non è abilitata.');
        }

        if (errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('quota')) {
          throw new Error('Quota Gemini API esaurita. Riprova tra poco.');
        }
      }
    }

    throw lastError || new Error('Impossibile elaborare la ricevuta con Gemini AI.');
  }

  private static async callGeminiVisionModel(
    model: string,
    apiKey: string,
    prompt: string,
    base64Data: string,
    mimeType: string
  ): Promise<{ result: GeminiReceiptResult; usageMetadata?: GeminiUsageMetadata }> {
    const cleanModel = model.replace(/^models\//, '').trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`;

    let lastFetchError: Error | null = null;

    // First attempt with fast thinkingBudget: 0 + JSON mode; fallback if model rejects thinkingConfig
    for (const useZeroThinking of [true, false]) {
      const requestBody: any = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          ...(useZeroThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      };

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), GEMINI_VISION_TIMEOUT_MS);

      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
      } catch (fetchErr: any) {
        if (fetchErr?.name === 'AbortError') {
          throw new Error(`[${cleanModel}] Gemini API request timed out after ${GEMINI_VISION_TIMEOUT_MS}ms.`);
        }
        throw fetchErr;
      } finally {
        clearTimeout(timeoutId);
      }

      if (!response.ok) {
        const errText = await response.text();
        let parsedError: any = null;
        try {
          parsedError = JSON.parse(errText);
        } catch {
          parsedError = null;
        }
        const message = parsedError?.error?.message || `HTTP ${response.status}: ${errText}`;
        lastFetchError = new Error(`[${cleanModel}] ${message}`);

        if (useZeroThinking && (message.includes('thinking') || response.status === 400)) {
          continue;
        }
        throw lastFetchError;
      }

      const data: any = await response.json();
      const usageMetadata: GeminiUsageMetadata | undefined = data?.usageMetadata;
      const candidateParts: any[] = data?.candidates?.[0]?.content?.parts || [];

      let candidateText = candidateParts
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join('\n')
        .trim();

      if (!candidateText) {
        candidateText = candidateParts
          .map((p) => (p && typeof p.text === 'string' ? p.text : ''))
          .join('\n')
          .trim();
      }

      if (!candidateText) {
        throw new Error('Risposta vuota da Gemini AI.');
      }

      let cleanedText = candidateText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      const firstBrace = cleanedText.indexOf('{');
      const lastBrace = cleanedText.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        cleanedText = cleanedText.substring(firstBrace, lastBrace + 1);
      }

      const parsedJson = JSON.parse(cleanedText);
      const rawItems: any[] = Array.isArray(parsedJson.items) ? parsedJson.items : [];
      const merchantNameRaw = String(parsedJson.restaurantName || '').trim();
      const receiptCategory = classifyServerReceiptCategory(
        merchantNameRaw,
        rawItems.map((it) => String(it?.name || it?.title || '')),
        parsedJson.receiptCategory
      );

      const currencyHintText = [parsedJson.restaurantName, ...rawItems.map(it => it?.name || it?.title)]
        .filter(Boolean).join(' ');
      const normalizedCurrency = normalizeServerCurrency(parsedJson.currency, currencyHintText);
      // The standalone proxy uses Node's ISO currency data before normalizing lines.
      const digits = new Intl.NumberFormat('en', { style: 'currency', currency: normalizedCurrency })
        .resolvedOptions().maximumFractionDigits ?? 2;
      const scale = 10 ** digits;

      const items: GeminiParsedItem[] = [];
      const serverBillDiscounts: ServerBillDiscount[] = [];
      const serverDiscountRe =
        /\b(?:SCONTO|SCONTI|DISCOUNT|DISCOUNTS|RABATT|REMISE|R[ÉE]DUCTION|DESCUENTO|İNDİRİM|INDIRIM|BUONO\s+SCONTO|COUPON\s+SCONTO|CARTA\s+FIDELITY|SCONTO\s+GRUPPO)\b|\b\d{1,2}%\s*OFF\b/i;
      const serverInfoSummaryRe =
        /\b(?:HAI\s+RISPARMIATO|YOU\s+SAVED|TOTALE\s+SCONTI|TOTALE\s+RISPARMIO|RISPARMIO\s+TOTALE)\b/i;
      const serverBillWideRe =
        /\b(?:FIDELITY|FEDELT[AÀ]|LOYALTY|CARTA\s+FIDELITY|TESSERA|SOCIO|SOCI|GRUPPO|GROUP|COMITIVA|TOTALE|SUBTOTALE|SCONTRINO|BUONO|VOUCHER|VIP|PUNTI)\b/i;

      for (const it of rawItems) {
        if (!it || !(it.name || it.title)) continue;
        const name = String(it.name || it.title || 'Voce').trim();
        if (!name || serverInfoSummaryRe.test(name)) continue;

        const rawTot = Number(it.totalPrice ?? it.price ?? 0);
        const rawUnit = Number(it.unitPrice ?? 0);
        const signed = Number.isFinite(rawTot) && rawTot !== 0 ? rawTot : rawUnit;

        if (signed < 0 || serverDiscountRe.test(name) || /^(?:COUPON|VOUCHER)\b/i.test(name)) {
          const discMinor = Math.round(Math.abs(signed) * scale);
          if (discMinor <= 0) continue;

          // Attempt Tier A link if non-bill-wide promo matches preceding item(s)
          const folded = name
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase();
          const multMatch = folded.match(/(?:^|\b)([2-9]|1[0-9])\s*[X*](?:\b|(?=\s)|$)/);
          const neededUnits = multMatch ? parseInt(multMatch[1], 10) : 1;
          const promoTokens = folded
            .split(/[^A-Z0-9]+/)
            .filter(
              (tok) =>
                tok.length >= 3 &&
                !/^\d+$/.test(tok) &&
                !/^\d+[X*]$/.test(tok) &&
                !/^\d+(?:G|GR|KG|ML|CL|L|PZ)$/.test(tok) &&
                ![
                  'SCONTO',
                  'SCONTI',
                  'DISCOUNT',
                  'PROMO',
                  'PROMOZIONE',
                  'OFFERTA',
                  'OFF',
                  'COUPON',
                  'RABATT',
                  'REMISE',
                  'INDIRIM',
                  'DEL',
                  'DELLA',
                  'PER',
                  'CON',
                ].includes(tok)
            );

          let matched = false;
          if (!serverBillWideRe.test(name) && promoTokens.length > 0 && items.length > 0) {
            const idxs: number[] = [];
            let units = 0;
            for (let i = items.length - 1; i >= 0; i--) {
              if (items[i].isCoperto || items[i].totalPrice <= 0) continue;
              const itTokens = items[i].name
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toUpperCase()
                .split(/[^A-Z0-9]+/);
              const hit = promoTokens.some((pt) =>
                itTokens.some(
                  (itt) =>
                    pt === itt ||
                    (pt.length >= 4 &&
                      itt.length >= 4 &&
                      Math.abs(pt.length - itt.length) <= 2 &&
                      pt.slice(0, Math.min(pt.length, itt.length) - 1) ===
                        itt.slice(0, Math.min(pt.length, itt.length) - 1))
                )
              );
              if (hit) {
                idxs.unshift(i);
                units += Math.max(1, items[i].quantity);
                if (units >= neededUnits) break;
              }
            }
            const avail = idxs.reduce((s, idx) => s + Math.round(items[idx].totalPrice * scale), 0);
            if (idxs.length > 0 && avail >= discMinor) {
              const totalUnits = idxs.reduce((s, idx) => s + Math.max(1, items[idx].quantity), 0);
              let rem = discMinor;
              idxs.forEach((idx, pos) => {
                const target = items[idx];
                const share =
                  pos === idxs.length - 1
                    ? rem
                    : Math.round((discMinor * Math.max(1, target.quantity)) / totalUnits);
                rem -= share;
                const prevOrig = target.originalPrice ?? target.totalPrice;
                const prevOrigUnit = target.originalUnitPrice ?? target.unitPrice;
                const nextTot = Math.max(0, Math.round(target.totalPrice * scale) - share) / scale;
                items[idx] = {
                  ...target,
                  originalPrice: prevOrig,
                  originalUnitPrice: prevOrigUnit,
                  discountAmount: Math.round(((target.discountAmount || 0) * scale + share)) / scale,
                  discountLabel: name,
                  totalPrice: nextTot,
                  unitPrice: Math.round((nextTot / Math.max(1, target.quantity)) * scale) / scale,
                };
              });
              matched = true;
            }
          }

          if (!matched) {
            serverBillDiscounts.push({
              id: `disc_${serverBillDiscounts.length + 1}`,
              label: name,
              amount: discMinor / scale,
            });
          }
          continue;
        }

        const qty = Math.max(Number(it.quantity) || 1, 1);
        const total = Math.max(rawTot, 0);
        const unit =
          rawUnit > 0 ? rawUnit : total > 0 ? Math.round((total / qty) * scale) / scale : 0;
        const finalTot = total > 0 ? total : Math.round(unit * qty * scale) / scale;
        if (finalTot <= 0) continue;
        const isCop = isServerExplicitCoverOrServiceFee(name, receiptCategory);

        items.push({
          name,
          quantity: qty,
          unitPrice: unit,
          totalPrice: finalTot,
          ...(Number(it.originalPrice) > finalTot ? { originalPrice: Number(it.originalPrice) } : {}),
          ...(Number(it.originalUnitPrice) > unit
            ? { originalUnitPrice: Number(it.originalUnitPrice) }
            : {}),
          ...(Number(it.discountAmount) > 0 ? { discountAmount: Number(it.discountAmount) } : {}),
          ...(typeof it.discountLabel === 'string' && it.discountLabel.trim()
            ? { discountLabel: it.discountLabel.trim() }
            : {}),
          isCoperto: isCop,
          vatRate: Number(it.vatRate) || 10,
        });
      }

      if (Array.isArray(parsedJson.billDiscounts)) {
        const seen = new Set(
          serverBillDiscounts.map((d) => `${d.label.toUpperCase()}::${Math.round(d.amount * scale)}`)
        );
        for (const bd of parsedJson.billDiscounts) {
          const amt = Math.abs(Number(bd?.amount || 0));
          const lbl = String(bd?.label || bd?.name || 'Sconto').trim();
          if (amt <= 0 || serverInfoSummaryRe.test(lbl)) continue;
          const sig = `${lbl.toUpperCase()}::${Math.round(amt * scale)}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          serverBillDiscounts.push({
            id: `disc_${serverBillDiscounts.length + 1}`,
            label: lbl,
            amount: Math.round(amt * scale) / scale,
          });
        }
      }

      const explicitDiscountTotal =
        Math.round(serverBillDiscounts.reduce((s, d) => s + d.amount, 0) * scale) / scale;

      const copertoTotal =
        receiptCategory === 'restaurant'
          ? items.filter((it) => it.isCoperto).reduce((sum, it) => sum + it.totalPrice, 0)
          : 0;

      const calculatedTotal = Math.max(
        0,
        Math.round((items.reduce((sum, it) => sum + it.totalPrice, 0) - explicitDiscountTotal) * scale) / scale
      );
      let finalTotal = Number(parsedJson.total) || calculatedTotal;
      if (finalTotal <= 0) {
        finalTotal = calculatedTotal;
      }

      // F04: Preserve authoritative printed total when items exceed net receipt total
      // by emitting an explicit balancing billDiscount entry once.
      let discountTotal = explicitDiscountTotal;
      if (finalTotal > 0 && Math.round(calculatedTotal * scale) > Math.round(finalTotal * scale)) {
        const gap = Math.round((calculatedTotal - finalTotal) * scale) / scale;
        if (gap > 0) {
          serverBillDiscounts.push({
            id: `disc_reconcile_${serverBillDiscounts.length + 1}`,
            label: 'Receipt Discount',
            amount: gap,
          });
          discountTotal = Math.round((explicitDiscountTotal + gap) * scale) / scale;
        }
      }

      if (items.length === 0 && finalTotal > 0) {
        const fallbackName =
          parsedJson.restaurantName && parsedJson.restaurantName !== 'Ristorante'
            ? `Conto ${parsedJson.restaurantName}`
            : 'Conto Ristorante';
        items.push({
          name: fallbackName,
          quantity: 1,
          unitPrice: finalTotal,
          totalPrice: finalTotal,
          isCoperto: false,
          vatRate: 10,
        });
      }

      if (items.length === 0 && finalTotal === 0) {
        throw new Error(
          'Nessuna voce o importo rilevato nello scontrino. Assicurati che lo scontrino sia ben visibile e leggibile.'
        );
      }

      const defaultVenueName =
        receiptCategory === 'restaurant' ? 'Ristorante' : 'Scontrino';

      return {
        result: {
          restaurantName: merchantNameRaw || defaultVenueName,
          receiptCategory,
          currency: normalizedCurrency,
          items,
          billDiscounts: serverBillDiscounts,
          discountTotal,
          copertoTotal: Math.round(copertoTotal * scale) / scale,
          subtotal: Number(parsedJson.subtotal) || Math.round((finalTotal / 1.1) * scale) / scale,
          vatAmount:
            Number(parsedJson.vatAmount) ||
            Math.round((finalTotal - finalTotal / 1.1) * scale) / scale,
          total: Math.round(finalTotal * scale) / scale,
        },
        usageMetadata,
      };
    }

    throw lastFetchError || new Error(`Modello ${cleanModel} non disponibile.`);
  }

  public static async translateText(
    text: string,
    targetLang: string
  ): Promise<{ translatedText: string; usage: TokenUsageRecord; modelUsed: string }> {
    const trimmed = (text || '').trim();
    if (!trimmed) {
      return {
        translatedText: text,
        usage: SupabaseTokenLedger.parseUsageAndCost(undefined),
        modelUsed: 'none',
      };
    }

    const apiKey = this.getServerApiKey();
    if (!apiKey) {
      return {
        translatedText: text,
        usage: SupabaseTokenLedger.parseUsageAndCost(undefined),
        modelUsed: 'fallback-no-key',
      };
    }

    const targetLangName = LANGUAGE_NAMES[targetLang] || targetLang;
    const prompt = `Translate the following mobile app UI string into ${targetLangName}: "${trimmed}". Return ONLY the translation, without markdown, quotes, explanations, or notes. Preserve any placeholders like {name} or {amount} exactly.`;

    const candidateModels = this.cachedWorkingModel
      ? [this.cachedWorkingModel, ...this.cachedAvailableModels.slice(0, 2)]
      : this.cachedAvailableModels.slice(0, 3);

    for (const model of candidateModels) {
      const cleanModel = model.replace(/^models\//, '').trim();
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), GEMINI_TRANSLATE_TIMEOUT_MS);

      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 128,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
          signal: controller.signal,
        });

        if (!response.ok) continue;

        const data: any = await response.json();
        const usageMetadata: GeminiUsageMetadata | undefined = data?.usageMetadata;
        const usage = SupabaseTokenLedger.parseUsageAndCost(usageMetadata);

        const candidateParts: any[] = data?.candidates?.[0]?.content?.parts || [];
        const rawCandidate = candidateParts
          .filter((p) => p && typeof p.text === 'string' && !p.thought)
          .map((p) => p.text)
          .join(' ')
          .trim();

        if (rawCandidate) {
          this.cachedWorkingModel = cleanModel;
          return {
            translatedText: rawCandidate.replace(/^["']|["']$/g, ''),
            usage,
            modelUsed: cleanModel,
          };
        }
      } catch {
        // try next model
      } finally {
        clearTimeout(timeoutId);
      }
    }

    return {
      translatedText: text,
      usage: SupabaseTokenLedger.parseUsageAndCost(undefined),
      modelUsed: 'fallback',
    };
  }
}
