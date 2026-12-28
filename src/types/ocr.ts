import { BillDiscount, LineItemMeasurement, ReceiptCategory, VatBreakdownEntry } from './bill';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawOcrLine {
  text: string;
  confidence: number;
  boundingBox?: BoundingBox;
}

export interface ParsedItemCandidate {
  rawLine: string;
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
  confidence: number;
}

export interface ParsedReceiptData {
  reconciliation?: import('../utils/receiptReconciliation').Reconciliation;
  tableNumber?: number;
  guestCount?: number;
  merchantName?: string;
  receiptCategory?: ReceiptCategory;
  vatNumber?: string; // Partita IVA (11 digits in Italy)
  currency: string; // 3-letter ISO 4217 code (e.g. "EUR", "TRY", "USD", "GBP", "CHF")
  date?: string;
  time?: string;
  items: ParsedItemCandidate[];
  billDiscounts?: BillDiscount[];
  discountTotal?: number;
  copertoTotal: number;
  copertoCount: number;
  subtotal: number;
  vatAmount: number;
  taxPrinted?: boolean;
  includedTax?: number;
  additionalTax?: number;
  vatBreakdown?: VatBreakdownEntry[];
  total: number;
  rawLines: string[];
}
