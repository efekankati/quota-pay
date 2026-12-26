# Quota Pay â€” Phase 4.7 Coordinated Deployment Runbook

**Status:** PREPARATION ONLY â€” **DO NOT EXECUTE HOSTED OPERATIONS** until the owner explicitly approves a maintenance window and reviews all prerequisites.
**Target:** Quota Pay (`me.quotapay.app`, Android + Web + Supabase PostgreSQL + Edge Functions).
**Related branches:** `fix/phase45-final-validation-and-recovery` â†’ `fix/phase46-client-cache-migration`.

> **Classification Legend**
> - `[READ-ONLY]` Safe diagnostic command; makes no writes.
> - `[LOCAL]` Runs strictly on the local workstation / disposable database.
> - `[HOSTED]` Modifies hosted infrastructure or GitHub workflow state.
> - `[DESTRUCTIVE]` Irreversibly removes hosted data; requires verified backup + explicit owner approval.
> - `[RECOVERY]` Incident containment / restoration only; **never** part of normal forward deployment.

---

## 1. Exact Deployment Prerequisites

- [ ] Owner explicitly approves maintenance window and confirms Dashboard project ref (stored privately, never committed).
- [ ] Phase 4.5C + Phase 4.6 branches reviewed, merged locally/PR-approved, and all CI + local tests passing.
- [ ] Unmatched `quota_groups` manifest owner investigated via `01_preflight_read_only.sql` non-PII diagnostic and resolution approved (preserve in place vs. private quarantine).
- [ ] Real Supabase staging rehearsal completed with Docker Desktop / staging project (verifying `01`â†’`05`, PostgREST `check_retired_bills`, Edge Functions, RLS, Realtime, and `06` separately).
- [ ] Existing internal backup schema (`quota_reset_backup.bills`, `quota_reset_backup.bill_splits`) confirmed untouched.
- [ ] Existing encrypted external Windows backup (`%LOCALAPPDATA%\QuotaPay\Phase45-20261226-230904`) intact.
- [ ] Coordinated Web bundle and Android APK/AAB release artifacts built and held ready (NOT published yet).

## 2. Required Tools and Versions

`[LOCAL]` Check workstation tools before the maintenance window:

```powershell
node --version          # Expected: v22.x
npm.cmd --version       # Expected: 10.x+
npx.cmd --yes supabase --version   # Verified baseline: 3.8.0
npx.cmd --yes deno --version       # Verified baseline: 2.9.10
docker version          # REQUIRED for local Supabase rehearsal (currently NOT installed)
psql.exe --version      # Recommended: PostgreSQL 17.x client tools
pg_dump.exe --version   # Recommended: PostgreSQL 17.x client tools
```

If Docker Desktop is missing on Windows:
1. Install Docker Desktop for Windows with WSL 2 backend enabled.
2. Reboot if prompted, start Docker Desktop, verify `docker version` reports both Client and Server.
3. Run local Supabase strictly in a disposable working directory using synthetic fixtures â€” never production `.env` credentials.

## 3. Verify GitHub Deployment Workflows Are Paused

`[READ-ONLY]` Inspect workflow triggers before merging or pushing:
- `.github/workflows/ota-update.yml`: triggers **AUTOMATICALLY** on `push` to `main` and publishes OTA updates to `preview-cloud`, `preview-proxmox`, AND `production`!
- `.github/workflows/deploy.yml`: triggers **AUTOMATICALLY** on `push` to `main` and `dev`, builds and pushes GHCR Docker image (`latest`), and smoke-checks `https://quotapay.me`.
- `.github/workflows/build-android-apk.yml`: triggers on `v*` tags and `workflow_dispatch`.
- `.github/workflows/ci.yml`: read-only validation gates.

`[HOSTED]` Disable auto-publishing workflows in GitHub UI (**Actions â†’ Workflow â†’ ... â†’ Disable workflow**) OR via GitHub CLI immediately before merging:

```powershell
# [HOSTED] Pause auto-publishing workflows BEFORE pushing/merging to main
gh workflow list
gh workflow disable "Publish Expo OTA Update on Merge"
gh workflow disable "Build & Push Quota Pay Container Image"
```

Re-verify status is `disabled_manually`:
```powershell
gh workflow list --all
```

## 4. Establish Maintenance Window

`[HOSTED]`
1. Announce brief maintenance window to closed-testing cohort (Android + Web).
2. Confirm no active receipt-scan, payment-confirmation, or account-deletion testing is running.
3. Keep GitHub `ota-update.yml` and `deploy.yml` disabled.

## 5. Stop Database Writers

