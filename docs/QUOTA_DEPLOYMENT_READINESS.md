# Quota Pay — Deployment Readiness & GO/NO-GO Decision Record

**Date:** 2026-12-27
**Branch:** `fix/phase45-46-supabase-integration-validation`
**Evidence:** [PHASE_45_46_INTEGRATION_RESULTS.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/PHASE_45_46_INTEGRATION_RESULTS.md) and [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](file:///c:/Users/efeka/.gemini/antigravity-ide/scratch/quota/docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md).

---

## 1. Separate GO / NO-GO Decisions (9 Gates)

| # | Gate | Decision | Rationale |
|---|---|---|---|
| 1 | **Local migration readiness** | **GO** | Full `01` → `05` → `07` + `06` clone rehearsal PASSED on real Docker Supabase (PostgreSQL `17.12`), matching the exact 187-row legacy inventory, `NOWAIT` locks, rollback safety, principal-scoped RPC, and unmatched manifest isolation. |
| 2 | **Hosted financial reset (`02`)** | **NO-GO** | Requires owner maintenance window, complete writer freeze (including `service_role`/cron), verified EFS-encrypted 6-artifact backup + checksums, standalone read-only SQL diagnostics (unmatched manifest + live FKs), fresh `01` review, and explicit owner authorization. |
| 3 | **RLS deployment (`03`/`04`)** | **NO-GO** | Must run strictly coordinated with `02` and `05` inside the authorized maintenance window (keeps `client_cleanup_enabled = false` until `07`). |
| 4 | **Edge Function deployment** | **NO-GO** | Ready locally (`deno check` 4/4, real local `verify_jwt = true` integration PASSED including `delete-account` payout/storage cleanup), but must deploy strictly coordinated with `03`/`04` during the maintenance window. |
| 5 | **Client cache activation (`07`)** | **NO-GO** | Intentionally gated off (`client_cleanup_enabled = false`). Execute `07_activate_client_cache_cleanup.sql` ONLY after `05`, Edge Function deploy, Web/Android release, and PostgREST smoke checks pass. |
| 6 | **Android closed testing** | **NO-GO** | JS/Hermes bundle export PASSED (`6.2 MB`), but release AAB build requires remote EAS signing credentials, `validateAndroidAppLinks.mjs --export` requires a built merged manifest, and cutover must precede client release. |
| 7 | **Web deployment** | **NO-GO** | Local export + Express HTTP smoke PASSED (`200` on all 5 routes), but GitHub workflow `409495122` must remain `disabled_manually` until the coordinated maintenance window (also verify proxy-level CSP on `https://quotapay.me`). |
| 8 | **OTA publication** | **NO-GO** | GitHub workflow `439953230` must remain `disabled_manually` until cutover completes and the physical-device matrix passes on `runtimeVersion: "1.2.0"`. |
| 9 | **Production release** | **NO-GO** | Requires successful hosted cutover, `07` activation, all 41 rows of `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md`, 48-hour monitoring, and separate `versionCode` release reconciliation. |

---

## 2. Exact Owner Actions Required Before Authorizing Hosted Database Reset

1. **Review local integration branch & reports:** Inspect `fix/phase45-46-supabase-integration-validation` (`fb10f9d`, `2a6b01c`, `8070e01`, `e2dfc15`, docs commit) and `docs/PHASE_45_46_INTEGRATION_RESULTS.md`.
2. **Keep auto-publishing workflows paused:** Confirm `Publish Expo OTA Update on Merge` (`439953230`) and `Build & Push Quota Pay Container Image` (`409495122`) remain `disabled_manually`.
3. **Run standalone read-only SQL diagnostics on hosted DB** (`docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md` Section 10):
   - Capture the non-PII diagnostic for the `1` unmatched `quota_groups` manifest owner and approve keeping it preserved & isolated (default) or scheduling a separate quarantine.
   - Confirm live FK/cascade and RLS state for `user_payout_details`, `quota_accounts`, `user_account_state`, `user_push_tokens`, `welcome_email_log`, and `storage.objects`.
4. **Open maintenance window & freeze ALL writers** (including `pg_cron` `quota_daily_payment_reminders`, Edge Functions, `server/`, Web traffic, webhooks, Android testers — RLS alone does NOT stop `service_role`).
5. **Verify EFS encryption & capture fresh 6-artifact backup** (`roles.sql`, `schema.sql`, `data.sql`, `managed-schema.dump`, `application.dump`, `financial.dump`), verify `SHA256SUMS.txt` / `SHA256SUMS.json`, and run `pg_restore --list` + stream decode checks.
6. **Run fresh `01_preflight_read_only.sql`** via `psql.exe`, confirm exact inventory and save the 64-hex `snapshot_sha256` privately.
7. **Explicitly authorize cutover** in the order defined in `docs/PHASE_4_7_DEPLOYMENT_RUNBOOK.md` Sections 11–21: `02` → `03` → `04` → `05` → Edge Functions (`verify_jwt = true`) → Web/Android closed-testing rollout → smoke checks → `07` activation → real-device matrix → reopen traffic & cron.
