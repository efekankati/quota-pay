import type { LineItem, Participant } from '../../types/bill';
import {
  getPersistentItemSync,
  getUserScopedStorageKey,
  removePersistentItemSync,
  setPersistentItemSync,
} from './persistentStorage';

export const MANUAL_BILL_DRAFT_VERSION = 1;
export const MANUAL_BILL_DRAFT_BASE_KEY = 'quota_manual_bill_draft_v1';

export interface ManualBillDraft {
  version: number;
  billId: string | null;
  updatedAt: number;
  title: string;
  currency: string;
  splitMode: 'even' | 'by_item';
  manualAmountInput: string;
  items: LineItem[];
  copertoEnabled: boolean;
  copertoPerPersonInput: string;
  tipPercentage: number;
  tipCustomAmount?: number;
  participants: Participant[];
  includedParticipantIds: string[];
}

export function getManualBillDraftKey(userId?: string | null): string {
  return getUserScopedStorageKey(MANUAL_BILL_DRAFT_BASE_KEY, userId);
}

function isValidDraft(candidate: unknown): candidate is ManualBillDraft {
  if (!candidate || typeof candidate !== 'object') return false;
  const d = candidate as Partial<ManualBillDraft>;
  if (d.version !== MANUAL_BILL_DRAFT_VERSION) return false;
  if (typeof d.updatedAt !== 'number' || !Number.isFinite(d.updatedAt)) return false;
  if (typeof d.title !== 'string') return false;
  if (typeof d.currency !== 'string' || d.currency.length === 0) return false;
  if (d.splitMode !== 'even' && d.splitMode !== 'by_item') return false;
  if (typeof d.manualAmountInput !== 'string') return false;
  if (!Array.isArray(d.items)) return false;
  if (typeof d.copertoEnabled !== 'boolean') return false;
  if (typeof d.copertoPerPersonInput !== 'string') return false;
  if (typeof d.tipPercentage !== 'number' || !Number.isFinite(d.tipPercentage)) return false;
  if (
    d.tipCustomAmount !== undefined &&
    (typeof d.tipCustomAmount !== 'number' || !Number.isFinite(d.tipCustomAmount))
  ) {
    return false;
  }
  if (!Array.isArray(d.participants)) return false;
  if (!Array.isArray(d.includedParticipantIds)) return false;
  return true;
}

/**
 * Atomically persists the complete manual bill builder draft as a single versioned JSON object.
 * Uses dual-copy crash-safe writes (.json + .bak.json) on Native Android/iOS and localStorage on Web.
 */
export function saveManualBillDraft(
  draft: Omit<ManualBillDraft, 'version' | 'updatedAt'> & { updatedAt?: number },
  userId?: string | null
): boolean {
  try {
    const payload: ManualBillDraft = {
      version: MANUAL_BILL_DRAFT_VERSION,
      billId: draft.billId ?? null,
      updatedAt: draft.updatedAt ?? Date.now(),
      title: draft.title ?? '',
      currency: draft.currency || 'EUR',
      splitMode: draft.splitMode === 'by_item' ? 'by_item' : 'even',
      manualAmountInput: draft.manualAmountInput ?? '',
      items: Array.isArray(draft.items) ? draft.items : [],
      copertoEnabled: Boolean(draft.copertoEnabled),
      copertoPerPersonInput: draft.copertoPerPersonInput ?? '',
      tipPercentage: Number.isFinite(draft.tipPercentage) ? draft.tipPercentage : 0,
      ...(draft.tipCustomAmount !== undefined && Number.isFinite(draft.tipCustomAmount)
        ? { tipCustomAmount: draft.tipCustomAmount }
        : {}),
      participants: Array.isArray(draft.participants) ? draft.participants : [],
      includedParticipantIds: Array.isArray(draft.includedParticipantIds)
        ? draft.includedParticipantIds
        : [],
    };
    const key = getManualBillDraftKey(userId);
    setPersistentItemSync(key, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn('[ManualBillDraft] Failed to save draft:', err);
    return false;
  }
}

/**
 * Loads and validates the stored versioned manual bill draft.
 * Returns null if missing, corrupt, incompatible schema version, or belonging to a different bill.
 */
export function loadManualBillDraft(
  expectedBillId?: string | null,
  userId?: string | null
): ManualBillDraft | null {
  try {
    const key = getManualBillDraftKey(userId);
    const raw = getPersistentItemSync(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidDraft(parsed)) return null;
    if (
      expectedBillId !== undefined &&
      expectedBillId !== null &&
      parsed.billId !== null &&
      parsed.billId !== expectedBillId
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Atomically removes the manual bill draft so cleared values never bleed into the next receipt.
 */
export function clearManualBillDraft(userId?: string | null): void {
  try {
    const key = getManualBillDraftKey(userId);
    removePersistentItemSync(key);
  } catch (err) {
    console.warn('[ManualBillDraft] Failed to clear draft:', err);
  }
}

export interface ManualBillDraftDebouncer {
  schedule: (
    draft: Omit<ManualBillDraft, 'version' | 'updatedAt'> & { updatedAt?: number },
    userId?: string | null
  ) => void;
  flush: () => void;
  cancel: () => void;
  hasPending: () => boolean;
}

/**
 * Creates a crash-safe debounced draft writer.
 * Call `flush()` on navigation back, app backgrounding, pagehide, or unmount so no edit is lost.
 * Call `cancel()` before `clearManualBillDraft()` on discard or generation so no trailing timer
 * resurrects a cleared draft.
 */
export function createManualBillDraftDebouncer(delayMs = 250): ManualBillDraftDebouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: {
    draft: Omit<ManualBillDraft, 'version' | 'updatedAt'> & { updatedAt?: number };
    userId?: string | null;
  } | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pending = null;
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending) {
      const toWrite = pending;
      pending = null;
      saveManualBillDraft(toWrite.draft, toWrite.userId);
    }
  };

  const schedule = (
    draft: Omit<ManualBillDraft, 'version' | 'updatedAt'> & { updatedAt?: number },
    userId?: string | null
  ) => {
    pending = { draft, userId };
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      flush();
    }, delayMs);
  };

  return {
    schedule,
    flush,
    cancel,
    hasPending: () => pending !== null,
  };
}
