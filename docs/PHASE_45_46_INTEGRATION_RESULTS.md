# Quota Pay — Phase 4.5D & Phase 4.6B Integration Results

**Date:** 2026-12-27
**Repository:** `efekankati/quota-pay` (`me.quotapay.app`)
**Branch:** `fix/phase45-46-supabase-integration-validation` (branched from `fix/phase46-client-cache-migration` at `7426faa`)
**Hosted Operations Executed:** **NONE** (zero SQL, zero deploys, zero pushes, zero workflow changes).

---

## 1. Branch & Commit History

- `main`: `68f48c93f387f23a668616863a940a3a487d3675` (untouched)
- `fix/phase45-final-validation-and-recovery`: `dad2b3a` (local)
- `fix/phase46-client-cache-migration`: `7426faa` (local)
- `fix/phase45-46-supabase-integration-validation` (local):
  - `fb10f9d` — `fix(sync): harden retirement authorization and activation`
  - `2a6b01c` — `fix(account): ensure payout cleanup on account deletion`
  - `8070e01` — `test(db): add real Supabase migration rehearsal`
  - `e2dfc15` — `test(integration): verify guest and organizer interoperability`
  - *(docs commit follows)* — `docs(release): correct deployment and backup procedures`

Read-only `gh workflow list --all` confirmed:
- `Publish Expo OTA Update on Merge` (`439953230`): **`disabled_manually`**
- `Build & Push Quota Pay Container Image` (`409495122`): **`disabled_manually`**
- `Build Android APK (EAS)` (`455304190`): `active`
- `Mobile CI Validation Gates` (`455500444`): `active`

---

## 2. Actual Tool & Runtime Versions

| Tool | Exact Version |
|---|---|
| Node.js | `v22.21.0` |
| Deno | `2.9.10` (`x86_64-pc-windows-msvc`) |
| Supabase CLI | `3.8.0` |
| Docker Desktop | `4.103.0` (`249122`) |
| Docker Engine | `29.10.2` (`linux/amd64`, API `1.57`, 12 CPUs, 16.6 GB RAM) |
| Local Supabase PostgreSQL | `17.12` |
| Gradle / Java | `9.4.1` / OpenJDK Temurin `17.0.16+8` |

---

## 3. Code Review Findings & Fixes Implemented

