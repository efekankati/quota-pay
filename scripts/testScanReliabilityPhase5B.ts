import assert from 'node:assert/strict';
import Module from 'node:module';

(globalThis as any).__DEV__ = false;
const origResolve = (Module as any)._resolveFilename;
(Module as any)._resolveFilename = function (request: string, parent: any, isMain: boolean, options: any) {
  if (request === 'expo/fetch') return '__mock_expo__';
  if (request === 'react-native') return '__mock_rn__';
  if (request === 'expo-print') return '__mock_print__';
  if (request === 'expo-file-system/legacy' || request === 'expo-file-system') return '__mock_fs__';
  if (request === 'expo-intent-launcher') return '__mock_il__';
  if (request === 'expo-constants') return '__mock_const__';
  if (request === 'expo' || request === 'expo-image-manipulator') return '__mock_expo__';
  if (request === 'expo-web-browser' || request === 'expo-linking' || request === 'expo-auth-session' || request === 'expo-secure-store') return '__mock_expo__';
  if (request.includes('useLanguageStore')) return '__mock_lang__';
  return origResolve.call(this, request, parent, isMain, options);
};
require.cache['__mock_rn__'] = {
  id: '__mock_rn__',
  filename: '__mock_rn__',
  loaded: true,
  exports: { Platform: { OS: 'android' }, Share: { share: async () => ({ action: 'sharedAction' }) } },
} as any;
require.cache['__mock_print__'] = {
  id: '__mock_print__',
  filename: '__mock_print__',
  loaded: true,
  exports: { printAsync: async () => {}, printToFileAsync: async () => ({ uri: 'file:///tmp/print.pdf' }) },
} as any;
require.cache['__mock_fs__'] = { id: '__mock_fs__', filename: '__mock_fs__', loaded: true, exports: {} } as any;
require.cache['__mock_il__'] = { id: '__mock_il__', filename: '__mock_il__', loaded: true, exports: {} } as any;
require.cache['__mock_const__'] = {
  id: '__mock_const__',
  filename: '__mock_const__',
  loaded: true,
  exports: { default: { expoConfig: {} } },
} as any;
require.cache['__mock_expo__'] = { id: '__mock_expo__', filename: '__mock_expo__', loaded: true, exports: { get fetch() { return globalThis.fetch; }, requireNativeModule: () => ({}) } } as any;
require.cache['__mock_lang__'] = { id: '__mock_lang__', filename: '__mock_lang__', loaded: true, exports: { useLanguageStore: { getState: () => ({ language: 'en' }) } } } as any;

const {
  ScanPipelineError,
  ScanSessionCoordinator,
  classifyScanError,
  computeImageFingerprint,
  createCorrectionDraft,
  delayWithAbort,
  describeReconciliationIssues,
  isScanCancelledError,
  reconcileCorrectionDraft,
} = require('../src/utils/scanLifecycle') as typeof import('../src/utils/scanLifecycle');
const {
  GeminiReceiptService,
  MAX_CLIENT_RECEIPT_BASE64_BYTES,
} = require('../src/services/ai/GeminiReceiptService') as typeof import('../src/services/ai/GeminiReceiptService');
type GeminiReceiptResult = import('../src/services/ai/GeminiReceiptService').GeminiReceiptResult;
const { ServerGeminiProxy } = require('../server/src/geminiProxy') as typeof import('../server/src/geminiProxy');
const {
  MAX_SAFE_RECEIPT_PIXELS,
  computeMemorySafeTargetDimensions,
} = require('../src/utils/receiptImageProcessor') as typeof import('../src/utils/receiptImageProcessor');
const { selectStalePdfExportsToPrune } = require('../src/utils/exportBillSummary') as typeof import('../src/utils/exportBillSummary');

