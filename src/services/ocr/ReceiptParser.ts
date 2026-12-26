import { ParsedItemCandidate, ParsedReceiptData } from '../../types/ocr';
import { ReceiptCategory } from '../../types/bill';
import { detectCurrencyFromText } from '../../utils/currencyDetection';
import {
  fromScaledMinorUnits,
  roundToCurrency,
  toScaledMinorUnits,
} from '../../utils/formatCurrency';
import {
  detectReceiptCategory,
  isDiscountLineCandidate,
  isExplicitCoverOrServiceFee,
  isInformationalDiscountSummary,
  normalizeReceiptItemsAndDiscounts,
} from '../../utils/receiptEngine';

/**
 * Intelligent Heuristic Parser for Universal European Receipts (Grocery, Restaurant, Fuel, Activity, Retail)
 * Handles:
 * - Universal receipt category classification (`grocery`, `restaurant`, `fuel_travel`, `activity`, `retail`, `other`)
 * - Strict dining-only cover charges ("Coperto", "Coperti", "Pane e Coperto", "Servizio", "Kuver")
 * - Two-tier discounts: item-linked promos (e.g. "SCONTO PROMO OLIO -1,50", "SCONTO 2X PATATINE -0,60")
 *   and bill-wide discounts (e.g. "SCONTO CARTA FIDELITY -2,50", "SCONTO GRUPPO -10,00")
 * - European decimal notations (comma "12,50" -> 12.50, signed "-1,50", "-€1.50", "1,50-")
 * - VAT ("IVA 10%", "IVA 22%", "IVA 4%", "KDV", "MWST", "TVA")
 */
export class ReceiptParser {
  // Regex for Italian Partita IVA (11 continuous digits)
  private static readonly REGEX_PARTITA_IVA = /\b(?:P\.?\s*IVA|PARTITA\s+IVA)[:\s]*([0-9]{11})\b/i;

  // Regex for Grand Total across European formats
  private static readonly REGEX_TOTAL =
    /\b(?:TOTALE\s*(?:COMPLESSIVO|EURO|EUR|NETTO|DA\s*PAGARE)?|TOTAL|TOPLAM\s*(?:TUTAR)?|GENEL\s*TOPLAM|GESAMT\s*(?:BETRAG|SUMME)?|SUMME|MONTANT\s*TOTAL|IMPORTO\s*TOTALE|TOT\b)[:\s]*(?:[€$₺£]\s*)?([0-9]{1,5}[.,][0-9]{2})(?!\s*-)\b/i;

  // Regex for Subtotal
  private static readonly REGEX_SUBTOTAL =
    /\b(?:SUBTOTALE|ARA\s*TOPLAM|ZWISCHENSUMME|SOUS-TOTAL|SUBTOTAL|TOTALE\s*PARZIALE|IMPONIBILE)[:\s]*(?:[€$₺£]\s*)?([0-9]{1,5}[.,][0-9]{2})(?!\s*-)\b/i;

  // Regex for VAT / Tax lines
  private static readonly REGEX_IVA =
    /\b(?:IVA|KDV|MWST|TVA|VAT|TAX|ALIQUOTA)\s*(?:AL)?\s*([0-9]{1,2})%\s*[:\-]?\s*(?:[€$₺£]\s*)?([0-9]{1,5}[.,][0-9]{2})/i;

  // Receipt lines to skip (metadata, payment methods, fiscal memory codes)
  private static readonly IGNORED_KEYWORDS = [
    'DOCUMENTO COMMERCIALE',
    'SCONTRINO FISCALE',
    'RICEVUTA FISCALE',
    'REGISTRATORE TELEMATICO',
    'NUMERO AZZERAMENTO',
    'DOC. COMMERCIALE',
    'SERIE RT',
    'GRAZIE E ARRIVEDERCI',
    'PAGAMENTO CONTANTE',
    'PAGAMENTO ELETTRONICO',
    'CARTA DI CREDITO',
    'BANCOMAT',
    'TRANSAZIONE OK',
    'CODICE LOTTERIA',
    'CASSIERE',
    'TAVOLO',
    'RESTO CONTANTE',
  ];

