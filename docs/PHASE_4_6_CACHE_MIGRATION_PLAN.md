# Phase 4.6 â€” Client Cache Migration Plan & Architecture

**Branch:** `fix/phase46-client-cache-migration` (based on `fix/phase45-final-validation-and-recovery` at `dad2b3a`)
**Scope:** Account-scoped, capability-gated client cache migration handling permanently retired Phase 4.5 test bills (`QP045` + `public.check_retired_bills(text[])`).

---

## 1. Persistence Inventory (Audited Across Codebase)

| Storage Key / Mechanism | Scope | Platform | Contains | Phase 4.6 Action |
|---|---|---|---|---|
| `quota_bills_v2_<userId>` | Account | Native `.json`/`.bak.json`, Web `localStorage` | `bills`, `groups`, `activeBillId`, `ownerUserId`, `pendingWrites`, `pendingUpsertIds`, `pendingDeleteIds`, `deletedBillIds`, `retiredBillIds` (new), `deletedGroupIds`, `pendingGroupSync` | Remove **only** confirmed retired IDs; preserve groups, tombstones, legitimate offline bills, and unrelated pending ops. |
| `quota_cache_migration_v1_<userId>` (new) | Account | Native `.json`/`.bak.json`, Web `localStorage` | `version`, `ownerUserId`, `generation`, `status` (`idle`/`in_progress`/`completed`), `retiredBillIds`, `lastCheckedAt`, `completedAt` | Tracks migration state with read-back verification before marking `completed`. |
| `quota_manual_bill_draft_v1_<userId>` | Account | Native `.json`/`.bak.json`, Web `localStorage` | In-progress manual bill builder draft (`billId: string \| null`) | Clear **only** when `draft.billId !== null` and confirmed retired. Always preserve `null`-ID drafts and unrelated drafts. |
| `quota_guest_seat_<billId>` | Bill / Tab | Web `sessionStorage` (or native persistent) | Active anonymous guest seat ID | Clear **only** for retired/unavailable `billId`. |
| `quota_seat_<billId>_<seatId>` | Bill / Seat / Tab | Web `sessionStorage` (or native persistent) | 64-hex anonymous seat capability proof | Clear **only** for retired/unavailable `billId`. |
| `quota_guest_report_<billId>` | Bill / Tab | Web `sessionStorage` (or native persistent) | Offline anonymous payment report intent | Clear **only** for retired/unavailable `billId`. |
| `quota_tab_guest_<billId>` | Bill / Tab | Web `sessionStorage` | Current guest participantId and screen across refresh | Clear **only** for retired/unavailable `billId`. |
| `quota_bills_storage` | Legacy | Native / Web | Deprecated pre-namespace key | Already removed during hydration/reset; untouched otherwise. |
| `quota_auth_v3_storage`, `quota_session_v3_cookie`, `sb-*-auth-token` | Device / Auth | Native / Web + Cookie mirror | Auth sessions & refresh tokens | **NEVER touch.** |
| `quota_accounts_vault_v3` | Device / Auth | LocalStorage / Native | Encrypted fast-switch vault (`qenc_v1`) | **NEVER touch.** |
| `quota_notifications_v1_storage_<userId>` | Account | Scoped persistent | Read notification IDs | **NEVER touch.** |
| `quota_language_storage`, `quota_theme_storage`, `quota_cookie_consent_v1`, `quota_ota_runtime_meta_v1` | Device | LocalStorage / Native | Preferences, consent, OTA metadata | **NEVER touch.** |

---

## 2. Authoritative Retirement Contract

- **Only** two authoritative signals can mark a bill permanently retired:
  1. Database write error with exact SQLSTATE **`QP045`** (from `quota_phase45.guard_bill()`).
  2. Authenticated RPC **`public.check_retired_bills(p_sync_ids text[])`** returning `{ capability: 'phase45_v1', generation: 'phase45_reset_v1', retired_ids: [...] }`, strictly intersected with the caller's exact candidate IDs.
- **Explicitly NEVER treated as retirement:** network failure, request timeout, generic HTTP 404, RLS rejection (`42501`), auth expiry (`401`/`PGRST301`), CAS conflict (`409`), missing RPC (`PGRST202`/`42883`), empty snapshot, partial page, Edge Function outage, malformed payload, or generic DB error.

---

## 3. Startup & Migration Ordering

1. **Auth resolution** (`useAuthStore`)
2. **Account namespace selection & previous account clear** (`hydrateForUser`)
3. **Local store hydration + cached `retiredBillIds` union** (`quota_bills_v2_<account>` + `quota_cache_migration_v1_<account>`)
4. **Authoritative retirement capability check** (`BillSyncService.checkRetiredBills` before draining queues)
5. **Atomic targeted retirement & read-back verification** (`in_progress` â†’ `applyAuthoritativeRetirement` â†’ verify durable read-back â†’ `completed`)
6. **Cloud snapshot reconciliation & pending write flush** (`deletedBillIds` / `retiredBillIds` prevent resurrection)
7. **Navigation / guest invitation resolution** (`RootNavigator` shows localized `invitationUnavailable` or `invitationExpired`, never falls back to `bills[0]`, never leaks organizer share)

---

## 4. Compatibility Matrix (Old vs New Client / Backend)

| Client | Backend | Behavior |
|---|---|---|
| Old client | Old backend | Unchanged legacy behavior. |
| New client | Old backend (no `check_retired_bills`) | RPC returns `PGRST202`/`42883` â†’ `capabilityAvailable: false` â†’ migration stays `idle`, zero local data deleted. |
| New client | Migrated backend (Phase 4.5 + RPC) | Capability `phase45_v1` detected â†’ checks candidate IDs â†’ prunes only confirmed retired IDs â†’ marks `completed` after read-back verification. |
| Old client | Migrated backend | `phase45_guard` raises `QP045` on retired bill resurrection attempts; old clients fail visibly instead of silently recreating test bills. |
| Connectivity loss mid-transition | Migrated backend | Local data preserved; `in_progress` or `idle` retried cleanly on next online launch/sync. |
| Device missed maintenance window | Migrated backend | First online sync checks all cached candidate IDs against permanent `quota_phase45.retired` registry and cleans cleanly. |
