import {
  fromScaledMinorUnits,
  isSafeMinorUnitInteger,
  roundDecimalRatio,
  toScaledMinorUnits,
} from './formatCurrency';
import {
  isDiscountLineCandidate,
  isInformationalDiscountSummary,
  NormalizableReceiptItemInput,
  NormalizeReceiptItemsResult,
} from './receiptEngine';

export type Issue =
  | 'missing_total'
  | 'ambiguous_currency'
  | 'invalid_item'
  | 'invalid_amount'
  | 'ambiguous_quantity'
  | 'negative_adjustment'
  | 'line_total_mismatch'
  | 'ambiguous_tax'
  | 'ambiguous_discount'
  | 'unexplained_difference'
  | 'duplicate_candidate'
  | 'ambiguous_charge'
  | 'incomplete_extraction';
export interface Reconciliation {
  totalSource?: 'printed' | 'corrected' | 'accepted_calculation';
  originalPrintedTotal?: number | null;
  unresolvedPromotions?: { label: string; amount: number }[];
  printedTotal: number | null;
  itemsMinor: number;
  discountMinor: number;
  includedTaxMinor: number | null;
  additionalTaxMinor: number;
  roundingMinor: number;
  calculatedMinor: number;
  differenceMinor: number | null;
  issues: Issue[];
}
export const summary =
  /^(?:T[O0]T(?:ALE|AL)?|SUB\s*TOTALE?|IMPORTO TOTALE|DA PAGARE|GRAND TOTAL|AMOUNT DUE|TOPLAM|GENEL TOPLAM|GESAMT|SUMME|MONTANT TOTAL|SOUS-TOTAL|ARA TOPLAM|ZWISCHENSUMME)\b/i;
export const tax =
  /^(?:DI CUI\s+)?(?:IVA|VAT|KDV|TOPKDV|TVA|MWST|SALES TAX|ADDITIONAL TAX|TAX|ALIQUOTA|IMPONIBILE)\b/i;
export const roundingLine = /^(?:ARROTONDAMENTO|ROUNDING|ARRONDI|RUNDUNG|REDONDEO)\b/i;

export function informational(name: string) {
  return (
    isInformationalDiscountSummary(name) ||
    /^(?:PAGATO|PAGAMENTO|CONTANTI?|CARTA(?: DI CREDITO| DI DEBITO| ELETTRONICA)?(?=\s*[:\d€]|$)|BANCOMAT|RESTO|NON RISCOSSO|CASH|CHANGE|PAID|CARD|VISA|MASTERCARD|EFECTIVO|CAMBIO|NAK[Iİ]T|PARA ÜSTÜ|BARZAHLUNG|RÜCKGELD|KARTE|ESP[EÈ]CES|RENDU|TAVOLO|VERGI NO|VKN|TCKN|MERS[Iİ]S|UTTS|ULUSAL TA[ŞS]IT TANIMA|TA[ŞS]IT TANIMA|PLAKA|POMPA|F[Iİ][ŞS] NO|Z NO|EK[ÜU] NO|TAR[Iİ]H|SAAT|MAL[Iİ] DE[ĞG]ER[Iİ] YOKTUR|B[Iİ]LG[Iİ] F[Iİ][ŞS][Iİ]|E-AR[ŞS][Iİ]V|UST-ID|TABLE(?! COVER)|CASSIERE|DOCUMENTO|SCONTRINO|RICEVUTA|DOC\. COMMERCIALE|CODICE FISCALE|P\.?\s*IVA|PARTITA IVA|RECEIPT|TRANSAZIONE|REGISTRATORE|SERIE RT|GRAZIE|NUMERO AZZERAMENTO|CODICE LOTTERIA)\b/i.test(
      name
    ) ||
    /^(?:SERVIZIO|SERVICE)\s+(?:NON\s+|NOT\s+)?(?:INCLUS[OA]?|INCLUDED|COMPRIS)\b/i.test(name)
  );
}

export function validMoney(value: unknown, currency: string): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  try {
    return fromScaledMinorUnits(toScaledMinorUnits(value, currency), currency) === value;
  } catch {
    return false;
  }
}

