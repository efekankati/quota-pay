// Unit test suite covering:
//  (a) Settlement invalidation when bill items, amounts, or coperto change (plus host/participant permissions & CRDT sync)
//  (b) Rejoining an accidentally deleted quota via same share link or QR code without clearing cache
//  (c) Signed-in user claiming an unclaimed manual participant slot ("Are you one of these people?")
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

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

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function approxEqual(a: number, b: number, epsilon = 0.005): boolean {
  return Math.abs(a - b) <= epsilon;
}

async function runSuite(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-table-join-test-'));
  console.log('=======================================================================');
  console.log('TESTING TABLE JOIN, SETTLEMENT INVALIDATION, REJOIN & MANUAL CLAIM');
  console.log('=======================================================================\n');

  try {
    const storageMod = await import('../src/services/storage/persistentStorage');
    storageMod.configureNodeTestStorageDir(tempDir, fs as any, path as any);

    const { useAuthStore } = await import('../src/store/useAuthStore');
    const { useBillStore } = await import('../src/store/useBillStore');
    const { BillSyncService } = await import('../src/services/sync/BillSyncService');
    const { DeepLinkService } = await import('../src/services/deepLink/DeepLinkService');
    const integrity = await import('../src/utils/settlementIntegrity');

    const hostUser = {
      id: 'user_host_1',
      email: 'host@quotapay.me',
      fullName: 'Elena Rossi',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const guestUser = {
      id: 'user_guest_2',
      email: 'marco@quotapay.me',
      fullName: 'Marco Bianchi',
      avatarUrl: 'https://cdn.quotapay.me/avatars/marco.png',
      createdAt: '2026-01-02T00:00:00.000Z',
    };
    const otherGuestUser = {
      id: 'user_guest_3',
      email: 'sara@quotapay.me',
      fullName: 'Sara Verdi',
      createdAt: '2026-01-03T00:00:00.000Z',
    };

    // Mock signed-in host session
    useAuthStore.setState({ user: hostUser as any, isAuthenticated: true, isResolvingSession: false });
    useBillStore.setState({ ownerUserId: hostUser.id, bills: [], deletedBillIds: {}, pendingDeleteIds: [], pendingUpsertIds: [] });

    // -----------------------------------------------------------------------
    // (a) Settlement invalidation when bill items, amounts, or coperto change
    // -----------------------------------------------------------------------
    console.log('[TEST A1] Item price & coperto changes invalidate only affected settled shares...');
    const billId = useBillStore.getState().createBill(
      'Osteria Roma',
      'Osteria Roma',
      { id: hostUser.id, name: hostUser.fullName, isOrganizer: true, status: 'pending' },
      {
        initialItems: [
          {
            id: 'it_pizza',
            name: 'Margherita',
            rawText: 'Margherita',
            quantity: 1,
            unitPrice: 12,
            totalPrice: 12,
            vatRate: 10,
            isCoperto: false,
            assignedParticipantIds: [hostUser.id],
            claimedQuantities: { [hostUser.id]: 1 },
          },
          {
            id: 'it_pasta',
            name: 'Carbonara',
            rawText: 'Carbonara',
            quantity: 1,
            unitPrice: 16,
            totalPrice: 16,
            vatRate: 10,
            isCoperto: false,
            assignedParticipantIds: [],
            claimedQuantities: {},
          },
          {
            id: 'it_coperto',
            name: 'Coperto',
            rawText: 'Coperto',
            quantity: 2,
            unitPrice: 2,
            totalPrice: 4,
            vatRate: 10,
            isCoperto: true,
            assignedParticipantIds: [],
            claimedQuantities: {},
          },
        ],
        copertoTotal: 4,
        grandTotal: 32,
      }
    );

    const marcoId = useBillStore.getState().addParticipant(billId, {
      name: 'Marco',
      isOrganizer: false,
      userId: guestUser.id,
      email: guestUser.email,
    });
    useBillStore.getState().toggleItemAssignment(billId, 'it_pasta', marcoId);

    const hostDueBefore = useBillStore.getState().getBillShareBreakdown(billId, hostUser.id).totalDue;
    const marcoDueBefore = useBillStore.getState().getBillShareBreakdown(billId, marcoId).totalDue;
    assert(approxEqual(hostDueBefore, 14), `Host should owe 12 + 2 = 14, got ${hostDueBefore}`);
    assert(approxEqual(marcoDueBefore, 18), `Marco should owe 16 + 2 = 18, got ${marcoDueBefore}`);

    // Both settle their exact shares
    useBillStore.getState().markParticipantPaid(billId, hostUser.id, 'card', hostDueBefore);
    useBillStore.getState().markParticipantPaid(billId, marcoId, 'revolut', marcoDueBefore);
    let bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assert(bill.status === 'settled', 'Bill should be settled when both paid exact totals');

    // Host raises Carbonara price from 16 -> 22; only Marco should be downgraded!
    const preEditBill = bill;
    const draftAfterPastaEdit = {
      ...preEditBill,
      items: preEditBill.items.map((it) =>
        it.id === 'it_pasta' ? { ...it, unitPrice: 22, totalPrice: 22 } : it
      ),
    };
    const affectedPasta = integrity.getAffectedSettledParticipants(preEditBill, draftAfterPastaEdit);
    assert(affectedPasta.length === 1 && affectedPasta[0].id === marcoId, 'Only Marco should be flagged affected');
    assert(approxEqual(affectedPasta[0].previousPaidAmount, 18), 'Affected record preserves €18 paid');
    assert(approxEqual(affectedPasta[0].newTotalDue, 24), 'Affected record computes €24 new total');

    useBillStore.getState().updateLineItem(billId, 'it_pasta', { unitPrice: 22, totalPrice: 22 });
    bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    const hostAfterPasta = bill.participants.find((p) => p.id === hostUser.id)!;
    const marcoAfterPasta = bill.participants.find((p) => p.id === marcoId)!;
    assert(bill.status === 'collecting', 'Bill must downgrade from settled -> collecting');
    assert(hostAfterPasta.status === 'paid' && !hostAfterPasta.needsAdjustment, 'Unaffected host stays settled');
    assert(marcoAfterPasta.status === 'pending' && marcoAfterPasta.paid === false, 'Marco must downgrade to pending');
    assert(marcoAfterPasta.needsAdjustment === true, 'Marco must have needsAdjustment=true');
    assert(approxEqual(marcoAfterPasta.previouslyPaidAmount || 0, 18), 'Marco previouslyPaidAmount must be €18');
    assert(approxEqual(marcoAfterPasta.owedAmount || 0, 24), 'Marco owedAmount must be updated to €24');
    assert(approxEqual(marcoAfterPasta.paidAmount || 0, 0), 'Stale paidAmount must be reset to €0 so collected totals stay honest');

    // Now test coperto update: affects BOTH host and Marco
    useBillStore.getState().markParticipantPaid(billId, marcoId, 'revolut', 24);
    bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assert(bill.status === 'settled', 'Bill settled again after Marco re-settles €24');

    useBillStore.getState().updateLineItem(billId, 'it_coperto', { quantity: 2, unitPrice: 4, totalPrice: 8 });
    bill = useBillStore.getState().bills.find((b) => b.id === billId)!;
    assert(bill.status === 'collecting', 'Coperto edit must downgrade bill from settled');
    for (const p of bill.participants) {
      assert(p.needsAdjustment === true && p.status === 'pending' && p.paid === false, `Participant ${p.name} must be invalidated after coperto edit`);
    }
    console.log('  PASSED!\n');

    console.log('[TEST A2] Manual even bill amount edit, unselect, and participant removal integrity...');
    const manualId = useBillStore.getState().createBill(
      'Friday Aperitivo',
      'Bar Navona',
      { id: hostUser.id, name: hostUser.fullName, isOrganizer: true, status: 'pending' },
      { initialAmount: 60, initialParticipants: ['Marco', 'Sara'] }
    );
    let mBill = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    const pMarco = mBill.participants.find((p) => p.name === 'Marco')!;
    const pSara = mBill.participants.find((p) => p.name === 'Sara')!;
    assert(mBill.isManual === true, 'Manual bill must have isManual=true');

    // Everyone pays €20
    useBillStore.getState().markParticipantPaid(manualId, hostUser.id, 'card', 20);
    useBillStore.getState().markParticipantPaid(manualId, pMarco.id, 'sepa', 20);
    useBillStore.getState().markParticipantPaid(manualId, pSara.id, 'cash', 20);
    mBill = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    assert(mBill.status === 'settled', 'Manual bill settled at €60');

    // Raise manual total 60 -> 90
    useBillStore.getState().setManualTotalAmount(manualId, 90);
    mBill = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    assert(mBill.status === 'collecting', 'Bill must downgrade after manual total edit');
    mBill.participants.forEach((p) => {
      assert(p.needsAdjustment === true && approxEqual(p.previouslyPaidAmount || 0, 20) && approxEqual(p.owedAmount || 0, 30), `Expected ${p.name} prev=20 owed=30`);
    });

    // Unselect Sara from even split and ensure BillSyncService.mergeBillSessions honors exclusion
    const beforeUnselect = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    useBillStore.getState().toggleIncludedParticipant(manualId, pSara.id);
    const afterUnselect = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    const mergedAfterUnselect = BillSyncService.mergeBillSessions(beforeUnselect, afterUnselect);
    assert(
      !mergedAfterUnselect.includedParticipantIds!.includes(pSara.id),
      'mergeBillSessions must NOT re-add explicitly excluded participant in manual even mode'
    );
    assert(
      approxEqual(integrity.calculateParticipantShare(mergedAfterUnselect, hostUser.id).totalDue, 45),
      'Remaining 2 included diners should owe €45 each'
    );

    // Host removes Marco (even if stale cloud snapshot still lists Marco) & invalidates stale settlement
    useBillStore.getState().markParticipantPaid(manualId, pMarco.id, 'sepa', 45);
    const staleCloudWithMarco = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    useBillStore.getState().removeParticipant(manualId, pMarco.id);
    const localWithoutMarco = useBillStore.getState().bills.find((b) => b.id === manualId)!;
    assert(!localWithoutMarco.participants.some((p) => p.id === pMarco.id), 'Marco must be removed');
    assert(Boolean(localWithoutMarco.removedParticipantIds?.[pMarco.id]), 'Removal tombstone must be stamped');
    const mergedWithoutMarco = BillSyncService.mergeBillSessions(staleCloudWithMarco, localWithoutMarco);
    assert(!mergedWithoutMarco.participants.some((p) => p.id === pMarco.id), 'mergeBillSessions must NOT resurrect removed participant');
    assert(!mergedWithoutMarco.includedParticipantIds!.includes(pMarco.id), 'Removed participant must not stay in includedParticipantIds');
    console.log('  PASSED!\n');

    console.log('[TEST A3] Host vs Joined Participant permission checks & CRDT invalidation convergence...');
    assert(integrity.isBillHost(mBill, hostUser, false) === true, 'Host user must have host permissions');
    assert(integrity.isBillHost(mBill, guestUser, false) === false, 'Signed-in participant must NOT have host permissions');
    assert(integrity.isBillHost(mBill, hostUser, true) === false, 'Explicit guest view must NOT have host permissions');
    // Stale paid cloud snapshot must NOT overwrite newer structural invalidation
    const staleCloudPaid = {
      ...preEditBill,
      structuralUpdatedAt: '2026-01-01T00:00:00.000Z',
      participants: preEditBill.participants.map((p) => ({
        ...p,
        status: 'paid' as const,
        paid: true,
        paidAt: '2026-01-01T01:00:00.000Z',
        paidAmount: p.id === marcoId ? 18 : 14,
      })),
    };
    const newerLocalInvalidated = {
      ...bill,
      structuralUpdatedAt: '2026-01-02T00:00:00.000Z',
    };
    const converged = BillSyncService.mergeBillSessions(staleCloudPaid, newerLocalInvalidated);
    const convMarco = converged.participants.find((p) => p.id === marcoId)!;
    assert(
      convMarco.status === 'pending' && convMarco.paid === false && convMarco.needsAdjustment === true,
      'mergeBillSessions must preserve newer structural invalidation over stale cloud paid status'
    );
    console.log('  PASSED!\n');

    // -----------------------------------------------------------------------
    // (b) Rejoin accidentally deleted quota via same share link or QR code
    // -----------------------------------------------------------------------
    console.log('[TEST B] Deleted quota rejoin clears tombstones and restores bill without cache clear...');
    // Switch to signed-in guest Marco who joined `billId`
    useAuthStore.setState({ user: guestUser as any, isAuthenticated: true, isResolvingSession: false });
    const sharedSnapshot = useBillStore.getState().bills.find((b) => b.id === billId)!;
    const encodedUrl = `${DeepLinkService.getUniversalLink(sharedSnapshot)}&d=${DeepLinkService.encodeBillData(sharedSnapshot)}`;
    const parsedUrl = DeepLinkService.parseBillUrl(encodedUrl);
    assert(parsedUrl.billId === billId, 'Encoded URL must parse back the exact billId');
    assert(parsedUrl.billData !== null, 'Encoded URL must decode billData snapshot');

    // Signed-in guest accidentally deletes the joined bill
    useBillStore.getState().deleteBill(billId);
    assert(!useBillStore.getState().bills.some((b) => b.id === billId), 'Bill should be removed locally after delete');
    assert(Boolean(useBillStore.getState().deletedBillIds[billId]), 'Local deletion tombstone must be created');
    assert(!useBillStore.getState().pendingDeleteIds.includes(billId), 'Non-host delete must NOT queue remote cloud deletion');

    // A URL snapshot is untrusted. Rejoin only after the live row is verified.
    const originalFetch = BillSyncService.fetchBillFromCloud;
    BillSyncService.fetchBillFromCloud = async id => id === billId ? sharedSnapshot : null;
    try {
      const rejoined = await useBillStore.getState().rejoinBill(billId);
      assert(rejoined !== null && rejoined.id === billId, 'rejoinBill must restore the bill');
      assert(!useBillStore.getState().deletedBillIds[billId], 'Local deletion tombstone must be cleared');
      assert(!useBillStore.getState().pendingDeleteIds.includes(billId), 'pendingDeleteIds must be cleared');
      assert(useBillStore.getState().bills.some((b) => b.id === billId), 'Restored bill must be back in store');

      // Signed-in guest leaves the table cleanly using the actual participant ID on the restored bill, then rejoins
      const rejoinedMarcoSlot = rejoined!.participants.find((p) => p.name === 'Marco')!;
      assert(Boolean(rejoinedMarcoSlot), 'Restored bill must contain Marco participant');
      await useBillStore.getState().leaveTable(billId, rejoinedMarcoSlot.id);
      assert(Boolean(useBillStore.getState().deletedBillIds[billId]), 'leaveTable tombstones locally for non-host');
      const rejoinedAfterLeave = await useBillStore.getState().rejoinBill(billId);
      assert(rejoinedAfterLeave !== null, 'Rejoining after leaveTable must succeed');
      assert(!useBillStore.getState().deletedBillIds[billId], 'Tombstone must clear again after rejoin');
      assert(!rejoinedAfterLeave?.removedParticipantIds?.[marcoId], 'Removal flag for rejoining participant must be cleared');

    } finally {
      BillSyncService.fetchBillFromCloud = originalFetch;
    }

    // Verify soft-delete preservation + remote restore via mock Supabase client
    const { BillSyncServiceImpl } = await import('../src/services/sync/BillSyncService');
    let sessionUser: typeof hostUser = guestUser;
    let reads = 0;
    let writes = 0;
    const fakeRows = [
      {
        id: 'row_1',
        title: JSON.stringify({ q_id: billId, bill: sharedSnapshot }),
        created_at: new Date().toISOString(),
        total_amount: sharedSnapshot.taxSummary.grandTotal,
        status: 'pending',
        currency: 'EUR',
      },
    ];
    const makeFakeQuery = (table: string) => {
      let pendingUpdate: Record<string, any> | null = null;
      const chain: any = {
        select: () => chain,
        ilike: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: async () => {
          reads++;
          return { data: table === 'bills' ? fakeRows.map((r) => ({ ...r })) : [], error: null };
        },
        update: (patch: Record<string, any>) => {
          pendingUpdate = patch;
          const query = {
            eq: (field: string, value: string) => {
              assert((fakeRows[0] as any)[field] === value, 'Expected matching row and revision');
              return query;
            },
            select: async () => {
              writes++;
              Object.assign(fakeRows[0], pendingUpdate);
              return { data: [{ id: fakeRows[0].id }], error: null };
            },
          };
          return query;
        },
        delete: () => ({ eq: () => ({ in: async () => ({ error: null }), select: async () => ({ data: [], error: null }) }) }),
        upsert: async () => ({ error: null }),
      };
      return chain;
    };
    const remote = new BillSyncServiceImpl(() => ({
      auth: {
        getSession: async () => ({
          data: { session: { user: sessionUser } },
          error: null,
        }),
      },
      from: (table: string) => makeFakeQuery(table),
    } as any));
    try {
      // Non-host delete MUST refuse to overwrite shared cloud row
      const nonHostDelOk = await remote.deleteBillInCloud(billId, guestUser.id, guestUser.email);
      assert(nonHostDelOk === true, 'Non-host deleteBillInCloud returns true without destroying row');
      assert(!JSON.parse(fakeRows[0].title).deletedAt, 'Non-host delete must NOT tombstone shared cloud bill');

      assert(reads === 1 && writes === 0, 'Guest read exactly once without writing');
      assert(!await remote.deleteBillInCloud(billId, hostUser.id, hostUser.email), 'Cannot impersonate host');
      sessionUser = hostUser;
      assert(!await remote.deleteBillInCloud(billId, guestUser.id), 'Reject mismatched caller');
      // Host soft-delete MUST preserve full snapshot inside tombstone
      const hostDelOk = await remote.deleteBillInCloud(billId, hostUser.id, hostUser.email);
      assert(hostDelOk === true, 'Host deleteBillInCloud must succeed');
      const tombstonedParsed = JSON.parse(fakeRows[0].title);
      assert(Boolean(tombstonedParsed.deletedAt), 'Host delete must set deletedAt tombstone');
      assert(
        Array.isArray(tombstonedParsed.bill.items) && tombstonedParsed.bill.items.length === sharedSnapshot.items.length,
        'Soft-delete tombstone must preserve full items snapshot for lossless restore'
      );

      // Default background fetch hides soft-deleted bill
      const hiddenFetch = await remote.fetchBillFromCloud(billId);
      assert(hiddenFetch === null, 'Default fetchBillFromCloud must skip soft-deleted bills');

      sessionUser = guestUser;
      assert(!await remote.restoreDeletedBillInCloud(billId, guestUser.id), 'Guest cannot restore host deletion');
      assert(!await remote.restoreDeletedBillInCloud(billId, hostUser.id), 'Host ID cannot authorize guest');
      assert(writes === 1 && JSON.parse(fakeRows[0].title).deletedAt, 'Denied restores preserve tombstone');
      sessionUser = hostUser;
      // Explicit link/QR restore clears deletedAt remotely and restores full bill
      const restoredCloud = await remote.restoreDeletedBillInCloud(
        billId,
        hostUser.id,
        hostUser.email
      );
      assert(restoredCloud !== null && !(restoredCloud as any).deletedAt, 'restoreDeletedBillInCloud must return live bill');
      const restoredRowParsed = JSON.parse(fakeRows[0].title);
      assert(!restoredRowParsed.deletedAt && !restoredRowParsed.bill.deletedAt, 'Remote row deletedAt must be cleared');
      assert(writes === 2 && reads >= 5, 'Only host delete and restore wrote to the mock');
      const liveFetchAfterRestore = await remote.fetchBillFromCloud(billId);
      assert(liveFetchAfterRestore !== null && liveFetchAfterRestore.items.length === sharedSnapshot.items.length, 'Restored bill must be live again in cloud');
    } finally {
      remote.resetSyncState();
    }
    console.log('  PASSED!\n');

    // -----------------------------------------------------------------------
    // (c) Signed-in user claiming an unclaimed manual participant slot
    // -----------------------------------------------------------------------
    console.log('[TEST C] Signed-in user sees unclaimed manual placeholders and claims slot without duplicate...');
    useAuthStore.setState({ user: hostUser as any, isAuthenticated: true, isResolvingSession: false });
    const manualClaimId = useBillStore.getState().createBill(
      'Pizza Night',
      'Da Michele',
      { id: hostUser.id, name: hostUser.fullName, isOrganizer: true, status: 'pending' },
      { initialAmount: 90, initialParticipants: ['Marco', 'Sara'] }
    );
    const manualBill = useBillStore.getState().bills.find((b) => b.id === manualClaimId)!;

    // Verify deep link v2 preserves isManual & organizerId
    const manualEncoded = DeepLinkService.encodeBillData(manualBill);
    const manualDecoded = DeepLinkService.decodeBillData(manualEncoded)!;
    assert(manualDecoded.isManual === true, 'v2 link must preserve isManual=true');
    assert(manualDecoded.organizerId === hostUser.id, 'v2 link must preserve organizerId');

    // Check unclaimed placeholder detection for signed-in user Marco
    const unclaimed = integrity.getUnclaimedManualPlaceholders(manualBill);
    assert(unclaimed.length === 2, `Expected 2 unclaimed placeholders, got ${unclaimed.length}`);
    assert(!integrity.findMatchingUserParticipant(manualBill, guestUser), 'Marco userId should not match yet');

    const marcoSlot = unclaimed.find((p) => p.name === 'Marco')!;
    const saraSlot = unclaimed.find((p) => p.name === 'Sara')!;

    // Marco claims his placeholder slot -> binds userId, email, avatarUrl, fullName; preserves participant count & share
    const claimRes = useBillStore.getState().claimParticipantSlot(manualClaimId, marcoSlot.id, {
      userId: guestUser.id,
      email: guestUser.email,
      name: guestUser.fullName,
      avatarUrl: guestUser.avatarUrl,
    });
    assert(claimRes.ok === true, 'Claiming unclaimed slot must succeed');

    const afterClaim = useBillStore.getState().bills.find((b) => b.id === manualClaimId)!;
    assert(afterClaim.participants.length === 3, 'Claiming must NOT create a duplicate participant');
    const claimedSlot = afterClaim.participants.find((p) => p.id === marcoSlot.id)!;
    assert(claimedSlot.userId === guestUser.id, 'Claimed slot must bind userId');
    assert(claimedSlot.email === guestUser.email, 'Claimed slot must bind email');
    assert(claimedSlot.name === guestUser.fullName, 'Claimed slot must bind signed-in display name');
    assert(claimedSlot.avatarUrl === guestUser.avatarUrl, 'Claimed slot must bind avatarUrl');
    assert(approxEqual(integrity.calculateParticipantShare(afterClaim, claimedSlot.id).totalDue, 30), 'Pre-assigned share (€30) must be preserved');

    // Subsequent match finds Marco immediately without re-prompting
    assert(integrity.findMatchingUserParticipant(afterClaim, guestUser)?.id === marcoSlot.id, 'Subsequent open must match claimed slot');
    const remainingUnclaimed = integrity.getUnclaimedManualPlaceholders(afterClaim);
    assert(remainingUnclaimed.length === 1 && remainingUnclaimed[0].id === saraSlot.id, 'Only Sara should remain unclaimed');

    // Another signed-in user must NOT hijack Marco's already-claimed slot
    const hijackRes = useBillStore.getState().claimParticipantSlot(manualClaimId, marcoSlot.id, {
      userId: otherGuestUser.id,
      email: otherGuestUser.email,
      name: otherGuestUser.fullName,
    });
    assert(hijackRes.ok === false && hijackRes.reason === 'already_claimed', 'Another user cannot hijack an already-claimed slot');
    console.log('  PASSED!\n');

    console.log('ALL TABLE JOIN, SETTLEMENT, REJOIN & MANUAL CLAIM TESTS PASSED!');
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
