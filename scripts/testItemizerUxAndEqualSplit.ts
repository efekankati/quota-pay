import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { BillSession } from '../src/types/bill';
import {
  calculateParticipantShare,
  isEqualSplitModeLocked,
} from '../src/utils/settlementIntegrity';
import { resolveBillReceiptCategory } from '../src/utils/receiptEngine';
import { TRANSLATIONS } from '../src/i18n/translations';

const ROOT = path.resolve(__dirname, '..');

function makeSupermarketBill(): BillSession {
  return {
    id: 'bill_supermarket_test',
    title: 'SUPERMERCATO PORTA ROMANA S.R.L.',
    restaurantName: 'SUPERMERCATO PORTA ROMANA S.R.L.',
    receiptCategory: 'grocery',
    createdAt: '2026-12-26T00:00:00.000Z',
    currency: 'EUR',
    status: 'draft',
    organizerId: 'org_1',
    participants: [
      { id: 'org_1', name: 'Efekan', isOrganizer: true, status: 'pending' },
    ],
    items: [
      {
        id: 'it_pane',
        name: 'PANE INTEGRALE',
        rawText: 'PANE INTEGRALE 2.49',
        quantity: 1,
        unitPrice: 2.49,
        totalPrice: 2.49,
        vatRate: 4,
        isCoperto: false,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
      {
        id: 'it_sacchetto',
        name: 'SACCHETTO BIO SPESA',
        rawText: '3x SACCHETTO BIO SPESA 0.30',
        quantity: 3,
        unitPrice: 0.1,
        totalPrice: 0.3,
        vatRate: 22,
        isCoperto: false,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
      {
        id: 'it_pasta',
        name: 'PASTA ARTIGIANALE',
        rawText: 'PASTA ARTIGIANALE 13.70',
        quantity: 1,
        unitPrice: 13.7,
        totalPrice: 13.7,
        originalPrice: 15.2,
        discountAmount: 1.5,
        vatRate: 4,
        isCoperto: false,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
    ],
    billDiscounts: [{ id: 'd_1', label: 'SCONTO FEDELTA', amount: 0.42 }],
    discountTotal: 0.42,
    copertoPerPerson: 0,
    tipPercentage: 0,
    taxSummary: {
      subtotal: 16.49,
      totalVat: 0,
      copertoTotal: 0,
      serviceCharge: 0,
      discount: 0.42,
      grandTotal: 16.07,
    },
    splitMode: 'by_item',
  };
}

function makeRestaurantBill(): BillSession {
  return {
    id: 'bill_restaurant_test',
    title: 'OSTERIA BRERA MILANO',
    restaurantName: 'OSTERIA BRERA MILANO',
    receiptCategory: 'restaurant',
    createdAt: '2026-12-26T00:00:00.000Z',
    currency: 'EUR',
    status: 'collecting',
    organizerId: 'org_1',
    participants: [
      { id: 'org_1', name: 'Efekan', isOrganizer: true, status: 'pending' },
      { id: 'p_2', name: 'Marco', isOrganizer: false, status: 'pending' },
    ],
    items: [
      {
        id: 'it_coperto',
        name: 'COPERTO',
        rawText: '2x COPERTO 6.00',
        quantity: 2,
        unitPrice: 3.0,
        totalPrice: 6.0,
        vatRate: 10,
        isCoperto: true,
        assignedParticipantIds: [],
        claimedQuantities: {},
      },
      {
        id: 'it_amaro',
        name: 'AMARO MONTENEGRO',
        rawText: '2x AMARO MONTENEGRO 10.00',
        quantity: 2,
        unitPrice: 5.0,
        totalPrice: 10.0,
        vatRate: 10,
        isCoperto: false,
        assignedParticipantIds: ['org_1'],
        claimedQuantities: { org_1: 1 },
      },
      {
        id: 'it_limoncello',
        name: 'LIMONCELLO ARTIGIANALE',
        rawText: '2x LIMONCELLO ARTIGIANALE 10.00',
        quantity: 2,
        unitPrice: 5.0,
        totalPrice: 10.0,
        vatRate: 10,
        isCoperto: false,
        assignedParticipantIds: ['p_2'],
        claimedQuantities: { p_2: 2 },
      },
    ],
    billDiscounts: [{ id: 'd_grp', label: 'SCONTO GRUPPO', amount: 5.0 }],
    discountTotal: 5.0,
    copertoPerPerson: 3.0,
    tipPercentage: 10,
    taxSummary: {
      subtotal: 20.0,
      totalVat: 0,
      copertoTotal: 6.0,
      serviceCharge: 0,
      discount: 5.0,
      grandTotal: 21.0,
    },
    splitMode: 'by_item',
  };
}

function run() {
  // 1. Supermarket category & non-negative share checks
  const grocery = makeSupermarketBill();
  assert.equal(resolveBillReceiptCategory(grocery), 'grocery');

  // Before selecting any item, share must be 0 (never negative even with billDiscounts)
  const groceryEmptyShare = calculateParticipantShare(grocery, 'org_1');
  assert.equal(groceryEmptyShare.totalDue, 0);
  assert.equal(groceryEmptyShare.copertoShare, 0);

  // Select PANE INTEGRALE
  const groceryWithPane: BillSession = {
    ...grocery,
    items: grocery.items.map((it) =>
      it.id === 'it_pane' ? { ...it, assignedParticipantIds: ['org_1'] } : it
    ),
  };
  const paneShare = calculateParticipantShare(groceryWithPane, 'org_1');
  assert.ok(paneShare.itemsShare === 2.49, `expected 2.49 itemsShare, got ${paneShare.itemsShare}`);
  assert.ok(paneShare.copertoShare === 0, 'grocery receipt must not charge coperto');
  assert.ok(paneShare.totalDue > 0 && paneShare.totalDue <= 2.49);

  // Unselect PANE INTEGRALE returns cleanly to 0
  const paneCleared = calculateParticipantShare(grocery, 'org_1');
  assert.equal(paneCleared.totalDue, 0);

  // 2. Restaurant receipt: coperto & discount handled cleanly without negative totals
  const restaurant = makeRestaurantBill();
  assert.equal(resolveBillReceiptCategory(restaurant), 'restaurant');
  const orgRestShare = calculateParticipantShare(restaurant, 'org_1');
  assert.ok(orgRestShare.copertoShare > 0, 'restaurant receipt should include coperto share');
  assert.ok((orgRestShare.discountShare || 0) > 0, 'restaurant receipt should allocate bill discount');
  assert.ok(orgRestShare.totalDue >= 0, 'share must never be negative');

  // 3. Equal Split mode-lock checks
  const draftEvenOnlyOrg: BillSession = {
    ...grocery,
    splitMode: 'even',
    status: 'draft',
    participants: [{ id: 'org_1', name: 'Efekan', isOrganizer: true, status: 'pending' }],
  };
  assert.equal(
    isEqualSplitModeLocked(draftEvenOnlyOrg),
    false,
    'organizer-only draft bill in Equal Split must stay unlocked'
  );

  const evenWithGuest: BillSession = {
    ...draftEvenOnlyOrg,
    participants: [
      { id: 'org_1', name: 'Efekan', isOrganizer: true, status: 'pending' },
      { id: 'p_2', name: 'Sara', isOrganizer: false, status: 'pending' },
    ],
  };
  assert.equal(
    isEqualSplitModeLocked(evenWithGuest),
    true,
    'Equal Split must lock once another guest has joined'
  );

  const evenCollectingOnlyOrg: BillSession = {
    ...draftEvenOnlyOrg,
    status: 'collecting',
  };
  assert.equal(
    isEqualSplitModeLocked(evenCollectingOnlyOrg),
    true,
    'Equal Split must lock when bill status is collecting/settled'
  );

  assert.equal(
    isEqualSplitModeLocked({ ...evenWithGuest, splitMode: 'by_item' }),
    false,
    'by_item mode must never report Equal Split lock'
  );

  // Live equal-share recalculation as guests join
  const share1 = calculateParticipantShare(draftEvenOnlyOrg, 'org_1');
  assert.equal(share1.itemsShare, 16.07);
  const share2Org = calculateParticipantShare(evenWithGuest, 'org_1');
  const share2Guest = calculateParticipantShare(evenWithGuest, 'p_2');
  assert.equal(
    Math.round((share2Org.itemsShare + share2Guest.itemsShare) * 100),
    1607,
    'equal split shares must sum exactly to grand total'
  );

  const evenWithThree: BillSession = {
    ...evenWithGuest,
    participants: [
      ...evenWithGuest.participants,
      { id: 'p_3', name: 'Luca', isOrganizer: false, status: 'pending' },
    ],
  };
  const s3a = calculateParticipantShare(evenWithThree, 'org_1').itemsShare;
  const s3b = calculateParticipantShare(evenWithThree, 'p_2').itemsShare;
  const s3c = calculateParticipantShare(evenWithThree, 'p_3').itemsShare;
  assert.equal(Math.round((s3a + s3b + s3c) * 100), 1607);
  assert.ok(s3a < share2Org.itemsShare, 'equal share must decrease as new guests join');

  // 4. Static UI source assertions
  const itemizerSrc = fs.readFileSync(
    path.join(ROOT, 'src/screens/ItemizerScreen.tsx'),
    'utf8'
  );
  const lineItemSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/itemizer/LineItemRow.tsx'),
    'utf8'
  );
  const guestClaimSrc = fs.readFileSync(
    path.join(ROOT, 'src/screens/GuestClaimScreen.tsx'),
    'utf8'
  );
  const summarySrc = fs.readFileSync(
    path.join(ROOT, 'src/components/payment/SplitCalculationSummary.tsx'),
    'utf8'
  );

  // Header & inline title pill removal
  assert.ok(
    itemizerSrc.includes("showBack={Platform.OS === 'web'}"),
    'ItemizerScreen must hide back button on native mobile'
  );
  assert.ok(
    !itemizerSrc.includes('itemizer-edit-title-btn'),
    'ItemizerScreen must not render inline editable merchant name pill'
  );
  assert.ok(
    guestClaimSrc.includes("showBack={Platform.OS === 'web' && canShowBackToApp}"),
    'GuestClaimScreen must hide back button on native mobile'
  );

  // No hardcoded English strings
  assert.ok(!itemizerSrc.includes('Coperto &amp; fees'), 'No hardcoded Coperto & fees');
  assert.ok(!itemizerSrc.includes("'Proportional'"), 'No hardcoded Proportional');
  assert.ok(!itemizerSrc.includes("'Equal Split'"), 'No hardcoded Equal Split');
  assert.ok(!lineItemSrc.includes('x tot.'), 'No redundant x tot. badge in LineItemRow');

  // Item name 2-line wrap & discount metadata
  assert.ok(lineItemSrc.includes('numberOfLines={2}'), 'LineItemRow must allow 2 lines for item names');
  assert.ok(lineItemSrc.includes('discountBadge'), 'LineItemRow must show discount badge');
  assert.ok(guestClaimSrc.includes('numberOfLines={2}'), 'GuestClaimScreen item name must allow 2 lines');

  // Equal Split UX: hide filter bar & empty state in even mode, include read-only disclosure
  assert.ok(
    itemizerSrc.includes("splitMode !== 'even' && ("),
    'ItemizerScreen must hide filter bar when splitMode is even'
  );
  assert.ok(
    itemizerSrc.includes("splitMode === 'even' ? undefined : ("),
    'ItemizerScreen must hide empty state when splitMode is even'
  );
  assert.ok(
    itemizerSrc.includes('itemizer-even-readonly-items-toggle'),
    'ItemizerScreen must include collapsed read-only items toggle'
  );
  assert.ok(
    guestClaimSrc.includes('guest-even-split-participants'),
    'GuestClaimScreen must show participant list in Equal Split mode'
  );
  assert.ok(
    guestClaimSrc.includes('guest-even-readonly-items-toggle'),
    'GuestClaimScreen must include collapsed read-only items toggle'
  );

  // Filter pill overflow fix: horizontal ScrollView
  assert.ok(
    itemizerSrc.includes('styles.filterBarScroll'),
    'ItemizerScreen filter bar must use horizontal ScrollView'
  );
  assert.ok(
    guestClaimSrc.includes('styles.filterBarScroll'),
    'GuestClaimScreen filter bar must use horizontal ScrollView'
  );

  // Category-aware coperto visibility
  assert.ok(
    itemizerSrc.includes('isRestaurantBill && (bill.taxSummary.copertoTotal || 0) > 0'),
    'ItemizerScreen must gate CopertoBanner to restaurant receipts with coperto > 0'
  );
  assert.ok(
    summarySrc.includes('isRestaurantBill && share.copertoShare > 0'),
    'SplitCalculationSummary must gate Coperto row to restaurant receipts with copertoShare > 0'
  );

  // Neutral footer wording (no Yemekler / Piatti / Platos / Speisen / Plats)
  assert.ok(TRANSLATIONS.tr.itemizerBreakdownSubtitle.startsWith('Kalemler:'));
  assert.ok(TRANSLATIONS.en.itemizerBreakdownSubtitle.startsWith('Items:'));
  assert.ok(TRANSLATIONS.it.itemizerBreakdownSubtitle.startsWith('Articoli:'));
  assert.ok(TRANSLATIONS.es.itemizerBreakdownSubtitle.startsWith('Artículos:'));
  assert.ok(TRANSLATIONS.de.itemizerBreakdownSubtitle.startsWith('Posten:'));
  assert.ok(TRANSLATIONS.fr.itemizerBreakdownSubtitle.startsWith('Articles :'));

  console.log('All itemizer UX, category-aware cards, Equal Split lock, and overflow checks passed!');
}

run();
