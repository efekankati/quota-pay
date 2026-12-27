# Quota Pay — Engineering Status & Release Handoff

**Date:** 2026-12-27
**Repository:** `efekankati/quota-pay` (`me.quotapay.app`)
**Base Commit (`main` / `origin/main`):** `68f48c93f387f23a668616863a940a3a487d3675` (PR #144 merged)
**Active local branch** `fix/phase47b-final-release-corrections`. [Draft #145](https://github.com/efekankati/quota-pay/pull/145) includes the [original consolidated scope](PHASE_4_7_CONSOLIDATED_PR.md) and [4.7C review](PHASE_4_7C_FINAL_REVIEW.md).

## 1. Decision

**GO for review after green CI. NO-GO for merge or rollout.** OTA and container publishing remain manually disabled. The owner controls draft status.

- Deferred recovery survives interrupted scans. A completed scan can have outstanding IDs. Only verified retirement or acknowledgment resolves a hold. Missing storage proof retains the pending revision. Stale guest links preserve unsent organizer bills.
- Account deletion now requires positive confirmation and exact verification. SQL 03 caps total RPC inputs at 200. All 24 suite commands passed, including 32 cache tests, 16 deletion tests and both isolated Supabase runs.
- The fresh 4.7C merged release manifest excludes SYSTEM_ALERT_WINDOW. Debug retains it. Both variants keep CAMERA and exclude RECORD_AUDIO. The [4.7B APK](PHASE_4_7B_FINAL_REVIEW.md) predates this change.
- Database preparation passed synthetic PostgreSQL and real isolated Docker Supabase tests. The diagnostics now distinguish five valid manifests from four matched Auth owners. Preserve the fifth manifest unchanged and isolated.
- Native Android verification passed on a new short-path worktree with Windows object path shortening. Manifest processing requires no upload key. Release packaging requires a non-debug signing configuration.
- Play has code 14 and name 1.2.0 for [me.quotapay.app](https://play.google.com/apps/testing/me.quotapay.app). Verify the highest upload before initializing a missing EAS counter to 14. With auto-increment require at least 15 and always exceed the highest upload. Source code 12 and runtime 1.2.0 remain unchanged. Review compatibility before OTA and ship native changes in a new binary.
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
