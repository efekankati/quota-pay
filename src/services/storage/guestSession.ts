import { getPersistentItemSync, removePersistentItemSync, setPersistentItemSync } from './persistentStorage';

// Browser tabs can represent different diners at the same table. Keep the
// capability, pointer and offline intent in the same scope through refresh.
// A blocked web storage API must never fall back to another tab's identity.
const memory = new Map<string, string>();
function webTab() {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export const guestSession = {
  get(key: string) {
    if (!webTab()) return getPersistentItemSync(key);
    try { return window.sessionStorage.getItem(key); }
    catch { return memory.get(key) ?? null; }
  },
  set(key: string, value: string) {
    if (!webTab()) return setPersistentItemSync(key, value);
    try { window.sessionStorage.setItem(key, value); }
    catch { memory.set(key, value); }
  },
  remove(key: string) {
    if (!webTab()) return removePersistentItemSync(key);
    memory.delete(key);
    try { window.sessionStorage.removeItem(key); } catch {}
  },
};

export function storedSeatKey(id: string) {
  const seat = guestSession.get('quota_guest_seat_' + id);
  return seat ? guestSession.get('quota_seat_' + id + '_' + seat) ?? undefined : undefined;
}

/**
 * Removes ONLY guest session keys scoped to a single retired or unavailable bill ID.
 * Never calls `sessionStorage.clear()`, `localStorage.clear()`, or deletes other bills' state.
 */
export function clearGuestBillStorage(billId: string): void {
  if (!billId) return;
  const seatPrefix = `quota_seat_${billId}_`;
  const activeSeat = guestSession.get(`quota_guest_seat_${billId}`);
  if (activeSeat) {
    guestSession.remove(`${seatPrefix}${activeSeat}`);
  }
  if (webTab()) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const key = window.sessionStorage.key(i);
        if (key && key.startsWith(seatPrefix)) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        window.sessionStorage.removeItem(key);
      }
    } catch {}
  }
  for (const key of Array.from(memory.keys())) {
    if (key.startsWith(seatPrefix)) {
      memory.delete(key);
    }
  }
  guestSession.remove(`quota_guest_seat_${billId}`);
  guestSession.remove(`quota_guest_report_${billId}`);
  guestSession.remove(`quota_tab_guest_${billId}`);
}
