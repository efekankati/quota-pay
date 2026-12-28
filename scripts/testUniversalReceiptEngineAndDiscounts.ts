// Comprehensive unit test suite for:
// 1. Universal Receipt Category Classification & Coperto Hardening (`SUPERMERCATO PORTA ROMANA S.R.L.` 37-line fixture)
// 2. Smart Two-Tier Discount Normalization (Tier A item-linked promos + Tier B proportional/equal bill-wide discounts)
// 3. `OSTERIA BRERA MILANO` restaurant fixture (Coperto €24.00, Sconto Gruppo -€10.00, zero negative shares)
// 4. Paid-Participant Reset Warning Guard ("Aktif hesap güncellensin mi?" never fires for organizer or unaffected guests)
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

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

process.env.EXPO_PUBLIC_SUPABASE_URL = 'offline_test_mode';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = '';
process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';

let passed = 0;
let failed = 0;

function assert(condition: unknown, label: string): void {
  if (!condition) {
    console.error(`FAIL: ${label}`);
    failed += 1;
  } else {
    console.log(`PASS: ${label}`);
    passed += 1;
  }
}

function assertEq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    console.error(
      `FAIL: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
    failed += 1;
  } else {
    console.log(`PASS: ${label}`);
    passed += 1;
  }
}

function assertClose(actual: number, expected: number, label: string, eps = 0.001): void {
  if (Math.abs(actual - expected) > eps) {
    console.error(`FAIL: ${label} — expected ${expected.toFixed(2)}, got ${actual.toFixed(2)}`);
    failed += 1;
  } else {
    console.log(`PASS: ${label}`);
    passed += 1;
  }
}

// ---------------------------------------------------------------------------
// Exact 37-line Italian Supermarket Fixture: SUPERMERCATO PORTA ROMANA S.R.L.
// Gross positive items: €99.97
// Tier A item promos: SCONTO PROMO OLIO (-€1.50), SCONTO 2X PATATINE (-€0.60) -> Net items = €97.87
// Tier B loyalty discount: SCONTO CARTA FIDELITY (-€2.50) -> Net receipt total = €95.37
// ---------------------------------------------------------------------------
const SUPERMERCATO_PORTA_ROMANA_37_LINES: string[] = [
  'SUPERMERCATO PORTA ROMANA S.R.L.',
  'CORSO DI PORTA ROMANA 112 - 20122 MILANO',
  'PARTITA IVA: 04829100964',
  'DOCUMENTO COMMERCIALE di vendita',
  'PANE INTEGRALE 400G 2,45',
  'LATTE FRESCO INTERO 1L 1,89',
  'UOVA BIOLOGICHE 6PZ 3,20',
  'PARMIGIANO REGGIANO 24M 300G 7,50',
  'PROSCIUTTO CRUDO PARMA 150G 5,90',
  'MOZZARELLA DI BUFALA DOP 4,80',
  'OLIO EXTRA VERGINE 1L 8,90',
  'SCONTO PROMO OLIO -1,50',
  'PASTA DI SEMOLA RUMMO 500G 1,49',
  'PASTA DI SEMOLA RUMMO 500G 1,49',
  'PASSATA DI POMODORO MUTTI 700G 1,85',
  'TONNO ALL OLIO DI OLIVA 3X80G 4,60',
  'PATATINE CLASSICHE 150G 1,95',
  'PATATINE CLASSICHE 150G 1,95',
  'SCONTO 2X PATATINE -0,60',
  'BISCOTTI FROLLINI MULINO 2,35',
  'CAFFE MACINATO LAVAZZA 250G 4,25',
  'YOGURT GRECO BIANCO 500G 3,40',
  'PETTO DI POLLO FILENI 450G 6,80',
  'SALMONE AFFUMICATO NORVEGESE 7,90',
  'INSALATA MISTA LAVATA 200G 1,75',
  'POMODORINI DATTERINI 500G 2,95',
  'MELE GOLDEN TRENTINO 1KG 2,60',
  'ACQUA NATURALE SANT ANNA 6X1.5L 3,30',
  'VINO CHIANTI CLASSICO DOCG 11,50',
  'DETERSIVO PIATTI ECOLOGICO 2,75',
  'CARTA CASA ASSORBENTE 4 ROTOLI 2,45',
  'SUBTOTALE 97,87',
  'SCONTO CARTA FIDELITY -2,50',
  'TOTALE EURO 95,37',
  'DI CUI IVA 10% 8,67',
  'PAGAMENTO ELETTRONICO 95,37',
  'GRAZIE E ARRIVEDERCI',
];

// ---------------------------------------------------------------------------
// Exact Milanese Restaurant Fixture: OSTERIA BRERA MILANO
// 8 Coperto x €3.00 = €24.00, standalone PANE CASERECCIO = €4.00 (NOT coperto),
// Food & wine = €182.00 + €4.00 = €186.00; Gross = €210.00;
// Tier B group discount: SCONTO GRUPPO (-€10.00) -> Net total = €200.00
// ---------------------------------------------------------------------------
const OSTERIA_BRERA_MILANO_LINES: string[] = [
  'OSTERIA BRERA MILANO',
  'VIA SOLFERINO 25 - 20121 MILANO',
  'P.IVA 09384710962',
  'DOCUMENTO COMMERCIALE di vendita',
  '8 COPERTO 24,00',
  '1 PANE CASERECCIO CESTINO 4,00',
  '2 RISOTTO ALLA MILANESE 36,00',
  '2 COTTOLETTA ALLA MILANESE 56,00',
  '1 OSSO BUCO CON GREMOLADA 28,00',
  '1 TAGLIERE SALUMI E FORMAGGI 22,00',
  '2 VINO FRANCIACORTA DOCG 24,00',
  '2 TIRAMISU DELLA CASA 16,00',
  'SUBTOTALE 210,00',
  'SCONTO GRUPPO -10,00',
  'TOTALE COMPLESSIVO 200,00',
  'DI CUI IVA 10% 18,18',
  'PAGAMENTO ELETTRONICO 200,00',
  'GRAZIE E ARRIVEDERCI',
];

async function runSuite(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-universal-receipt-test-'));
  console.log('=======================================================================');
  console.log('TESTING UNIVERSAL RECEIPT ENGINE, TWO-TIER DISCOUNTS & WARNING GUARDS');
  console.log('=======================================================================\n');

  try {
    const storageMod = await import('../src/services/storage/persistentStorage');
    storageMod.configureNodeTestStorageDir(tempDir, fs as any, path as any);

    const { ReceiptParser } = await import('../src/services/ocr/ReceiptParser');
    const { GeminiReceiptService } = await import('../src/services/ai/GeminiReceiptService');
    const {
      detectReceiptCategory,
      isExplicitCoverOrServiceFee,
      resolveBillReceiptCategory,
    } = await import('../src/utils/receiptEngine');
    const {
      calculateParticipantShare,
      getAffectedSettledParticipants,
      shouldTriggerPaidParticipantWarning,
    } = await import('../src/utils/settlementIntegrity');
    const { convertBillAmounts } = await import('../src/services/currency/ExchangeRateService');
    const { DeepLinkService } = await import('../src/services/deepLink/DeepLinkService');
    const { BillSyncService } = await import('../src/services/sync/BillSyncService');
    const { useAuthStore } = await import('../src/store/useAuthStore');
    const { useBillStore } = await import('../src/store/useBillStore');

    const organizerUser = {
      id: 'user_efekan',
      email: 'efekan@quotapay.me',
      fullName: 'Efekan KATI',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    useAuthStore.setState({
      user: organizerUser as any,
      isAuthenticated: true,
      isResolvingSession: false,
    });
    useBillStore.setState({
      ownerUserId: organizerUser.id,
      bills: [],
      deletedBillIds: {},
      pendingDeleteIds: [],
      pendingUpsertIds: [],
    });

    // =========================================================================
    // Offline integration through the real proxy response decoder, scan adapter and store.
    const { parseReceiptResponse } = await import('../server/src/geminiProxy');
    const { calculateBillAllocation } = await import('../src/utils/settlementIntegrity');
    const meal = { name: 'Soup', quantity: 1, unitPrice: 10, totalPrice: 10, vatRate: 0 };
    const structured = {
      restaurantName: 'Cafe',
      currency: 'USD',
      items: [meal],
      total: 10.8,
      additionalTax: 0.8,
    };
    const decode = (data: unknown) =>
      GeminiReceiptService.normalizeReceiptResult(parseReceiptResponse(JSON.stringify(data)));
    for (const bad of ['{', 'null', '{"items":[null]}', '{"items":[{"name":"bad","quantity":0}]}']) {
      let rejected = false;
      try {
        parseReceiptResponse(bad);
      } catch {
        rejected = true;
      }
      assert(rejected, 'Proxy rejects malformed or incomplete input');
    }
    const missing = decode({ ...structured, total: null });
    assertEq(missing.reconciliation?.printedTotal, null, 'No synthetic grand total');
    assert(missing.reconciliation?.issues.includes('missing_total'), 'Missing total requires review');
    const mismatch = decode({ ...structured, total: 8, additionalTax: 0 });
    assertEq(mismatch.discountTotal, 0, 'No manufactured discount');
    let blocked = false;
    try {
      GeminiReceiptService.toLineItems(mismatch);
    } catch {
      blocked = true;
    }
    assert(blocked, 'Unresolved receipts cannot enter allocation');
    const weighted = decode({
      ...structured,
      items: [{ ...meal, quantity: 0.75, unitPrice: 12, totalPrice: 9, vatRate: null }],
      total: 9,
      additionalTax: 0,
    });
    const weightItem = GeminiReceiptService.toLineItems(weighted)[0];
    assertEq(weightItem.quantity, 1, 'Weight uses a single claimable line');
    assertEq(weightItem.totalPrice, 9, 'Weight preserves extended amount');
    assertEq(weightItem.vatRate, null, 'Explicit unknown VAT preserved');
    assert(weightItem.rawText.includes('0.75'), 'Printed weight evidence retained');
    const net = decode({
      ...structured,
      items: [{ ...meal, originalPrice: 12, discountAmount: 2, discountLabel: 'Coupon' }],
      billDiscounts: [{ label: 'Coupon', amount: 2 }],
      additionalTax: 0,
      total: 10,
    });
    assert(
      net.reconciliation?.issues.includes('ambiguous_discount'),
      'Duplicate item and bill reduction requires review'
    );
    const repeated = decode({
      ...structured,
      billDiscounts: [
        { label: 'Coupon', amount: 1 },
        { label: 'Coupon', amount: 1 },
      ],
      total: 8,
      additionalTax: 0,
    });
    assertEq(repeated.discountTotal, 2, 'Two printed coupons preserved');
    const scanResult = decode({
      ...structured,
      items: [meal, { ...meal, name: 'CONTANTI' }, { ...meal, name: 'IVA' }],
    });
    const imported = GeminiReceiptService.toLineItems(scanResult);
    assertEq(imported.length, 1, 'Exclude payment and VAT rows');
    assertEq(imported[0].vatRate, 0, 'Zero survives the proxy and conversion');
    const opts = {
      currency: 'USD',
      initialItems: imported,
      grandTotal: 10.8,
      scan: scanResult.reconciliation,
    };
    const owner = {
      id: organizerUser.id,
      name: organizerUser.fullName,
      isOrganizer: true,
      status: 'pending' as const,
    };
    const id = useBillStore.getState().createBill('Tax test', 'Cafe', owner, opts);
    useBillStore.getState().setItems(id, imported, 0, 10.8, opts);
    const current = () => useBillStore.getState().bills.find((b) => b.id === id)!;
    assertEq(current().taxSummary.totalVat, 0.8, 'Exclusive tax stored once');
    useBillStore.getState().toggleItemAssignment(id, imported[0].id, owner.id);
    assertEq(
      calculateBillAllocation(current()).byParticipantId[owner.id].totalDueMinor,
      1080,
      'Exclusive tax allocated once'
    );
    useBillStore
      .getState()
      .addItemToBill(id, { name: 'Tea', quantity: 3, unitPrice: 3.33, totalPrice: 10 });
    assertEq(current().taxSummary.grandTotal, 20.8, 'Manual line total survives indivisible price');
    useBillStore.getState().updateLineItem(id, current().items[1].id, { name: 'Green tea' });
    assertEq(current().taxSummary.grandTotal, 20.8, 'Renaming keeps extended amount');

    // SUITE 1: SUPERMERCATO PORTA ROMANA S.R.L. (37-line Grocery Fixture)
    // =========================================================================
    console.log('=== 1. SUPERMERCATO PORTA ROMANA S.R.L. (37-Line Grocery Receipt) ===');
    assertEq(
      SUPERMERCATO_PORTA_ROMANA_37_LINES.length,
      37,
      'Supermercato Porta Romana fixture has exact 37 lines'
    );

    const parsedGrocery = ReceiptParser.parse(SUPERMERCATO_PORTA_ROMANA_37_LINES);
    assertEq(
      parsedGrocery.receiptCategory,
      'grocery',
      'Supermercato Porta Romana classified as grocery'
    );
    assertClose(parsedGrocery.copertoTotal, 0, 'Grocery receipt has copertoTotal === 0');
    assertEq(parsedGrocery.copertoCount, 0, 'Grocery receipt has copertoCount === 0');
    assert(
      parsedGrocery.items.every((it) => it.isCoperto === false),
      'Zero items on grocery receipt are marked isCoperto'
    );
    assert(
      parsedGrocery.items.every((it) => it.totalPrice > 0 && it.unitPrice > 0),
      'Zero negative or zero-price discount lines exist in claimable items'
    );
    assert(
      !parsedGrocery.items.some((it) => /sconto|fidelity|promo/i.test(it.name)),
      'No SCONTO/PROMO/FIDELITY lines remain in claimable items'
    );

    const paneItem = parsedGrocery.items.find((it) => /pane integrale/i.test(it.name));
    assert(Boolean(paneItem), 'PANE INTEGRALE 400G extracted as normal line item');
    assertEq(paneItem?.isCoperto, false, 'PANE INTEGRALE 400G is NOT misclassified as coperto');
    assertClose(paneItem?.totalPrice || 0, 2.45, 'PANE INTEGRALE 400G price is €2.45');

    const olioItem = parsedGrocery.items.find((it) => /olio extra vergine/i.test(it.name));
    assert(Boolean(olioItem), 'OLIO EXTRA VERGINE 1L present in items');
    assertClose(
      olioItem?.totalPrice || 0,
      7.4,
      'OLIO EXTRA VERGINE 1L reduced from €8.90 to €7.40 by SCONTO PROMO OLIO'
    );
    assertClose(olioItem?.originalPrice || 0, 8.9, 'OLIO stores originalPrice === €8.90');
    assertClose(olioItem?.discountAmount || 0, 1.5, 'OLIO stores discountAmount === €1.50');

    const patatineItems = parsedGrocery.items.filter((it) => /patatine classiche/i.test(it.name));
    assertEq(patatineItems.length, 2, 'Both PATATINE CLASSICHE 150G lines preserved');
    patatineItems.forEach((pat, idx) => {
      assertClose(
        pat.totalPrice,
        1.65,
        `PATATINE line ${idx + 1} reduced from €1.95 to €1.65 (-€0.30 split from SCONTO 2X PATATINE)`
      );
      assertClose(pat.originalPrice || 0, 1.95, `PATATINE line ${idx + 1} originalPrice === €1.95`);
      assertClose(
        pat.discountAmount || 0,
        0.3,
        `PATATINE line ${idx + 1} discountAmount === €0.30`
      );
    });

    assertEq(
      parsedGrocery.billDiscounts?.length,
      1,
      'SCONTO CARTA FIDELITY moved to Tier B billDiscounts (not matched to CARTA CASA paper towels!)'
    );
    assertClose(
      parsedGrocery.billDiscounts?.[0]?.amount || 0,
      2.5,
      'billDiscounts[0] amount is €2.50'
    );
    assertClose(parsedGrocery.discountTotal || 0, 2.5, 'discountTotal is €2.50');
    assertClose(parsedGrocery.total, 95.37, 'Net receipt total equals €95.37');

    const itemsNetSum =
      Math.round(parsedGrocery.items.reduce((s, it) => s + it.totalPrice, 0) * 100) / 100;
    assertClose(itemsNetSum, 97.87, 'Net claimable items sum equals €97.87');
    assertClose(
      itemsNetSum - (parsedGrocery.discountTotal || 0),
      95.37,
      'Net items (€97.87) minus billDiscounts (€2.50) equals exact €95.37 total'
    );

    // Also test GeminiReceiptService post-parse normalizer when LLM misclassified PANE as coperto & emitted negative SCONTO items
    const rawLlmSupermercato = {
      restaurantName: 'SUPERMERCATO PORTA ROMANA S.R.L.',
      receiptCategory: 'restaurant' as const, // Simulated LLM hallucination!
      currency: 'EUR',
      items: [
        {
          name: 'PANE INTEGRALE 400G',
          quantity: 1,
          unitPrice: 2.45,
          totalPrice: 2.45,
          isCoperto: true, // Simulated LLM bug!
        },
        {
          name: 'OLIO EXTRA VERGINE 1L',
          quantity: 1,
          unitPrice: 8.9,
          totalPrice: 8.9,
          isCoperto: false,
        },
        {
          name: 'SCONTO PROMO OLIO',
          quantity: 1,
          unitPrice: -1.5,
          totalPrice: -1.5,
          isCoperto: false,
        },
        {
          name: 'PATATINE CLASSICHE 150G',
          quantity: 1,
          unitPrice: 1.95,
          totalPrice: 1.95,
          isCoperto: false,
        },
        {
          name: 'PATATINE CLASSICHE 150G',
          quantity: 1,
          unitPrice: 1.95,
          totalPrice: 1.95,
          isCoperto: false,
        },
        {
          name: 'SCONTO 2X PATATINE',
          quantity: 1,
          unitPrice: -0.6,
          totalPrice: -0.6,
          isCoperto: false,
        },
        {
          name: 'SCONTO CARTA FIDELITY',
          quantity: 1,
          unitPrice: -2.5,
          totalPrice: -2.5,
          isCoperto: false,
        },
      ],
      copertoTotal: 2.45,
      subtotal: 13.15,
      vatAmount: 1.2,
      total: 10.65,
    };
    const normLlm = GeminiReceiptService.normalizeReceiptResult(rawLlmSupermercato);
    const normLlmIdempotent = GeminiReceiptService.normalizeReceiptResult(normLlm);
    assertEq(normLlm.receiptCategory, 'grocery', 'Gemini normalizer overrides category to grocery');
    assertClose(normLlm.copertoTotal, 0, 'Gemini normalizer clears false copertoTotal to 0');
    assertEq(normLlm.items[0].isCoperto, false, 'Gemini normalizer clears isCoperto on PANE INTEGRALE');
    assertClose(normLlm.items[1].totalPrice, 7.4, 'Gemini normalizer reduces OLIO to €7.40');
    assertClose(normLlm.items[2].totalPrice, 1.65, 'Gemini normalizer reduces PATATINE #1 to €1.65');
    assertClose(normLlm.items[3].totalPrice, 1.65, 'Gemini normalizer reduces PATATINE #2 to €1.65');
    assertEq(normLlm.items.length, 4, 'Gemini normalizer strips all 3 discount rows from items');
    assertClose(normLlm.discountTotal || 0, 2.5, 'Gemini normalizer puts €2.50 into discountTotal');
    assertEq(
      JSON.stringify(normLlm),
      JSON.stringify(normLlmIdempotent),
      'GeminiReceiptService.normalizeReceiptResult is strictly idempotent'
    );

    // Load the 37-line Supermercato receipt into useBillStore and verify item selection, deselection & proportional split
    const groceryLineItems = parsedGrocery.items.map((it, idx) => ({
      id: `groc_item_${idx}`,
      name: it.name,
      rawText: it.rawLine,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      totalPrice: it.totalPrice,
      originalUnitPrice: it.originalUnitPrice,
      originalPrice: it.originalPrice,
      discountAmount: it.discountAmount,
      discountLabel: it.discountLabel,
      vatRate: it.vatRate,
      isCoperto: it.isCoperto,
      assignedParticipantIds: [],
      claimedQuantities: {},
    }));

    const groceryBillId = useBillStore.getState().createBill(
      'Bill: SUPERMERCATO PORTA ROMANA S.R.L.',
      parsedGrocery.merchantName || 'SUPERMERCATO PORTA ROMANA S.R.L.',
      { id: organizerUser.id, name: organizerUser.fullName, isOrganizer: true, status: 'pending' },
      {
        currency: 'EUR',
        receiptCategory: parsedGrocery.receiptCategory,
        initialItems: groceryLineItems,
        billDiscounts: parsedGrocery.billDiscounts,
        discountTotal: parsedGrocery.discountTotal,
        copertoTotal: parsedGrocery.copertoTotal,
        grandTotal: parsedGrocery.total,
      }
    );

    let groceryBill = useBillStore.getState().bills.find((b) => b.id === groceryBillId)!;
    const paneStoreItem = groceryBill.items.find((it) => /pane integrale/i.test(it.name))!;
    assertEq(
      paneStoreItem.assignedParticipantIds.length,
      0,
      'PANE INTEGRALE starts unselected in store (not auto-assigned as coperto)'
    );

    // Toggle PANE INTEGRALE ON and then OFF — must never be locked!
    useBillStore.getState().toggleItemAssignment(groceryBillId, paneStoreItem.id, organizerUser.id);
    groceryBill = useBillStore.getState().bills.find((b) => b.id === groceryBillId)!;
    assert(
      groceryBill.items
        .find((it) => it.id === paneStoreItem.id)!
        .assignedParticipantIds.includes(organizerUser.id),
      'PANE INTEGRALE toggles ON cleanly'
    );
    useBillStore.getState().toggleItemAssignment(groceryBillId, paneStoreItem.id, organizerUser.id);
    groceryBill = useBillStore.getState().bills.find((b) => b.id === groceryBillId)!;
    assertEq(
      groceryBill.items.find((it) => it.id === paneStoreItem.id)!.assignedParticipantIds.length,
      0,
      'PANE INTEGRALE toggles OFF cleanly without any lock'
    );

    // Add 2 roommates (Marco & Sara) + 1 bystander (Luca who claims €0 items)
    const marcoGrocId = useBillStore
      .getState()
      .addParticipant(groceryBillId, { name: 'Marco', isOrganizer: false });
    const saraGrocId = useBillStore
      .getState()
      .addParticipant(groceryBillId, { name: 'Sara', isOrganizer: false });
    const lucaZeroId = useBillStore
      .getState()
      .addParticipant(groceryBillId, { name: 'Luca', isOrganizer: false });

    // Assign all 25 grocery items across Efekan (items 0..8), Marco (items 9..16), Sara (items 17..24)
    groceryBill = useBillStore.getState().bills.find((b) => b.id === groceryBillId)!;
    groceryBill.items.forEach((it, idx) => {
      const assignee = idx < 9 ? organizerUser.id : idx < 17 ? marcoGrocId : saraGrocId;
      useBillStore.getState().toggleItemAssignment(groceryBillId, it.id, assignee);
    });

    const efekanGrocShare = useBillStore
      .getState()
      .getBillShareBreakdown(groceryBillId, organizerUser.id);
    const marcoGrocShare = useBillStore
      .getState()
      .getBillShareBreakdown(groceryBillId, marcoGrocId);
    const saraGrocShare = useBillStore.getState().getBillShareBreakdown(groceryBillId, saraGrocId);
    const lucaZeroShare = useBillStore.getState().getBillShareBreakdown(groceryBillId, lucaZeroId);

    assertClose(lucaZeroShare.itemsShare, 0, 'Participant with €0 claimed items has itemsShare === 0');
    assertClose(
      lucaZeroShare.discountShare || 0,
      0,
      'Participant with €0 claimed items receives €0 bill-wide discount'
    );
    assertClose(lucaZeroShare.totalDue, 0, 'Participant with €0 claimed items owes €0.00');

    const totalDistributedDiscount =
      (efekanGrocShare.discountShare || 0) +
      (marcoGrocShare.discountShare || 0) +
      (saraGrocShare.discountShare || 0) +
      (lucaZeroShare.discountShare || 0);
    assertClose(
      totalDistributedDiscount,
      2.5,
      'Proportional largest-remainder discount shares sum to exact €2.50'
    );

    const totalGrocerySharesSum =
      efekanGrocShare.totalDue +
      marcoGrocShare.totalDue +
      saraGrocShare.totalDue +
      lucaZeroShare.totalDue;
    assertClose(
      totalGrocerySharesSum,
      95.37,
      'Itemized participant shares sum to exact €95.37 net grocery total (zero penny drift)'
    );

    // Switch grocery bill to Equal Split across 3 active roommates (excluding Luca)
    useBillStore
      .getState()
      .setIncludedParticipants(groceryBillId, [organizerUser.id, marcoGrocId, saraGrocId]);
    useBillStore.getState().setSplitMode(groceryBillId, 'even');
    const eEven = useBillStore.getState().getBillShareBreakdown(groceryBillId, organizerUser.id);
    const mEven = useBillStore.getState().getBillShareBreakdown(groceryBillId, marcoGrocId);
    const sEven = useBillStore.getState().getBillShareBreakdown(groceryBillId, saraGrocId);
    assertClose(eEven.totalDue, 31.79, 'Equal split share 1 is €31.79');
    assertClose(mEven.totalDue, 31.79, 'Equal split share 2 is €31.79');
    assertClose(sEven.totalDue, 31.79, 'Equal split share 3 is €31.79');
    assertClose(
      eEven.totalDue + mEven.totalDue + sEven.totalDue,
      95.37,
      'Equal split shares sum to exact €95.37 net total'
    );

    // =========================================================================
    // SUITE 2: OSTERIA BRERA MILANO (Restaurant Fixture + Coperto + Sconto Gruppo)
    // =========================================================================
    console.log('\n=== 2. OSTERIA BRERA MILANO (Restaurant Coperto + Sconto Gruppo) ===');
    const parsedOsteria = ReceiptParser.parse(OSTERIA_BRERA_MILANO_LINES);
    assertEq(
      parsedOsteria.receiptCategory,
      'restaurant',
      'Osteria Brera Milano classified as restaurant'
    );
    assertClose(parsedOsteria.copertoTotal, 24.0, 'Osteria Brera COPERTO €24.00 detected');
    assertEq(parsedOsteria.copertoCount, 8, 'Osteria Brera copertoCount === 8 (€3.00/person)');

    const osteriaPane = parsedOsteria.items.find((it) => /pane casereccio/i.test(it.name));
    assert(Boolean(osteriaPane), 'Standalone PANE CASERECCIO CESTINO present on restaurant receipt');
    assertEq(
      osteriaPane?.isCoperto,
      false,
      'Standalone PANE CASERECCIO is NOT misclassified as coperto even at a restaurant'
    );

    assert(
      !parsedOsteria.items.some((it) => /sconto/i.test(it.name) || it.totalPrice <= 0),
      'SCONTO GRUPPO -€10.00 is NOT a claimable item'
    );
    assertEq(parsedOsteria.billDiscounts?.length, 1, 'SCONTO GRUPPO moved to billDiscounts');
    assertClose(
      parsedOsteria.billDiscounts?.[0]?.amount || 0,
      10.0,
      'SCONTO GRUPPO billDiscounts amount === €10.00'
    );
    assertClose(parsedOsteria.discountTotal || 0, 10.0, 'Osteria discountTotal === €10.00');
    assertClose(parsedOsteria.total, 200.0, 'Osteria net total === €200.00');

    const osteriaItems = parsedOsteria.items.map((it, idx) => ({
      id: `ost_item_${idx}`,
      name: it.name,
      rawText: it.rawLine,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      totalPrice: it.totalPrice,
      vatRate: it.vatRate,
      isCoperto: it.isCoperto,
      assignedParticipantIds: [],
      claimedQuantities: {},
    }));

    const osteriaBillId = useBillStore.getState().createBill(
      'Bill: OSTERIA BRERA MILANO',
      'OSTERIA BRERA MILANO',
      { id: organizerUser.id, name: organizerUser.fullName, isOrganizer: true, status: 'pending' },
      {
        currency: 'EUR',
        receiptCategory: parsedOsteria.receiptCategory,
        initialParticipants: ['Giulia', 'Matteo', 'Chiara', 'Davide', 'Elena', 'Lorenzo', 'Sofia'],
        initialItems: osteriaItems,
        billDiscounts: parsedOsteria.billDiscounts,
        discountTotal: parsedOsteria.discountTotal,
        copertoTotal: parsedOsteria.copertoTotal,
        grandTotal: parsedOsteria.total,
      }
    );

    let osteriaBill = useBillStore.getState().bills.find((b) => b.id === osteriaBillId)!;
    assertClose(osteriaBill.copertoPerPerson, 3.0, 'Osteria copertoPerPerson === €3.00');

    // Before claiming any food items (even though coperto is auto-assigned to all 8 seats!),
    // personal share MUST be €0.00 — NEVER -€7.00!
    const orgBeforeFood = useBillStore
      .getState()
      .getBillShareBreakdown(osteriaBillId, organizerUser.id);
    assertClose(
      orgBeforeFood.totalDue,
      0,
      'Selecting only coperto / 0 food items produces €0.00 (NEVER -€7.00)'
    );
    assert(orgBeforeFood.totalDue >= 0, 'Personal share is strictly >= 0');

    // Even if a participant claims only the €4.00 bread basket (+ €3.00 coperto), share is positive and clamped >= 0
    const breadId = osteriaBill.items.find((it) => /pane casereccio/i.test(it.name))!.id;
    useBillStore.getState().toggleItemAssignment(osteriaBillId, breadId, organizerUser.id);
    const orgBreadOnly = useBillStore
      .getState()
      .getBillShareBreakdown(osteriaBillId, organizerUser.id);
    assert(
      orgBreadOnly.totalDue > 0 && orgBreadOnly.totalDue < 7.0,
      `Claiming €4.00 item + €3.00 coperto gets proportional discount -> €${orgBreadOnly.totalDue.toFixed(2)} (> 0)`
    );

    // Pathological extreme voucher test: €3.00 item + €3.00 coperto with -€50.00 voucher -> clamped at €0.00!
    const extremeBill = {
      ...osteriaBill,
      billDiscounts: [{ id: 'd_huge', label: 'Mega Voucher', amount: 50 }],
      discountTotal: 50,
    };
    const extremeShare = calculateParticipantShare(extremeBill, organizerUser.id);
    assertClose(
      extremeShare.totalDue,
      0,
      'Extreme discount exceeding items + coperto clamps personal share cleanly to €0.00'
    );

    // Distribute all non-coperto items on Osteria Brera across all 8 diners and verify penny-exact €200.00 sum!
    useBillStore.getState().toggleItemAssignment(osteriaBillId, breadId, organizerUser.id); // reset
    osteriaBill = useBillStore.getState().bills.find((b) => b.id === osteriaBillId)!;
    const eightIds = osteriaBill.participants.map((p) => p.id);
    osteriaBill.items.forEach((it) => {
      if (it.isCoperto) return;
      useBillStore.getState().assignAllParticipantsToItem(osteriaBillId, it.id);
    });
    osteriaBill = useBillStore.getState().bills.find((b) => b.id === osteriaBillId)!;

    let osteriaTotalDueSum = 0;
    let osteriaDiscountSum = 0;
    let osteriaCopertoSum = 0;
    for (const pid of eightIds) {
      const br = calculateParticipantShare(osteriaBill, pid);
      assert(br.totalDue >= 0, `Diner ${pid} totalDue >= 0`);
      osteriaTotalDueSum += br.totalDue;
      osteriaDiscountSum += br.discountShare || 0;
      osteriaCopertoSum += br.copertoShare;
    }
    assertClose(osteriaCopertoSum, 24.0, '8 diners coperto shares sum to exact €24.00');
    assertClose(osteriaDiscountSum, 10.0, '8 diners discount shares sum to exact €10.00');
    assertClose(
      osteriaTotalDueSum,
      200.0,
      '8 diners net shares sum to exact €200.00 net Osteria Brera total'
    );

    // =========================================================================
    // SUITE 3: PAID-PARTICIPANT RESET WARNING GUARD ("Aktif hesap güncellensin mi?")
    // =========================================================================
    console.log('\n=== 3. Paid-Participant Reset Warning Guard ===');
    const soloBillId = useBillStore.getState().createBill(
      'Solo Organizer Test',
      'Osteria Solo',
      { id: organizerUser.id, name: 'Efekan KATI', isOrganizer: true, status: 'pending' },
      {
        currency: 'EUR',
        receiptCategory: 'restaurant',
        initialItems: [
          {
            id: 'solo_1',
            name: 'Pizza Diavola',
            rawText: 'Pizza Diavola 14.00',
            quantity: 1,
            unitPrice: 14,
            totalPrice: 14,
            vatRate: 10,
            isCoperto: false,
            assignedParticipantIds: [],
          },
          {
            id: 'solo_2',
            name: 'Birra Media',
            rawText: '2x Birra Media 12.00',
            quantity: 2,
            unitPrice: 6,
            totalPrice: 12,
            vatRate: 10,
            isCoperto: false,
            assignedParticipantIds: [],
          },
        ],
        grandTotal: 26,
      }
    );

    // Tap 1, Tap 2, Tap 3, Unselect, and even after organizer is marked 'paid': warning MUST NEVER fire!
    for (const markOrgPaidFirst of [false, true]) {
      if (markOrgPaidFirst) {
        useBillStore.getState().markParticipantPaid(soloBillId, organizerUser.id, 'card', 14);
      }
      const before1 = useBillStore.getState().bills.find((b) => b.id === soloBillId)!;
      const draft1 = {
        ...before1,
        items: before1.items.map((it) =>
          it.id === 'solo_1' ? { ...it, assignedParticipantIds: [organizerUser.id] } : it
        ),
      };
      const warn1 = shouldTriggerPaidParticipantWarning(before1, draft1);
      assertEq(
        warn1.shouldWarn,
        false,
        `Warning NEVER fires for solo organizer tap (orgPaid=${markOrgPaidFirst})`
      );
      useBillStore.getState().toggleItemAssignment(soloBillId, 'solo_1', organizerUser.id);

      const before2 = useBillStore.getState().bills.find((b) => b.id === soloBillId)!;
      const draft2 = {
        ...before2,
        items: before2.items.map((it) =>
          it.id === 'solo_2'
            ? {
                ...it,
                assignedParticipantIds: [organizerUser.id],
                claimedQuantities: { [organizerUser.id]: 1 },
              }
            : it
        ),
      };
      const warn2 = shouldTriggerPaidParticipantWarning(before2, draft2);
      assertEq(
        warn2.shouldWarn,
        false,
        `Warning NEVER fires on organizer second item tap (orgPaid=${markOrgPaidFirst})`
      );
      useBillStore.getState().toggleItemAssignment(soloBillId, 'solo_2', organizerUser.id);

      const afterBoth = useBillStore.getState().bills.find((b) => b.id === soloBillId)!;
      const orgState = afterBoth.participants.find((p) => p.id === organizerUser.id)!;
      assert(
        !orgState.needsAdjustment,
        `Organizer self-taps never self-invalidate organizer (orgPaid=${markOrgPaidFirst})`
      );
    }

    // Add guest Marco (unsettled -> settled) and verify warning behavior
    const marcoWarnId = useBillStore
      .getState()
      .addParticipant(soloBillId, { name: 'Marco', isOrganizer: false });

    // While Marco is still pending (unsettled), editing his items does NOT trigger paid warning
    const preMarcoAssign = useBillStore.getState().bills.find((b) => b.id === soloBillId)!;
    const draftMarcoPending = {
      ...preMarcoAssign,
      items: preMarcoAssign.items.map((it) =>
        it.id === 'solo_2'
          ? {
              ...it,
              assignedParticipantIds: [marcoWarnId],
              claimedQuantities: { [marcoWarnId]: 1 },
            }
          : it
      ),
    };
    assertEq(
      shouldTriggerPaidParticipantWarning(preMarcoAssign, draftMarcoPending).shouldWarn,
      false,
      'Warning does NOT fire when unsettled guest share changes'
    );

    // Marco claims 1 Birra (€6.00) and settles (€6.00)
    useBillStore.getState().setItemClaimedQuantity(soloBillId, 'solo_2', marcoWarnId, 1);
    const marcoDue = useBillStore.getState().getBillShareBreakdown(soloBillId, marcoWarnId).totalDue;
    assertClose(marcoDue, 6.0, 'Marco owes €6.00 for 1 Birra');
    useBillStore.getState().markParticipantPaid(soloBillId, marcoWarnId, 'revolut', marcoDue);

    // Organizer toggles Pizza Diavola ('solo_1', which Marco did NOT claim) -> Marco's owed share stays €6.00!
    const billWithSettledMarco = useBillStore.getState().bills.find((b) => b.id === soloBillId)!;
    const draftOrgUnselectsOwnPizza = {
      ...billWithSettledMarco,
      items: billWithSettledMarco.items.map((it) =>
        it.id === 'solo_1' ? { ...it, assignedParticipantIds: [], claimedQuantities: {} } : it
      ),
    };
    const warnOwnPizza = shouldTriggerPaidParticipantWarning(
      billWithSettledMarco,
      draftOrgUnselectsOwnPizza
    );
    assertEq(
      warnOwnPizza.shouldWarn,
      false,
      'Warning does NOT fire when organizer edits own item without changing settled guest Marco share'
    );

    // Now edit Birra Media unit price €6.00 -> €8.00 (changing settled Marco's owed share from €6.00 to €8.00!)
    const draftRaiseBirra = {
      ...billWithSettledMarco,
      items: billWithSettledMarco.items.map((it) =>
        it.id === 'solo_2' ? { ...it, unitPrice: 8, totalPrice: 16 } : it
      ),
    };
    const warnMarcoChanged = shouldTriggerPaidParticipantWarning(
      billWithSettledMarco,
      draftRaiseBirra
    );
    assertEq(
      warnMarcoChanged.shouldWarn,
      true,
      'Warning DOES fire when settled non-organizer guest Marco owed share changes by >= €0.01'
    );
    assertEq(
      warnMarcoChanged.affectedParticipants.length,
      1,
      'Only settled guest Marco (never organizer Efekan) is listed in affectedParticipants'
    );
    assertEq(warnMarcoChanged.affectedParticipants[0].id, marcoWarnId, 'Affected ID is Marco');
    assertClose(
      warnMarcoChanged.affectedParticipants[0].previousPaidAmount,
      6.0,
      'Warning reports Marco previousPaidAmount €6.00'
    );
    assertClose(
      warnMarcoChanged.affectedParticipants[0].newTotalDue,
      8.0,
      'Warning reports Marco newTotalDue €8.00'
    );
    assertEq(
      getAffectedSettledParticipants(billWithSettledMarco, draftRaiseBirra).length,
      1,
      'getAffectedSettledParticipants excludes organizer by default'
    );

    // =========================================================================
    // SUITE 4: CATEGORY DETECTION, OVERRIDE, FX, SYNC & BACKWARD COMPATIBILITY
    // =========================================================================
    console.log('\n=== 4. Universal Categories, Override, FX, Sync & Legacy Compatibility ===');
    assertEq(
      detectReceiptCategory({ merchantName: 'ESSELUNGA S.P.A.' }),
      'grocery',
      'ESSELUNGA -> grocery'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'CARREFOUR EXPRESS' }),
      'grocery',
      'CARREFOUR -> grocery'
    );
    assertEq(detectReceiptCategory({ merchantName: 'CONAD CITY' }), 'grocery', 'CONAD -> grocery');
    assertEq(detectReceiptCategory({ merchantName: 'LIDL ITALIA' }), 'grocery', 'LIDL -> grocery');
    assertEq(
      detectReceiptCategory({ merchantName: 'ENI STATION MILANO', itemNames: ['BENZINA SUPER 95'] }),
      'fuel_travel',
      'ENI + BENZINA -> fuel_travel'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'Q8 EASY ROMA' }),
      'fuel_travel',
      'Q8 -> fuel_travel'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'IP GRUPPO API', itemNames: ['GASOLIO'] }),
      'fuel_travel',
      'IP + GASOLIO -> fuel_travel'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'SHELL SERVICE' }),
      'fuel_travel',
      'SHELL SERVICE -> fuel_travel (never restaurant)'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'MUSEO DEL NOVECENTO', itemNames: ['2 BIGLIETTI INGRESSO'] }),
      'activity',
      'MUSEO + BIGLIETTI -> activity'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'HOTEL CAVOUR MILANO' }),
      'activity',
      'HOTEL -> activity'
    );
    assertEq(
      detectReceiptCategory({ merchantName: 'DECATHLON ITALIA' }),
      'retail',
      'DECATHLON -> retail'
    );

    // Explicit coperto detector negative tests
    assertEq(
      isExplicitCoverOrServiceFee('PANE INTEGRALE 400G', 'restaurant'),
      false,
      'PANE INTEGRALE 400G is never coperto'
    );
    assertEq(
      isExplicitCoverOrServiceFee('PANE CASERECCIO', 'restaurant'),
      false,
      'PANE CASERECCIO is never coperto'
    );
    assertEq(
      isExplicitCoverOrServiceFee('PANINO PROSCIUTTO', 'restaurant'),
      false,
      'PANINO is never coperto'
    );
    assertEq(
      isExplicitCoverOrServiceFee('PANE E COPERTO', 'restaurant'),
      true,
      'PANE E COPERTO is coperto on restaurant receipt'
    );
    assertEq(
      isExplicitCoverOrServiceFee('COPERTO', 'grocery'),
      false,
      'COPERTO suppressed when category is grocery'
    );

    // Store override: setReceiptCategory('grocery') on Osteria bill strips coperto locks
    useBillStore.getState().setReceiptCategory(osteriaBillId, 'grocery');
    const overriddenBill = useBillStore.getState().bills.find((b) => b.id === osteriaBillId)!;
    assertEq(overriddenBill.receiptCategory, 'grocery', 'setReceiptCategory updates receiptCategory');
    assertClose(
      overriddenBill.taxSummary.copertoTotal,
      0,
      'setReceiptCategory(grocery) zeroes copertoTotal'
    );
    assert(
      overriddenBill.items.every((it) => !it.isCoperto),
      'setReceiptCategory(grocery) clears isCoperto flags on items'
    );

    // FX conversion preserves billDiscounts, discountTotal & item discount metadata
    const grocForFx = useBillStore.getState().bills.find((b) => b.id === groceryBillId)!;
    const fxConverted = convertBillAmounts(grocForFx, 'USD', 1.1, '2026-12-25T12:00:00.000Z');
    assertEq(fxConverted.billDiscounts?.length, 1, 'FX conversion preserves billDiscounts array');
    assertClose(
      fxConverted.discountTotal || 0,
      2.75,
      'FX conversion scales €2.50 discountTotal by 1.1 -> $2.75'
    );

    // DeepLinkService & BillSyncService round-trip
    const encoded = DeepLinkService.encodeBillData(grocForFx);
    const decoded = DeepLinkService.decodeBillData(encoded)!;
    assertEq(decoded.receiptCategory, 'grocery', 'DeepLink v2 preserves receiptCategory');
    assertClose(decoded.discountTotal || 0, 2.5, 'DeepLink v2 preserves discountTotal');

    const merged = BillSyncService.mergeBillSessions(decoded, grocForFx);
    assertEq(merged.receiptCategory, 'grocery', 'BillSyncService.mergeBillSessions preserves receiptCategory');
    assertClose(merged.discountTotal || 0, 2.5, 'BillSyncService.mergeBillSessions preserves discountTotal');

    // Legacy bill without receiptCategory or billDiscounts
    const legacyBill: any = {
      id: 'bill_legacy_1',
      title: 'Trattoria Vecchia',
      restaurantName: 'Trattoria Vecchia',
      createdAt: '2026-01-01T00:00:00.000Z',
      currency: 'EUR',
      status: 'collecting',
      organizerId: 'org_1',
      participants: [
        { id: 'org_1', name: 'Host', isOrganizer: true, status: 'paid', paidAmount: 15 },
        { id: 'g_1', name: 'Guest', isOrganizer: false, status: 'pending' },
      ],
      items: [
        {
          id: 'l_1',
          name: 'Lasagna',
          rawText: 'Lasagna 30.00',
          quantity: 1,
          unitPrice: 30,
          totalPrice: 30,
          vatRate: 10,
          isCoperto: false,
          assignedParticipantIds: ['org_1', 'g_1'],
        },
      ],
      copertoPerPerson: 0,
      tipPercentage: 0,
      taxSummary: {
        subtotal: 27.27,
        totalVat: 2.73,
        copertoTotal: 0,
        serviceCharge: 0,
        discount: 0,
        grandTotal: 30,
      },
    };
    assertEq(
      resolveBillReceiptCategory(legacyBill),
      'restaurant',
      'Legacy bill without receiptCategory defaults safely to restaurant'
    );
    assertClose(
      calculateParticipantShare(legacyBill, 'g_1').totalDue,
      15.0,
      'Legacy bill without billDiscounts computes exact €15.00 share'
    );

    if (failed > 0) {
      console.error(`\nFAILED: ${failed} failed, ${passed} passed.`);
      process.exit(1);
    }
    console.log(`\nALL ${passed} UNIVERSAL RECEIPT, DISCOUNT & WARNING GUARD TESTS PASSED!`);
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
