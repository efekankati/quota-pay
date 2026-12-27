# Quota Pay — Engineering Status & Release Handoff

**Date:** 2026-12-27
**Repository:** `efekankati/quota-pay` (`me.quotapay.app`)
**Base Commit (`main` / `origin/main`):** `68f48c93f387f23a668616863a940a3a487d3675` (PR #144 merged)
**Active local branch** `fix/phase47b-final-release-corrections`. [Draft #145](https://github.com/efekankati/quota-pay/pull/145) includes the [original consolidated scope](PHASE_4_7_CONSOLIDATED_PR.md) and [4.7C review](PHASE_4_7C_FINAL_REVIEW.md).

## 1. Decision

**GO for review (mark PR #145 ready after green CI and safe trigger verification). NO-GO for merge or rollout.** OTA and container publishing remain manually disabled.

- Deferred recovery survives interrupted scans. A completed scan can have outstanding IDs. Only verified retirement or acknowledgment resolves a hold. Missing storage proof retains the pending revision. Stale guest links preserve unsent organizer bills.
- **Account deletion race fixed (`066d091`):** Deletion binds completion to the initiating session/SDK snapshot/epoch/request sequence and no longer calls generic `signOut()`, protecting newly switched, multi-tab, or same-user replacement sessions (`28/28` tests passing). SQL 03 caps total RPC inputs at 200. Prior 4.7C cache (`32/32`) and both isolated Docker Supabase `17.12` runs remain applicable (no backend/migration edits since 4.7C).
- **Window-only QR brightness & permissions (`4a54d52`):** `BrightnessService` now uses activity window-only brightness (Web wake lock only) with serialized restore. `android.permission.WRITE_SETTINGS` is blocked and absent from both release and debug merged manifests (`5/5` QR tests, `33/33` App Links tests). Both variants keep `CAMERA` and exclude `RECORD_AUDIO`; only debug retains `SYSTEM_ALERT_WINDOW`. The [4.7B APK](PHASE_4_7B_FINAL_REVIEW.md) predates both overlay and `WRITE_SETTINGS` removal.
- Database preparation passed synthetic PostgreSQL and real isolated Docker Supabase tests. The diagnostics now distinguish five valid manifests from four matched Auth owners. Preserve the fifth manifest unchanged and isolated.
- Native Android verification passed on fresh short-path worktree `C:\qf` (debug & release manifests, Web & Android exports, `check-release.mjs`). Manifest processing requires no upload key. Release packaging requires a non-debug signing configuration.
- **Android `1.3.0` & EAS remote numbering (`9226c42`):** App `version` and `runtimeVersion` are aligned at **`1.3.0`** across `app.json`, root `package.json`/`package-lock.json`, and app metadata (zero dependency upgrades). Stale local `versionCode: 12` was removed (fresh prebuild local default `1` is not a Play code). For [me.quotapay.app](https://play.google.com/apps/testing/me.quotapay.app), Play latest upload is **`14` / `1.2.0`**, and the owner **already initialized and verified EAS remote `versionCode = 14`**. Do not modify it; with `autoIncrement: true`, the next Play build is expected **`≥ 15`**. Runtime `1.3.0` isolates new native changes from `1.2.0` installs; keep OTA disabled.
- The [nine deployment gates](QUOTA_DEPLOYMENT_READINESS.md) and [runbook](PHASE_4_7_DEPLOYMENT_RUNBOOK.md) control the freeze, backup, cutover, signed binary and physical verification.

## 2. Preserved local history

| Branch | Tip at handoff |
|---|---|
| `main` and `origin/main` | `68f48c9` |
| `fix/phase45-final-validation-and-recovery` | `dad2b3a` |
| `fix/phase46-client-cache-migration` | `7426faa` |
| `fix/phase45-46-supabase-integration-validation` | `027f0af` |
| `fix/phase47-release-preparation` | `1bfa11a` |
| `fix/phase47b-final-release-corrections` | [4.7B history](PHASE_4_7B_FINAL_REVIEW.md#commit-record) and [4.7C corrections](PHASE_4_7C_FINAL_REVIEW.md#corrected-files) |

## 3. Key Findings Resolved in Phase 4.7A

1. **Android App Links Validation Failure:** Stale untracked `android/` directory on disk held `namespace 'eu.quotapay.app'` (`eu.quotapay.app.MainActivity`) and pre-PR #136 `autoVerify="true"` intent-filters with `<data android:scheme="quota"/>`. Updated `plugins/withAndroidModifiers.js`, regenerated clean CNG `android/` (`me.quotapay.app` / `me.quotapay.app.MainActivity`, `versionCode 12`, separated `quota://` + `http`/`https` 2 hosts / 7 routes), verified merged release/debug manifests, and added strict regression tests in `scripts/testAppLinks.ts` (`33/33`).
2. **Pre-`07` `QP045` Activation Gate Discrepancy:** Direct `QP045` on `INSERT`/`UPDATE` previously called `onRetired` immediately without checking `client_cleanup_enabled`. Gated `QP045` through `check_retired_bills` (`resolveQp045Gate`); pre-`07` defers non-destructively into `deferredRetirementIds` with `syncConflicts[id] = true` (zero retry loop), and post-`07` attempts eligible held revisions at most once per sync. See 4.7C for interruption recovery.
3. **Paginated Account Deletion Storage Cleanup:** Updated `supabase/functions/delete-account/index.ts` with `offset`/`limit` pagination, depth-`5` folder traversal, strict `${userId}/` prefix filtering, partial batch failure errors, and post-delete Storage residual checks before `auth.admin.deleteUser`.
4. **Backup Runbook & Standalone Read-Only Owner Diagnostics:** Corrected `docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md` (`--no-role-passwords`, `icacls` NTFS ACLs, EFS probe, `quota_reset_backup` coverage in `application.dump`/`financial.dump`, `COPY` data export, Android version audit) and added [`../supabase/phase45/00_owner_diagnostics_read_only.sql`](../supabase/phase45/00_owner_diagnostics_read_only.sql).
5. **Repository-Relative Documentation Links:** Converted all absolute Windows `file:///` links across `docs/*.md` to repository-relative Markdown links (`0` remaining).

## 4. Detailed Reports

- Phase 4.7A final release review & evidence: [PHASE_4_7A_FINAL_RELEASE_REVIEW.md](./PHASE_4_7A_FINAL_RELEASE_REVIEW.md)
- Prior Docker integration & regression report: [PHASE_45_46_INTEGRATION_RESULTS.md](./PHASE_45_46_INTEGRATION_RESULTS.md)
- Release gate & owner action checklist (9 GO/NO-GO gates): [QUOTA_DEPLOYMENT_READINESS.md](./QUOTA_DEPLOYMENT_READINESS.md)
- Corrected deployment & backup runbook: [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md)
- Real-device verification matrix: [PHASE_4_7_DEVICE_TEST_MATRIX.md](./PHASE_4_7_DEVICE_TEST_MATRIX.md)
- Standalone read-only owner diagnostic SQL: [00_owner_diagnostics_read_only.sql](../supabase/phase45/00_owner_diagnostics_read_only.sql)
