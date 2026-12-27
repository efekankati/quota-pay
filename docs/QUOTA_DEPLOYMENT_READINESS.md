# Quota Pay — Deployment Readiness & GO/NO-GO Decision Record

**Date:** 2026-12-27
**Branch** `fix/phase47b-final-release-corrections` from Phase 4.7A at `1bfa11a`.
**GO for review (mark [#145](https://github.com/efekankati/quota-pay/pull/145) ready after green CI and safe trigger verification). NO-GO for merge, signing or deployment.** See the [4.7C review, addendum and ten decisions](PHASE_4_7C_FINAL_REVIEW.md#decisions) and [runbook](PHASE_4_7_DEPLOYMENT_RUNBOOK.md).

---

## 1. Separate GO / NO-GO Decisions (9 Gates)

| # | Gate | Decision | Rationale |
|---|---|---|---|
| 1 | **Local migration readiness** | **GO** | Full `00` (pre- & post-`04`) → `01` → `05` → `07` + `06` clone rehearsal PASSED on real Docker Supabase (PostgreSQL `17.12`), matching the exact 187-row legacy inventory, `NOWAIT` locks, rollback safety, principal-scoped RPC, and unmatched manifest isolation. |
| 2 | **Hosted financial reset (`02`)** | **NO-GO** | Requires owner maintenance window, complete writer freeze (including `service_role`/cron), NTFS-restricted EFS-encrypted 6-artifact backup (`--no-role-passwords` + `quota_reset_backup` coverage + checksums), frozen-source reconfirmation of the owner findings (`00_owner_diagnostics_read_only.sql`), fresh `01` review, and explicit owner authorization. |
| 3 | **RLS deployment (`03`/`04`)** | **NO-GO** | Must run strictly coordinated with `02` and `05` inside the authorized maintenance window (keeps `client_cleanup_enabled = false` until `07`). |
| 4 | **Edge Function deployment** | **NO-GO** | Ready locally (`deno check` on five handlers, real local `verify_jwt = true` integration PASSED including 105-object paginated `delete-account` cleanup), but must deploy strictly coordinated with `03`/`04` during the maintenance window. |
| 5 | **Client cache activation (`07`)** | **NO-GO** | Intentionally gated off (`client_cleanup_enabled = false`). Direct `QP045` responses are now also gated on `check_retired_bills` (`phase45_v1`) so pre-`07` writes defer non-destructively with no automatic drain of held writes while inactive. Completed scans can have unresolved holds. Execute `07_activate_client_cache_cleanup.sql` ONLY after `05`, Edge Function deploy, Web/Android release, and PostgREST smoke checks pass. |
| 6 | **Android closed testing** | **NO-GO** | The 4.7B debug APK predates overlay (`a4a434a`) and `WRITE_SETTINGS` (`4a54d52`) removal. Fresh `1.3.0` manifests in `C:\qf` passed (`CAMERA` kept, `RECORD_AUDIO` and `WRITE_SETTINGS` absent, `SYSTEM_ALERT_WINDOW` debug-only). Owner already initialized & verified EAS remote `versionCode = 14` (matching Play `14` / `1.2.0`); do not re-set. Verify the real upload key, build a new signed `1.3.0` AAB (`autoIncrement` expected `≥ 15`) after authorization, and test QR window brightness on a physical device. |
| 7 | **Web deployment** | **NO-GO** | Local export + Express HTTP smoke PASSED (`200` on all 5 routes), but GitHub workflow `409495122` must remain `disabled_manually` until the coordinated maintenance window (also verify proxy-level CSP on `https://quotapay.me` and purge Cloudflare cache for `/.well-known/assetlinks.json`). |
| 8 | **OTA publication** | **NO-GO** | GitHub workflow `439953230` must remain `disabled_manually` until cutover completes and the physical-device matrix passes. App and `runtimeVersion` are now **`1.3.0`** (isolating new native changes from existing `1.2.0` installations). Review runtime compatibility across all eligible installations. App Links and permission changes require a new binary. |
| 9 | **Production release** | **NO-GO** | Requires successful hosted cutover, `07` activation, all 41 rows of [PHASE_4_7_DEVICE_TEST_MATRIX.md](./PHASE_4_7_DEVICE_TEST_MATRIX.md), 48-hour monitoring, and Play Console promotion. |

---

## 2. Exact Owner Actions Required Before Authorizing Hosted Database Reset

1. Review the [consolidated changes](PHASE_4_7_CONSOLIDATED_PR.md) and approve the PR process separately. Hold merge and release pending approval and passing CI.
2. Keep Expo OTA (`439953230`) and container publishing (`409495122`) disabled. Confirm the closed-testing plan and existing upload key for [me.quotapay.app](https://play.google.com/apps/testing/me.quotapay.app).
3. Review the owner's recorded findings in [runbook Section 10](PHASE_4_7_DEPLOYMENT_RUNBOOK.md). Preserve all five manifests, including the isolated UUID with no Auth match. Recheck the corrected diagnostics privately under freeze. Stop on any drift in identity, group structure, privileges, triggers, policies or FKs.
4. **Open maintenance window & freeze ALL writers** (including `pg_cron` `quota_daily_payment_reminders`, Edge Functions, `server/`, Web traffic, webhooks, Android testers — RLS alone does NOT stop `service_role`).
5. **Restrict NTFS ACLs, verify EFS encryption & capture fresh 6-artifact backup** (`roles.sql` with `--no-role-passwords`, `schema.sql`, `data.sql`, `application.dump` & `financial.dump` incl. `quota_reset_backup`, `managed-schema.dump`), verify `SHA256SUMS*`, zero password literals, and `pg_restore --list` + stream decode checks.
6. **Run fresh `01_preflight_read_only.sql`** via `psql.exe`, confirm exact inventory and save the 64-hex `snapshot_sha256` privately.
7. **Explicitly authorize cutover** in the order defined in [PHASE_4_7_DEPLOYMENT_RUNBOOK.md](./PHASE_4_7_DEPLOYMENT_RUNBOOK.md) Sections 11–21: `02` → `03` → `04` → `05` → Edge Functions (`verify_jwt = true`) → Web/Android closed-testing rollout → smoke checks → `07` activation → real-device matrix → reopen traffic & cron.
