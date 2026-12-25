import assert from 'node:assert/strict';
import type { LineItem } from '../src/types/bill';

// Stub react-native & expo modules before importing app stores in Node
// eslint-disable-next-line @typescript-eslint/no-var-requires
const NodeModule = require('module');
const originalLoad = NodeModule._load;
NodeModule._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android' },
      NativeModules: {},
      AppState: {
        currentState: 'active',
        addEventListener: () => ({ remove: () => {} }),
      },
    };
  }
  if (request === 'expo-modules-core') {
    return { requireOptionalNativeModule: () => null };
  }
  if (request === 'expo-web-browser') {
    return {
      maybeCompleteAuthSession: () => ({ type: 'dismiss' }),
      openAuthSessionAsync: async () => ({ type: 'cancel' }),
    };
  }
  if (request === 'expo-auth-session') {
    return {
      makeRedirectUri: ({ scheme, path: p }: { scheme?: string; path?: string }) =>
        `${scheme || 'quota'}://${p || 'auth/callback'}`,
    };
  }
  if (request === 'expo-constants') {
    return { default: { expoConfig: {} }, expoConfig: {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useBillStore } = require('../src/store/useBillStore') as typeof import('../src/store/useBillStore');

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

console.log('=======================================================================');
console.log('TESTING VERIFICATION SCREEN ITEM DELETE, UNDO & CATEGORY RECALCULATION');
console.log('=======================================================================');

// Build a 37-item grocery receipt fixture (with Tier A item discounts + Tier B bill discount)
function buildLongGroceryItems(): LineItem[] {
  const items: LineItem[] = [
    {
      id: 'item_olio',
      name: 'OLIO EXTRA VERGINE 1L',
      rawText: 'OLIO EXTRA VERGINE 1L 8.90',
      quantity: 1,
      unitPrice: 7.4,
      totalPrice: 7.4,
      originalUnitPrice: 8.9,
      originalPrice: 8.9,
      discountAmount: 1.5,
      discountLabel: 'SCONTO PROMO OLIO',
      vatRate: 4,
      isCoperto: false,
      assignedParticipantIds: [],
    },
    {
      id: 'item_patatine',
      name: 'PATATINE CLASSICHE 150G',
      rawText: 'PATATINE CLASSICHE 150G 1.95',
      quantity: 1,
      unitPrice: 1.65,
      totalPrice: 1.65,
      originalUnitPrice: 1.95,
      originalPrice: 1.95,
      discountAmount: 0.3,
      discountLabel: 'SCONTO 2X PATATINE',
      vatRate: 10,
      isCoperto: false,
      assignedParticipantIds: [],
    },
    {
      id: 'item_bag',
      name: 'SACCHETTO BIO SPESA',
      rawText: 'SACCHETTO BIO SPESA 0.20',
      quantity: 1,
      unitPrice: 0.2,
      totalPrice: 0.2,
      vatRate: 22,
      isCoperto: false,
      assignedParticipantIds: [],
    },
  ];

  for (let i = 4; i <= 37; i++) {
    items.push({
      id: `item_groc_${i}`,
      name: `PRODOTTO ALIMENTARE #${i}`,
      rawText: `PRODOTTO ALIMENTARE #${i} 2.00`,
      quantity: 1,
      unitPrice: 2.0,
      totalPrice: 2.0,
      vatRate: 10,
      isCoperto: false,
      assignedParticipantIds: [],
    });
  }
  return items;
}

const longItems = buildLongGroceryItems();
// Sum: 7.40 + 1.65 + 0.20 + 34 * 2.00 = 77.25
// Bill discount: 2.50 -> Net grandTotal = 74.75
const store = useBillStore.getState();

const billId = store.createBill(
  'Bill: SUPERMERCATO PORTA ROMANA S.R.L.',
  'SUPERMERCATO PORTA ROMANA S.R.L.',
  { id: 'user_me', name: 'Efekan', isOrganizer: true, status: 'pending' },
  {
    currency: 'EUR',
    receiptCategory: 'grocery',
    initialItems: longItems,
    billDiscounts: [{ id: 'disc_fidelity', label: 'SCONTO CARTA FIDELITY', amount: 2.5 }],
    discountTotal: 2.5,
    copertoTotal: 0,
    grandTotal: 74.75,
  }
);

runTest('37-item grocery receipt initializes with exact items, locked discount, and zero coperto', () => {
  const bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(bill.items.length, 37);
  assert.equal(bill.receiptCategory, 'grocery');
  assert.equal(bill.taxSummary.copertoTotal, 0);
  assert.equal(bill.discountTotal, 2.5);
  assert.equal(bill.billDiscounts?.length, 1);
  assert.equal(bill.taxSummary.grandTotal, 74.75);
});

runTest('Deleting SACCHETTO BIO SPESA €0.20 recalculates grandTotal while preserving locked billDiscounts', () => {
  const before = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const bagIndex = before.items.findIndex((it) => it.id === 'item_bag');
  const bagItem = before.items[bagIndex];
  assert.equal(bagIndex, 2);

  useBillStore.getState().deleteLineItem(billId, 'item_bag');

  const after = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(after.items.length, 36);
  assert.equal(after.items.some((it) => it.id === 'item_bag'), false);
  assert.equal(after.billDiscounts?.length, 1);
  assert.equal(after.billDiscounts?.[0].amount, 2.5);
  assert.equal(after.taxSummary.discount, 2.5);
  assert.equal(after.taxSummary.grandTotal, 74.55);

  // Undo via restoreLineItem
  useBillStore.getState().restoreLineItem(billId, bagItem, bagIndex);
  const restored = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(restored.items.length, 37);
  assert.equal(restored.items[2].id, 'item_bag');
  assert.equal(restored.taxSummary.grandTotal, 74.75);
});

runTest('Deleting and restoring an item-discounted line preserves originalPrice and discountAmount', () => {
  const before = useBillStore.getState().bills.find((b) => b.id === billId)!;
  const olioItem = before.items[0];
  assert.equal(olioItem.originalPrice, 8.9);
  assert.equal(olioItem.discountAmount, 1.5);

  useBillStore.getState().deleteLineItem(billId, 'item_olio');
  const afterDelete = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(afterDelete.taxSummary.grandTotal, 67.35);

  useBillStore.getState().restoreLineItem(billId, olioItem, 0);
  const afterRestore = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(afterRestore.items[0].id, 'item_olio');
  assert.equal(afterRestore.items[0].originalPrice, 8.9);
  assert.equal(afterRestore.items[0].discountAmount, 1.5);
  assert.equal(afterRestore.items[0].totalPrice, 7.4);
  assert.equal(afterRestore.taxSummary.grandTotal, 74.75);
});

runTest('Switching category from grocery to restaurant and back preserves math and hides coperto on grocery', () => {
  useBillStore.getState().setReceiptCategory(billId, 'restaurant');
  let bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(bill.receiptCategory, 'restaurant');
  assert.equal(bill.taxSummary.copertoTotal, 0);

  useBillStore.getState().addItemToBill(billId, {
    name: 'Coperto',
    quantity: 2,
    unitPrice: 3.0,
    isCoperto: true,
  });
  bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(bill.taxSummary.copertoTotal, 6.0);
  assert.equal(bill.taxSummary.grandTotal, 80.75);

  // Switch back to grocery -> coperto flag stripped & copertoTotal zeroed
  useBillStore.getState().setReceiptCategory(billId, 'grocery');
  bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
  assert.equal(bill.receiptCategory, 'grocery');
  assert.equal(bill.taxSummary.copertoTotal, 0);
  assert.equal(bill.items.some((it) => it.isCoperto), false);
});

// Cleanup test bill
useBillStore.getState().deleteBill(billId);
console.log('\nALL VERIFICATION DELETE, UNDO & CATEGORY RECALCULATION TESTS PASSED!');