  /**
   * Parse raw OCR text lines into structured, strongly-typed receipt data.
   */
  public static parse(rawLines: string[]): ParsedReceiptData {
    const cleanedLines = rawLines
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const detectedCurrency = detectCurrencyFromText(cleanedLines.join('\n'));
    let merchantName: string | undefined = undefined;
    let vatNumber: string | undefined = undefined;
    let grandTotal = 0;
    let subtotal = 0;
    let vatAmount = 0;
    let seenSubtotal = false;
    let afterSubtotalStartIndex: number | undefined = undefined;
    const rawCandidates: ParsedItemCandidate[] = [];

    // 1. Identify Merchant Name from the first 4 lines (excluding fiscal metadata)
    for (let i = 0; i < Math.min(cleanedLines.length, 4); i++) {
      const candidate = cleanedLines[i];
      if (
        !this.isIgnoredLine(candidate) &&
        candidate.length > 3 &&
        !/\d{5,}/.test(candidate) &&
        !this.REGEX_PARTITA_IVA.test(candidate)
      ) {
        merchantName = candidate;
        break;
      }
    }

    // 2. Iterate lines and extract metadata, raw item/discount candidates, and totals
    for (const line of cleanedLines) {
      // Check for P.IVA
      const vatMatch = line.match(this.REGEX_PARTITA_IVA);
      if (vatMatch && !vatNumber) {
        vatNumber = vatMatch[1];
        continue;
      }

      // Skip informational discount recap lines ("HAI RISPARMIATO 4,60", "TOTALE SCONTI 4,60")
      if (isInformationalDiscountSummary(line)) {
        continue;
      }

      const isDiscountKeyword =
        /\b(?:SCONTO|SCONTI|DISCOUNT|DISCOUNTS|RABATT|REMISE|R[ÉE]DUCTION|DESCUENTO|İNDİRİM|INDIRIM|COUPON|VOUCHER|BUONO)\b/i.test(
          line
        );

      // Check for Total (never confuse "SCONTO SUL TOTALE -10,00" with Grand Total)
      const totalMatch = !isDiscountKeyword ? line.match(this.REGEX_TOTAL) : null;
      if (totalMatch && !this.REGEX_SUBTOTAL.test(line) && !this.isIgnoredLine(line)) {
        const parsedTot = this.normalizePrice(totalMatch[1]);
        if (parsedTot > 0) {
          // Prefer the explicit final TOTALE line (which may be lower than SUBTOTALE when bill-wide discounts apply)
          grandTotal = parsedTot;
        }
        continue;
      }

      // Check for Subtotal
      const subtotalMatch = !isDiscountKeyword ? line.match(this.REGEX_SUBTOTAL) : null;
      if (subtotalMatch) {
        subtotal = this.normalizePrice(subtotalMatch[1]);
        seenSubtotal = true;
        if (afterSubtotalStartIndex === undefined) {
          afterSubtotalStartIndex = rawCandidates.length;
        }
        continue;
      }

      // Check for IVA line
      const ivaMatch = line.match(this.REGEX_IVA);
      if (ivaMatch) {
        vatAmount = roundToCurrency(vatAmount + this.normalizePrice(ivaMatch[2]), detectedCurrency);
        continue;
      }

      // Skip generic fiscal headers/footers
      if (this.isIgnoredLine(line)) {
        continue;
      }

      if (seenSubtotal && afterSubtotalStartIndex === undefined) {
        afterSubtotalStartIndex = rawCandidates.length;
      }

      // Match item or discount candidate
      const candidate = this.extractItem(line, detectedCurrency);
      if (candidate) {
        rawCandidates.push(candidate);
      }
    }

    // 3. Classify receipt category using merchant + positive item candidates + raw lines
    const positiveItemNames = rawCandidates
      .filter((c) => c.totalPrice > 0 && !isDiscountLineCandidate(c.name, c.totalPrice))
      .map((c) => c.name);

    const receiptCategory: ReceiptCategory = detectReceiptCategory({
      merchantName,
      itemNames: positiveItemNames,
      rawLines: cleanedLines,
    });


    // 4. Run Two-Tier Discount & Strict Coperto Normalizer in detected currency scale
    const normalized = normalizeReceiptItemsAndDiscounts({
      items: rawCandidates,
      receiptCategory,
      afterSubtotalStartIndex,
      currency: detectedCurrency,
    });

    const items: ParsedItemCandidate[] = normalized.items.map((it) => ({
      rawLine: it.rawLine,
      name: it.name,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      totalPrice: it.totalPrice,
      ...(it.originalUnitPrice !== undefined ? { originalUnitPrice: it.originalUnitPrice } : {}),
      ...(it.originalPrice !== undefined ? { originalPrice: it.originalPrice } : {}),
      ...(it.discountAmount !== undefined ? { discountAmount: it.discountAmount } : {}),
      ...(it.discountLabel ? { discountLabel: it.discountLabel } : {}),
      vatRate: it.vatRate,
      isCoperto: it.isCoperto,
      confidence: it.confidence,
    }));

    // 5. Fallback & reconciliation calculations
    const itemsSumMinor = items.reduce(
      (sum, item) => sum + toScaledMinorUnits(item.totalPrice, detectedCurrency),
      0
    );
    const explicitDiscountMinor = toScaledMinorUnits(normalized.discountTotal, detectedCurrency);
    const netCalculatedMinor = Math.max(0, itemsSumMinor - explicitDiscountMinor);
    const netCalculatedTotal = fromScaledMinorUnits(netCalculatedMinor, detectedCurrency);

    if (grandTotal === 0 || (netCalculatedTotal > 0 && grandTotal < netCalculatedTotal * 0.7)) {
      grandTotal = netCalculatedTotal;
    }

    const billDiscounts = [...normalized.billDiscounts];
    let discountTotalMinor = explicitDiscountMinor;
    const grandTotalMinor = toScaledMinorUnits(grandTotal, detectedCurrency);
    if (grandTotalMinor > 0 && netCalculatedMinor > grandTotalMinor) {
      const gapMinor = netCalculatedMinor - grandTotalMinor;
      billDiscounts.push({
        id: `disc_reconcile_${billDiscounts.length + 1}`,
        label: 'Receipt Discount',
        amount: fromScaledMinorUnits(gapMinor, detectedCurrency),
      });
      discountTotalMinor += gapMinor;
    }

    if (subtotal === 0) {
      subtotal = roundToCurrency(grandTotal / 1.1, detectedCurrency);
    }

    if (vatAmount === 0 && grandTotal > 0) {
      const estimatedNet = roundToCurrency(grandTotal / 1.1, detectedCurrency);
      vatAmount = fromScaledMinorUnits(
        Math.max(0, grandTotalMinor - toScaledMinorUnits(estimatedNet, detectedCurrency)),
        detectedCurrency
      );
    }

    const fallbackMerchant = receiptCategory === 'restaurant' ? 'Restaurant' : 'Receipt';

    return {
      merchantName: merchantName || fallbackMerchant,
      receiptCategory,
      vatNumber,
      currency: detectedCurrency,
      items,
      billDiscounts,
      discountTotal: fromScaledMinorUnits(discountTotalMinor, detectedCurrency),
      copertoTotal: normalized.copertoTotal,
      copertoCount: normalized.copertoCount,
      subtotal,
      vatAmount,
      total: grandTotal,
      rawLines: cleanedLines,
    };
  }

