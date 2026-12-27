# Phase 4.7B final review

27 December 2026 · `fix/phase47b-final-release-corrections` · [PR description](PHASE_4_7_CONSOLIDATED_PR.md)

**GO for a consolidated review PR. NO-GO for production or cutover.** Local checks passed. The owner still needs to approve the maintenance window and verify a release-signed build, hosted rollout and physical devices. No branch was pushed, PR opened, merge performed, workflow changed, hosted SQL executed, remote build started or deployment published in this phase.

## Database findings

The owner supplied the hosted results. Local verification used synthetic fixtures exclusively. The earlier diagnostic incorrectly required `memberNames`. The app writes `quota_groups` with `userId`, `q_id = groups_<userId>` and an array of [BillGroup](../src/types/bill.ts) objects. The [writer](../src/services/sync/BillSyncService.ts) generates timestamps in ISO format.

- The [owner diagnostic](../supabase/phase45/00_owner_diagnostics_read_only.sql) reports all five manifests. Each must have matching organizer and synchronization identifiers, a valid array and a valid envelope. It checks generated `sync_id` when available. The five group counts were 0, 2, 1, 1 and 1. Four owners match Auth. The fifth UUID remains structurally valid, preserved and isolated. Do not assign, edit or delete it.
- SQL 00, 01 and 02 check nonblank string IDs and names, distinct IDs within each manifest, a calendar-valid ISO date or zoned timestamp for `createdAt` and optional string emoji. The date-only form accommodates existing cache fixtures. The predicate uses PostgreSQL 16+ input validation. Invalid structures stop classification and cleanup. Tests cover malformed arrays, duplicates, wrong types, blank values, missing or impossible dates, owner mismatch and wrong sync IDs.
- The owner observed RLS, four policies and no user triggers on each financial table, a cascading split FK and no `bill_items`. This matches the prepared dependency checks. The rehearsal includes the old bill email condition and organizer-only split checks. SQL 03 replaces the legacy split FK with a cascading composite parent key. SQL 04 replaces the eight policies with owner checks including split parent visibility.
- The payout table has no outgoing FK or user trigger, so deletion explicitly removes payouts. Welcome mail cascades from Auth. Storage objects have RLS, three policies, two user triggers and a bucket FK. The migration targets financial tables and leaves managed Storage alone. Both recovery tables have RLS. Owner checks denied tested backup schema and table privileges to all three API roles. Reconfirm in the frozen environment. Local Storage internals need not be identical to hosted internals.
- The PostgreSQL 17.12 rehearsal classified 187 rows, preserved five manifests and recovery contents, retired 143 logical IDs, recorded 70 synthetic principal bindings and archived one orphan reference. The unmatched manifest stayed hidden from other accounts. Snapshot drift, NOWAIT conflict, interrupted cleanup, pre/post activation RPCs and 06 containment on a clone passed. The owner must independently review the frozen inventory.

## Android artifact

**Local debug APK** `C:\q\android\app\build\outputs\apk\debug\quota-pay-debug.apk`

- 191,941,408 bytes. SHA-256 `980e3e2226613ca07e39aa8b14de5ea9418efebc22b2a10c1078a592bb560d94`. Retain the disposable worktree while using this file. It is a debug build for local Metro testing. It was never published or installed.
- Fresh detached worktree, lockfile `npm.cmd ci`, Expo Android prebuild and Gradle 9.4.1 with the existing JDK 17, compile SDK 37, target 36, NDK 27.1.12297006 and CMake 3.22.1. Shortening the checkout alone still failed at the armeabi-v7a safe-area codegen directory. The Windows prebuild now sets `CMAKE_OBJECT_PATH_MAX=200` so CMake shortens object paths. AGP keeps each worktree's own staging directory. No shared absolute staging path remains.
- Clean regeneration, `:app:processReleaseMainManifest` and `:app:processDebugMainManifest` passed without secrets. `:app:assembleDebug` passed in 4m49s with all four ABIs. The original workspace’s ignored native output and credentials were left intact. Always regenerate in a fresh checkout for these checks.
- SDK `apksigner` verified a single Android Debug signer using v2. `aapt2` confirmed `me.quotapay.app`, launcher `me.quotapay.app.MainActivity`, code 12, name 1.2.0 and arm64-v8a, armeabi-v7a, x86 and x86_64. The strict validator passed on both merged manifests and the APK manifest decoded with `apkanalyzer`. HTTP and HTTPS cover `quotapay.me` and `www.quotapay.me` with exact route scopes for `/auth/confirm`, `/auth/callback`, `/bill`, `/claim`, `/pay`, `/s` and `/join`. The separate `quota://` filter stays outside auto-verification. Web export retained the four association pins. Live domain verification remains pending.

