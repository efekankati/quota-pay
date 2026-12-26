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