`[HOSTED]`
1. Pause reminder cron (`send-payment-reminders`) in Supabase Dashboard / `pg_cron` (record existing schedule first so it can be restored verbatim).
2. Temporarily pause external Web frontend traffic or put maintenance page in front of `https://quotapay.me`.
3. Pause or disable outbound webhooks temporarily if any trigger writes back to `public.bills` or `public.bill_splits`.
4. Confirm in `pg_stat_activity` (via `01_preflight_read_only.sql`) that no non-idle transactions or locks remain on `public.bills` or `public.bill_splits`.

## 6. Prevent Old Clients From Reconnecting During Cutover

`[HOSTED]`
1. Old Android APKs and open Web tabs may retry queued writes.
2. During `02`â†’`03`â†’`04`, `phase45_pause` restrictive RLS policy blocks **all** client reads/writes on `public.bills` and `public.bill_splits`.
3. Do **not** drop `phase45_pause` early. Only `04_rls_hardening.sql` lifts it after `03` completes cleanly.
4. Advise closed testers to close open browser tabs and force-stop old Android app builds until the reopened build/update is live.

## 7. Refresh the Encrypted Backup Under the Write Freeze

`[HOSTED]` / `[LOCAL]` Take a fresh, consistent backup *after* writers stop (store outside Git in an EFS-encrypted, owner-only folder):

```powershell
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $env:LOCALAPPDATA "QuotaPay\Phase45-Cutover-$Stamp"
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

# Confirm Windows EFS encryption on destination directory
cipher.exe /E $BackupDir

# Export full roles, schema, and data using protected pg_service.conf entry (no inline passwords)
pg_dump.exe --dbname="service=quota_source" --format=custom --table=public.bills --table=public.bill_splits --file="$BackupDir\financial.dump"
if ($LASTEXITCODE) { throw "financial.dump failed" }

pg_dump.exe --dbname="service=quota_source" --format=custom --schema=public --file="$BackupDir\application.dump"
if ($LASTEXITCODE) { throw "application.dump failed" }

pg_dump.exe --dbname="service=quota_source" --schema-only --file="$BackupDir\schema.sql"
if ($LASTEXITCODE) { throw "schema.sql failed" }

# Record SHA-256 checksums locally (NEVER commit this file)
Get-FileHash -Path "$BackupDir\*" -Algorithm SHA256 | Format-Table Algorithm, Hash, Path | Out-File "$BackupDir\SHA256SUMS.txt"
```

## 8. Verify Hashes and Recovery Coverage

`[LOCAL]`
1. Confirm `pg_restore.exe --list "$BackupDir\financial.dump"` and `application.dump` decode cleanly with zero errors.
2. Restore into an **isolated disposable** local PostgreSQL database and verify row counts + content fingerprints match `01_preflight_read_only.sql`.
3. **Outside DB dump coverage (verify separately):** Storage object bytes (`receipt-images`), Edge Function secrets (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, Resend/Gemini keys), Auth role passwords, and project settings.

## 9. Capture Fresh Preflight Snapshot (`01`)

`[READ-ONLY]` Run `supabase/phase45/01_preflight_read_only.sql` against the frozen source (prefer `psql.exe` so ALL result sets and `NOTICE` lines are saved privately):

```powershell
psql.exe -X -v ON_ERROR_STOP=1 -d "service=quota_source" -f supabase/phase45/01_preflight_read_only.sql > "$BackupDir\01_preflight_output.txt" 2>&1
```

## 10. Review Physical and Logical Identifiers

`[READ-ONLY]` From `$BackupDir\01_preflight_output.txt`, confirm:
- `total = 187`, `placeholders = 113`, `unmatched_uuid = 16`, `matching_auth = 55`, `nulls = 0`, `blanks = 0`
- `unexpected_items = NULL` (`bill_items` absent), `splits = 0`, `policy_count = 8`
- Classification: `138 REVIEW BILL`, `44 REVIEW TOMBSTONE`, `5 KEEP GROUPS`, `0 STOP`, `1 fallback = true`, `143 distinct sync_id`, `39 excess copies`
- Unprotected group association: exactly `1` row matching the reviewed orphan reference
- Unmatched manifest owner diagnostic: inspect `organizer_kind`, `group_count`, `manifest_updated_at` (no PII)
- Save the exact 64-character `snapshot_sha256` privately.
- Record all `Preserve ... rows=... sha256=...` notices for Auth, profiles, `quota_accounts`, `user_account_state`, `user_payout_details`, `user_push_tokens`, `welcome_email_log`, and `storage`.

## 11. Exact Forward Migration Execution Order

Run each script as database owner in its **own** transaction (`ON_ERROR_STOP=1`):

