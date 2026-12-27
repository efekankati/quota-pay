# Quota Pay — Engineering Status & Release Handoff

**Date:** 2026-12-27
**Repository:** `efekankati/quota-pay` (`me.quotapay.app`)
**Base Commit (`main` / `origin/main`):** `68f48c93f387f23a668616863a940a3a487d3675` (PR #144 merged)
**Active Local Branch:** `fix/phase45-46-supabase-integration-validation` (branched from `fix/phase46-client-cache-migration` at `7426faa`)
**Hosted Operations Executed:** **NONE during this session.** Read-only `gh workflow list --all` reconfirmed `Publish Expo OTA Update on Merge` (`439953230`) and `Build & Push Quota Pay Container Image` (`409495122`) remain `disabled_manually`.

---

## 1. Executive Summary

Phase 4.5D real Docker Supabase migration rehearsal, Phase 4.6B retirement authorization & server-controlled activation gate hardening, account deletion payout/storage cleanup, real Edge Function (`verify_jwt = true`) + Realtime + multi-currency interoperability verification, Web production export/smoke, Android JS/Hermes export, and corrected Phase 4.7 deployment/backup documentation are **COMPLETE LOCALLY**.

- **Real Local Docker Supabase Integration (PostgreSQL `17.12`):** **PASSED** (`testSupabaseMigrationRehearsal.ts` & `testLocalSupabaseIntegration.ts`).
- **Static & Synthetic Regression Matrix:** **28 / 29 PASSED**, **1 FAIL (native build prerequisite, not a regression)**: `validateAndroidAppLinks.mjs --export` expects a pre-built Gradle merged manifest (`me.quotapay.app.MainActivity`) that is not generated without running a native Android build.
- **Web Production Export & Local Express Smoke:** **PASSED** (`2247 modules`, `4 MB`, `200` on `/`, `/api/health`, `/.well-known/assetlinks.json`, `/privacy.html`, `/delete-account.html`).
- **Android JS/Hermes Bundle Export:** **PASSED** (`2618 modules`, `6.2 MB`). Local Gradle `9.4.1` is present; no release keystore lives inside `android/` (EAS remote credentials used for signed AAB builds).
- **Hosted Cutover & Production Release:** **NO-GO** until owner executes read-only hosted diagnostics, write freeze, fresh 6-artifact encrypted backup, unmatched manifest review, and physical-device matrix.

## 2. Branch & Commit History

| Branch | HEAD | Status |
|---|---|---|
| `main` | `68f48c9` (`origin/main`) | **Untouched** |
| `fix/phase45-final-validation-and-recovery` | `dad2b3a` (3 commits ahead of `main`) | Local only — NOT pushed |
| `fix/phase46-client-cache-migration` | `7426faa` (5 commits ahead of `dad2b3a`) | Local only — NOT pushed |
| `fix/phase45-46-supabase-integration-validation` | *(current branch; docs commit follows)* | Local only — NOT pushed |

**Local Commits on `fix/phase45-46-supabase-integration-validation`:**
1. `fb10f9d` — `fix(sync): harden retirement authorization and activation`
2. `2a6b01c` — `fix(account): ensure payout cleanup on account deletion`
3. `8070e01` — `test(db): add real Supabase migration rehearsal`
4. `e2dfc15` — `test(integration): verify guest and organizer interoperability`
5. *(final docs commit)* — `docs(release): correct deployment and backup procedures`

## 3. Key Findings Fixed in Phase 4.5D / 4.6B

1. **Cross-user historical bill enumeration risk in `check_retired_bills(text[])`:** Fixed by introducing private `quota_phase45.retired_principals(sync_id, user_id)` (RLS enabled, all privileges revoked from `public, anon, authenticated, service_role`). Unrelated authenticated users receive `[]` for other users' retired IDs, while `quota_phase45.guard_bill()` still blocks resurrection of all 143 retired IDs globally with `QP045`.
2. **Premature automatic client cache activation after `04`:** Fixed by adding private `quota_phase45.migration_control` (`client_cleanup_enabled = false` default) and explicit guarded activation script `supabase/phase45/07_activate_client_cache_cleanup.sql` (`approved := false` default). `06_rollback.sql` resets `client_cleanup_enabled = false`.
3. **Account deletion payout & storage gap:** Fixed in `supabase/functions/delete-account/index.ts` (explicit deletion of `receipt-images/<userId>/...`, `bill_splits`, `bills`, `user_payout_details`, `user_account_state`, `user_push_tokens`, `quota_accounts` + post-delete exact count verification **before** `auth.admin.deleteUser`). Fixed `AuthService.deleteAccount` to fail closed on missing/expired sessions and clear only the deleted user's local scoped keys.
4. **Local push test isolation:** Added fail-safe guard in `supabase/functions/send-payment-reminders/index.ts` refusing to call external `exp.host` on local Supabase gateways when `EXPO_PUSH_API_URL` is unset, and excluded pre-started `edge-runtime` during `supabase start` in `scripts/localSupabaseHarness.ts` so `supabase functions serve --env-file` owns `/functions/v1`.
5. **Post-logout / cross-account cache mutation guards:** Added `useAuthStore.getState().user?.id !== ownerId` checks inside `applyAuthoritativeRetirement` and the Web `storage` listener in `src/store/useBillStore.ts`.
6. **UTF-8 mojibake & runbook gaps:** Repaired all mojibake (`—`, `–`, `→`, `≤`, `€`, `₺`, `¥`, `İ`) and BOMs across `docs/*.md`, corrected `PHASE_4_7_DEPLOYMENT_RUNBOOK.md` (writer freeze covering `service_role`, 6-artifact backup + EFS probe + machine-readable checksums, `06` containment-only warning, `07` gated activation, standalone owner diagnostic SQL, release artifact separation, `versionCode` state).

## 4. Detailed Reports

- Full integration, review & regression report: [PHASE_45_46_INTEGRATION_RESULTS.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/PHASE_45_46_INTEGRATION_RESULTS.md)
- Release gate & owner action checklist (9 GO/NO-GO gates): [QUOTA_DEPLOYMENT_READINESS.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/QUOTA_DEPLOYMENT_READINESS.md)
- Corrected deployment & backup runbook: [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md)
- Real-device verification matrix: [PHASE_4_7_DEVICE_TEST_MATRIX.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/PHASE_4_7_DEVICE_TEST_MATRIX.md)
