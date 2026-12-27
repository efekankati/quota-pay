# Quota Pay — Deployment Readiness & GO/NO-GO Decision Record

**Date:** 2026-12-27
**Branch:** `fix/phase47-release-preparation` (from `fix/phase45-46-supabase-integration-validation` at `027f0af`)
**Evidence:** [PHASE_4_7A_FINAL_RELEASE_REVIEW.md](./PHASE_4_7A_FINAL_RELEASE_REVIEW.md), [PHASE_45_46_INTEGRATION_RESULTS.md](./PHASE_45_46_INTEGRATION_RESULTS.md), and [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md).

---

## 1. Separate GO / NO-GO Decisions (9 Gates)

| # | Gate | Decision | Rationale |
|---|---|---|---|
| 1 | **Local migration readiness** | **GO** | Full `00` (pre- & post-`04`) → `01` → `05` → `07` + `06` clone rehearsal PASSED on real Docker Supabase (PostgreSQL `17.12`), matching the exact 187-row legacy inventory, `NOWAIT` locks, rollback safety, principal-scoped RPC, and unmatched manifest isolation. |
| 2 | **Hosted financial reset (`02`)** | **NO-GO** | Requires owner maintenance window, complete writer freeze (including `service_role`/cron), NTFS-restricted EFS-encrypted 6-artifact backup (`--no-role-passwords` + `quota_reset_backup` coverage + checksums), standalone read-only SQL diagnostics (`00_owner_diagnostics_read_only.sql`), fresh `01` review, and explicit owner authorization. |
| 3 | **RLS deployment (`03`/`04`)** | **NO-GO** | Must run strictly coordinated with `02` and `05` inside the authorized maintenance window (keeps `client_cleanup_enabled = false` until `07`). |
| 4 | **Edge Function deployment** | **NO-GO** | Ready locally (`deno check` 4/4 on `deno 2.9.10`, real local `verify_jwt = true` integration PASSED including 105-object paginated `delete-account` cleanup), but must deploy strictly coordinated with `03`/`04` during the maintenance window. |
| 5 | **Client cache activation (`07`)** | **NO-GO** | Intentionally gated off (`client_cleanup_enabled = false`). Direct `QP045` responses are now also gated on `check_retired_bills` (`phase45_v1`) so pre-`07` writes defer non-destructively with zero retry loops. Execute `07_activate_client_cache_cleanup.sql` ONLY after `05`, Edge Function deploy, Web/Android release, and PostgREST smoke checks pass. |
| 6 | **Android closed testing** | **NO-GO** | Clean CNG prebuild & merged release/debug manifests PASSED (`me.quotapay.app` / `me.quotapay.app.MainActivity`, `validateAndroidAppLinks.mjs --export` `EXIT=0`, `testAppLinks.ts` `33/33`). Local `assembleDebug` hit Windows 260-char Ninja `MAX_PATH` on the long workspace path. Release AAB requires EAS remote `versionCode` initialization (`≥ 13`), `RECORD_AUDIO` permission review, and coordinated cutover. |
| 7 | **Web deployment** | **NO-GO** | Local export + Express HTTP smoke PASSED (`200` on all 5 routes), but GitHub workflow `409495122` must remain `disabled_manually` until the coordinated maintenance window (also verify proxy-level CSP on `https://quotapay.me` and purge Cloudflare cache for `/.well-known/assetlinks.json`). |
| 8 | **OTA publication** | **NO-GO** | GitHub workflow `439953230` must remain `disabled_manually` until cutover completes and the physical-device matrix passes on `runtimeVersion: "1.2.0"`. Note: App Links manifest changes require a new AAB, never OTA. |
| 9 | **Production release** | **NO-GO** | Requires successful hosted cutover, `07` activation, all 41 rows of [PHASE_4_7_DEVICE_TEST_MATRIX.md](./PHASE_4_7_DEVICE_TEST_MATRIX.md), 48-hour monitoring, and Play Console promotion. |

---

## 2. Exact Owner Actions Required Before Authorizing Hosted Database Reset

1. **Review local Phase 4.7A branch & reports:** Inspect `fix/phase47-release-preparation` and [PHASE_4_7A_FINAL_RELEASE_REVIEW.md](./PHASE_4_7A_FINAL_RELEASE_REVIEW.md).
2. **Keep auto-publishing workflows paused:** Confirm `Publish Expo OTA Update on Merge` (`439953230`) and `Build & Push Quota Pay Container Image` (`409495122`) remain `disabled_manually`.
3. **Run standalone read-only SQL diagnostics on hosted DB** ([`../supabase/phase45/00_owner_diagnostics_read_only.sql`](../supabase/phase45/00_owner_diagnostics_read_only.sql), see [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md) Section 10):
   - Capture the non-PII diagnostic for the `1` unmatched `quota_groups` manifest owner and approve keeping it preserved & isolated (default) or scheduling a separate quarantine.
   - Confirm live inbound/outbound FKs + `delete_rule` (incl. `storage.objects`), non-internal triggers, RLS flags, `pg_policies`, and grants.
4. **Open maintenance window & freeze ALL writers** (including `pg_cron` `quota_daily_payment_reminders`, Edge Functions, `server/`, Web traffic, webhooks, Android testers — RLS alone does NOT stop `service_role`).
5. **Restrict NTFS ACLs, verify EFS encryption & capture fresh 6-artifact backup** (`roles.sql` with `--no-role-passwords`, `schema.sql`, `data.sql`, `application.dump` & `financial.dump` incl. `quota_reset_backup`, `managed-schema.dump`), verify `SHA256SUMS*`, zero password literals, and `pg_restore --list` + stream decode checks.
6. **Run fresh `01_preflight_read_only.sql`** via `psql.exe`, confirm exact inventory and save the 64-hex `snapshot_sha256` privately.
7. **Explicitly authorize cutover** in the order defined in [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md) Sections 11–21: `02` → `03` → `04` → `05` → Edge Functions (`verify_jwt = true`) → Web/Android closed-testing rollout → smoke checks → `07` activation → real-device matrix → reopen traffic & cron.