| # | Area | Finding | Fix | Commit |
|---|---|---|---|---|
| 1 | Retirement RPC Privacy | `public.check_retired_bills(text[])` previously checked only `quota_phase45.retired`, allowing any authenticated user to probe another user's retired bill IDs. | Added private `quota_phase45.retired_principals(sync_id, user_id)` (RLS enabled, all privileges revoked from `public, anon, authenticated, service_role`). Populated in `02` strictly from non-placeholder owner/participant IDs; `check_retired_bills` intersects strictly with caller `auth.uid()`. `guard_bill()` still blocks resurrection of all 143 IDs globally (`QP045`). | `fb10f9d` |
| 2 | Activation Gate | Previously `04_rls_hardening.sql` automatically enabled client cache removal before `05`, Edge Functions, or client builds were verified. | Added private `quota_phase45.migration_control` (`client_cleanup_enabled = false` default) and guarded `supabase/phase45/07_activate_client_cache_cleanup.sql` (`approved := false`). `check_retired_bills` returns `{ capability: 'phase45_inactive', active: false, retired_ids: [] }` until `07` runs; `06_rollback.sql` resets `client_cleanup_enabled = false`. | `fb10f9d` |
| 3 | Client Guards | `retiredBillContract.ts` did not reject `active: false` / `phase45_inactive`; `applyAuthoritativeRetirement` & Web `storage` listener could fire if auth cleared `user` before bill store cleared `ownerUserId`. | Updated `parseRetiredBillCheckResponse` and added `useAuthStore.getState().user?.id !== ownerId` guards in `useBillStore.ts`. | `fb10f9d` |
| 4 | Account Deletion Gap | `delete-account` did not delete `public.user_payout_details` (no FK to `auth.users`) or `receipt-images/<uid>/...` storage objects, and did not verify zero residual rows before deleting `auth.users`. Client `AuthService.deleteAccount` silently succeeded when Supabase session was missing/expired and left local scoped keys behind. | Explicit ordered cleanup (`storage` → `bill_splits` → `bills` → `user_payout_details` → `user_account_state` → `user_push_tokens` → `quota_accounts`) + post-delete exact count verification before `auth.admin.deleteUser`. Client fails closed on missing/expired session and clears only the deleted user's local scoped keys. | `2a6b01c` |
| 5 | Outbound Push Isolation | During initial Edge Runtime testing, `supabase start` pre-started `edge-runtime` without `--env-file`, causing `send-payment-reminders` to send 2 **synthetic fake** token strings to default `exp.host` (both returned `DeviceNotRegistered`; no real user tokens involved). | Added fail-safe local-gateway guard in `send-payment-reminders/index.ts` refusing external `exp.host` when `EXPO_PUSH_API_URL` is unset, excluded `edge-runtime` from `supabase start` in `localSupabaseHarness.ts`, and verified `pushDouble.received.length === 1` (`sent: 1`, `cleanedTokens: 1`). | `e2dfc15` |
| 6 | Documentation & Encoding | UTF-8 mojibake across 6 docs + runbook missing `service_role` bypass freeze, 6-artifact backup, EFS pre-probe, machine-readable checksums, `06` containment warning, `07` activation gate, and release artifact distinction. | Repaired all mojibake/BOMs (verified `0` remaining), updated runbook, device matrix, and status docs, and created integration/readiness reports. | *(docs commit)* |

---

## 4. Real Isolated Docker Supabase Migration Rehearsal Results

Executed via `scripts/testSupabaseMigrationRehearsal.ts` against official local **PostgreSQL `17.12`** in a disposable `%TEMP%\quota-phase45-rehearsal-*` directory with zero hosted credentials or historical migrations loaded (verified local `127.0.0.1:54421`).

### Expected vs. Actual Database Counts

| Metric | Expected (Reviewed Baseline) | Actual (Real PG 17.12 Rehearsal) | Result |
|---|---:|---:|---|
| Legacy `public.bills` total | `187` | `187` | **PASS** |
| Legacy `'user_me'` placeholders | `113` | `113` | **PASS** |
| Legacy unmatched UUIDs (incl. 1 manifest) | `16` | `16` | **PASS** |
| Legacy matching Auth IDs (incl. 4 manifests) | `55` | `55` | **PASS** |
| Legacy `bill_splits` rows | `0` | `0` | **PASS** |
| Legacy policies (`bills` + `bill_splits`) | `8` | `8` | **PASS** |
| Protected `quota_groups` manifests | `5` | `5` (byte-for-byte unchanged minus new `sync_id`) | **PASS** |
| Unmatched manifest owners | `1` | `1` (`kind = 'unmatched_manifest_owner'`) | **PASS** |
| Retired distinct logical IDs (`quota_phase45.retired`) | `143` | `143` | **PASS** |
| Principal bindings (`quota_phase45.retired_principals`) | non-placeholder set | `70` | **PASS** |
| Orphan group references archived | `1` | `1` | **PASS** |
| Post-`04` `client_cleanup_enabled` | `false` | `false` | **PASS** |
| Post-`04` policies | `8` | `8` | **PASS** |
| Resurrected retired bills | `0` | `0` | **PASS** |
| `quota_reset_backup.*` modified | `false` | `false` (exact hash match) | **PASS** |
| `Preserve ...` SHA-256 digests (`01` vs `05`) | identical | identical | **PASS** |

### Negative, Concurrency, Auth & Rollback Checks (Real PG 17.12 + PostgREST)

