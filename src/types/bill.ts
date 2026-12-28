export type SplitStrategy = 'by_item' | 'even' | 'custom_shares';

export type ReceiptCategory =
  | 'restaurant'
  | 'grocery'
  | 'fuel_travel'
  | 'activity'
  | 'retail'
  | 'other';

export type ParticipantPaymentStatus =
  | 'unpaid'
  | 'pending'
  | 'pending_confirmation'
  | 'paid'
  | 'processing'
  | 'failed';

export type P2PPaymentMethod = 'revolut' | 'paypal' | 'wise' | 'sepa' | 'cash';

export interface Participant {
  id: string;
  name: string;
  phone?: string;
  avatarUrl?: string;
  userId?: string;
  email?: string;
  joinedAt?: string;
  isOrganizer: boolean;
  status: ParticipantPaymentStatus;
  paid?: boolean;
  paidAmount?: number;
  /** ISO 4217 currency code in which `paidAmount` was actually paid or reported. */
  paidCurrency?: string;
  /** Manual organizer allocation, distinct from a recorded payment. */
  autoCovered?: boolean;
  seatKeyHash?: string;
  /** Server-assigned seat generation and last claim revision. */
  membershipId?: string;
  claimRevision?: number;
  openSeat?: boolean;
  paidAt?: string;
  previouslyPaidAmount?: number;
  /** ISO 4217 currency code of `previouslyPaidAmount`. */
  previouslyPaidCurrency?: string;
  previousPaidAt?: string;
  previousPaymentStatus?: 'paid' | 'pending_confirmation';
  previousPaymentMethod?: 'apple_pay' | 'google_pay' | 'satispay' | 'cash' | 'card' | 'sepa_iban' | P2PPaymentMethod;
  needsAdjustment?: boolean;
  adjustmentReason?: string;
  paymentMethod?: 'apple_pay' | 'google_pay' | 'satispay' | 'cash' | 'card' | 'sepa_iban' | P2PPaymentMethod;
  paymentMethodUsed?: P2PPaymentMethod;
  splitId?: string;
  owedAmount?: number;
}

export interface BillDiscount {
  sharing?: 'equal';
  id: string;
  label: string;
  amount: number; // Positive discount magnitude in bill currency (e.g. 2.50 for -€2.50)
  rawText?: string;
}

export interface LineItemMeasurement {
  value: number;
  unit: string;
  unitPrice: number;
  rawUnit?: string;
  precision?: number;
}

export interface VatBreakdownEntry {
  rate: number;
  taxAmount: number;
  netAmount?: number;
  grossAmount?: number;
  inclusive?: boolean;
}

export interface LineItem {
  id: string;
  name: string;
  rawText: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  originalUnitPrice?: number;
  originalPrice?: number;
  discountAmount?: number;
  discountLabel?: string;
  promotionGroup?: string;
  measurement?: LineItemMeasurement;
  vatRate?: number | null; // e.g. 10 for 10% IVA
  isCoperto: boolean; // Italian cover charge
  assignedParticipantIds: string[]; // List of participant IDs sharing this item
  claimedQuantities?: Record<string, number>; // participantId -> count of units claimed (e.g. { 'user_me': 1, 'p_marco': 1 })
}

export interface ItalianTaxSummary {
  // Presence identifies separate adjustments. Legacy scans folded these into serviceCharge.
  receiptRounding?: number;
  // Fixed charge retained after a structural edit invalidates its VAT classification.
  unverifiedAdjustment?: number;
  totalSource?: 'printed' | 'corrected' | 'accepted_calculation';
  subtotal: number;
  totalVat: number;
  copertoTotal: number;
  serviceCharge: number;
  discount: number;
  grandTotal: number;
  taxPrinted?: boolean;
  includedTax?: number;
  additionalTax?: number;
  vatBreakdown?: VatBreakdownEntry[];
}

export interface BillGroup {
  id: string;
  name: string;
  emoji?: string;
  createdAt: string;
}

export interface BillSession {
  /** Monotonic CAS counters. Device timestamps never confer membership. */
  syncRevision?: number;
  hostRevision?: number;
  hostWriteId?: string;
  /** Returned only by the invitation endpoint, never stored in the shared parent. */
  viewer?: { role: 'guest' | 'unbound'; participantId?: string; account: string | null };
  id: string;
  title: string; // e.g. "Osteria da Fortunata - Roma"
  restaurantName: string;
  receiptCategory?: ReceiptCategory;
  receiptDate?: string; // Verified receipt date in YYYY-MM-DD format
  createdAt: string;
  currency: string; // "EUR", "USD", "GBP", "CHF", "TRY", "PLN", "CAD", "AUD", "JPY"
  originalCurrency?: string;
  exchangeRate?: number;
  convertedAt?: string;
  status: 'draft' | 'itemizing' | 'collecting' | 'settled';
  organizerId: string;
  groupId?: string;
  groupName?: string;
  participants: Participant[];
  items: LineItem[];
  billDiscounts?: BillDiscount[];
  discountTotal?: number;
  copertoPerPerson: number;
  tipPercentage: number;
  tipCustomAmount?: number;
  taxSummary: ItalianTaxSummary;
  receiptImageUrl?: string;
  receiptImageWidth?: number;
  receiptImageHeight?: number;
  receiptImageAspectRatio?: number;
  notes?: string;
  splitMode?: 'even' | 'by_item';
  manualTotalAmount?: number;
  includedParticipantIds?: string[];
  removedParticipantIds?: Record<string, string>;
  structuralUpdatedAt?: string;
  isManual?: boolean;
  organizerPayoutUpdatedAt?: string;
  organizerIban?: string;
  organizerBankName?: string;
  organizerAccountHolder?: string;
  organizerRevolutTag?: string;
  organizerPaypalUsername?: string;
  organizerWiseTag?: string;
}

export interface UserShareBreakdown {
  participantId: string;
  itemsShare: number;
  copertoShare: number;
  discountShare?: number;
  vatShare: number;
  tipShare: number;
  totalDue: number;
  claimedItemCount: number;
}

export interface CurrencyBalanceSummary {
  currency: string;
  toCollect: number;
  settled: number;
  totalVolume: number;
  toCollectMinor: number;
  settledMinor: number;
  totalVolumeMinor: number;
  billCount: number;
}

export interface TotalBalancesResult {
  byCurrency: Record<string, CurrencyBalanceSummary>;
  currencies: CurrencyBalanceSummary[];
}

export type Bill = BillSession;