  /**
   * Inspect a line and extract a positive item, cover charge, or negative/promo discount candidate.
   */
  private static extractItem(line: string, currency: string): ParsedItemCandidate | null {
    // Match signed or unsigned currency amounts (e.g. "8,90", "-1,50", "-€1.50", "€ -2,50", "1,50-", "(1,50)")
    const priceRegex =
      /(?:\(\s*([€$₺£]?\s*-?\s*[0-9]{1,5}(?:[.,][0-9]{3})*[.,][0-9]{2})\s*\)|([+-])?\s*(?:[€$₺£]\s*)?([+-])?\s*([0-9]{1,5}(?:[.,][0-9]{3})*[.,][0-9]{2})(?:\s*[€$₺£])?(?:\s*([+-]))?)/g;

    const priceMatches = Array.from(line.matchAll(priceRegex));
    if (priceMatches.length === 0) {
      return null;
    }

    const lastMatch = priceMatches[priceMatches.length - 1];
    const matchIndex = lastMatch.index ?? 0;

    let absPrice = 0;
    let hasNegativeSign = false;

    if (lastMatch[1]) {
      // Parenthesized negative e.g. "(1,50)" or "(-€1.50)"
      hasNegativeSign = true;
      absPrice = Math.abs(this.normalizePrice(lastMatch[1]));
    } else {
      const leadSignA = lastMatch[2];
      const leadSignB = lastMatch[3];
      const numPart = lastMatch[4];
      const trailSign = lastMatch[5];
      hasNegativeSign = leadSignA === '-' || leadSignB === '-' || trailSign === '-';
      absPrice = Math.abs(this.normalizePrice(numPart));
    }

    if (absPrice <= 0 || absPrice > 50000) {
      return null;
    }

    const rawPrefix = line
      .slice(0, matchIndex)
      .replace(/[\s€$₺£:]+$/, '')
      .replace(/\b(?:EUR|EURO|TRY|Y?TL|USD|GBP|CHF)\s*$/i, '')
      .replace(/[\s\-+]+$/, '')
      .trim();

    if (!rawPrefix || rawPrefix.length < 2) {
      return null;
    }

    if (isInformationalDiscountSummary(rawPrefix)) {
      return null;
    }

    const provisionalSigned = hasNegativeSign ? -absPrice : absPrice;
    if (isDiscountLineCandidate(rawPrefix, provisionalSigned)) {
      const negTotal = -roundToCurrency(absPrice, currency);
      return {
        rawLine: line,
        name: this.formatItemName(rawPrefix),
        quantity: 1,
        unitPrice: negTotal,
        totalPrice: negTotal,
        vatRate: 10,
        isCoperto: false,
        confidence: 0.94,
      };
    }

    // Detect leading quantity on positive items e.g. "2x", "3 X", "4 "
    let quantity = 1;
    let cleanName = rawPrefix;

    const qtyMatch = rawPrefix.match(/^([0-9]{1,2})\s*(?:[xX]|\*|\s)\s*(.+)$/);
    if (qtyMatch) {
      const parsedQty = parseInt(qtyMatch[1], 10);
      if (parsedQty > 0 && parsedQty <= 50) {
        quantity = parsedQty;
        cleanName = qtyMatch[2].trim();
      }
    }

    const isCoperto = isExplicitCoverOrServiceFee(cleanName);
    const unitPrice = roundToCurrency(absPrice / quantity, currency);

    const isAlcoholic = /\b(?:VINO|BIRRA|CALICE|AMARO|GRAPPA|PROSECCO|GIN|SPRITZ|COCKTAIL)\b/i.test(
      cleanName
    );
    const vatRate = isAlcoholic ? 22 : 10;

    return {
      rawLine: line,
      name: this.formatItemName(cleanName),
      quantity,
      unitPrice,
      totalPrice: absPrice,
      vatRate,
      isCoperto,
      confidence: 0.92,
    };
  }

