import { fromScaledMinorUnits, roundToCurrency, toScaledMinorUnits } from './formatCurrency';
import {
  allocateProportionalMinorUnits,
  extractDiscountMultiplier,
  extractDiscountProductTokens,
  isDiscountLineCandidate,
  isExplicitCoverOrServiceFee,
  NormalizableReceiptItemInput as Row,
} from './receiptEngine';

const free = /\b(?:\d+\s*[x×]\s*\d+|BOGO|BUY ONE GET ONE|GRATIS|FREE|OMAGGIO|OFFERT|GRATUIT|BEDAVA)\b/i;
const generic =
  /\b(?:MULTI[ -]?BUY|MULTIPLO|BUY \d+ SAVE|PEZZI|ARTICOLI|PI[EÈ]CES|ST[ÜU]CK|UNIDADES|ADET|PCS)\b/i;
const key = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleUpperCase('en')
    .replace(/\s+/g, ' ')
    .trim();
const size = (label: string) =>
  key(label)
    .match(/\b\d+(?:[.,]\d+)?\s*(?:G|KG|ML|CL|L|PZ)\b/)?.[0]
    .replace(/\s/g, '');
function count(label: string) {
  return (
    extractDiscountMultiplier(label.replace(/\b\d+PZ\b/gi, '').replace(/×/g, 'X')) ??
    Number(
      label.match(/\bBUY (\d+) SAVE\b/i)?.[1] ??
        label.match(/\b(\d+) (?:ARTICOLI|PI[EÈ]CES|ST[ÜU]CK|UNIDADES|ADET)\b/i)?.[1] ??
        0
    )
  );
}
export function multiOffer(label: string) {
  return free.test(label) || generic.test(label) || count(label) > 1;
}
const productWords = (label: string) =>
  extractDiscountProductTokens(label).filter(
    (t) => !generic.test(t) && !['BUY', 'SAVE', 'MULTIBUY', 'MULTI', 'MULTIPLO'].includes(t)
  );

// Only at scan ingestion, before IDs or claims exist. Never redistributes stored bills.
export function resolvePromotions(rows: Row[], currency: string) {
  const minor = (v: number) => toScaledMinorUnits(v, currency);
  const major = (v: number) => fromScaledMinorUnits(v, currency);
  const unresolved: { label: string; amount: number }[] = [];
  const result: Row[] = [];
  const source = rows.map((i) => ({ ...i }));

  function apply(label: string, amount: number, pool: Row[], anchor?: Row) {
    const n = count(label);
    if (free.test(label) || n < 2 || n > 100 || !amount || !Number.isInteger(n)) return false;
    const tokens = productWords(label);
    const pack = size(label);
    const matches: Row[] = [];
    let available = 0;
    for (const item of pool) {
      if (
        item.isCoperto ||
        isExplicitCoverOrServiceFee(item.name) ||
        isDiscountLineCandidate(item.name, item.totalPrice) ||
        item.promotionGroup
      )
        continue;
      if (item.discountAmount && (!anchor || item.discountLabel !== label)) continue;
      if (
        !tokens.every((t) =>
          key(item.name)
            .split(/[^A-Z0-9]+/)
            .includes(t)
        ) ||
        (pack && pack !== size(item.name))
      )
        continue;
      if (matches.length && key(item.name) !== key(matches[0].name)) return false;
      matches.push(item);
      available += item.quantity;
      if (!anchor && available >= n) break;
    }
    if (available < n || (anchor && (available !== n || !matches.includes(anchor)))) return false;
    if (!anchor) matches.reverse();
    const gross = (i: Row) => minor(i.discountAmount ? i.originalPrice! : i.totalPrice);
    const price = gross(matches[0]) / matches[0].quantity;
    if (
      !Number.isSafeInteger(price) ||
      price <= 0 ||
      matches.some((i) => gross(i) !== price * i.quantity || i.vatRate !== matches[0].vatRate)
    )
      return false;
    const discount = anchor ? matches.reduce((s, i) => s + minor(i.discountAmount ?? 0), 0) : minor(amount);
    if (discount <= 0 || discount > price * n) return false;
    const shares = allocateProportionalMinorUnits(
      discount,
      Array.from({ length: n }, (_, k) => ({ id: String(k), weight: 1, sortPriority: k }))
    );
    const group =
      'promo_' + (anchor ? source.indexOf(anchor) : source.indexOf(matches[0])) + '_' + result.length;
    let used = 0;
    for (const item of matches) {
      const qty = Math.min(n - used, item.quantity);
      if (qty < item.quantity) {
        // Split just the explicitly eligible units, before the scan becomes a bill.
        const rest = item.quantity - qty;
        result.splice(result.indexOf(item) + 1, 0, {
          ...item,
          quantity: rest,
          totalPrice: major(price * rest),
        });
      }
      let reduction = 0;
      for (let j = 0; j < qty; j++) reduction += shares.get(String(used++)) ?? 0;
      const net = major(price * qty - reduction);
      Object.assign(item, {
        quantity: qty,
        originalPrice: major(price * qty),
        originalUnitPrice: major(price),
        discountAmount: major(reduction),
        discountLabel: label,
        promotionGroup: group,
        totalPrice: net,
        unitPrice: roundToCurrency(net / qty, currency),
      });
    }
    return true;
  }
  // Old proxies may return a whole offer netted against only one of its rows.
  for (const item of source) {
    const label = item.discountLabel;
    if (!item.discountAmount || !label || !multiOffer(label) || item.promotionGroup) continue;
    if (free.test(label) && item.totalPrice === 0 && item.discountAmount === item.originalPrice) continue;
    if (
      !apply(
        label,
        item.discountAmount,
        source.filter((i) => key(i.name) === key(item.name)),
        item
      )
    )
      unresolved.push({ label, amount: item.discountAmount });
  }
  for (const item of source) {
    const adjustment = isDiscountLineCandidate(item.name, item.totalPrice);
    const label =
      adjustment && item.quantity > 1 && !multiOffer(item.name)
        ? item.name + ' ' + item.quantity + 'X'
        : item.name;
    if (adjustment && multiOffer(label)) {
      const amount = Math.abs(item.totalPrice);
      if (amount && !apply(label, amount, [...result].reverse())) unresolved.push({ label, amount });
    } else result.push(item);
  }
  return { items: result, unresolved };
}

export function markLoyalty(discount: import('../types/bill').BillDiscount) {
  if (/\b(?:FIDELITY|LOYALTY|FEDELT[AÀ]|TREUE|FID[EÉ]LIT[EÉ]|FIDELIDAD|SADAKAT)/i.test(discount.label))
    discount.sharing = 'equal';
}
