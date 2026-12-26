// Standalone Node test runner for Manual Bill Recalculation (80 -> 80000) & Crash-Safe Atomic Drafts
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Stub react-native & expo modules before loading app modules in Node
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
    return {
      requireOptionalNativeModule: () => null,
    };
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
    return {
      default: { expoConfig: {} },
      expoConfig: {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

process.env.EXPO_PUBLIC_SUPABASE_URL = 'offline_test_mode';
process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = '';
process.env.EXPO_PUBLIC_BYPASS_AUTH = 'false';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function assertClose(actual: number, expected: number, message: string): void {
  if (Math.abs(actual - expected) > 0.001) {
    throw new Error(`ASSERTION FAILED: ${message} (expected ${expected}, got ${actual})`);
  }
}

async function runSuite(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-manual-recalc-drafts-'));
  console.log('=======================================================================');
  console.log('🧪 TESTING MANUAL BILL RECALC (80 -> 80000) & ATOMIC DRAFT AUTO-SAVE');
  console.log('=======================================================================\n');

  try {
    const storageMod = await import('../src/services/storage/persistentStorage');
    storageMod.configureNodeTestStorageDir(tempDir, fs as any, path as any);
    storageMod.setActiveStorageUserId('user_test_recalc');

    const draftMod = await import('../src/services/storage/manualBillDraft');
    const billStoreMod = await import('../src/store/useBillStore');
    const billSyncMod = await import('../src/services/sync/BillSyncService');

    const { useBillStore, recomputeManualBillDerivedState } = billStoreMod;
    const { BillSyncService } = billSyncMod;

    // [TEST 1] Create 80 EUR even split among 3 people, regenerate as 80000 EUR
    console.log('[TEST 1] 80 -> 80000 EUR edit-and-regenerate round-trip (3 people even split)...');
    const billId = useBillStore.getState().createBill(
      'Dinner Test',
      'Trattoria Test',
      { id: 'user_test_recalc', name: 'Efekan', isOrganizer: true, status: 'paid' },
      {
        currency: 'EUR',
        initialParticipants: ['Marco', 'Sara'],
        initialAmount: 80,
      }
    );

    let bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assert(bill.participants.length === 3, 'Should have 3 participants');
    const orgId = bill.participants[0].id;
    const marcoId = bill.participants[1].id;
    const saraId = bill.participants[2].id;

    // Verify initial 80 EUR split (26.67, 26.67, 26.66)
    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, orgId).totalDue,
      26.67,
      'Initial organizer share should be 26.67'
    );
    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, marcoId).totalDue,
      26.67,
      'Initial Marco share should be 26.67'
    );
    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, saraId).totalDue,
      26.66,
      'Initial Sara share should be 26.66'
    );

    // Simulate a previously settled/stamped organizer paidAmount of 26.67
    assertClose(
      bill.participants[0].paidAmount || 0,
      26.67,
      'Organizer starts with creation-time paidAmount 26.67'
    );

    // Edit & switch mode to attach a synthetic item (verifying derived item overwrite too)
    useBillStore.getState().setSplitMode(billId, 'by_item');
    useBillStore.getState().setSplitMode(billId, 'even');

    // Now edit amount from 80 -> 80000 and regenerate
    const regen = useBillStore.getState().regenerateManualBill(billId, {
      title: 'Dinner Test Updated',
      restaurantName: 'Dinner Test Updated',
      currency: 'EUR',
      splitMode: 'even',
      manualTotalAmount: 80000,
    });
    assert(regen !== null, 'regenerateManualBill must return fresh bill');

    bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assertClose(bill.manualTotalAmount || 0, 80000, 'manualTotalAmount must be 80000');
    assertClose(bill.taxSummary.grandTotal, 80000, 'taxSummary.grandTotal must be 80000');
    if (bill.items.length === 1) {
      assertClose(
        bill.items[0].totalPrice,
        80000,
        'Single synthetic manual item must be overwritten to 80000'
      );
    }

    // Participant shares & organizer paidAmount must ALL reflect 80000 (zero stale 26.67!)
    assertClose(bill.participants[0].owedAmount || 0, 26666.67, 'Org owedAmount must be 26666.67');
    assertClose(bill.participants[0].paidAmount || 0, 26666.67, 'Org paidAmount must be 26666.67');
    assertClose(bill.participants[1].owedAmount || 0, 26666.67, 'Marco owedAmount must be 26666.67');
    assertClose(bill.participants[2].owedAmount || 0, 26666.66, 'Sara owedAmount must be 26666.66');

    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, orgId).totalDue,
      26666.67,
      'Breakdown organizer share must be 26666.67'
    );
    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, marcoId).totalDue,
      26666.67,
      'Breakdown Marco share must be 26666.67'
    );
    assertClose(
      useBillStore.getState().getBillShareBreakdown(billId, saraId).totalDue,
      26666.66,
      'Breakdown Sara share must be 26666.66'
    );
    console.log('  ✅ PASSED!\n');

    // [TEST 2] Reverse direction: 80000 -> 80 (no Math.max trap keeping stale high value)
    console.log('[TEST 2] Reverse 80000 -> 80 EUR edit-and-regenerate round-trip...');
    useBillStore.getState().regenerateManualBill(billId, {
      splitMode: 'even',
      manualTotalAmount: 80,
    });
    bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assertClose(bill.taxSummary.grandTotal, 80, 'grandTotal must drop back to 80');
    assertClose(bill.participants[0].owedAmount || 0, 26.67, 'Org owedAmount must drop to 26.67');
    assertClose(bill.participants[0].paidAmount || 0, 26.67, 'Org paidAmount must drop to 26.67');
    assertClose(bill.participants[1].owedAmount || 0, 26.67, 'Marco owedAmount must drop to 26.67');
    assertClose(bill.participants[2].owedAmount || 0, 26.66, 'Sara owedAmount must drop to 26.66');
    console.log('  ✅ PASSED!\n');

    // [TEST 3] mergeBillSessions prefers newer local edit (80000) over stale cloud (80 / 26.67)
    console.log('[TEST 3] BillSyncService.mergeBillSessions honors newer regenerated bill...');
    const staleCloud = {
      ...bill,
      updatedAt: '2026-12-21T10:00:00.000Z',
      manualTotalAmount: 80,
      taxSummary: { ...bill.taxSummary, grandTotal: 80 },
      includedParticipantIds: [orgId, marcoId, saraId],
      participants: bill.participants.map((p) => ({
        ...p,
        owedAmount: 26.67,
        ...(p.isOrganizer ? { paidAmount: 26.67 } : {}),
      })),
    };
    const freshLocal = recomputeManualBillDerivedState({
      ...bill,
      updatedAt: '2026-12-21T10:05:00.000Z',
      manualTotalAmount: 80000,
      includedParticipantIds: [orgId, marcoId], // Sara excluded in newer edit
    } as any);

    const merged = BillSyncService.mergeBillSessions(staleCloud, freshLocal);
    assertClose(merged.manualTotalAmount || 0, 80000, 'Merged manualTotalAmount must be 80000');
    assert(
      merged.includedParticipantIds?.length === 2 && !merged.includedParticipantIds.includes(saraId),
      'Merged includedParticipantIds must respect exclusion from newer local edit'
    );
    const mergedOrg = merged.participants.find((p) => p.id === orgId)!;
    assertClose(mergedOrg.owedAmount || 0, 40000, 'Merged org owedAmount must be 40000');
    assertClose(mergedOrg.paidAmount || 0, 40000, 'Merged org paidAmount must be 40000');
    console.log('  ✅ PASSED!\n');

    assert(bill.participants.slice(1).every(p => p.status !== 'paid'), 'Only organizer auto-covered');
    useBillStore.getState().markParticipantPaid(billId, marcoId, 'cash', 26.67);
    const changed = useBillStore.getState().regenerateManualBill(billId, { manualTotalAmount: 120 })!;
    const adjusted = changed.participants.find(p => p.id === marcoId)!;
    assert(adjusted.needsAdjustment && adjusted.status === 'pending', 'Real payment requires review');
    assertClose(adjusted.previouslyPaidAmount || 0, 26.67, 'Do not rewrite actual payment');

    // [TEST 4] Atomic, versioned, crash-safe draft round-trip & .bak recovery
    console.log('[TEST 4] Atomic versioned draft save, restore, .bak recovery & clear...');
    const draftPayload = {
      billId,
      title: 'Pizza Napoli',
      currency: 'CHF',
      splitMode: 'by_item' as const,
      manualAmountInput: '80000',
      items: [
        {
          id: 'item_coperto_1',
          name: 'Coperto',
          rawText: '3 Coperto 15.00',
          quantity: 3,
          unitPrice: 5,
          totalPrice: 15,
          vatRate: 10,
          isCoperto: true,
          assignedParticipantIds: [orgId, marcoId, saraId],
        },
      ],
      copertoEnabled: true,
      copertoPerPersonInput: '5.00',
      tipPercentage: 10,
      tipCustomAmount: undefined,
      participants: bill.participants,
      includedParticipantIds: [orgId, marcoId],
    };

    assert(draftMod.saveManualBillDraft(draftPayload, 'user_test_recalc'), 'Draft save must succeed');

    // Simulate cold restart (clear memory cache)
    storageMod.clearMemoryStorageCacheForTests();
    const restored = draftMod.loadManualBillDraft(billId, 'user_test_recalc');
    assert(restored !== null, 'Draft must restore after cold cache clear');
    assert(restored!.version === draftMod.MANUAL_BILL_DRAFT_VERSION, 'Draft version must match');
    assert(restored!.title === 'Pizza Napoli', 'Title must restore');
    assert(restored!.currency === 'CHF', 'Currency must restore');
    assert(restored!.splitMode === 'by_item', 'splitMode must restore');
    assert(restored!.manualAmountInput === '80000', 'manualAmountInput must restore');
    assert(restored!.copertoEnabled === true, 'copertoEnabled must restore');
    assert(restored!.copertoPerPersonInput === '5.00', 'copertoPerPersonInput must restore');
    assert(restored!.tipPercentage === 10, 'tipPercentage must restore');
    assert(restored!.participants.length === 3, 'participants must restore');
    assert(restored!.includedParticipantIds.length === 2, 'includedParticipantIds must restore');

    // Different billId must NOT inherit stale draft
    assert(
      draftMod.loadManualBillDraft('bill_different_new_receipt', 'user_test_recalc') === null,
      'Draft must NOT bleed into a different billId'
    );

    // Corrupt primary file -> recover from shadow .bak
    const key = draftMod.getManualBillDraftKey('user_test_recalc');
    fs.writeFileSync(path.join(tempDir, `${key}.json`), '{"corrupt', 'utf-8');
    storageMod.clearMemoryStorageCacheForTests();
    const recovered = draftMod.loadManualBillDraft(billId, 'user_test_recalc');
    assert(recovered !== null && recovered.copertoPerPersonInput === '5.00', 'Must recover from .bak');

    // Debouncer cancel prevents trailing write from resurrecting cleared draft
    const debouncer = draftMod.createManualBillDraftDebouncer(50);
    debouncer.schedule({ ...draftPayload, title: 'Should Be Cancelled' }, 'user_test_recalc');
    assert(debouncer.hasPending(), 'Debouncer should have pending draft');
    debouncer.cancel();
    draftMod.clearManualBillDraft('user_test_recalc');
    await new Promise((r) => setTimeout(r, 80));
    assert(
      draftMod.loadManualBillDraft(billId, 'user_test_recalc') === null,
      'Cleared draft must NOT be resurrected by cancelled debounce timer'
    );

    // Debouncer flush writes immediately (for background/back/unmount)
    debouncer.schedule({ ...draftPayload, title: 'Flushed On Background' }, 'user_test_recalc');
    debouncer.flush();
    storageMod.clearMemoryStorageCacheForTests();
    const flushed = draftMod.loadManualBillDraft(billId, 'user_test_recalc');
    assert(flushed !== null && flushed.title === 'Flushed On Background', 'Flush must persist immediately');
    draftMod.clearManualBillDraft('user_test_recalc');
    console.log('  ✅ PASSED!\n');

    console.log('🎉 ALL MANUAL BILL RECALC & ATOMIC DRAFT TESTS PASSED!');
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

runSuite().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