function makeOkReceiptResponse(overrides: Record<string, any> = {}) {
  return new Response(
    JSON.stringify({
      result: {
        restaurantName: 'Trattoria Romana',
        receiptCategory: 'restaurant',
        currency: 'EUR',
        items: [
          { name: 'Pasta Carbonara', quantity: 1, unitPrice: 14, totalPrice: 14, isCoperto: false, vatRate: 10 },
          { name: 'Acqua Frizzante', quantity: 1, unitPrice: 3, totalPrice: 3, isCoperto: false, vatRate: 10 },
        ],
        billDiscounts: [],
        discountTotal: 0,
        copertoTotal: 0,
        subtotal: 15.45,
        vatAmount: 1.55,
        total: 17,
        printedTotalPresent: true,
        taxPrinted: true,
        additionalTax: 0,
        rounding: 0,
        incomplete: false,
        ...overrides,
      },
      modelUsed: 'gemini-3.5-flash-lite',
      usage: { totalTokens: 120, estimatedCostUsd: 0.0001 },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

async function run() {
  // 1. ScanSessionCoordinator: single-flight lock, cancel invalidation, duplicate recent guard
  const coord = new ScanSessionCoordinator();
  const r1 = coord.beginRun({ fingerprint: 'fp_same', nowMs: 1000 });
  assert.strictEqual(r1.started, true);
  if (!r1.started) throw new Error('expected start');

  const rDupInFlight = coord.beginRun({ fingerprint: 'fp_other', nowMs: 1050 });
  assert.deepStrictEqual(rDupInFlight, { started: false, reason: 'in_flight' });
  assert.strictEqual(coord.isCurrent(r1.runId), true);

  coord.cancelActive();
  assert.strictEqual(r1.signal.aborted, true);
  assert.strictEqual(coord.isCurrent(r1.runId), false);
  assert.strictEqual(coord.isInFlight(), false);

  const r2 = coord.beginRun({ fingerprint: 'fp_same', nowMs: 2000 });
  assert.strictEqual(r2.started, true);
  if (!r2.started) throw new Error('expected start');
  coord.recordCommittedBill(r2.runId, 'fp_same', 'bill_123', 2000);
  coord.finishRun(r2.runId);

  const rDupRecent = coord.beginRun({ fingerprint: 'fp_same', nowMs: 5000 });
  assert.deepStrictEqual(rDupRecent, {
    started: false,
    reason: 'duplicate_recent',
    existingBillId: 'bill_123',
  });

  const rAllowedRetry = coord.beginRun({
    fingerprint: 'fp_same',
    allowDuplicate: true,
    nowMs: 5000,
  });
  assert.strictEqual(rAllowedRetry.started, true);
  if (rAllowedRetry.started) coord.finishRun(rAllowedRetry.runId);

  const rAfterWindow = coord.beginRun({ fingerprint: 'fp_same', nowMs: 20000 });
  assert.strictEqual(rAfterWindow.started, true);
  if (rAfterWindow.started) coord.finishRun(rAfterWindow.runId);
  console.log('PASS 1: ScanSessionCoordinator lock, cancellation, and duplicate-window guards');

  // 2. Deterministic image fingerprint
  const bigA = 'A'.repeat(4000) + 'X' + 'B'.repeat(4000);
  const bigA2 = 'A'.repeat(4000) + 'X' + 'B'.repeat(4000);
  const bigB = 'A'.repeat(4000) + 'Y' + 'B'.repeat(4000);
  assert.strictEqual(computeImageFingerprint(bigA, 1200, 1800), computeImageFingerprint(bigA2, 1200, 1800));
  assert.notStrictEqual(computeImageFingerprint(bigA, 1200, 1800), computeImageFingerprint(bigB, 1200, 1800));
  assert.notStrictEqual(computeImageFingerprint(bigA, 1200, 1800), computeImageFingerprint(bigA, 1000, 1800));
  console.log('PASS 2: Deterministic sampled image fingerprinting');

  // 3. Error classification & abortable delay
  assert.strictEqual(isScanCancelledError(new ScanPipelineError('cancelled')), true);
  const abortErr = new Error('aborted');
  abortErr.name = 'AbortError';
  assert.strictEqual(isScanCancelledError(abortErr), true);
  assert.strictEqual(classifyScanError(new Error('AI Quota Paused by Administrator')).code, 'quota_paused');
  assert.strictEqual(classifyScanError(new Error('HTTP 503 Service Unavailable')).retryable, true);
  assert.strictEqual(classifyScanError(new Error('HTTP 413 Payload Too Large')).code, 'payload_too_large');
  const delayCtrl = new AbortController();
  setTimeout(() => delayCtrl.abort(), 15);
  await assert.rejects(() => delayWithAbort(2000, delayCtrl.signal), (e: unknown) => isScanCancelledError(e));
  console.log('PASS 3: Error classification and abortable delay');

  // 4. GeminiReceiptService.parseReceipt: pre-aborted, mid-flight abort, oversize guard, 429, 413, failover & transient retry
  const originalFetch = globalThis.fetch;
  const origResolve = GeminiReceiptService.resolveOrderedProxyUrls;
  try {
    // 4a. Pre-aborted
    const preCtrl = new AbortController();
    preCtrl.abort();
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', { signal: preCtrl.signal }),
      (e: unknown) => isScanCancelledError(e)
    );

    // 4b. Client-side oversize payload guard
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('A'.repeat(MAX_CLIENT_RECEIPT_BASE64_BYTES + 10), 'image/jpeg'),
      (e: any) => e instanceof ScanPipelineError && e.code === 'payload_too_large' && !e.retryable
    );

    // 4c. Empty image guard
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('   ', 'image/jpeg'),
      (e: any) => e instanceof ScanPipelineError && e.code === 'invalid_image' && !e.retryable
    );

    // Explicitly enable the one local origin used in this failover simulation.
    (globalThis as any).__DEV__ = true;
    const { ENV } = require('../src/config/env');
    ENV.ENABLE_LOCAL_OCR = true;
    ENV.AI_PROXY_URL = 'http://p1.local';
    // 4d. Mid-flight abort stops immediately without proxy failover
    GeminiReceiptService.resolveOrderedProxyUrls = async () => ['http://p1.local', 'https://api.quotapay.me'];
    let fetchCalls = 0;
    const midCtrl = new AbortController();
    globalThis.fetch = (async (_url: any, init: any) => {
      fetchCalls++;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
        setTimeout(() => midCtrl.abort(), 15);
      });
    }) as typeof fetch;
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', { signal: midCtrl.signal, maxTransientRetries: 2 }),
      (e: unknown) => isScanCancelledError(e)
    );
    assert.strictEqual(fetchCalls, 1, 'mid-flight abort must not fail over or retry');

    // 4e. 429 quota paused stops immediately (no failover)
    fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ error: 'AI Quota Paused by Administrator' }), { status: 429 });
    }) as typeof fetch;
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', { maxTransientRetries: 2 }),
      (e: any) => e instanceof ScanPipelineError && e.code === 'quota_paused' && !e.retryable
    );
    assert.strictEqual(fetchCalls, 1);

    // 4f. 413 payload too large stops immediately
    fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ error: 'too large' }), { status: 413 });
    }) as typeof fetch;
    await assert.rejects(
      () => GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', { maxTransientRetries: 2 }),
      (e: any) => e instanceof ScanPipelineError && e.code === 'payload_too_large' && !e.retryable
    );
    assert.strictEqual(fetchCalls, 1);

    // 4g. Timeout failover to second proxy succeeds
    fetchCalls = 0;
    const stages: string[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      fetchCalls++;
      if (String(url).includes('p1.local')) {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const e = new Error('timeout');
            e.name = 'AbortError';
            reject(e);
          });
        });
      }
      return makeOkReceiptResponse();
    }) as typeof fetch;
    const failoverRes = await GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', {
      timeoutMs: 30,
      maxTransientRetries: 0,
      onStageChange: (stage) => stages.push(stage),
    });
    assert.strictEqual(failoverRes.total, 17);
    assert.strictEqual(fetchCalls, 2);
    assert.ok(stages.includes('uploading') && stages.includes('analyzing') && stages.includes('reconciling'));

    // 4h. Single-proxy transient 503 recovers on retry attempt 2
    GeminiReceiptService.resolveOrderedProxyUrls = async () => ['https://api.quotapay.me'];
    fetchCalls = 0;
    const retryFlags: boolean[] = [];
    globalThis.fetch = (async () => {
      fetchCalls++;
      if (fetchCalls === 1) {
        return new Response(JSON.stringify({ error: 'temporary outage' }), { status: 503 });
      }
      return makeOkReceiptResponse();
    }) as typeof fetch;
    const retryRes = await GeminiReceiptService.parseReceipt('abcd', 'image/jpeg', {
      maxTransientRetries: 1,
      onStageChange: (stage, meta) => {
        if (stage === 'analyzing') retryFlags.push(Boolean(meta?.retrying));
      },
    });
    assert.strictEqual(retryRes.total, 17);
    assert.strictEqual(fetchCalls, 2);
    assert.deepStrictEqual(retryFlags, [false, true]);
    console.log('PASS 4: GeminiReceiptService abort, payload guard, 429/413, failover, and transient retry');

    // 5. ServerGeminiProxy respects AbortSignal without iterating fallback models
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key';
    let serverCalls = 0;
    const serverCtrl = new AbortController();
    globalThis.fetch = (async (_url: any, init: any) => {
      serverCalls++;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('aborted');
          e.name = 'AbortError';
          reject(e);
        });
        setTimeout(() => serverCtrl.abort(), 15);
      });
    }) as typeof fetch;
    await assert.rejects(
      () => ServerGeminiProxy.parseReceipt('abcd', 'image/jpeg', serverCtrl.signal),
      (e: any) => e?.name === 'AbortError'
    );
    assert.strictEqual(serverCalls, 1, 'ServerGeminiProxy must stop model fallback loop on abort');
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    console.log('PASS 5: ServerGeminiProxy honors AbortSignal without fallback storms');
  } finally {
    (globalThis as any).__DEV__ = false;
    globalThis.fetch = originalFetch;
    GeminiReceiptService.resolveOrderedProxyUrls = origResolve;
  }

  // 6. Memory-safe target dimensions for 48MP photos & tall thermal receipts
  const photo48Mp = computeMemorySafeTargetDimensions(6000, 8000, 1800, MAX_SAFE_RECEIPT_PIXELS);
  assert.ok(photo48Mp.width * photo48Mp.height <= MAX_SAFE_RECEIPT_PIXELS);
  assert.ok(photo48Mp.height <= 1800);
  const tallReceipt = computeMemorySafeTargetDimensions(1000, 5000, 1800, MAX_SAFE_RECEIPT_PIXELS);
  assert.ok(tallReceipt.width * tallReceipt.height <= MAX_SAFE_RECEIPT_PIXELS);
  assert.strictEqual(tallReceipt.height, 2100, 'tall receipt keeps up to 2100px vertical detail');
  const wideTall = computeMemorySafeTargetDimensions(1600, 3600, 1800, MAX_SAFE_RECEIPT_PIXELS);
  assert.ok(wideTall.width * wideTall.height <= MAX_SAFE_RECEIPT_PIXELS);
  const smallImg = computeMemorySafeTargetDimensions(640, 960, 1800, MAX_SAFE_RECEIPT_PIXELS);
  assert.deepStrictEqual({ w: smallImg.width, h: smallImg.height }, { w: 640, h: 960 });
  console.log('PASS 6: Memory-safe bitmap dimension caps (48MP, tall 1:5 receipt, no upscale)');

  // 7. Guided Correction Draft: fix misread item price to clear unexplained_difference
  const flaggedScan: GeminiReceiptResult = {
    restaurantName: 'Osteria Test',
    receiptCategory: 'restaurant',
    currency: 'EUR',
    items: [
      { name: 'Risotto', quantity: 1, unitPrice: 18, totalPrice: 18, isCoperto: false },
      { name: 'Vino', quantity: 1, unitPrice: 18, totalPrice: 18, isCoperto: false }, // misread, actually 8
    ],
    copertoTotal: 0,
    subtotal: 26,
    vatAmount: 0,
    taxPrinted: false,
    printedTotalPresent: true,
    total: 26,
    reconciliation: {
      printedTotal: 26,
      itemsMinor: 3600,
      discountMinor: 0,
      includedTaxMinor: null,
      additionalTaxMinor: 0,
      roundingMinor: 0,
      calculatedMinor: 3600,
      differenceMinor: -1000,
      issues: ['unexplained_difference'],
    },
  };
  const draft = createCorrectionDraft(flaggedScan);
  const beforeFix = reconcileCorrectionDraft(draft);
  assert.strictEqual(beforeFix.valid, false);
  assert.ok(beforeFix.reconciliation.issues.includes('unexplained_difference'));

  draft.items[1].totalPrice = 8;
  draft.items[1].unitPrice = 8;
  const afterFix = reconcileCorrectionDraft(draft);
  assert.strictEqual(afterFix.valid, true);
  assert.strictEqual(afterFix.calculatedTotal, 26);
  assert.strictEqual(afterFix.result.vatAmount, 0, 'never invent synthetic VAT');
  assert.strictEqual(afterFix.result.taxPrinted, false);
  console.log('PASS 7: Guided Correction Draft resolves misread item without inventing VAT');

  // 8. Guided Correction Draft: ambiguous currency + missing total using calculated total
  const missingTotalDraft = createCorrectionDraft({
    restaurantName: 'Cafe Example',
    currency: '',
    items: [{ name: 'Espresso', quantity: 2, unitPrice: 2.5, totalPrice: 5, isCoperto: false }],
    copertoTotal: 0,
    subtotal: 5,
    vatAmount: 0,
    taxPrinted: false,
    printedTotalPresent: false,
    total: 0,
    reconciliation: {
      printedTotal: null,
      itemsMinor: 500,
      discountMinor: 0,
      includedTaxMinor: null,
      additionalTaxMinor: 0,
      roundingMinor: 0,
      calculatedMinor: 500,
      differenceMinor: null,
      issues: ['ambiguous_currency', 'missing_total'],
    },
  });
  missingTotalDraft.currency = 'EUR';
  missingTotalDraft.useCalculatedTotal = true;
  const resolvedMissing = reconcileCorrectionDraft(missingTotalDraft);
  assert.strictEqual(resolvedMissing.valid, true);
  assert.strictEqual(resolvedMissing.result.total, 5);
  assert.strictEqual(resolvedMissing.result.currency, 'EUR');
  assert.strictEqual(resolvedMissing.result.printedTotalPresent, false);
  assert.equal(resolvedMissing.reconciliation.printedTotal, null);
  assert.equal(resolvedMissing.reconciliation.totalSource, 'accepted_calculation');
  assert.deepStrictEqual(
    describeReconciliationIssues(['unexplained_difference', 'ambiguous_currency', 'missing_total', 'ambiguous_currency']),
    ['ambiguous_currency', 'missing_total', 'unexplained_difference']
  );
  console.log('PASS 8: Guided Correction Draft resolves missing total & currency cleanly');

  // 9. Guided Correction Draft preserves Turkish fuel measurement & exact printed KDV (₺68.34)
  const fuelParsed = GeminiReceiptService.normalizeReceiptResult({
    restaurantName: '',
    receiptDate: '2025-01-15',
    receiptCategory: 'fuel_travel',
    currency: 'TRY',
    items: [
      {
        name: 'MOTORİN',
        quantity: 1,
        unitPrice: 410,
        totalPrice: 410,
        isCoperto: false,
        vatRate: 20,
        measurement: { value: 10, unit: 'L', unitPrice: 41, rawUnit: 'LT', precision: 3 },
      },
    ],
    copertoTotal: 0,
    subtotal: 341.66,
    vatAmount: 68.34,
    vatBreakdown: [{ rate: 20, taxAmount: 68.34, netAmount: 341.66, grossAmount: 410, inclusive: true }],
    taxPrinted: true,
    printedTotalPresent: true,
    total: 410,
  });
  const fuelDraft = createCorrectionDraft(fuelParsed);
  fuelDraft.restaurantName = 'Opet Istasyon';
  const fuelReconciled = reconcileCorrectionDraft(fuelDraft);
  assert.strictEqual(fuelReconciled.valid, true);
  assert.strictEqual(fuelReconciled.result.vatAmount, 68.34);
  assert.strictEqual(fuelReconciled.result.items[0].measurement?.value, 10);
  assert.strictEqual(fuelReconciled.result.items[0].measurement?.unit, 'L');
  assert.strictEqual(fuelReconciled.result.items[0].measurement?.unitPrice, 41);
  console.log('PASS 9: Guided Correction Draft preserves Turkish fuel measurement & exact ₺68.34 KDV');

  // 10. Stale PDF export cache pruning preserves keepName and enforces age + count caps
  const now = 1_000_000_000;
  const day = 24 * 60 * 60 * 1000;
  const entries = [
    { name: 'current.pdf', modificationTimeMs: now },
    { name: 'old.pdf', modificationTimeMs: now - 2 * day },
    ...Array.from({ length: 12 }, (_, idx) => ({
      name: `recent_${idx}.pdf`,
      modificationTimeMs: now - idx * 60_000,
    })),
  ];
  const prune = selectStalePdfExportsToPrune(entries, 'current.pdf', now, { maxAgeMs: day, maxFiles: 10 });
  assert.ok(!prune.includes('current.pdf'), 'never prune active keepName');
  assert.ok(prune.includes('old.pdf'), 'prune file older than 24h');
  assert.ok(prune.includes('recent_11.pdf') && prune.includes('recent_10.pdf') && prune.includes('recent_9.pdf'));
  assert.strictEqual(prune.length, 4);
  console.log('PASS 10: selectStalePdfExportsToPrune enforces TTL and max-file caps safely');

  console.log('\nALL 10 PHASE 5B SCAN RELIABILITY, ABORT, RETRY, MEMORY & CORRECTION TESTS PASSED!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