  /**
   * Capitalizes and cleans the item name for clean UI presentation.
   */
  private static formatItemName(rawName: string): string {
    return rawName
      .toLowerCase()
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Normalizes European/US price strings ("12,50", "1.250,00", "-1,50") to float.
   */
  public static normalizePrice(priceStr: string): number {
    const trimmed = (priceStr || '').trim();
    const isNeg = trimmed.startsWith('-') || trimmed.endsWith('-') || /^\(.*\)$/.test(trimmed);
    const cleaned = trimmed.replace(/[^0-9.,]/g, '').trim();
    if (!cleaned) return 0;

    let val: number;
    if (cleaned.includes(',') && !cleaned.includes('.')) {
      val = parseFloat(cleaned.replace(',', '.'));
    } else if (cleaned.includes('.') && cleaned.includes(',')) {
      const lastComma = cleaned.lastIndexOf(',');
      const lastDot = cleaned.lastIndexOf('.');
      if (lastComma > lastDot) {
        val = parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
      } else {
        val = parseFloat(cleaned.replace(/,/g, ''));
      }
    } else {
      val = parseFloat(cleaned);
    }

    if (!Number.isFinite(val)) return 0;
    return isNeg ? -val : val;
  }

  private static isIgnoredLine(line: string): boolean {
    const upper = line.toUpperCase();
    return this.IGNORED_KEYWORDS.some((kw) => upper.includes(kw));
  }
}