### Permissions and signing

The scanner and image picker use still photos. QR sharing uses display brightness. No voice input, audio capture or video recording path was found. Camera audio is disabled and the merger blocks `RECORD_AUDIO`. Regression checks also require `CAMERA`. The decoded APK had 29 permission requests. Release had 28.

| Permission group | Finding |
|---|---|
| Camera, Internet and network state | Retained for scanning and connected features. Local network access appears only in debug. |
| Vibrate, boot completed, post notifications, wake lock, C2DM receive | Retained for notifications and reminders. |
| App-specific non-exported receiver permission | AndroidX receiver protection. |
| WRITE_SETTINGS | Optional system brightness boost in the QR flow when already granted. Review whether window-only brightness suffices. |
| SYSTEM_ALERT_WINDOW | Present in release as well as debug. No app overlay requirement found. Candidate for a separate, device-tested removal. |
| Play install referrer binding | Transitive install-referrer library. No direct app use found. Review before removal. |
| READ_APP_BADGE and vendor launcher permissions | ShortcutBadger declarations for Samsung, HTC, Sony, ADW, Majeur, Huawei, Oppo and EverythingMe. Review launcher badge support before trimming. |

The release build type always selects the release configuration. The guard checks the effective file, alias and credentials before artifact tasks. Gradle dry runs for `assembleRelease` and `bundleRelease` showed the guard before packaging and signing. Direct `verifyQuotaReleaseSigning` calls rejected absent credentials and a synthetic configuration pointing at the debug keystore.

