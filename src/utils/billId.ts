const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

function randomHex(byteLength = 8): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generates an unguessable bill ID with an epoch prefix for rough chronological
 * sorting and 64 bits of random entropy to mitigate URL/IBAN enumeration.
 * Existing legacy `bill_<epoch_ms>` IDs remain fully supported.
 */
export function generateBillId(nowMs: number = Date.now()): string {
  return `bill_${Math.trunc(nowMs)}_${randomHex(8)}`;
}

/**
 * Validates that a bill/split identifier is structurally safe for lookups.
 */
export function isValidBillId(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string') return false;
  return SAFE_ID_RE.test(raw.trim());
}
