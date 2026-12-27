# Quota Pay Phase 4.7C independent review

2026-12-27 · [Draft PR #145](https://github.com/efekankati/quota-pay/pull/145) · [Deployment runbook](PHASE_4_7_DEPLOYMENT_RUNBOOK.md)

Reviewed from main `68f48c93f387f23a668616863a940a3a487d3675` through the published 4.7B head `6c58c40d864eb98c7161f4b231026d5ce76a2130`. The corrective implementation ends at `a4a434ae5810ec1d73a27fbefc45f6cb1ee7d0bc`. The PR identifies the subsequent documentation commit and its CI results. All 26 original commits remain ancestors.

**Recommend review after green CI. Keep merge and all release operations on hold.** The most consequential failures involved silent local data loss and accepting incomplete account deletion. No hosted database, credential, release version or workflow changes were made.

## Findings and corrections

| Severity and finding | Evidence and resolution |
|---|---|
| High, confirmed loss at scan boundaries | Both start and completion rebuilt a partial object. They now preserve unresolved IDs across cold starts, including a change of generation. Schema 1 and generation `phase45_reset_v1` remain unchanged. |
| High, confirmed interrupted recovery | Clearing the batch before retry lost the suffix on termination. A failed retry could also run twice in one sync. Pull tombstones first, process the union of pending and deferred IDs once, and remove only the acknowledged or durably retired ID. An interrupted final removal is reconciled on the next active check. |
| High, confirmed failed handoff | A pre-07 QP045 removed the pending write regardless of storage success. A failed write now leaves the original revision, actor and write ID on hold. The automatic drain skips holds while inactive. A successful handoff can dequeue the original write and retain the bill and draft. |
| High, confirmed false verification | Length checks accepted unrelated IDs and memory could echo an unsuccessful disk write. Compare owner, schema, generation, status, both timestamps and both ID sets against primary storage. Check primary writes before replacing the native shadow. Cold loading can recover torn JSON from the shadow. Malformed or unreadable state blocks mutation. |
| High, confirmed account and sync races | An expired auth identity or a superseding read could leave a stale recovery callback in control. Check account, scope, sequence and revision before applying results. Re-read state on each removal to preserve new entries. Retain the same durable outbox revision and verify it before sending. |
| High, confirmed stale invitation loss | A missing guest link could tombstone an organizer's offline create. Reject the link without dropping the organizer's local copy. Explicit tombstones and authoritative retirement still take priority. |
| Medium, confirmed guest scope collision | Prefix deletion could remove another bill's seat key when IDs shared an underscore prefix. Delete the exact pointed seat, report and tab keys. Unreferenced legacy seat keys cannot safely be attributed by prefix. |
| High, confirmed incomplete deletion | Missing client, session identity or affirmative server response could clear local state. Require the exact session owner and `deleted: true`. The Edge handler now rejects ambiguous Storage errors, invalid listings, unavailable verification, missing counts and residual splits before deleting Auth. |
| Medium, confirmed RPC bound | The first array dimension could be below 200 with more than 200 total entries. SQL 03 now uses cardinality. A 2 by 101 case must return SQLSTATE 22023. Existing principal filtering is unchanged. |
| Medium, confirmed release permission | The main Expo template requested SYSTEM_ALERT_WINDOW. React Native's development overlay uses it and both debug source sets declare it separately. The plugin removes the main declaration and release validation rejects its return. |

### Recovery contract and limits

`completed` means the generation scan applied and verified its confirmed retirements. It never means the deferred collection is empty. Every active synchronization considers the backlog independently. Completion alone did not block the code path. Reconstructing state and clearing early caused the loss. No generation bump or forced rescan is needed.

An active principal match permits cleanup. A direct QP045 also requires a fresh active check. An inactive or missing RPC, expired session, transport failure, rejection or missing local content cannot establish retirement. A retry uses an existing durable revision first. Only a canonical organizer without a guest viewer may stage a guarded create for an otherwise unattributed held bill. The store no longer relies on a fallible enqueue after dropping the hold. A guest needs its own verified actor and intent. An alias alone supplies neither. A draft-only or missing record remains eligible for future confirmation. Legitimate unsent creates keep their normal path. No timer or retry loop was added.

Storage event propagation and overlapping sync tests cover observed interleavings. Browser localStorage has no transaction across tabs or keys. Physical simultaneous writes, OS termination and multi-device behavior still need the [device matrix](PHASE_4_7_DEVICE_TEST_MATRIX.md). A device losing both durable copies cannot recover private offline data from a server that never received it. Preserve such devices for diagnosis.

### SQL and authorization review

- **00 and 01** inspect structure, inventory, grants, dependencies and preservation digests. The 187-row baseline contains 138 full bills and 44 compact tombstones, 143 distinct logical IDs and 39 excess copies. There are five protected manifests, zero splits and no bill_items table. The owner observed group counts 0, 2, 1, 1 and 1. BillGroup needs ID, name and creation time, with optional emoji. No memberNames requirement applies.
- **02** defaults to abort. It checks the reviewed snapshot under exclusive NOWAIT locks and performs cleanup, private retirement and orphan archival in one transaction. Failure rolls back that script. It preserves all five manifests, including the unmatched owner alongside four Auth matches. No reassignment, email recovery or synthetic principal count is required. Principal candidates come from historical organizer and participant identifiers, never the placeholder. Review attribution privately under freeze. Preserve the orphan reference and compare Auth, account, profile, payout, preference and Storage digests.
- **03 and 04** guard canonical identity and retirement, enforce split-parent ownership and restrict financial policies to Auth UID. No email fallback remains in these policies. The RPC runs with an empty search path as SECURITY DEFINER, requires an authenticated principal and intersects only exact requested bindings. PUBLIC and anon lack execute. Registry tables stay private. The QP045 write rejection can reveal retirement of a submitted ID, independently of RPC visibility. It supplies no owner or bill data.
- **05 through 07** verify isolation, grants, guards, hashes and the one expected unmatched owner. Separate commits require the writer freeze throughout, including service-role jobs. If interrupted, inspect the last committed stage before proceeding. Script 06 contains an incident only on the guarded empty financial layout. It pauses clients and disables activation. It cannot restore deleted rows. Script 07 requires separate approval after coordinated rollout and smoke checks.
- No further SQL or RLS defect was reproduced in the local scenarios. PostgreSQL 17.12 passed locally. Verify hosted PostgreSQL 16+ for pg_input_is_valid and recheck catalog, Auth, extensions, policies and dependencies before any execution. The isolated PostgreSQL 13 test covers only the older read-scope proposal.

### Account deletion and privacy

The handler verifies the JWT, scopes by Auth UUID, pages nested receipt paths, deletes objects in batches, removes splits before bills and explicitly removes payout, state, push-token and account records. It verifies Storage again and requires exact zero counts before Auth deletion. Retry succeeded after partial failures. Unrelated owners and another organizer's payment history stayed intact. This is a sequence of service calls with no shared transaction. Test concurrent writers and interrupted responses operationally. Private recovery copies remain under the owner's retention and access controls. Live account deletion does not erase backups. Confirm retention and restore procedures before rollout.

### Android and signing

Fresh generation confirmed `me.quotapay.app`, code 12 and name 1.2.0. The separate eu registration is out of scope. Both merged manifests retain CAMERA, exclude RECORD_AUDIO and validate the exported activity, two hosts, seven routes and separate custom scheme. Debug keeps overlay and local network access. Release excludes both. WRITE_SETTINGS supports the optional already-granted QR system brightness boost in BrightnessService. Decide whether window-only brightness suffices after device tests. Notifications, Firebase messaging, vibration, boot, wake lock, networking and AndroidX receiver protection still have consumers. Verify install-referrer and ShortcutBadger launcher behavior before removing transitive declarations.

Release selects the release signing configuration and validates effective credentials at artifact time, allowing EAS injection after prebuild. The missing-credential guard failed as intended. The [4.7B APK and synthetic signing evidence](PHASE_4_7B_FINAL_REVIEW.md) predates the overlay change. No signed build, Play upload, real key check or EAS injection was attempted here. Recheck Play across tracks and the remote EAS counter. The owner confirmed 14 / 1.2.0. If still highest and uninitialized, use 14 as the baseline and require at least 15 with auto-increment. Always exceed the highest upload. Decide the next version name and whether to isolate a new runtime before release. Runtime 1.2.0 remains unchanged. Native changes require a new binary.

## Verification

- Before correction the original cache suite passed 14 cases while all 10 initial regressions failed. Further tests caught three invitation and shadow failures and an interrupted final removal. Final cache result **32/32**. This includes actual user_me recovery with account evidence, active-to-inactive transitions, a rejected guest revision, concurrent additions, supersession, partial restarts and offline preservation.
- Deletion started at 9 passing and 7 new failures, then passed **16/16**. PGlite initially missed the expected array rejection and passed after SQL 03 changed. App Links initially passed 32 and failed the new overlay check, then passed **33/33** including the compiled run.
- All **24** scripts/test*.ts commands passed via tsx. Both isolated Docker Supabase suites passed again after SQL and Edge edits. PostgreSQL 17.12 verified snapshot drift, locks, isolation, activation, rollback containment and zero resurrection. Real local JWTs, four Edge handlers, Realtime, concurrent writes, payout visibility, reminders with a test double and 105-object deletion passed. Docker remained running. The other 22 suites passed again after final client edits.
- Root Expo agent typecheck, server typecheck, Expo Doctor **20/20**, translation parity (six locales, 864 keys, 747 static uses), release dry check, Deno checks for five handlers and isolated guest read SQL passed. Financial, persistence, invitation, FX, currency, authentication, payment and receipt suites passed. Compiled npm tests for fx, ocr, auth, table, payments and app-links passed.
- A fresh short-path worktree with lockfile install and matching implementation produced debug and release manifests. Gradle manifest tasks, both manifest validators, Web export, association file and headers, Android bundle export and diff whitespace checks passed. No APK or AAB was built in 4.7C. Live domains, physical tests and hosted compatibility remain unverified.

## Corrected files

| Commit | Files |
|---|---|
| `6ca24ad` | `src/services/storage/cacheMigration.ts`, `src/services/storage/persistentStorage.ts`, `src/services/storage/guestSession.ts`, `src/store/useBillStore.ts`, `scripts/testCacheMigrationAndRetiredBills.ts` |
| `c1c71a7` | `src/services/auth/AuthService.ts`, `supabase/functions/delete-account/index.ts`, `scripts/testAccountDeletionCleanup.ts` |
| `92a3aff` | `supabase/phase45/03_schema_alignment.sql`, `scripts/testDatabaseCompatibility.ts` |
| `a4a434a` | `plugins/withAndroidModifiers.js`, `scripts/validateAndroidAppLinks.mjs`, `scripts/testAppLinks.ts` |

This review accompanies updates to `docs/QUOTA_ENGINEERING_STATUS.md`, `docs/QUOTA_DEPLOYMENT_READINESS.md` and `docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md`.

## Decisions

| Action | Recommendation | Remaining condition |
|---|---|---|
| Mark ready for review | GO after green CI & safe trigger verification | Confirm Mobile CI + Cloudflare Workers preview pass on final head and no deployment trigger fires. |
| Merge #145 | NO-GO | Require independent approval and final CI on the exact head. |
| Prepare signed Android AAB | NO-GO | Verify upload key, Play highest upload (`≥ 15` next), permissions, runtime `1.3.0` and build authorization. |
| Hosted migration | NO-GO | Owner window, full freeze, fresh encrypted backup and isolated restore, exact diagnostics and snapshot approval. |
| Edge deployment | NO-GO | Verified schema, RLS, JWT gateway and coordinated window. |
| Web deployment | NO-GO | Coordinated backend, domain association, CSP and cache checks. |
| Client cache activation | NO-GO | Keep 07 off through compatible client rollout and smoke verification. |
| Closed testing rollout | NO-GO | Approved signed binary, test track and coordinated backend. |
| OTA publication | NO-GO | Keep publishing disabled. Require compatible runtime inventory and device evidence. |
| Production release | NO-GO | Complete 41 device checks, monitored rollout and 48-hour observation before promotion. |

---

## Final correction addendum (2026-12-27)

Following the `c248901` review, three focused corrective commits were completed on `fix/phase47b-final-release-corrections`:

| Commit | Summary & Evidence |
|---|---|
| `066d091` | **Stale account deletion completion race (`src/services/auth/AuthService.ts`, `src/services/supabase/supabaseClient.ts`, `src/store/useAuthStore.ts`, `src/screens/ProfileScreen.tsx`, `scripts/testAccountDeletionCleanup.ts`):** Made the Supabase SDK default storage key explicit (`getSupabaseSessionKey()`). Successful server deletion no longer calls generic `signOut()`, which could sign out a replacement session. Completion binds to initiating session, SDK storage snapshot, cookie backup, `authSwitchEpoch`, and `deletionSequence`. Deleted user's own scoped cleanup still runs on account switch without touching User B's auth/data or resetting newer loading/error states; same-user replacement preserves newly created data in that namespace; stale failures are flagged `superseded: true`. Ordinary logout/switch retains existing teardown. Reproduced 6 failures (+3 additional cases) before fix; final **`28/28`** tests passed (including real installed Supabase SDK with mocked fetch, no hosted access). |
| `4a54d52` | **Window-only QR brightness & `WRITE_SETTINGS` removal (`src/services/brightness/BrightnessService.ts`, `src/components/common/QrShareModal.tsx`, `app.json`, `scripts/testQrBrightness.ts`, `scripts/testAppLinks.ts`, `scripts/validateAndroidAppLinks.mjs`):** Replaced system-wide brightness boost with activity window-only brightness (`setBrightnessAsync(1)` / `restoreSystemBrightnessAsync()` / previous window restore) and serialized cleanup (`AppState` listener, dismissal, unmount, failed boost). Web uses wake lock only. Added `android.permission.WRITE_SETTINGS` to `expo.android.blockedPermissions` and enforced its absence in both release and debug merged manifest checks. Initially 3 QR tests and 1 App Links test failed; final **`5/5`** QR brightness and **`33/33`** App Links tests passed. |
| `9226c42` | **Android `1.3.0` app & runtime alignment (`app.json`, `package.json`, `package-lock.json` root only, `eas.json`, `.env.example`, `src/config/env.ts`, `src/screens/WebLandingScreen.web.tsx`, `src/services/updates/OtaUpdateService.ts`, `src/services/auth/AuthService.ts`, `src/store/useAuthStore.ts`, `scripts/check-release.mjs`, `scripts/testAuthPersistenceAndOta.ts`):** Aligned `expo.version`, `expo.runtimeVersion`, and root `package.json`/`package-lock.json` versions to **`1.3.0`** (zero dependency upgrades). Removed stale `EXPO_PUBLIC_APP_VERSION` overrides from `eas.json` and `.env.example`; `ENV.APP_VERSION` now reads `app.json`. Removed stale local `expo.android.versionCode: 12` so EAS `appVersionSource: "remote"` with `autoIncrement: true` is authoritative (fresh local prebuild defaults to `1` and must never be used as a Play code). Runtime `1.3.0` isolates new native changes from existing `1.2.0` installations; OTA publishing remains disabled. |

### Owner-confirmed EAS remote state (do NOT modify)
- Owner independently ran `eas build:version:set --platform android --profile production` and verified through `build:version:get` that EAS remote **`versionCode = 14`** (matching Google Play `me.quotapay.app` latest upload `14` / `1.2.0`).
- Do **not** re-set or manually increment the remote counter. The next Play build with `autoIncrement: true` must exceed the highest uploaded code and is expected to be **`15` or higher**.

### Fresh native & suite verification (short-path worktree `C:\qf`)
- Detached worktree `C:\qf` (from `c248901` with exact changes matching `9226c42`, `scripts/testQrBrightness.ts` SHA-256 verified identical `6D1A6293FF84C83BAA14FAD58E093952AD1B75D6656A607B56C6441113C81E57`): `expo config --type public --json`, `expo prebuild --platform android --no-install`, `node scripts/check-release.mjs` (no `--apply`), `android\gradlew.bat :app:processReleaseMainManifest :app:processDebugMainManifest --max-workers=3`, both merged manifest validators, XML comparison vs `C:\qc` (exactly one permission removed: `WRITE_SETTINGS`), `npm.cmd run test:app-links` (Web export + compiled link routing), and `npx.cmd expo export --platform android --output-dir android-export --max-workers 2` all **passed**.
- Targeted suites via `npx.cmd tsx`: AccountDeletionCleanup (`28/28`), AuthPersistenceAndOta, AuthRegistrationAndLinking, VerificationScreenAndDelete, CacheMigrationAndRetiredBills (`32/32`), PersistenceAndInvitations, FinancialInvariants, AppLinks (`33/33`), QrBrightness (`5/5`), SecurityHardening, and LocaleAndCurrency all **passed**. Compiled `npm.cmd run test:auth`, `fx`, `payments`, `ocr`, `table`, `link-routing`, and `app-links` passed. Root `@expo/agent-cli typecheck`, `server` typecheck, `@expo/agent-cli doctor` (`20/20`), `syncTranslations.ts --check`, and `git diff --check` passed.
- **Not executed / deferred:** No APK, AAB, signing, EAS build, hosted SQL, deployment, or physical-device QR brightness test was performed in this addendum. `C:\q` and `C:\qc` were left untouched. No backend/migration code changed since 4.7C, so prior Docker Supabase `17.12` rehearsal and integration results remain applicable.
