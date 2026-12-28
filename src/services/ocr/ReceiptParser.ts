import { resolvePromotions, markLoyalty, multiOffer } from '../../utils/receiptPromotions';
import { ParsedReceiptData } from '../../types/ocr';
import { LineItemMeasurement, VatBreakdownEntry } from '../../types/bill';
import { detectCurrencyFromText } from '../../utils/currencyDetection';
import {
  fromScaledMinorUnits,
  getCurrencyDecimals,
  roundToCurrency,
  SUPPORTED_ISO_CURRENCIES,
  toScaledMinorUnits,
} from '../../utils/formatCurrency';
import {
  detectReceiptCategory,
  isDiscountLineCandidate,
  isUnreliableMerchantName,
  NormalizableReceiptItemInput,
  normalizeMeasurementUnit,
  normalizeReceiptDateIso,
  normalizeReceiptItemsAndDiscounts,
  parseMeasurementNumber,
} from '../../utils/receiptEngine';
import {
  checkRow,
  informational,
  Issue,
  reconcile,
  roundingLine,
  summary,
  tax,
  validMoney,
} from '../../utils/receiptReconciliation';

const code = new RegExp('\\b(' + [...SUPPORTED_ISO_CURRENCIES].join('|') + ')\\b', 'gi');
const subtotalLabel = /^(?:SUB\s*TOTALE?|ARA TOPLAM|ZWISCHENSUMME|SOUS-TOTAL|TOTALE PARZIALE)\b/i;
const symbols = /[€$£₺₩¥]/g;
const amountAtEnd =
  /(?:^|\s|=)[*]?([-+(]?\s*\d{1,3}(?:[ '’.,]\d{3})+(?:[.,]\d+)?[-)]?|[-+(]?\s*\d+(?:[.,]\d+)?[-)]?)$/;
const MEASURED_UNIT_RE_SRC = '(?:LT|LTR|L[Iİ]TRE(?:S|LER)?|LITERS?|LITRI|LITRO|KG|KGS|GR?|ML|CL|MT|METRE|METER|CM|KWH|GAL|LBS?|OZ|L|M)';

function amount(text: string, currency: string) {
  const decimals = getCurrencyDecimals(currency);
  let digits = text.replace(/[-+()]/g, '').trim();
  const fraction = digits.match(/[.,](\d+)$/);
  let tail = '';
  if (fraction && decimals && fraction[1].length <= decimals) {
    digits = digits.slice(0, -fraction[0].length);
    tail = '.' + fraction[1];
  } else if (fraction && (decimals || fraction[1].length !== 3)) return NaN;
  if (!/^(?:\d+|\d{1,3}([ '’.,])\d{3}(?:\1\d{3})*)$/.test(digits)) return NaN;
  const value = Number(digits.replace(/\D/g, '') + tail) * (/[-(]/.test(text) ? -1 : 1);
  return validMoney(value, currency) ? value : NaN;
}

// Text import and regression fixtures. Camera/gallery scans use the structured boundary.
export class ReceiptParser {
  static parse(rawLines: string[]): ParsedReceiptData {
    const lines = rawLines.map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const text = lines.join('\n');
    const codes = new Set((text.match(code) ?? []).map((c) => c.toLocaleUpperCase('en')));
    const currency = [...codes][0] ?? (text.includes('₩') ? 'KRW' : detectCurrencyFromText(text));
    const issues: Issue[] = [];
    if (
      codes.size > 1 ||
      (!codes.size && !/[€$£₺₩¥]|\b(EURO|KDV|TOPKDV|IVA|COPERT[IO]|SCONTRINO|MWST|TVA|TL)\b/i.test(text))
    )
      issues.push('ambiguous_currency');
    const minor = (v: number) => toScaledMinorUnits(v, currency);
    const major = (v: number) => fromScaledMinorUnits(v, currency);
    const merchantName = lines
      .slice(0, 4)
      .find(
        (l) =>
          /[a-zÀ-ž]/i.test(l) &&
          !informational(l) &&
          !summary.test(l) &&
          !tax.test(l) &&
          !codes.has(l) &&
          !isUnreliableMerchantName(l) &&
          !/[.,]\d+$|\d{5,}/.test(l)
      );
    const vatNumber = text.match(/\b(?:P\.?\s*IVA|PARTITA IVA)[:\s]*(\d{11})/i)?.[1];
    let receiptDate: string | undefined;
    for (const l of lines) {
      if (/\b(?:TAR[Iİ]H|DATE|DATA|FECHA|DATUM)\b/i.test(l)) {
        const parsedDate = normalizeReceiptDateIso(l);
        if (parsedDate) {
          receiptDate = parsedDate;
          break;
        }
      }
    }
    if (!receiptDate) {
      for (const l of lines.slice(0, 10)) {
        const parsedDate = normalizeReceiptDateIso(l);
        if (parsedDate) {
          receiptDate = parsedDate;
          break;
        }
      }
    }
    let printed: number | undefined,
      subtotal: number | undefined,
      afterSubtotalStartIndex: number | undefined;
    let vat: number | undefined,
      additional = 0,
      rounding = 0;
    const vatBreakdown: VatBreakdownEntry[] = [];
    const items: NormalizableReceiptItemInput[] = [];
    const hasVatColumn = /\bIVA\s+PREZZO\b/i.test(text);
    const merchantIndex = lines.indexOf(merchantName ?? '');
    const clean = (l: string) => l.replace(code, ' ').replace(symbols, ' ').replace(/\s+/g, ' ').trim();
    const cleanLineAmountStars = (l: string) => l.replace(/(^|\s)\*(?=\d)/g, '$1');
    const standaloneMeasurementRe = new RegExp(
      `^(\\d+(?:[.,]\\d+)?)\\s*(${MEASURED_UNIT_RE_SRC})\\s*[x×*]\\s*([\\d.,]+)(?:\\s*\\/\\s*(${MEASURED_UNIT_RE_SRC}))?$`,
      'i'
    );
    const trailingMeasurementRe = new RegExp(
      `\\s+(\\d+(?:[.,]\\d+)?)\\s*(${MEASURED_UNIT_RE_SRC})\\s*[x×*]\\s*([\\d.,]+)(?:\\s*\\/\\s*(${MEASURED_UNIT_RE_SRC}))?$`,
      'i'
    );
    let pendingMeasurement: LineItemMeasurement | undefined;
    for (let i = 0; i < lines.length; i++) {
      let rawLine = lines[i];
      if (i === merchantIndex || informational(rawLine)) continue;
      let line = cleanLineAmountStars(clean(rawLine))
        .replace(/\bC[O0]PERT0\b/i, 'COPERTO')
        .replace(/\bC[O0]PERT1\b/i, 'COPERTI')
        .replace(/\bSC[O0]NT0\b/i, 'SCONTO')
        .replace(/^TOT\.\s*/i, 'TOTALE ')
        .replace(/\s+(?:IVA|VAT|KDV)\s*%?\s*\d+%?$/i, '')
        .replace(/(\d[.,]\d)O\b/g, '$10');
      if (!line || informational(line)) continue;
      const standaloneMeasMatch = line.match(standaloneMeasurementRe);
      if (standaloneMeasMatch) {
        const parsedQty = parseMeasurementNumber(standaloneMeasMatch[1]);
        const unit = normalizeMeasurementUnit(standaloneMeasMatch[2]);
        const unitPriceNum = amount(standaloneMeasMatch[3], currency);
        if (parsedQty && unit && Number.isFinite(unitPriceNum) && unitPriceNum >= 0) {
          pendingMeasurement = {
            value: parsedQty.value,
            unit,
            unitPrice: unitPriceNum,
            rawUnit: standaloneMeasMatch[2].toUpperCase(),
            precision: parsedQty.precision,
          };
          continue;
        }
      }
      if (
        /^(?:SCONTO|PROMO) \d+\s*[X×]$/i.test(line) &&
        /^[A-Z].*\d[.,]\d+$/i.test(lines[i + 1] ?? '') &&
        !summary.test(lines[i + 1]) &&
        !informational(lines[i + 1]) &&
        /-\s*\d/.test(lines[i + 1])
      ) {
        line += ' ' + clean(lines[++i]);
      }
      if (/^COPERTI\s*:\s*\d+$/i.test(line)) continue;
      const next = clean(lines[i + 1] ?? '');
      // VAT column on the descriptor, price extension on the following row.
      const continuation = next.match(
        /^(\d+(?:[.,]\d+)?)( kg)?\s*[x×]\s*([\d.,]+)(?:\s*\/kg)?\s+([\d.,]+)$/i
      );
      const reverse = next.match(/^(\d+[.,]\d+) [x×] (\d+)$/i);
      if (continuation && !amountAtEnd.test(line) && !summary.test(line)) {
        const [, qty, kg, unit, total] = continuation;
        line = kg
          ? line + ' ' + qty + ' kg x ' + unit + '/kg ' + total
          : qty + ' ' + line + ' ' + unit + ' ' + total;
        rawLine += ' ' + lines[++i];
      } else if (reverse && /^\d+[.,]\d+$/.test(clean(lines[i + 2] ?? ''))) {
        const q = line.match(/^(\d+) /);
        if (q && q[1] !== reverse[2]) issues.push('ambiguous_quantity');
        line = (q ? '' : reverse[2] + ' ') + line + ' ' + reverse[1] + ' ' + clean(lines[i + 2]);
        i += 2;
      } else if (!amountAtEnd.test(line) && amountAtEnd.exec(next)?.index === 0) {
        line += ' ' + next;
        i++;
      }
      const m = line.match(amountAtEnd);
      if (!m) {
        if (/\d+[.,]\d+/.test(line)) issues.push('invalid_amount');
        if (isDiscountLineCandidate(line)) issues.push('ambiguous_discount');
        continue;
      }
      const price = amount(m[1], currency);
      if (!Number.isFinite(price)) {
        issues.push('invalid_amount');
        continue;
      }
      let name = line
        .slice(0, m.index)
        .replace(/[=: ]+$/, '')
        .trim();
      if (!name) {
        issues.push('invalid_item');
        continue;
      }
      if (tax.test(name)) {
        if (/^(?:IMPONIBILE|TVA [A-Z]{2}|VAT (?:ID|NO))/i.test(name)) continue;
        const rateMatch = name.match(/(?:%\s*(\d{1,2}(?:[.,]\d{1,2})?)|(\d{1,2}(?:[.,]\d{1,2})?)\s*%)/);
        const parsedRate = rateMatch ? Number((rateMatch[1] || rateMatch[2]).replace(',', '.')) : undefined;
        const isAdditionalTax = /^(?:SALES TAX|TAX ADDED|ADDITIONAL TAX)/i.test(name);
        if (isAdditionalTax) additional += minor(price);
        else vat = (vat ?? 0) + minor(price);
        if (parsedRate !== undefined && Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 100) {
          vatBreakdown.push({
            rate: parsedRate,
            taxAmount: major(minor(price)),
            inclusive: !isAdditionalTax,
          });
        }
        continue;
      }
      if (roundingLine.test(name)) {
        rounding += minor(price);
        continue;
      }
      if (subtotalLabel.test(name)) {
        subtotal = price;
        afterSubtotalStartIndex = items.length;
        continue;
      }
      if (summary.test(name)) {
        if (printed != null && printed !== price) issues.push('ambiguous_charge');
        printed = price;
        continue;
      }
      if (!/[.,]/.test(m[1]) && getCurrencyDecimals(currency) > 0 && !/[€$£₺₩¥]/.test(rawLine)) continue;
      let column = name.match(/ (\d{1,2})%(?= |$)/g)?.pop();
      let vatRate: number | undefined;
      if (column && hasVatColumn) {
        vatRate = Number(column.trim().slice(0, -1));
        const index = name.lastIndexOf(column);
        name = (name.slice(0, index) + name.slice(index + column.length)).trim();
      } else {
        const prefixPct = name.match(/ %(\d{1,2})(?= |$)/);
        if (prefixPct) {
          vatRate = Number(prefixPct[1]);
          name = name.replace(prefixPct[0], '').trim();
        }
      }
      name = name.replace(/^1 (?=SCONTO\b)/i, '');
      if (
        afterSubtotalStartIndex !== undefined &&
        /^SCONTO$/i.test(name) &&
        items
          .slice(0, afterSubtotalStartIndex)
          .some((i) => /SCONTO (?:GRUPPO|TOTALE)/i.test(i.name) && minor(i.totalPrice) === minor(price))
      )
        continue;
      let quantity = 1,
        unitPrice = price;
      let measurement: LineItemMeasurement | undefined;
      if (/^PROMOZIONE\b/i.test(name) && !multiOffer(name) && price > 0) {
        issues.push('ambiguous_discount');
        continue;
      }
      if (!isDiscountLineCandidate(name, 0)) {
        if (pendingMeasurement) {
          measurement = pendingMeasurement;
          pendingMeasurement = undefined;
          quantity = 1;
          unitPrice = price;
        } else {
          const meas = name.match(trailingMeasurementRe);
          if (meas) {
            const parsedQty = parseMeasurementNumber(meas[1]);
            const unit = normalizeMeasurementUnit(meas[2]);
            const mUnitPrice = amount(meas[3], currency);
            if (parsedQty && unit && Number.isFinite(mUnitPrice) && mUnitPrice >= 0) {
              measurement = {
                value: parsedQty.value,
                unit,
                unitPrice: mUnitPrice,
                rawUnit: meas[2].toUpperCase(),
                precision: parsedQty.precision,
              };
              quantity = 1;
              unitPrice = price;
              name = name.slice(0, meas.index).trim();
            }
          }
          if (!measurement) {
            name = name.replace(/ \((\d+[.,]\d+)\)$/, ' $1');
            const unit = name.match(/ (?:[x×@] ?)?(\d+[.,]\d+)$/i);
            if (unit) name = name.slice(0, unit.index);
            if (!unit && / [x×@]$/i.test(name)) issues.push('ambiguous_quantity');
            const prefix = name.match(/^(\d+)\s*(?:[x×*]\s*|\s+)/i);
            const suffix = name.match(/ (?:[x×]\s*(\d+)|(\d+)(?:\s*[x×@])?)$/i);
            if (prefix || suffix) {
              quantity = Number(prefix?.[1] ?? suffix?.[1] ?? suffix?.[2]);
              name = prefix ? name.slice(prefix[0].length) : name.slice(0, suffix?.index);
            }
            unitPrice = unit ? amount(unit[1], currency) : roundToCurrency(price / (quantity || 1), currency);
          }
        }
      }
      if (!name) {
        issues.push('invalid_item');
        continue;
      }
      const checked = checkRow(
        { name, quantity, unitPrice, totalPrice: price, rawLine, vatRate, ...(measurement ? { measurement } : {}) },
        currency,
        issues
      );
      if (checked) items.push(checked);
    }
    const receiptCategory = detectReceiptCategory({
      merchantName,
      rawLines: lines,
      itemNames: items.map((i) => i.name),
    });
    const offers = resolvePromotions(items, currency);
    // Promotion rows consumed above must not move the subtotal boundary.
    if (afterSubtotalStartIndex !== undefined) {
      afterSubtotalStartIndex = offers.items.length - (items.length - afterSubtotalStartIndex);
    }
    const result = normalizeReceiptItemsAndDiscounts({
      items: offers.items,
      receiptCategory,
      currency,
      afterSubtotalStartIndex,
    });
    if (offers.unresolved.length) issues.push('ambiguous_discount');
    result.billDiscounts.forEach(markLoyalty);
    const reconciliation = reconcile(
      result,
      currency,
      issues,
      printed,
      vat == null ? null : major(vat),
      major(additional),
      major(rounding)
    );
    if (offers.unresolved.length) reconciliation.unresolvedPromotions = offers.unresolved;
    const table = text.match(/\bTAVOLO\s*:\s*(\d+)/i);
    const guests = text.match(/\bCOPERTI\s*:\s*(\d+)/i);
    return {
      tableNumber: table ? Number(table[1]) : undefined,
      guestCount: guests ? Number(guests[1]) : undefined,
      ...result,
      merchantName,
      ...(receiptDate ? { date: receiptDate } : {}),
      vatNumber,
      receiptCategory,
      currency,
      rawLines: lines,
      reconciliation,
      total: printed ?? 0,
      subtotal: subtotal ?? major(reconciliation.itemsMinor),
      vatAmount: major(vat ?? 0),
      taxPrinted: vat !== undefined || additional > 0,
      ...(vat !== undefined ? { includedTax: major(vat) } : {}),
      ...(additional > 0 ? { additionalTax: major(additional) } : {}),
      ...(vatBreakdown.length > 0 ? { vatBreakdown } : {}),
    };
  }
}
