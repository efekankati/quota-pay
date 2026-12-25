import { BillDiscount, ReceiptCategory } from './bill';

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
  vatRate: number;
  isCoperto: boolean;
  confidence: number;
}

export interface ParsedReceiptData {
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
  total: number;
  rawLines: string[];
}
