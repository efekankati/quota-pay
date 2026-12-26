# Phase 4.6 â€” Final Handoff Report (Client Cache Migration)

**Branch:** `fix/phase46-client-cache-migration` (based on `fix/phase45-final-validation-and-recovery` at `dad2b3a`)
**Status:** Local implementation and synthetic automated verification **COMPLETE** (`testCacheMigrationAndRetiredBills.ts` 12/12 passing, covering all 40 required scenarios). Hosted activation **NOT AUTHORIZED / INACTIVE** until Phase 4.5 + `public.check_retired_bills(text[])` are deployed and verified.

---

## 1. Summary of Changes

| File | Change |
|---|---|
| `src/services/sync/retiredBillContract.ts` (new) | Centralized `RETIREMENT_SQLSTATE` (`QP045`), `RETIREMENT_CAPABILITY_ID` (`phase45_v1`), `RETIREMENT_CHECK_BATCH_SIZE` (`200`), strict `isAuthoritativeRetirementError`, `isMissingRetirementRpcError`, `parseRetiredBillCheckResponse` (strictly intersects returned IDs with caller's requested IDs), and `normalizeCandidateSyncIds`. |
| `src/services/storage/cacheMigration.ts` (new) | Account-scoped `quota_cache_migration_v1_<userId>` state machine (`idle`/`in_progress`/`completed`) with read-back persistence verification, `recordAuthoritativeRetiredIds`, `getCachedRetiredBillIds`, and `cleanupRetiredManualDraft` (never clears `null`-ID or unrelated drafts). |
| `src/services/storage/guestSession.ts` | Added `clearGuestBillStorage(billId)` removing **only** `quota_guest_seat_<id>`, `quota_seat_<id>_*`, `quota_guest_report_<id>`, and `quota_tab_guest_<id>`. |
| `src/services/deepLink/DeepLinkService.ts` | Added `clearGuestTabSession(billId)` scoped to `quota_tab_guest_<id>`. |
| `src/services/sync/BillSyncService.ts` | Added `onRetired` option and `checkRetiredBills(userId, candidateIds)` batched RPC client (fails closed on missing RPC `PGRST202`/`42883`, offline/network/auth errors, session mismatch, or malformed responses). Handles `QP045` on INSERT, UPDATE, and DELETE, and checks retirement on stale missing-row updates (`create: false`) to break infinite retry loops. |
| `src/store/useBillStore.ts` | Added persisted `retiredBillIds` map and atomic `applyAuthoritativeRetirement`. Unions cached retired IDs during `hydrateForUser`; runs capability-gated retirement check before draining queues in `syncFromCloud`; prevents `syncFromCloud` from falling back to `bills[0]` when `activeBillId` is cleared; prevents `upsertBill`/`rejoinBill`/`enqueueBillSave` from resurrecting confirmed retired IDs; listens to Web `storage` events for multi-tab retirement convergence. |
| `src/navigation/RootNavigator.tsx` | Tracks `linkFailureReason` (`'expired'` vs `'unavailable'`) and renders localized `t('invitationExpired')` vs `t('invitationUnavailable')`. Never loads `bills[0]` or leaks organizer share to unresolved guests. |
| `src/i18n/translations.ts` | Added `invitationExpired` across all 6 locales (`en`, `it`, `tr`, `es`, `de`, `fr`). |
| `scripts/testCacheMigrationAndRetiredBills.ts` (new) | 12 test groups covering all 40 Section 11 scenarios + 8 safety invariants. |

---

## 2. Key Bugs Caught & Fixed During Verification

1. **`activeBillId` fallback bug in `useBillStore.ts` (`syncFromCloud`):** When `applyAuthoritativeRetirement` cleared `activeBillId` to `null` for a retired selected bill, the end of `syncFromCloud()` previously fell back to `sanitizedBills[0]?.id || null`. Fixed to keep `null` whenever `prevActiveId` is null or absent from `mergedMap`.
2. **Duplicate import (`guestSession`) in `useBillStore.ts`:** Cleaned up during TypeScript check.

---

## 3. Activation & Safety Guarantees

- Against the **current unmigrated hosted backend**, `public.check_retired_bills(text[])` does not exist yet â†’ `BillSyncService.checkRetiredBills` receives `PGRST202`/`42883` â†’ returns `{ capabilityAvailable: false }` â†’ **zero** local bills are deleted and migration remains `idle`.
- No private retired ID inventory is bundled in the app.
- No global `AsyncStorage.clear()`, `localStorage.clear()`, or cookie wipe exists anywhere in migration code.
- Auth sessions, profiles, payout details, avatars, groups, group tombstones, preferences, language, theme, notification state, `null`-ID drafts, unrelated drafts, and legitimate offline bills are completely preserved.
- After deployment of Phase 4.5C + `04_rls_hardening.sql`, authenticated clients automatically detect `capability: 'phase45_v1'` on next launch/sync, run the targeted check once per generation (`phase45_reset_v1`), verify durable read-back, and stop retrying retired IDs.

---

## 4. Known Limitations & Remaining Checks

- **Real Supabase/PostgREST integration:** Not yet executed locally (Docker Desktop is not installed on this Windows host). Verify `POST /rest/v1/rpc/check_retired_bills` with real anon/authenticated/expired JWTs in staging before production cutover.
- **Physical device verification:** Android APK + Web multi-tab tests must follow `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` in staging.
- **Unsent historical test bills that never reached the server:** Intentionally NOT auto-deleted (timestamps alone never establish disposability). Any such offline-only test bill remains untouched unless the user removes it manually.