// Preserve the extended amount for allocation. Weight is not a count of claimable units.
export function checkRow(item: NormalizableReceiptItemInput, currency: string, issues: Issue[]) {
  const { name, quantity, unitPrice, totalPrice } = item;
  if (!validMoney(totalPrice, currency) || !validMoney(unitPrice, currency)) {
    issues.push('invalid_amount');
    return;
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) {
    issues.push('ambiguous_quantity');
    return;
  }
  if (
    /^(?:RESO|RIMBORSO|REFUND|RETURN|STORNO|RETOUR|DEVOLUCI[ÓO]N)\b/i.test(name) ||
    ((totalPrice < 0 || unitPrice < 0) &&
      !isDiscountLineCandidate(name, 0) &&
      !/^PROMO(?:ZIONE)?\b/i.test(name))
  ) {
    issues.push('negative_adjustment');
    return;
  }
  if (item.vatRate != null && (!Number.isFinite(item.vatRate) || item.vatRate < 0 || item.vatRate > 100))
    issues.push('ambiguous_tax');
  if (isDiscountLineCandidate(name, totalPrice)) {
    if (unitPrice < 0 && totalPrice > 0) issues.push('ambiguous_discount');
    return item;
  }
  const minor = (v: number) => toScaledMinorUnits(v, currency);
  if (item.measurement) {
    const { value, unit, unitPrice: mUnitPrice } = item.measurement;
    if (!Number.isFinite(value) || value <= 0 || value > 100000 || !unit?.trim() || !validMoney(mUnitPrice, currency)) {
      issues.push('ambiguous_quantity');
      return;
    }
    if (!isSafeMinorUnitInteger(Math.trunc(value * minor(mUnitPrice)))) {
      issues.push('invalid_amount');
      return;
    }
    const measuredExtended = roundDecimalRatio(value, minor(mUnitPrice));
    const expectedGross = item.discountAmount && item.originalPrice != null ? minor(item.originalPrice) : minor(totalPrice);
    if (Math.abs(measuredExtended - expectedGross) > 1) {
      issues.push('line_total_mismatch');
    }
    if (
      item.discountAmount &&
      (item.originalPrice == null ||
        minor(item.originalPrice) - minor(item.discountAmount) !== minor(totalPrice))
    ) {
      issues.push('ambiguous_discount');
    }
    const precision = item.measurement.precision ?? (Number.isInteger(value) ? 0 : 3);
    return {
      ...item,
      quantity: 1,
      unitPrice: totalPrice,
      rawLine: item.rawLine ?? `${name} ${value.toFixed(precision)} ${unit} × ${mUnitPrice}/${unit}`,
    };
  }
  if (!isSafeMinorUnitInteger(Math.trunc(quantity * minor(unitPrice)))) {
    issues.push('invalid_amount');
    return;
  }
  const extended = roundDecimalRatio(quantity, minor(unitPrice));
  if (
    extended !== minor(totalPrice) &&
    !(
      item.discountAmount &&
      Number.isInteger(quantity) &&
      roundDecimalRatio(1, minor(totalPrice), quantity) === minor(unitPrice)
    )
  )
    issues.push('line_total_mismatch');
  if (
    item.discountAmount &&
    (item.originalPrice == null ||
      minor(item.originalPrice) - minor(item.discountAmount) !== minor(totalPrice))
  )
    issues.push('ambiguous_discount');
  return Number.isInteger(quantity)
    ? item
    : {
        ...item,
        quantity: 1,
        unitPrice: totalPrice,
        rawLine: item.rawLine ?? name + ' ' + quantity + ' × ' + unitPrice,
      };
}

export function validTaxBands(bands: import('../types/bill').VatBreakdownEntry[] | undefined,
  currency: string, vat: number | null, additional: number) {
  if (!bands?.length) return true;
  const minor = (value: number) => toScaledMinorUnits(value, currency);
  let included = 0, extra = 0;
  for (const band of bands) {
    if (!band || !Number.isFinite(band.rate) || band.rate < 0 || band.rate > 100 ||
        !validMoney(band.taxAmount, currency) || band.taxAmount < 0 ||
        (band.rate === 0 && band.taxAmount !== 0) ||
        (band.inclusive !== undefined && typeof band.inclusive !== 'boolean') ||
        [band.netAmount, band.grossAmount].some(n => n !== undefined && (!validMoney(n,currency) || n < 0))) return false;
    if (band.grossAmount !== undefined && band.netAmount !== undefined &&
        minor(band.grossAmount) !== minor(band.netAmount) + minor(band.taxAmount)) return false;
    if (band.inclusive === false) extra += minor(band.taxAmount);
    else {
      if (vat === null) return false;
      included += minor(band.taxAmount);
    }
  }
  return included === minor(vat ?? 0) && extra === minor(additional);
}

export function reconcile(
  result: NormalizeReceiptItemsResult,
  currency: string,
  issues: Issue[],
  total: unknown,
  vat?: number | null,
  additional = 0,
  rounding = 0
): Reconciliation {
  const minor = (v: number) => toScaledMinorUnits(v, currency);
  const printedTotal = validMoney(total, currency) && total >= 0 ? total : null;
  if (printedTotal === null) issues.push('missing_total');
  if (!result.items.length) issues.push('invalid_item');
  const itemsMinor = result.items.reduce((s, i) => s + minor(i.totalPrice), 0);
  const discountMinor = minor(result.discountTotal);
  const includedTaxMinor = vat == null ? null : minor(vat);
  const additionalTaxMinor = minor(additional);
  const roundingMinor = minor(rounding);
  const calculatedMinor = itemsMinor - discountMinor + additionalTaxMinor + roundingMinor;
  if (!isSafeMinorUnitInteger(itemsMinor) || !isSafeMinorUnitInteger(calculatedMinor))
    issues.push('invalid_amount');
  if (discountMinor > itemsMinor) issues.push('ambiguous_discount');
  if (
    (includedTaxMinor ?? 0) > itemsMinor - discountMinor ||
    (includedTaxMinor ?? 0) < 0 ||
    additionalTaxMinor < 0
  )
    issues.push('ambiguous_tax');
  if (roundingMinor < 0 || additionalTaxMinor + roundingMinor < 0)
    issues.push('ambiguous_charge');
  const differenceMinor = printedTotal === null ? null : minor(printedTotal) - calculatedMinor;
  if (differenceMinor) {
    issues.push('unexplained_difference');
    const names = result.items.map((i) => JSON.stringify([i.name, i.quantity, i.totalPrice]));
    if (differenceMinor < 0 && new Set(names).size < names.length) issues.push('duplicate_candidate');
    if (discountMinor || result.items.some((i) => i.discountAmount)) issues.push('ambiguous_discount');
    if (includedTaxMinor || additionalTaxMinor) issues.push('ambiguous_tax');
  }
  return {
    printedTotal,
    itemsMinor,
    discountMinor,
    includedTaxMinor,
    additionalTaxMinor,
    roundingMinor,
    calculatedMinor,
    differenceMinor,
    issues: [...new Set(issues)],
  };
}