Without credentials Gradle did not expose a standalone `validateSigningRelease` task. An initial late-injection test failed because Gradle had finalized the configuration. Applying the actual `@expo/build-tools` 28.5.0 signing template during evaluation with synthetic properties and a placeholder file passed the guard, including the key-password fallback. The simulation files were removed. This verifies [EAS configuration injection](https://docs.expo.dev/build-reference/android-builds/#configuring-gradle) locally. It cannot verify the real upload certificate or a remote signed build. No upload key was used, generated or replaced.

## Verification

All 24 `scripts/test*.ts` suites exited 0 via `npx.cmd tsx`. The two Docker suites used an isolated loopback Supabase project and synthetic users. A first Edge Runtime startup timed out under concurrent builds. The complete rerun passed with unchanged assertions. Docker Desktop remains running after the disposable stack stopped.

| Suite | Result |
|---|---|
| `testAccountDeletionCleanup.ts` | Passed |
| `testAppLinks.ts` | Passed |
| `testAuthPersistenceAndOta.ts` | Passed |
| `testAuthRegistrationAndLinking.ts` | Passed |
| `testAvatarPersistenceAndPicker.ts` | Passed |
| `testCacheMigrationAndRetiredBills.ts` | Passed |
| `testCurrencyAndScanParity.ts` | Passed |
| `testDatabaseCompatibility.ts` | Passed |
| `testExchangeRateSelection.ts` | Passed |
| `testFinancialInvariants.ts` | Passed |
| `testGuestSyncAndConcurrency.ts` | Passed |
| `testItemizerUxAndEqualSplit.ts` | Passed |
| `testLocaleAndCurrency.ts` | Passed |
| `testManualBillRecalcAndDrafts.ts` | Passed |
| `testPaymentAndCurrency.ts` | Passed |
| `testPersistenceAndInvitations.ts` | Passed |
| `testReceiptImageProcessor.ts` | Passed |
| `testReceiptParser.ts` | Passed |
| `testSecurityHardening.ts` | Passed |
| `testTableJoinSettlementAndRejoin.ts` | Passed |
| `testUniversalReceiptEngineAndDiscounts.ts` | Passed |
| `testVerificationScreenAndDelete.ts` | Passed |
| `testSupabaseMigrationRehearsal.ts` | Passed twice, including final harness changes |
| `testLocalSupabaseIntegration.ts` | Passed on retry. JWT verification, four Edge Functions, 1 organizer event and 0 stranger events, local push double, EUR/TRY/USD/JPY, concurrency and 105-object deletion with zero residuals |

| Additional local gate | Result |
|---|---|
| `npx.cmd tsc --noEmit` and `@expo/agent-cli typecheck` | Passed |
| `npx.cmd expo-doctor` and `@expo/agent-cli doctor` | Passed 20/20 each |
| `npx.cmd tsx scripts/syncTranslations.ts --check` | Passed 6 locales, 864 keys, 747 static uses |
| `node scripts/check-release.mjs` | Passed without apply. Its tag-based local suggestion of code 13 is obsolete for Play. |
| `node scripts/validateAndroidAppLinks.mjs --export` and `npm.cmd run test:app-links` | Passed on clean native output. The original CommonJS test compiler rewrote dynamic import to require a file URL. Node16 module mode fixed the compiled run, 33/33. |
| Compiled npm suites for FX, OCR, auth, table and payments | Passed |
| `scripts/testGuestBillReadScope.sql` | Passed on isolated PostgreSQL 13 with networking disabled |
| Deno check with `--no-lock --config supabase/functions/guest-bill-sync/deno.json` | Passed all five entry points, including welcome email. Initial attempts without the project import map failed module resolution. |
| Server typecheck, build and loopback HTTP smoke | Passed. HTTP 200 on root, health, assetlinks, privacy and account deletion pages. |
| Android Expo export | Passed, 6.2 MB Hermes bundle |
| Git audit | Ancestry, base, whitespace, dependency and configuration comparisons passed |

**Open failures or blocked local suites** — none. Prebuild suggested optional system UI support and Gradle reported deprecations. Dependencies were left pinned. **Unexecuted** — physical and browser matrix, live links, hosted verification or SQL by the agent, production signing, remote builds, deployments, OTA, GitHub CI and PR creation.

## Owner actions

1. Review the [PR draft](PHASE_4_7_CONSOLIDATED_PR.md) and authorize publication separately. Require CI. Read-only GitHub checks found both OTA 439953230 and container publishing 409495122 `disabled_manually`. Keep them paused.
2. Confirm [Play testing](https://play.google.com/apps/testing/me.quotapay.app), the existing upload key and remaining special permissions. Play’s latest owner-confirmed AAB is code 14, name 1.2.0. The older `eu.quotapay.app` registration is separate. Check every track again. If EAS is uninitialized and 14 remains highest, set 14 as the baseline. Auto-increment must produce at least 15 and exceed all uploads. Never lower a higher counter. Ship native changes in a new binary and reassess runtime 1.2.0 compatibility before OTA.
3. Follow the [runbook](PHASE_4_7_DEPLOYMENT_RUNBOOK.md) under owner authorization. Freeze every writer including cron and privileged services. Reconfirm 00 and private privileges, refresh and restore-test the encrypted six-artifact backup, then compare fresh 01 inventory and digest. Stop on drift.
4. Only after explicit approval run 02 through 05 in order. Keep cleanup inactive through coordinated Edge, Web and closed-test rollout and smoke tests. Authorize 07 separately. Complete the [41-row matrix](PHASE_4_7_DEVICE_TEST_MATRIX.md), check proxy CSP and both verified hosts, then reopen in stages and monitor for 48 hours before promotion. Use 06 only for containment. Recovery requires the backup.

## Commit record

`origin/main` and the read-only remote main lookup agreed on `68f48c93f387f23a668616863a940a3a487d3675`. All 19 commits through `1bfa11a` remain ancestors. The final HEAD is the documentation commit directly after `9a4ca33` on `fix/phase47b-final-release-corrections`. Resolve its full ID with `git log -1 --format=%H -- docs/PHASE_4_7B_FINAL_REVIEW.md` at handoff. The local receipt `C:\q\phase47b-head.txt` records the full post-commit ID and history outside the self-referencing commit.

```text
a952729 fix(db): validate legacy reset inventory, ownership diagnostics and retirement check RPC
a52e416 test(db): cover unmatched manifest, invalid groups and retirement RPC cases
dad2b3a docs(db): update Phase 4.5 rollout guide and add final handoff
e65a967 fix(sync): handle authoritative retired bill responses and capability check
6a97cf3 feat(storage): add account-scoped cache migration and targeted draft cleanup
59126ad fix(guest): reconcile obsolete guest sessions and expired invitation states
5557b39 test(sync): cover 40 cache migration, retired bill and offline recovery scenarios
15d84bc docs(release): prepare Phase 4.6 handoffs, Phase 4.7 runbook, device matrix and status
7426faa docs(release): record paused GitHub workflows and Step 3 host diagnostics
fb10f9d fix(sync): harden retirement authorization and activation
2a6b01c fix(account): ensure payout cleanup on account deletion
8070e01 test(db): add real Supabase migration rehearsal
e2dfc15 test(integration): verify guest and organizer interoperability
027f0af docs(release): correct deployment and backup procedures
79a7feb fix(android): align CNG Gradle config and test manifest artifact validation
b13d141 fix(sync): gate QP045 local retirement on server activation
01d112a fix(account): paginate storage cleanup and verify deletion edge cases
d4f57cb docs(release): add read-only owner diagnostics and align 6-artifact backup
1bfa11a docs(release): complete Phase 4.7A final release review and readiness handoff
9b3dbe5 fix(android): block microphone access and assert scanner permissions
53fd1a3 fix(db): validate BillGroup manifests and rehearse reviewed legacy policies
76ce1ef test(integration): isolate Docker environment files and remove credential snapshots
0808c0a fix(android): shorten Windows codegen paths and require release signing
e3355c2 test(android): preserve native ESM import in compiled App Links tests
9a4ca33 docs(release): record owner findings and correct Play and EAS release gates
HEAD    docs(release): finalize Phase 4.7B evidence and consolidated PR handoff
```

## Changed files

The 43 paths below cover the entire PR. The only package manifest edit is the test command. No dependency, lockfile, release version, runtime, EAS or workflow changes were found. No new application debug logs, private recovery dumps, hosted credentials, keystores or APKs were found in the diff. The earlier placement document edit only replaces a workstation link with a relative link. The repeated SQL predicates keep the owner and preflight scripts standalone. Test fixtures cover all three checks. Original untracked briefs and audit folders remain outside the PR.

```text
app.json
docs/PHASE_45_46_INTEGRATION_RESULTS.md
docs/PHASE_4_5_DATABASE_ROLLOUT.md
docs/PHASE_4_5_FINAL_HANDOFF.md
docs/PHASE_4_6_CACHE_MIGRATION_PLAN.md
docs/PHASE_4_6_FINAL_HANDOFF.md
docs/PHASE_4_7A_FINAL_RELEASE_REVIEW.md
docs/PHASE_4_7B_FINAL_REVIEW.md
docs/PHASE_4_7_CONSOLIDATED_PR.md
docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md
docs/PHASE_4_7_DEVICE_TEST_MATRIX.md
docs/QUOTA_DEPLOYMENT_READINESS.md
docs/QUOTA_ENGINEERING_STATUS.md
docs/placement_orchestrator.md
package.json
plugins/withAndroidModifiers.js
scripts/localSupabaseHarness.ts
scripts/testAccountDeletionCleanup.ts
scripts/testAppLinks.ts
scripts/testCacheMigrationAndRetiredBills.ts
scripts/testDatabaseCompatibility.ts
scripts/testLocalSupabaseIntegration.ts
scripts/testSupabaseMigrationRehearsal.ts
scripts/validateAndroidAppLinks.mjs
src/i18n/translations.ts
src/navigation/RootNavigator.tsx
src/services/auth/AuthService.ts
src/services/deepLink/DeepLinkService.ts
src/services/storage/cacheMigration.ts
src/services/storage/guestSession.ts
src/services/sync/BillSyncService.ts
src/services/sync/retiredBillContract.ts
src/store/useBillStore.ts
supabase/functions/delete-account/index.ts
supabase/functions/send-payment-reminders/index.ts
supabase/phase45/00_owner_diagnostics_read_only.sql
supabase/phase45/01_preflight_read_only.sql
supabase/phase45/02_backup_and_cleanup_test_bills.sql
supabase/phase45/03_schema_alignment.sql
supabase/phase45/04_rls_hardening.sql
supabase/phase45/05_post_migration_verification.sql
supabase/phase45/06_rollback.sql
supabase/phase45/07_activate_client_cache_cleanup.sql
```