- Default fail-closed unmodified `02`, `06`, `07`: **PASS** (all abort)
- Concurrent writer `NOWAIT` lock conflict (separate `psql` connection holding `FOR UPDATE`): **PASS** (`55P03`, zero partial mutations)
- Interrupted `02` transaction rollback (injected error before `COMMIT`): **PASS** (`187` rows intact, `quota_phase45` absent)
- Snapshot drift detection: **PASS** (`Snapshot changed`)
- Unmatched manifest isolation via PostgREST + real JWTs: **PASS** (`anon` denied; `owner1`, `guest`, `stranger` receive `[]` / denied; privileged SQL update raises `Unknown organizer`)
- Pre-`07` `POST /rest/v1/rpc/check_retired_bills`: **PASS** (`anon` denied; expired JWT `401`; `owner1` gets `{ capability: 'phase45_inactive', active: false, generation: 'phase45_reset_v1', retired_ids: [] }`)
- Post-`07` `POST /rest/v1/rpc/check_retired_bills`: **PASS** (`owner1` → `['bill_old_1', 'bill_old_135']`; `guest` → `['bill_old_135']`; `stranger` → `[]`; `201` IDs → `22023`; client `BillSyncService.checkRetiredBills` chunks `250` IDs seamlessly)
- `QP045` resurrection block via PostgREST (unattributed `bill_old_100`): **PASS** (`code = 'QP045'`)
- Legacy `public.get_organizer_payout_details(text)` lockdown: **PASS** (`401`/`403`/`42501`)
- `06_rollback.sql` containment on `pg_dump`-cloned `phase45_rollback_clone`: **PASS** (refuses when new bill exists; succeeds when empty + approved; `pause_policies = 2`, `cleanup_enabled = false`, `auth_exec_rpc = false`, `split_id_type = 'uuid'`, `182` deleted rows NOT restored)

---

## 5. Real Edge Function, Realtime & Financial Interoperability Results

Executed via `scripts/testLocalSupabaseIntegration.ts` against isolated local Docker Supabase (**PostgreSQL `17.12`**, production-equivalent **`verify_jwt = true`**, **NO** `--no-verify-jwt`).

| Check Area | Verification Type | Result | Details |
|---|---|---|---|
| Gateway `verify_jwt = true` (all 4 functions) | Real local Supabase | **PASSED** | Missing and expired JWTs rejected with `401` |
| `guest-bill-sync` (owner, anon `seatKey`, bound JWT, stranger, leave/rejoin) | Real local Supabase | **PASSED** | Unbound IBAN redacted; wrong `seatKey` `403`; over-claim `422`; `pending_confirmation` stays `unpaid:null` in SQL; self-confirm `422`; leave enforced `membershipId` + `claimRevision` & deleted SQL split; rejoin succeeded |
| `get-payout-details` visibility matrix | Real local Supabase | **PASSED** | Owner, `seatKey` guest & JWT guest permitted; wrong `seatKey`, stranger, deleted & expired bills return `{ payout: null }` |
| `send-payment-reminders` + local HTTP push double | Real local Supabase | **PASSED** | `anon` & user JWT rejected (`403`); `service_role` sent `1` reminder to local push double & deleted `1` `DeviceNotRegistered` token (zero external traffic) |
| Realtime `postgres_changes` & isolation | Real local Supabase | **PASSED** | `pubTables = "bills,bill_splits"`, `organizerEvents = 2`, `strangerEvents = 0` |
| Concurrent `Promise.all` guest claims & organizer edit | Real local Supabase | **PASSED** | Separate item claims converged via CAS; organizer price edit updated guest due (`12` → `15`) |
| Duplicate confirmation idempotency & stale `hostRevision` | Real local Supabase | **PASSED** | Stale `hostRevision` rejected (`false`); accepted snapshot re-save preserved exact `paid_at` |
| Soft delete & explicit restore | Real local Supabase | **PASSED** | Deleted bill returns `unavailable` & `{ payout: null }`; `restoreDeletedBillInCloud` restores live bill |
| Phase 3 multi-currency invariants (`EUR`, `TRY`, `USD`, `JPY`) | Real local Supabase | **PASSED** | `bills.total_amount === payableTotal === sum(owed_amount)`; zero fractional yen for `JPY` |
| Cross-version checks | Real local Supabase | **PASSED** | Legacy `guest_name`/`amount` insert rejected; missing RPC (`PGRST202`) fails closed |
| `delete-account` E2E cleanup | Real local Supabase | **PASSED** | `0` residual rows across `auth.users`, `bills`, `user_payout_details`, `user_account_state`, `user_push_tokens`, `quota_accounts`, `storage.objects`; unrelated owner payout & storage kept (`1` / `1`); post-deletion JWT rejected (`401`) |

