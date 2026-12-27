# Quota Pay — Phase 4.7A Final Release Preparation Review

**Date:** 2026-12-27
**Repository:** `efekankati/quota-pay` (`me.quotapay.app`)
**Base (`origin/main`):** `68f48c93f387f23a668616863a940a3a487d3675` (PR #144 merged)
**Branch:** `fix/phase47-release-preparation` (created from `fix/phase45-46-supabase-integration-validation` at `027f0af`)
**Hosted Operations Executed:** **NONE.** No hosted SQL execution, hosted deployments, remote EAS builds, OTA publications, Git pushes, PR creations, or workflow state edits occurred.

---

## 1. Root Cause of Android App Links Validation Failure

### Exact Reproduced Error & Stack Trace (Pre-Fix)

```text
node scripts/validateAndroidAppLinks.mjs --export
AssertionError [ERR_ASSERTION]: Merged manifest missing activity me.quotapay.app.MainActivity
    at validateMergedManifest (file:///.../scripts/validateAndroidAppLinks.mjs:99:10)
    at file:///.../scripts/validateAndroidAppLinks.mjs:173:5
    at ModuleJob.run (node:internal/modules/esm/module_job:343:25)
    at async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:665:26)
    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:117:5) {
  generatedMessage: false,
  code: 'ERR_ASSERTION',
  actual: null,
  expected: true,
  operator: '=='
}
EXIT=1
```

### Comparison Against `origin/main` (`68f48c9`)
- `git diff origin/main -- scripts/validateAndroidAppLinks.mjs` showed **zero local diff**.
- Why `if (existsSync(mergedManifestPath))` did **not** skip: although `/android` is gitignored (`.gitignore:15`, Expo CNG `"native": "cng"`), an **untracked local `android/` directory existed on disk** containing a stale 2026-12-21 merged manifest at `android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml`.
- Therefore `existsSync(mergedManifestPath)` evaluated to `true`. The prior Phase 4.5D report misclassified the assertion `"Merged manifest missing activity me.quotapay.app.MainActivity"` as a missing file rather than a mismatched `<activity android:name>` inside an existing stale artifact.

### Two-Part Native Root Cause
1. On 2026-12-21 (`abb3010`), `app.json` changed `expo.android.package` from `eu.quotapay.app` to `me.quotapay.app`. The untracked local `android/app/build.gradle` was manually edited to set `applicationId 'me.quotapay.app'` and `versionCode 13` **without re-running `expo prebuild`**. That left `namespace 'eu.quotapay.app'` and Kotlin sources under `android/app/src/main/java/eu/quotapay/app/MainActivity.kt`, so Android Gradle Plugin resolved `android:name=".MainActivity"` to `eu.quotapay.app.MainActivity` while setting `package="me.quotapay.app"`.
2. That stale untracked `android/app/src/main/AndroidManifest.xml` also predated PR #136 (`e762858`, 2026-12-24): its `android:autoVerify="true"` `<intent-filter>` illegally embedded `<data android:scheme="quota"/>`, omitted `http`, and used overbroad `pathPrefix` entries (`/s`, `/bill`, etc.) — breaking Android 12+ App Links auto-verification.

### Fix Applied (`79a7feb`)
- Updated `plugins/withAndroidModifiers.js` to configure Windows short CMake staging directory (`C:/c`) and optional `android/key.properties` release signing loader (falling back to debug signing when absent so CI/manifest tasks never fail).
- Safely backed up untracked `android/key.properties`, `android/local.properties`, and `android/app/debug.keystore`, regenerated clean Expo CNG `android/` via `npx.cmd expo prebuild --platform android --clean --no-install` (zero `package.json` changes), and restored the three local files.
- Kept every assertion in `scripts/validateAndroidAppLinks.mjs` **100% strict** (zero weakening), exported validator helpers + `inspectMergedManifestArtifact()` distinguishing `missing_artifact` vs `verified` vs `AssertionError`, guarded CLI execution with `import.meta.url`, and added 9 merged-manifest regression cases inside `scripts/testAppLinks.ts` (`33/33` passing).

---

## 2. Actual Android Identifiers & Generated Merged Manifest Findings

| Property | Historical Local `android/` / 2026-12-21 `versionCode 13` AAB | Clean CNG / Tracked Source of Truth (`app.json` + `plugins/withAndroidModifiers.js`) |
|---|---|---|
| **Play Store `applicationId`** | `me.quotapay.app` | **`me.quotapay.app`** (unchanged) |
| **Gradle `namespace`** | `eu.quotapay.app` (stale) | **`me.quotapay.app`** |
| **Fully qualified `MainActivity` class** | `eu.quotapay.app.MainActivity` (explains Play Console screenshots) | **`me.quotapay.app.MainActivity`** (`android:exported="true"`, `launchMode="singleTask"`) |
| **Kotlin source path** | `java/eu/quotapay/app/MainActivity.kt` | `java/me/quotapay/app/MainActivity.kt` |
| **Custom-scheme filter (`quota://`)** | Leaked inside `autoVerify="true"` filter (broken on Android 12+) | Separate non-`autoVerify` `<intent-filter>` |
| **Web App Links filter (`autoVerify="true"`)** | `https` only, overbroad `pathPrefix`, mixed `quota://` | Strictly `http` + `https`, both hosts, exact `path` + trailing-slash `pathPrefix` |
| **`versionCode` in manifest** | `13` (manual local edit) | `12` (matches `app.json`) |

- **Generated merged manifests verified (`gradlew.bat :app:processReleaseMainManifest :app:processDebugMainManifest` — `BUILD SUCCESSFUL in 1m 14s`):**
  - `android/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml` — verified by `node scripts/validateAndroidAppLinks.mjs --export` (`EXIT=0`).
  - `android/app/build/intermediates/merged_manifest/debug/processDebugMainManifest/AndroidManifest.xml` — inspected and matched (`package="me.quotapay.app"`, `me.quotapay.app.MainActivity`, both hosts, 7 routes, separated `quota://`).
- **Both verified hosts:** `quotapay.me`, `www.quotapay.me`.
- **All 7 verified routes (`http` & `https`):** `/auth/confirm`, `/auth/callback`, `/bill`, `/claim`, `/pay`, `/s`, `/join`.
- **All 4 Play App Signing SHA-256 fingerprints preserved verbatim** in `public/.well-known/assetlinks.json` (and `public/_headers` sets `Content-Type: application/json`).
- **Additional observation (NOT modified — owner review before next AAB):** Clean CNG prebuild emitted `<uses-permission android:name="android.permission.RECORD_AUDIO"/>` from `expo-camera` because `app.json` does not currently specify `recordAudioAndroid: false` or include `android.permission.RECORD_AUDIO` in `android.blockedPermissions`. Review whether to block `RECORD_AUDIO` before building the next Google Play AAB.

### Local Debug APK Build Attempt
- `gradlew.bat :app:assembleDebug` ran with JDK Temurin `17.0.16`, `ANDROID_HOME` (`android-37.0`, `build-tools 37.0.0`, `ndk 27.1.12297006`).
- **Result: FAILED / BLOCKED by Windows 260-char `MAX_PATH` in Ninja `3.22.1`** during `:app:buildCMakeDebug[arm64-v8a]` on `safeareacontext` (`ComponentDescriptors.cpp.o`) even with `buildStagingDirectory file("C:/c")`, because the workspace path itself is deeply nested (`C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\node_modules\...`). Workaround for local QA APKs: build from a short path (e.g. `C:\q`) or Linux/EAS Build.

---

## 3. Android Release Version Audit & Artifact Readiness

| Field / Source | Observed Value | Notes |
|---|---|---|
| `app.json` `expo.android.versionCode` | `12` | Ignored by EAS when `appVersionSource: "remote"`; still exposed via `expo-constants` |
| Historical untracked `android/app/build.gradle` `versionCode` | `13` | Manual local edit prior to CNG regeneration (no longer on disk) |
| `eas.json` `cli.appVersionSource` | `"remote"` | Authoritative source for EAS cloud builds |
| `eas.json` `autoIncrement` | `true` (`production`, `preview`, `preview-cloud`, `preview-proxmox`) | Auto-increments remote counter on each EAS build |
| EAS remote version (read-only `eas build:version:get`) | **Not initialized** for `me.quotapay.app` | Historical EAS builds (up to 2026-12-17) targeted `eu.quotapay.app` (`appBuildVersion` `6`–`10`) |
| `app.json` `expo.runtimeVersion` | `"1.2.0"` | Unchanged; zero native dependency upgrades in Phase 4.5–4.7A |
| `eas.json` `credentialsSource` | `"remote"` | EAS manages upload keystore; Play App Signing re-signs with the 4 pinned fingerprints |
| `eas.json` `preview` / `preview-cloud` env | Note: `EXPO_PUBLIC_SUPABASE_ANON_KEY` is set on `production` only | Confirm EAS project env vars cover preview profiles if building preview APKs |

**Authoritative future release procedures** are documented in [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md) Section 17 (Local QA APK from short path, Google Play Closed-Testing AAB after `eas build:version:set` ≥ `13`, Production AAB promotion in Play Console, and compatible OTA updates on `runtimeVersion: "1.2.0"`).

| Artifact | Readiness Status |
|---|---|
| Merged release/debug manifests (`me.quotapay.app.MainActivity`) | **Verified locally** (`BUILD SUCCESSFUL`) |
| Local QA Debug APK | **Blocked on current long Windows path** (use `C:\q` or EAS) |
| Google Play Closed-Testing AAB | **Ready to build remotely after cutover** (not built; initialize EAS remote `versionCode` first) |
| Production Web Bundle (`dist/`) & Express Server | **Verified locally** (`2247 modules`, `4 MB`, HTTP `200` on 5 routes; cleaned after check) |
| Expo OTA Update | **PAUSED / NO-GO** (workflow `439953230` remains `disabled_manually`) |

---

## 4. Backup Procedure Corrections & Read-Only Owner SQL Diagnostics

Updated [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md) Sections 7, 8, and 10:
- Added `--no-role-passwords` (verified supported by portable PostgreSQL `17.12` `pg_dumpall.exe` and `supabase db dump --dry-run --role-only`) plus post-dump regex check ensuring zero `PASSWORD '...'` literals in `roles.sql`.
- Added private account-only NTFS ACL hardening (`icacls.exe /inheritance:r /grant:r`) + ACL leak check alongside `cipher.exe /E` and `.efs_probe` verification.
- Aligned all **6 backup artifacts** with the proven 2026-12-26 external backup (`roles.sql`, `schema.sql`, `data.sql` `COPY` format, `application.dump` including `quota_reset_backup` + `quota_phase45`, `financial.dump` including `quota_reset_backup.bills` + `quota_reset_backup.bill_splits`, and `managed-schema.dump` `--schema-only` for `auth` + `storage`).
- Added `pg_restore.exe --list` catalog assertions for `quota_reset_backup` tables, full stream decode verification (`--file=-`), SHA-256 verification (`SHA256SUMS`, `SHA256SUMS.txt`, `SHA256SUMS.json`), and isolated restore checklist.
- Created standalone read-only owner diagnostic SQL: [`../supabase/phase45/00_owner_diagnostics_read_only.sql`](../supabase/phase45/00_owner_diagnostics_read_only.sql) (`REPEATABLE READ READ ONLY`, zero DDL/DML, zero PII/financial amounts; audits unmatched `quota_groups` manifest structure, inbound + outbound FKs + `delete_rule` including `storage.objects`, non-internal triggers `NOT t.tgisinternal`, RLS flags, `pg_policies`, and table/routine/private-schema grants).
- **Verified against real Docker PostgreSQL `17.12`** inside `scripts/testSupabaseMigrationRehearsal.ts` both **pre-migration** (0 mutations, `storage.objects` present) and **post-`04`** (`phase45_guard`, `phase45_split`, and `check_retired_bills` detected).

---

## 5. Cache Activation Safety Verification (`b13d141`)

- **Discrepancy found & resolved:** Before SQL script `07_activate_client_cache_cleanup.sql` (`client_cleanup_enabled = false`), `check_retired_bills` returned `phase45_inactive`. However, `BillSyncService.saveBillToCloud` previously called `options.onRetired?.(bill.id)` immediately upon receiving SQLSTATE `QP045` during `INSERT`/`UPDATE`, which would have triggered irreversible local bill/draft deletion before `07` activated cleanup.
- **Reconciliation:**
  - Added `resolveQp045Gate()` in `src/services/sync/BillSyncService.ts`, checking `public.check_retired_bills` before invoking `onRetired` / `onRejected(404)`.
  - Pre-`07` (`phase45_inactive`, missing RPC, offline, auth mismatch): invokes `onRetirementDeferred` -> persists ID in per-account `deferredRetirementIds` (`src/services/storage/cacheMigration.ts`), dequeues `pendingWrites`/`pendingUpsertIds` via `withoutWrite`, and marks `syncConflicts[id] = true`. Local bill, `activeBillId`, and manual draft remain **preserved**, with **zero infinite retry loop**.
  - Post-`07` (`phase45_v1`): `syncFromCloud()` prunes owner-attributed retired IDs via `retired_principals`, clears `deferredRetirementIds`, and retries unresolved deferred IDs **once** with `create = (heldBill.organizerId === ownerId)` so genuine unattributed historical `user_me` bills hit `QP045` and retire cleanly without leaking ownership into `retired_principals`, while legitimate unsent bills upload normally.
- **Tests passed:**
  - `scripts/testCacheMigrationAndRetiredBills.ts` (`14/14`, including new pre-`07` deferral / zero-retry / post-`07` `user_me` test).
  - `scripts/testDatabaseCompatibility.ts` (real PGlite testing both pre-`07` `deferredPre07` and post-`07` `404`/`onRetired` via real SQL `check_retired_bills`).

---

## 6. Account Deletion Verification (`01d112a`)

- Hardened `supabase/functions/delete-account/index.ts`:
  - `listUserStoragePaths()` paginates `bucket.list(prefix, { limit: pageSize, offset, sortBy: { column: 'name', order: 'asc' } })` across >1 page and nested folders up to `storageMaxDepth = 5`.
  - Strict `${userId}/` prefix filtering and deduplication before `STORAGE_REMOVE_BATCH_SIZE = 100` batch removal.
  - Any partial batch failure throws HTTP `500` **before** relational cleanup or `auth.admin.deleteUser(userId)`.
  - Added post-delete `hasRemainingUserStorageObjects()` residual check alongside relational residual `count: 'exact'` checks so Auth deletion cannot proceed while any Storage object or DB row remains.
- **Tests passed:**
  - `scripts/testAccountDeletionCleanup.ts` (`9/9` synthetic tests: `245` objects across `5` pages + depth-`5` nested folders, partial batch 2 failure + idempotent retry, silent residual Storage object guard, unrelated accounts untouched, and deleting a guest account with a `pending_confirmation` report on another organizer's bill leaving the organizer's bill & `unpaid` relational split intact).
  - `scripts/testLocalSupabaseIntegration.ts` (real Docker Supabase: **105 nested Storage objects** uploaded and deleted cleanly for `doomed` user via paginated `delete-account` with `verify_jwt = true`, while `owner` payout & Storage object survived untouched).

---

## 7. Git Branch, History & Changed Files Since `origin/main` (`68f48c9`)

- **Branch:** `fix/phase47-release-preparation` (local only — NOT pushed)
- **Prior preserved branches:** `main` (`68f48c9`), `fix/phase45-final-validation-and-recovery` (`dad2b3a`), `fix/phase46-client-cache-migration` (`7426faa`), `fix/phase45-46-supabase-integration-validation` (`027f0af`).
- **Commits ahead of `origin/main` (`68f48c9`):**
  1. `a952729` — `fix(db): validate legacy reset inventory, ownership diagnostics and retirement check RPC`
  2. `a52e416` — `test(db): cover unmatched manifest, invalid groups and retirement RPC cases`
  3. `dad2b3a` — `docs(db): update Phase 4.5 rollout guide and add final handoff`
  4. `e65a967` — `fix(sync): handle authoritative retired bill responses and capability check`
  5. `6a97cf3` — `feat(storage): add account-scoped cache migration and targeted draft cleanup`
  6. `59126ad` — `fix(guest): reconcile obsolete guest sessions and expired invitation states`
  7. `5557b39` — `test(sync): cover 40 cache migration, retired bill and offline recovery scenarios`
  8. `15d84bc` — `docs(release): prepare Phase 4.6 handoffs, Phase 4.7 runbook, device matrix and status`
  9. `7426faa` — `docs(release): record paused GitHub workflows and Step 3 host diagnostics`
  10. `fb10f9d` — `fix(sync): harden retirement authorization and activation`
  11. `2a6b01c` — `fix(account): ensure payout cleanup on account deletion`
  12. `8070e01` — `test(db): add real Supabase migration rehearsal`
  13. `e2dfc15` — `test(integration): verify guest and organizer interoperability`
  14. `027f0af` — `docs(release): correct deployment and backup procedures`
  15. `79a7feb` — `fix(android): align CNG Gradle config and test manifest artifact validation`
  16. `b13d141` — `fix(sync): gate QP045 local retirement on server activation`
  17. `01d112a` — `fix(account): paginate storage cleanup and verify deletion edge cases`
  18. `d4f57cb` — `docs(release): add read-only owner diagnostics and align 6-artifact backup`
  19. *(final docs commit)* — `docs(release): complete Phase 4.7A final release review and readiness handoff`
- **Repository Hygiene Checks (`origin/main..HEAD`):**
  - Dependency diffs (`package.json`, `package-lock.json`, `server/package*.json`): **NONE (`0` lines)**.
  - Credentials / private keys / backup files / keystores in diff: **NONE (`0` hits)**.
  - UTF-8 BOMs across `docs/*.md` & `supabase/phase45/*.sql`: **NONE (`0`)**.
  - Absolute `file:///` links across `docs/*.md`: **NONE (`0`)** (all converted to repository-relative links).
  - Untracked `dist/` and `.dist_test/` build directories: **cleaned**.
- **GitHub Workflows (read-only `gh workflow list --all`):**
  - `Publish Expo OTA Update on Merge` (`439953230`): **`disabled_manually`**
  - `Build & Push Quota Pay Container Image` (`409495122`): **`disabled_manually`**
  - `Build Android APK (EAS)` (`455304190`): `active` (manual/tag)
  - `Mobile CI Validation Gates` (`455500444`): `active` (read-only CI)

**Changed Files Since `origin/main`:** `docs/` (`PHASE_45_46_INTEGRATION_RESULTS.md`, `PHASE_4_5_DATABASE_ROLLOUT.md`, `PHASE_4_5_FINAL_HANDOFF.md`, `PHASE_4_6_CACHE_MIGRATION_PLAN.md`, `PHASE_4_6_FINAL_HANDOFF.md`, `PHASE_4_7A_FINAL_RELEASE_REVIEW.md`, `PHASE_4_7_DEPLOYMENT_RUNBOOK.md`, `PHASE_4_7_DEVICE_TEST_MATRIX.md`, `QUOTA_DEPLOYMENT_READINESS.md`, `QUOTA_ENGINEERING_STATUS.md`, `placement_orchestrator.md`), `plugins/withAndroidModifiers.js`, `scripts/` (`localSupabaseHarness.ts`, `testAccountDeletionCleanup.ts`, `testAppLinks.ts`, `testCacheMigrationAndRetiredBills.ts`, `testDatabaseCompatibility.ts`, `testLocalSupabaseIntegration.ts`, `testSupabaseMigrationRehearsal.ts`, `validateAndroidAppLinks.mjs`), `src/` (`i18n/translations.ts`, `navigation/RootNavigator.tsx`, `services/auth/AuthService.ts`, `services/deepLink/DeepLinkService.ts`, `services/storage/cacheMigration.ts`, `services/storage/guestSession.ts`, `services/sync/BillSyncService.ts`, `services/sync/retiredBillContract.ts`, `store/useBillStore.ts`), `supabase/functions/` (`delete-account/index.ts`, `send-payment-reminders/index.ts`), and `supabase/phase45/` (`00_owner_diagnostics_read_only.sql` .. `07_activate_client_cache_cleanup.sql`).

---

## 8. Complete Verification Matrix (Honest Classification)

### A. Real Local Supabase Integration (Docker PostgreSQL `17.12`)
| Check | Status | Details |
|---|---|---|
| `scripts/testSupabaseMigrationRehearsal.ts` | **Passed** | `00` (pre- & post-`04`), `01` → `05` → `07`, `06` containment clone, `NOWAIT` locks, rollback, drift, `187`→`5` manifests, `143` retired, `70` `retired_principals`, `1` unmatched manifest owner |
| `scripts/testLocalSupabaseIntegration.ts` | **Passed** | Real Edge Runtime (`verify_jwt = true`), **105 nested Storage objects** deleted via paginated `delete-account`, Realtime (`1` owner / `0` stranger), push isolation (`1` sent / `1` cleaned), `EUR`/`TRY`/`USD`/`JPY` invariants, concurrent guests |

### B. Native Android Verification
| Check | Status | Details |
|---|---|---|
| `expo prebuild --platform android --clean --no-install` | **Passed** | Generated `me.quotapay.app`, `me.quotapay.app.MainActivity`, `versionCode 12`, clean separated `quota://` + `autoVerify="true"` filters |
| `gradlew.bat :app:processReleaseMainManifest :app:processDebugMainManifest` | **Passed** | `BUILD SUCCESSFUL in 1m 14s` (`104` actionable tasks) |
| `node scripts/validateAndroidAppLinks.mjs --export` | **Passed** | Verified real merged release manifest + Web export (`2247 modules`, `4 MB`, `EXIT=0`) |
| `gradlew.bat :app:assembleDebug` | **Failed / Blocked** | Windows 260-char `MAX_PATH` in Ninja `3.22.1` on `safeareacontext` `ComponentDescriptors.cpp.o` (build from short path `C:\q` or Linux/EAS) |
| Physical Android 12+ ADB App Links & closed-testing matrix | **Not executed** | No attached ADB device; required post-deploy in [PHASE_4_7_DEVICE_TEST_MATRIX.md](./PHASE_4_7_DEVICE_TEST_MATRIX.md) |

### C. Static, Export & Synthetic Verification
| Check | Status | Details |
|---|---|---|
| `npx.cmd tsc --noEmit` | **Passed** | `0` errors |
| `npx.cmd @expo/agent-cli typecheck` | **Passed** | `0` errors |
| `npx.cmd expo-doctor` | **Passed** | `20/20` checks passed |
| `npx.cmd tsx scripts/syncTranslations.ts --check` | **Passed** | `6` locales, `864` canonical keys, `747` static `t()` keys, `0` errors |
| `node scripts/check-release.mjs` | **Passed** | `EXIT=0` |
| `npm.cmd --prefix server run build` + Express smoke | **Passed** | HTTP `200` on `/`, `/api/health`, `/.well-known/assetlinks.json`, `/privacy.html`, `/delete-account.html` |
| `npx.cmd --no-install deno check` (4 Edge Functions) | **Passed** | `deno 2.9.10`: `4/4` `EXIT=0` |
| `scripts/testAppLinks.ts` | **Passed** | `33/33` (includes missing artifact vs inconsistency tests) |
| `scripts/testDatabaseCompatibility.ts` | **Passed** | PGlite legacy + upgraded + clean + pre-`07` deferral + post-`07` retirement |
| `scripts/testCacheMigrationAndRetiredBills.ts` | **Passed** | `14/14` (includes pre-`07` & post-`07` `QP045` tests) |
| `scripts/testAccountDeletionCleanup.ts` | **Passed** | `9/9` (`245` paginated objects, depth-5, partial failure, guest pending report) |
| `scripts/testLocaleAndCurrency.ts` | **Passed** | `15/15` |
| `scripts/testUniversalReceiptEngineAndDiscounts.ts` | **Passed** | `116/116` |
| 16 additional `scripts/test*.ts` suites | **Passed** | `16/16` (`AuthPersistenceAndOta`, `AuthRegistrationAndLinking`, `AvatarPersistenceAndPicker`, `CurrencyAndScanParity`, `ExchangeRateSelection`, `FinancialInvariants`, `GuestSyncAndConcurrency`, `ItemizerUxAndEqualSplit`, `ManualBillRecalcAndDrafts`, `PaymentAndCurrency`, `PersistenceAndInvitations`, `ReceiptImageProcessor`, `ReceiptParser`, `SecurityHardening`, `TableJoinSettlementAndRejoin`, `VerificationScreenAndDelete`) |
| Hosted read-only diagnostics, backup refresh, cutover & live `--live` App Links check | **Not executed** | Restricted — owner execution only |

---

## 9. Remaining Blockers & Exact Next Owner Actions

1. **Keep auto-publish workflows paused** (`439953230`, `409495122` remain `disabled_manually`).
2. **Run [`../supabase/phase45/00_owner_diagnostics_read_only.sql`](../supabase/phase45/00_owner_diagnostics_read_only.sql)** privately on hosted DB; review the `1` unmatched `quota_groups` manifest owner and confirm `storage.objects` / payout / account FKs, triggers, RLS, and privileges.
3. **Decide on `RECORD_AUDIO` permission** (whether to set `recordAudioAndroid: false` on `expo-camera` / block `RECORD_AUDIO` before building the next Google Play AAB).
4. **Open maintenance window & execute complete writer freeze** (incl. `pg_cron`, Edge Functions, `server/`, Web traffic, webhooks — RLS alone does NOT block `service_role`).
5. **Refresh EFS-encrypted, NTFS-restricted 6-artifact backup** (`roles.sql` with `--no-role-passwords`, `schema.sql`, `data.sql`, `application.dump`, `financial.dump`, `managed-schema.dump`), verify `SHA256SUMS*`, ACLs, zero password hashes, and `pg_restore` streams.
6. **Run fresh `01_preflight_read_only.sql`**, confirm exact `187`-row inventory and private `snapshot_sha256`.
7. **Execute gated cutover (`02` → `03` → `04` → `05` → Edge Functions → Web/Android closed-testing rollout → smoke checks → `07` activation → device matrix → reopen traffic & cron)** per [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md).
8. **Before next Play Store AAB:** Initialize EAS remote `versionCode` floor ≥ `13` (`eas build:version:set`), build via `eas build --platform android --profile production` (or short path `C:\q` for local debug APK), and deploy updated `dist/.well-known/assetlinks.json` + Cloudflare cache purge.

---

## 10. Separate GO / NO-GO Recommendations

See [QUOTA_DEPLOYMENT_READINESS.md](./QUOTA_DEPLOYMENT_READINESS.md) for the full 9-gate decision table:
- **Local migration, integration & Phase 4.7A preparation:** **GO**
- **Hosted reset (`02`), RLS (`03`/`04`), Edge deploy, `07` activation, Android closed testing, Web deploy, OTA publication, Production release:** **NO-GO** until owner completes Actions 2–8 above.