1. `supabase/phase45/01_preflight_read_only.sql` `[READ-ONLY]`
2. `supabase/phase45/02_backup_and_cleanup_test_bills.sql` `[DESTRUCTIVE]` *(private copy with `confirmed := true` and reviewed `snapshot_sha256`)*
3. `supabase/phase45/03_schema_alignment.sql` `[HOSTED]`
4. `supabase/phase45/04_rls_hardening.sql` `[HOSTED]`
5. `supabase/phase45/05_post_migration_verification.sql` `[READ-ONLY]`

> **NEVER include `06_rollback.sql` in normal forward execution.** It is incident containment only.

## 12. Expected Results After Each SQL File

| Step | Expected Outcome |
|---|---|
| `01` | Read-only transaction succeeds. All counts match Section 10. `snapshot_sha256` recorded. |
| `02` | `retired = 143`, `archived_refs = 1`. `public.bills` has `5` unchanged manifests. `public.bill_splits` has `0` rows. `phase45_pause` restrictive RLS policy active on both tables. |
| `03` | `public.bills.sync_id` generated unique NOT NULL added; `bill_splits` converted to canonical columns (`row_id`, `id`, `bill_id`, `participant_id`, `participant_name`, `owed_amount`, `organizer_id`, `status`, `paid_at`, `payment_method`); triggers `phase45_guard` and `phase45_split` enabled; `public.check_retired_bills(text[])` created and **paused** (revoked from `public, anon, authenticated`). |
| `04` | Legacy policies replaced with exactly 8 `authenticated` owner policies (4 on `bills`, 4 on `bill_splits`); `phase45_pause` removed; `public.get_organizer_payout_details(text)` locked to `service_role`; `public.check_retired_bills(text[])` granted strictly to `authenticated, service_role`; `supabase_realtime` publication includes `bills` and `bill_splits`; `NOTIFY pgrst, 'reload schema'` issued. |
| `05` | All `Preserve ...` counts & SHA-256 digests match `01` **byte-for-byte**. `retired = 143`, `resurrected = 0`. Zero rows for: `missing_constraint`, `missing_guard`, `exposed_payout`, `invalid_retirement_rpc`, missing columns, `unsafe` tables, unexpected policies, `missing_realtime`. Owner check returns **0** rows if resolved, or **only** the approved `1` row with `kind = 'unmatched_manifest_owner'` if intentionally left in place. |

## 13. Stop Conditions (ABORT IMMEDIATELY)

Stop and keep traffic frozen if ANY of the following occurs:
- Any row classified as `STOP` in `01` or `02`.
- `snapshot_sha256` mismatch in `02` (NEVER paste a fresh digest to bypass a mismatch).
- Any unexpected row count, extra split row, extra orphan group reference, trigger, view, rule, inheritance, or inbound FK.
- `bill_items` table unexpectedly exists.
- Any `Preserve ...` count or SHA-256 digest differs between `01` and `05`.
- `invalid_retirement_rpc` returns a row in `05`.
- `exposed_payout` returns a row in `05`.

## 14. Schema Cache Reload Verification

`[HOSTED]` After `04`, verify PostgREST picked up `sync_id`, canonical `bill_splits` columns, and `public.check_retired_bills(text[])`:
1. Confirm `POST /rest/v1/rpc/check_retired_bills` with an **anonymous** key returns `401`/`403` (permission denied).
2. Confirm `POST /rest/v1/rpc/check_retired_bills` with a valid **authenticated** test JWT and `{"p_sync_ids":["bill_nonexistent_test"]}` returns `{"capability":"phase45_v1","generation":"phase45_reset_v1","retired_ids":[]}`.
3. If PostgREST still reports `PGRST202`, issue `NOTIFY pgrst, 'reload schema';` in SQL Editor and wait 10s.

## 15. RLS and Authorization Verification

`[HOSTED]` Verify with separate test identities (never rely on SQL Editor superuser view):
- `anon`: denied on `public.bills`, `public.bill_splits`, `quota_phase45.retired`, `quota_phase45.orphan_group_refs`, `public.get_organizer_payout_details`, and `public.check_retired_bills`.
- Unrelated `authenticated` user B: returns 0 rows reading/updating/deleting user A's bills & splits; cannot insert split onto user A's bill; cannot view unmatched manifest.
- Bound guest: denied direct `bills`/`bill_splits` access, allowed only through `guest-bill-sync` and `get-payout-details`.
- Owner A: full CRUD on own bills/splits; cannot change `organizer_id`; cannot insert retired `sync_id` (receives `QP045`).

## 16. Edge Function Deployment Sequence

`[HOSTED]` Deploy all 4 coordinated Edge Functions while traffic remains restricted:

```powershell
$ProjectRef = "REVIEWED_PROJECT_REF"
foreach ($Function in @("guest-bill-sync", "get-payout-details", "send-payment-reminders", "delete-account")) {
  npx.cmd supabase functions deploy $Function --project-ref $ProjectRef
  if ($LASTEXITCODE) { throw "Deployment stopped at $Function" }
}
```

Verify JWT & authorization config per function:
| Function | Auth Model | Requirement |
|---|---|---|
| `guest-bill-sync` | Signed-out guest (anon key + `seatKey` proof) OR authenticated JWT | Never treats gateway key as user identity; enforces seat ownership and `sync_id` lookup. |
| `get-payout-details` | Organizer JWT OR single bound live guest (`seatKey`/JWT) | Returns `null` for unbound/stranger/expired requests. |
| `send-payment-reminders` | Cron / service-role Bearer **only** | Must reject non-service-role callers (`403`); keep JWT check enabled. |
| `delete-account` | Authenticated user JWT **only** | Keep gateway JWT verification enabled. *(Follow-up note: verify `user_payout_details` deletion coverage.)* |

## 17. Web Compatibility Deployment

`[HOSTED]`
1. Build and deploy the Phase 4.6 Web bundle (matching `fix/phase46-client-cache-migration`).
2. Verify `https://quotapay.me` serves the new bundle, CSP allows `supabase.co`, and `/.well-known/assetlinks.json` remains valid.
3. Smoke-check in an incognito tab before removing maintenance banner.

## 18. Android Compatibility Deployment

`[HOSTED]`
1. Build the coordinated Android artifact (`build-android-apk.yml` `workflow_dispatch` or local release build) with the Phase 4.5/4.6 revision.
2. Verify signing SHA-256 matches `public/.well-known/assetlinks.json`.
3. Roll out to Google Play closed testing track first â€” do **not** promote to production until real-device checks pass.

## 19. Cache Migration Activation Procedure

No separate remote flag is required â€” **activation happens automatically and safely** once `04_rls_hardening.sql` grants `EXECUTE` on `public.check_retired_bills(text[])` to `authenticated`:
- Clients running old code fail loudly on `QP045` instead of recreating retired bills.
- Clients running Phase 4.6 code detect `capability: 'phase45_v1'` on first online launch/sync, check candidate IDs in batches of 200, prune only confirmed retired IDs + associated drafts/guest keys, verify read-back, and persist `generation: 'phase45_reset_v1'` as `completed`.

## 20. Real-Device Verification

Execute the full checklist in `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` using synthetic data only (Android organizer, signed-out Web guest, second browser guest, unrelated authenticated account).

## 21. Controlled Reopening of Application Traffic

1. Lift Web maintenance gate.
2. Restore the saved `send-payment-reminders` cron schedule.
3. Monitor Supabase logs for 30 minutes before expanding closed-testing notice.

## 22. OTA Publication Prerequisites

Only **after** Section 20 & 21 succeed:
1. Verify all target installed APKs share a compatible native runtime version (Phase 4.5/4.6 are JS/SQL only â€” zero native dependency upgrades).
2. Re-enable `.github/workflows/ota-update.yml` only if automated `main` publishing is intentionally desired; otherwise trigger manually per channel (`preview-cloud` â†’ `preview-proxmox` â†’ `production`).

## 23. Incident Containment and Recovery (`06`)

`[RECOVERY]`
- **Before `02` commits:** `ROLLBACK;` aborts cleanly with zero changes.
- **After `02` commits:** Deleted rows require the verified encrypted backup (`financial.dump` / `application.dump`). Restore to an isolated project first, extract only approved missing IDs if ever needed, never overwrite live Auth/groups/Storage/new bills.
- **After `03`/`04` with zero new bills/splits:** Set `approved := true` in a private copy of `06_rollback.sql` only after taking a fresh backup. `06` pauses client access (`phase45_pause`), revokes `check_retired_bills`, reverts empty `bill_splits` layout, and **retains** `sync_id`, `quota_phase45.retired`, `phase45_guard`, and `orphan_group_refs`. Requires a reviewed forward repair before reopening.
- **If new bills or splits exist:** `06` refuses to run; archive new state and write a forward repair.

## 24. Monitoring After Deployment

Monitor for the first 48 hours:
- `QP045` error counts (expected spike briefly as stale devices reconnect, then tapering to zero).
- `check_retired_bills` latency, 401/403 rates, and `22023` (>200 ID) errors.
- `bill_splits` projection failures, CAS conflicts (`409`), and RLS denials (`42501`).
- `guest-bill-sync` and `get-payout-details` 4xx/5xx rates.
- `send-payment-reminders` run logs (confirm pending reports do **not** trigger reminders).
- Confirm Auth user count, Storage object count, and `quota_groups` manifest count remain healthy.