---

## 6. Complete Verification & Regression Matrix

| Suite / Command | Category | Status | Time | Notes |
|---|---|---|---|---|
| `npx.cmd tsc --noEmit` | Static | **PASSED** | 11.1s | exit `0` |
| `npx.cmd @expo/agent-cli typecheck` | Static | **PASSED** | 11.7s | exit `0` |
| `npx.cmd tsx scripts/syncTranslations.ts --check` | Static (i18n/casing) | **PASSED** | 2.9s | exit `0` |
| `node scripts/check-release.mjs` | Static (release) | **PASSED** | 3.3s | exit `0` |
| `npm.cmd --prefix server run typecheck` | Static (server) | **PASSED** | 1.2s | exit `0` |
| `deno check --no-lock` (4 Edge Functions) | Static (Deno 2.9.10) | **PASSED** | 2.9s | exit `0` |
| `node scripts/validateAndroidAppLinks.mjs --export` | Native manifest check | **FAILED** (pre-existing prerequisite) | 0.1s | Missing pre-built Gradle merged manifest (`me.quotapay.app.MainActivity`) — requires full native Android build |
| `scripts/testDatabaseCompatibility.ts` | Synthetic (PGlite) | **PASSED** | 7.9s | Upgraded, clean, unmatched manifest, `07` gate, privacy, `06` deactivation |
| `scripts/testCacheMigrationAndRetiredBills.ts` | Synthetic (Node/disk) | **PASSED** | 3.8s | 13/13 (40 scenarios + inactive gate + 450-ID batching + partial batch failure + post-logout guard) |
| `scripts/testAccountDeletionCleanup.ts` | Synthetic (Node) | **PASSED** | 2.7s | 6/6 (IBAN/handles/storage, no payout, repeat, partial failure retry, preservation, auth, client fail-closed) |
| `scripts/testAuthPersistenceAndOta.ts` | Synthetic | **PASSED** | 3.8s | exit `0` |
| `scripts/testPersistenceAndInvitations.ts` | Synthetic | **PASSED** | 6.0s | exit `0` |
| `scripts/testFinancialInvariants.ts` | Synthetic (1,200 cases) | **PASSED** | 7.0s | exit `0` |
| `scripts/testGuestSyncAndConcurrency.ts` | Synthetic | **PASSED** | 5.4s | exit `0` |
| `scripts/testTableJoinSettlementAndRejoin.ts` | Synthetic | **PASSED** | 6.8s | exit `0` |
| `scripts/testManualBillRecalcAndDrafts.ts` | Synthetic | **PASSED** | 8.7s | exit `0` |
| `scripts/testUniversalReceiptEngineAndDiscounts.ts` | Synthetic | **PASSED** | 8.4s | exit `0` |
| `scripts/testPaymentAndCurrency.ts` | Synthetic | **PASSED** | 3.2s | exit `0` |
| `scripts/testLocaleAndCurrency.ts` | Synthetic | **PASSED** | 2.8s | exit `0` |
| `scripts/testExchangeRateSelection.ts` | Synthetic | **PASSED** | 3.0s | exit `0` |
| `scripts/testCurrencyAndScanParity.ts` | Synthetic | **PASSED** | 2.6s | exit `0` |
| `scripts/testItemizerUxAndEqualSplit.ts` | Synthetic | **PASSED** | 2.6s | exit `0` |
| `scripts/testVerificationScreenAndDelete.ts` | Synthetic | **PASSED** | 3.0s | exit `0` |
| `scripts/testAppLinks.ts` | Synthetic | **PASSED** | 2.6s | exit `0` |
| `scripts/testAuthRegistrationAndLinking.ts` | Synthetic | **PASSED** | 2.5s | exit `0` |
| `scripts/testSecurityHardening.ts` | Static/Synthetic | **PASSED** | 2.4s | exit `0` |
| `scripts/testAvatarPersistenceAndPicker.ts` | Synthetic | **PASSED** | 2.7s | exit `0` |
| `scripts/testReceiptImageProcessor.ts` | Synthetic | **PASSED** | 3.2s | exit `0` |
| `scripts/testReceiptParser.ts` | Synthetic | **PASSED** | 2.4s | exit `0` |
| `scripts/testSupabaseMigrationRehearsal.ts` | **Real Local Supabase (Docker PG 17.12)** | **PASSED** | ~44s | Full `01`→`05`→`07` + `06` clone + PostgREST + JWTs |
| `scripts/testLocalSupabaseIntegration.ts` | **Real Local Supabase (Docker PG 17.12)** | **PASSED** | ~100s | All 4 Edge Functions (`verify_jwt=true`), Realtime, interop, `delete-account` E2E |
| Web production export + Express HTTP smoke | Build/Local HTTP | **PASSED** | 35s | `2247 modules`, `4 MB`; `200` on `/`, `/api/health`, `/.well-known/assetlinks.json`, `/privacy.html`, `/delete-account.html` *(Note: CSP from `public/_headers` is applied by reverse proxy/CDN edge, not Express directly)* |
| Android JS/Hermes bundle export | Build (JS bundle) | **PASSED** | 56s | `2618 modules`, `6.2 MB` `.hbc`; Gradle `9.4.1` present |
| Signed Android release APK/AAB build | Native build | **BLOCKED / NOT EXECUTED** | — | No local release keystore in `android/` (uses remote EAS credentials) |
| Physical Android + Multi-Browser Matrix (`PHASE_4_7_DEVICE_TEST_MATRIX.md`) | Physical device | **NOT EXECUTED** | — | Requires live staging/closed-testing devices post-cutover |
| Hosted Supabase SQL / Deploy / OTA | Hosted | **SKIPPED (NOT AUTHORIZED)** | — | Strictly prohibited during local integration phase |

---

## 7. Remaining Risks

1. **Production schema differences vs. synthetic fixture:** Live FK/cascade rules on `user_payout_details`, `welcome_email_log`, and `storage.objects`, plus the exact non-PII diagnostic of the 1 unmatched `quota_groups` manifest owner, still require owner read-only SQL verification (`PHASE_4_7_DEPLOYMENT_RUNBOOK.md` Section 10).
2. **Legacy `'user_me'` / unattributed retired bills:** Not bound in `retired_principals` (to prevent cross-user enumeration), so they are not auto-pruned via `check_retired_bills`; `guard_bill()` still blocks any resurrection with `QP045`, and the app stops retrying on `QP045`.
3. **Edge-proxy CSP verification:** Express itself does not inject `public/_headers` CSP; verify `Content-Security-Policy` headers on `https://quotapay.me` after deploying the Web bundle.
4. **Native Android release build & `versionCode` alignment:** `app.json` (`12`) vs `android/app/build.gradle` (`13`) vs `eas.json` (`appVersionSource: "remote"`). Reconcile only as a dedicated future release step.
5. **Physical device matrix:** All 41 rows of `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` remain to be executed on real devices.
