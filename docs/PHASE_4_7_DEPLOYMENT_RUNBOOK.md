# Quota Pay — Phase 4.7 Coordinated Deployment Runbook

**Status:** PREPARATION ONLY — **DO NOT EXECUTE HOSTED OPERATIONS** until the owner explicitly approves a maintenance window and reviews all prerequisites.
**Target:** Quota Pay (`me.quotapay.app`, Android + Web + Supabase PostgreSQL + Edge Functions).
**Related branches:** `fix/phase45-final-validation-and-recovery` (`dad2b3a`) → `fix/phase46-client-cache-migration` (`7426faa`) → `fix/phase45-46-supabase-integration-validation`.

> **Classification Legend**
> - `[READ-ONLY]` Safe diagnostic command; makes no writes.
> - `[LOCAL]` Runs strictly on the local workstation / disposable database.
> - `[HOSTED]` Modifies hosted infrastructure or GitHub workflow state.
> - `[DESTRUCTIVE]` Irreversibly removes hosted data; requires verified 6-artifact encrypted backup + explicit owner approval.
> - `[RECOVERY]` Incident containment / restoration only; **never** part of normal forward deployment.

---

## 1. Exact Deployment Prerequisites

- [ ] Owner explicitly approves maintenance window and confirms Dashboard project ref (stored privately, never committed).
- [ ] All local branches reviewed, PR-approved, and all CI + local verification checks passing.
- [ ] Unmatched `quota_groups` manifest owner investigated via standalone read-only SQL diagnostic (Section 10) and decision documented (preserve in place vs. opt-in private quarantine).
- [ ] Production `user_payout_details`, `welcome_email_log`, and `storage.objects` schema/FK posture verified read-only (Section 10).
- [ ] Real isolated Docker Supabase rehearsal completed (PASSED on PostgreSQL `17.12` — see `docs/PHASE_45_46_INTEGRATION_RESULTS.md`).
- [ ] Existing internal recovery schema (`quota_reset_backup.bills`, `quota_reset_backup.bill_splits`) confirmed untouched.
- [ ] Existing external EFS-encrypted backup (`%LOCALAPPDATA%\QuotaPay\Phase45-20261226-230904`) confirmed intact.
- [ ] Coordinated Web bundle, Edge Functions, and Android release artifact prepared and held ready (NOT published yet).

## 2. Required Tools and Verified Versions

`[LOCAL]` Confirmed workstation baseline (2026-12-27):

| Tool | Verified Version | Purpose |
|---|---|---|
| Node.js | `v22.21.0` | Scripts, Web/Android exports, Express server |
| Deno | `2.9.10` | Edge Function static type checking |
| Supabase CLI | `3.8.0` | Local Supabase stack, Edge Functions, backup workflow |
| Docker Desktop / Engine | `4.103.0` / `29.10.2` (`linux/amd64`) | Isolated local Supabase rehearsal |
| Local PostgreSQL (container) | `17.12` | Real migration, PostgREST, RLS, Realtime, Edge tests |
| Gradle / Java | `9.4.1` / Temurin `17.0.16` | Android native toolchain (no release keystore stored in repo) |
| `psql.exe` / `pg_dump.exe` / `pg_restore.exe` | PostgreSQL `17.x` (owner workstation) | Fresh 6-artifact encrypted cutover backup & restore check |

## 3. Verify GitHub Deployment Workflows Are Paused

`[READ-ONLY]` Current workflow states verified via `gh workflow list --all`:

| Workflow | ID | Trigger | Status |
|---|---|---|---|
| `Publish Expo OTA Update on Merge` (`.github/workflows/ota-update.yml`) | `439953230` | `push` to `main` (auto-publishes `preview-cloud`, `preview-proxmox`, `production`) | `disabled_manually` |
| `Build & Push Quota Pay Container Image` (`.github/workflows/deploy.yml`) | `409495122` | `push` to `main`/`dev` (pushes GHCR `latest`) | `disabled_manually` |
| `Build Android APK (EAS)` (`.github/workflows/build-android-apk.yml`) | `455304190` | `v*` tags / `workflow_dispatch` | `active` |
| `Mobile CI Validation Gates` (`.github/workflows/ci.yml`) | `455500444` | read-only CI gates | `active` |

Keep `439953230` and `409495122` **`disabled_manually`** until the entire cutover and real-device matrix succeed.

## 4. Establish Maintenance Window

`[HOSTED]`
1. Announce maintenance window to Google Play closed-testing cohort (Android + Web).
2. Confirm no active receipt scanning, payment confirmations, or account deletions are running.
3. Confirm `ota-update.yml` and `deploy.yml` remain `disabled_manually`.

## 5. Complete Writer-Freeze Strategy (RLS Does NOT Block Privileged Writers)

> [!CAUTION]
> **Critical Architecture Fact:** `phase45_pause` restrictive RLS policies block `anon` and `authenticated` client access **only**. Any writer authenticating with `service_role` (`BYPASSRLS`) or as the database owner **bypasses RLS completely**. You MUST explicitly stop all privileged writers before running `01` → `02` → `03` → `04` → `05`.

`[HOSTED]` Stop EVERY write path in this order:
1. **`pg_cron` jobs:** Record the existing `quota_daily_payment_reminders` schedule, then unschedule or pause it (`SELECT cron.unschedule('quota_daily_payment_reminders');`).
2. **Edge Functions (`service_role`):** Temporarily pause or gate `guest-bill-sync`, `delete-account`, and `send-payment-reminders` (verify zero active calls in Supabase Dashboard → Edge Functions logs).
3. **Node/Express backend (`server/`):** Place `https://quotapay.me` / `https://api.quotapay.me` behind a maintenance `503` response (or stop the container temporarily) so no web or API traffic reaches Supabase.
4. **Outbound/inbound webhooks:** Pause any database triggers/webhooks (e.g., Auth confirmation webhook) if they could trigger concurrent DB activity during the freeze.
5. **Web clients & browser tabs:** Instruct testers to close open browser tabs so polling/Realtime reconnects cease.
6. **Android clients & background sync:** Instruct closed testers to force-stop the app during the freeze. Unsent offline outbox writes remain protected locally and are reconciled once the updated backend reopens.
7. **Database session audit:** Verify in `pg_stat_activity` (included in `01_preflight_read_only.sql`) that **zero** non-idle transactions or locks remain on `public.bills` or `public.bill_splits`.

## 6. Prevent Old Clients From Mutating During Cutover

`[HOSTED]`
1. During `02` → `03` → `04`, `phase45_pause` restrictive RLS policy blocks all `anon` and `authenticated` reads/writes on `public.bills` and `public.bill_splits`.
2. Do **not** drop `phase45_pause` early — only `04_rls_hardening.sql` lifts it after `03` succeeds.
3. Even after `04`, `quota_phase45.migration_control.client_cleanup_enabled` remains **`false`** (`capability: 'phase45_inactive'`) so **no client can begin irreversible local cache pruning** until `07_activate_client_cache_cleanup.sql` is explicitly approved after verification (Section 19).

## 7. Verify Encryption & Refresh the Full 6-Artifact Backup Under Write Freeze

> [!IMPORTANT]
> The prior 3-file example (`financial.dump`, `application.dump`, `schema.sql`) did **not** match the original verified 6-artifact recovery baseline. Always produce **all 6 artifacts** (`roles.sql`, `schema.sql`, `data.sql`, `managed-schema.dump`, `application.dump`, `financial.dump`), verify Windows EFS encryption **before** writing any sensitive dump, and generate machine-readable SHA-256 checksums.

`[HOSTED]` / `[LOCAL]`

```powershell
# 1. Create backup folder outside Git and VERIFY Windows EFS encryption BEFORE dumping any data
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $env:LOCALAPPDATA "QuotaPay\Phase45-Cutover-$Stamp"
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

# Attempt to enable EFS encryption on directory
cipher.exe /E $BackupDir | Out-Null

# Mandatory encryption probe: abort BEFORE dumping if file does not inherit Encrypted attribute
$Probe = Join-Path $BackupDir ".efs_probe"
"probe" | Set-Content -Path $Probe -Encoding ASCII
$Attrs = (Get-Item $Probe -Force).Attributes
Remove-Item $Probe -Force
if (-not ($Attrs -band [System.IO.FileAttributes]::Encrypted)) {
  throw "ABORT: Windows EFS encryption is NOT active on $BackupDir (attrs=$Attrs). Store backup on a BitLocker-encrypted volume or encrypt with AES-256 (e.g. 7-Zip/age) before proceeding."
}
Write-Host "Verified EFS encryption active on $BackupDir"

# 2. Export all 6 recovery artifacts (using protected pg_service.conf entry; NO inline passwords)
#    (a) roles.sql
pg_dumpall.exe --dbname="service=quota_source" --roles-only --file="$BackupDir\roles.sql"
if ($LASTEXITCODE) { throw "roles.sql failed" }

#    (b) schema.sql (full DDL)
pg_dump.exe --dbname="service=quota_source" --schema-only --file="$BackupDir\schema.sql"
if ($LASTEXITCODE) { throw "schema.sql failed" }

#    (c) data.sql (full plain data export)
pg_dump.exe --dbname="service=quota_source" --data-only --column-inserts --file="$BackupDir\data.sql"
if ($LASTEXITCODE) { throw "data.sql failed" }

#    (d) managed-schema.dump (auth & storage schemas, custom format)
pg_dump.exe --dbname="service=quota_source" --format=custom --schema=auth --schema=storage --file="$BackupDir\managed-schema.dump"
if ($LASTEXITCODE) { throw "managed-schema.dump failed" }

#    (e) application.dump (public schema, custom format)
pg_dump.exe --dbname="service=quota_source" --format=custom --schema=public --file="$BackupDir\application.dump"
if ($LASTEXITCODE) { throw "application.dump failed" }

#    (f) financial.dump (bills + bill_splits scoped archive, custom format)
pg_dump.exe --dbname="service=quota_source" --format=custom --table=public.bills --table=public.bill_splits --file="$BackupDir\financial.dump"
if ($LASTEXITCODE) { throw "financial.dump failed" }

# 3. Generate machine-readable SHA256SUMS.txt (<hash> *<file>) and SHA256SUMS.json
$Files = @("roles.sql","schema.sql","data.sql","managed-schema.dump","application.dump","financial.dump")
$SumLines = @()
$SumObjects = @()
foreach ($F in $Files) {
  $Full = Join-Path $BackupDir $F
  $H = (Get-FileHash -Path $Full -Algorithm SHA256).Hash.ToLowerInvariant()
  $Size = (Get-Item $Full).Length
  $SumLines += "$H *$F"
  $SumObjects += [pscustomobject]@{ file = $F; sha256 = $H; bytes = $Size }
}
$SumLines | Set-Content -Path (Join-Path $BackupDir "SHA256SUMS.txt") -Encoding ASCII
$SumObjects | ConvertTo-Json -Depth 3 | Set-Content -Path (Join-Path $BackupDir "SHA256SUMS.json") -Encoding UTF8
```

## 8. Verify Checksums, Archive Streams & Recovery Coverage

`[LOCAL]` Run reproducible verification against `SHA256SUMS.txt` and decode all 3 custom archives:

```powershell
# Reproducible SHA-256 verification
Get-Content (Join-Path $BackupDir "SHA256SUMS.txt") | ForEach-Object {
  if ($_ -match '^([a-f0-9]{64}) \*(.+)$') {
    $Expected = $Matches[1]
    $File = Join-Path $BackupDir $Matches[2]
    $Actual = (Get-FileHash -Path $File -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($Actual -ne $Expected) { throw "CHECKSUM MISMATCH for $($Matches[2]): expected=$Expected actual=$Actual" }
    Write-Host "OK $($Matches[2]) $Actual"
  } else {
    throw "Malformed checksum line: $_"
  }
}

# Full catalog & stream-decode checks for custom dumps
foreach ($Dump in @("managed-schema.dump","application.dump","financial.dump")) {
  $Path = Join-Path $BackupDir $Dump
  pg_restore.exe --list $Path | Out-Null
  if ($LASTEXITCODE) { throw "Catalog failed for $Dump" }
  pg_restore.exe --file=- $Path > $null
  if ($LASTEXITCODE) { throw "Stream decode failed for $Dump" }
  Write-Host "STREAM_OK $Dump"
}
```

**Outside database dump coverage (verify separately):**
- Storage object bytes (`receipt-images` bucket)
- Edge Function secrets (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, Resend/Gemini keys)
- Auth role passwords, Vault secrets, and Dashboard settings
- Platform extensions

## 9. Capture Fresh Preflight Snapshot (`01`)

`[READ-ONLY]` Run `supabase/phase45/01_preflight_read_only.sql` against the frozen source and capture ALL result sets and `NOTICE` lines privately:

```powershell
psql.exe -X -v ON_ERROR_STOP=1 -d "service=quota_source" -f supabase/phase45/01_preflight_read_only.sql > "$BackupDir\01_preflight_output.txt" 2>&1
```

## 10. Standalone Read-Only Owner SQL Diagnostics (Run Before Cutover)

`[READ-ONLY]` Run these non-PII diagnostics privately as owner before authorizing `02`:

```sql
-- A. Unmatched protected group manifest diagnostic (NO emails, names, or group titles)
SELECT b.id AS physical_id,
       CASE
         WHEN b.organizer_id = 'user_me' THEN 'user_me'
         WHEN b.organizer_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN 'uuid'
         ELSE 'other_legacy'
       END AS organizer_kind,
       CASE WHEN jsonb_typeof(b.title::jsonb->'groups') = 'array'
            THEN jsonb_array_length(b.title::jsonb->'groups') ELSE NULL END AS group_count,
       b.title::jsonb->>'updatedAt' AS manifest_updated_at,
       b.created_at,
       b.updated_at
  FROM public.bills b
 WHERE b.title::jsonb->>'type' = 'quota_groups'
   AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = b.organizer_id)
 ORDER BY b.id;

-- B. Live schema & FK audit for account-deletion cleanup targets (payout, vault, state, push, welcome, storage)
SELECT tc.table_schema, tc.table_name, kcu.column_name,
       ccu.table_schema AS ref_schema, ccu.table_name AS ref_table,
       rc.delete_rule
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.referential_constraints rc
    ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
  JOIN information_schema.constraint_column_usage ccu
    ON rc.unique_constraint_name = ccu.constraint_name AND rc.unique_constraint_schema = ccu.constraint_schema
 WHERE tc.constraint_type = 'FOREIGN KEY'
   AND tc.table_name IN ('user_payout_details','quota_accounts','user_account_state','user_push_tokens','welcome_email_log','bills','bill_splits')
 ORDER BY 1, 2, 3;

-- C. Confirm user_payout_details / quota_accounts / storage RLS & triggers
SELECT c.relnamespace::regnamespace AS schema_name, c.relname, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c
 WHERE c.relkind IN ('r','p')
   AND ((c.relnamespace = 'public'::regnamespace AND c.relname IN ('user_payout_details','quota_accounts','user_account_state','user_push_tokens','welcome_email_log'))
     OR (c.relnamespace = to_regnamespace('storage') AND c.relname = 'objects'))
 ORDER BY 1, 2;
```

Confirm baseline inventory from `01_preflight_output.txt`:
- `total = 187`, `placeholders = 113`, `unmatched_uuid = 16`, `matching_auth = 55`, `nulls = 0`, `blanks = 0`
- `unexpected_items = NULL` (`bill_items` absent), `splits = 0`, `policy_count = 8`
- Classification: `138 REVIEW BILL`, `44 REVIEW TOMBSTONE`, `5 KEEP GROUPS`, `0 STOP`, `1 fallback = true`, `143 distinct sync_id`, `39 excess copies`
- Exactly `1` unprotected group reference matching the reviewed orphan
- Exactly `1` `unmatched_manifest_owners` row
- Record the exact 64-hex `snapshot_sha256` and all `Preserve ... rows=... sha256=...` notices privately.

## 11. Exact Forward Migration Execution Order (Gated Activation)

Run each script as database owner in its **own** transaction (`ON_ERROR_STOP=1`):

1. `supabase/phase45/01_preflight_read_only.sql` `[READ-ONLY]`
2. `supabase/phase45/02_backup_and_cleanup_test_bills.sql` `[DESTRUCTIVE]` *(private copy with `confirmed := true` and exact reviewed `snapshot_sha256`)*
3. `supabase/phase45/03_schema_alignment.sql` `[HOSTED]`
4. `supabase/phase45/04_rls_hardening.sql` `[HOSTED]`
5. `supabase/phase45/05_post_migration_verification.sql` `[READ-ONLY]`
6. *(Deploy & verify Edge Functions, Web bundle, and Android closed-testing build — Sections 16–18)*
7. `supabase/phase45/07_activate_client_cache_cleanup.sql` `[HOSTED]` *(private copy with `approved := true` ONLY after steps 1–6 pass)*

> **NEVER include `06_rollback.sql` in forward execution.** It is incident containment only and cannot restore deleted rows.

## 12. Expected Results After Each SQL File (Exact `05` Output)

| Step | Expected Outcome |
|---|---|
| `01` | Read-only succeeds. Inventory matches Section 10. `snapshot_sha256` and `Preserve ...` notices saved privately. |
| `02` | `retired = 143`, `retired_principals` populated for non-placeholder user IDs (local synthetic run: `70`), `archived_refs = 1`, `migration_control.client_cleanup_enabled = false`. `public.bills` has `5` unchanged manifests; `public.bill_splits` has `0` rows; `phase45_pause` active on both tables. |
| `03` | `public.bills.sync_id` generated unique NOT NULL added; `bill_splits` converted to canonical columns (`row_id`, `id`, `bill_id`, `participant_id`, `participant_name`, `owed_amount`, `organizer_id`, `status`, `paid_at`, `payment_method`); triggers `phase45_guard` and `phase45_split` enabled; `public.check_retired_bills(text[])` created (`search_path = ''`, paused until `04`, inactive until `07`). |
| `04` | Legacy policies replaced with exactly 8 `authenticated` owner policies (4 on `bills`, 4 on `bill_splits`); `phase45_pause` removed; `public.get_organizer_payout_details(text)` locked to `service_role`; `public.check_retired_bills(text[])` granted strictly to `authenticated, service_role`; `bills` & `bill_splits` added to `supabase_realtime`; `NOTIFY pgrst, 'reload schema'` issued. |
| `05` | All `Preserve ...` counts & SHA-256 digests match `01` **byte-for-byte**. `migration_control` returns `(client_cleanup_enabled = false, generation = 'phase45_reset_v1', activated_at = NULL)`. `retired = 143`, `resurrected = 0`. Zero rows for: `missing_constraint`, `missing_guard`, `exposed_payout`, `invalid_retirement_rpc`, missing columns, `unsafe` tables, unexpected policies, `missing_realtime`, split inconsistencies. **Owner check returns EXACTLY `1` row with `kind = 'unmatched_manifest_owner'`** (the preserved manifest with no Auth owner) and `0` rows of `unmatched_bill_owner` or `identity_mismatch`. |
| `07` | *(Only after Sections 14–18 pass)* Returns `(singleton = true, client_cleanup_enabled = true, generation = 'phase45_reset_v1', activated_at = <timestamp>)`. |

## 13. Stop Conditions (ABORT IMMEDIATELY)

Stop and keep the writer freeze active if ANY of the following occurs:
- Any row classified as `STOP` in `01` or `02`.
- `snapshot_sha256` mismatch in `02` (NEVER paste a fresh digest to bypass drift).
- Any unexpected row count, extra split row, extra orphan group ref, trigger, view, rule, inheritance, or inbound FK.
- `bill_items` table unexpectedly exists.
- Any `Preserve ...` count or SHA-256 digest differs between `01` and `05`.
- `invalid_retirement_rpc` or `exposed_payout` returns any row in `05`.
- `05` returns any `unmatched_bill_owner` or `identity_mismatch` row, or more than the `1` approved `unmatched_manifest_owner` row.

## 14. Schema Cache Reload Verification

`[HOSTED]` After `04` (while `client_cleanup_enabled` is still `false`):
1. `POST /rest/v1/rpc/check_retired_bills` with `anon` key returns `401`/`403` (permission denied).
2. `POST /rest/v1/rpc/check_retired_bills` with an expired JWT returns `401`.
3. `POST /rest/v1/rpc/check_retired_bills` with a valid `authenticated` test JWT returns:
   `{"capability":"phase45_inactive","active":false,"generation":"phase45_reset_v1","retired_ids":[]}`.
4. After `07` runs later, repeat step 3 and confirm `capability: "phase45_v1"`, `active: true`, and strictly caller-scoped `retired_ids` (never another user's IDs).

## 15. RLS and Authorization Verification

`[HOSTED]` Verify with separate test identities (never rely on SQL Editor admin view):
- `anon`: denied on `public.bills`, `public.bill_splits`, `quota_phase45.*`, `public.get_organizer_payout_details`, and `public.check_retired_bills`.
- Unrelated `authenticated` user B: `0` rows on user A's bills/splits and on the unmatched manifest; cannot insert split onto user A's bill; `check_retired_bills` returns `[]` for user A's retired IDs.
- Bound guest: denied direct `bills`/`bill_splits` access; allowed only through `guest-bill-sync` and `get-payout-details`.
- Owner A: full CRUD on own bills/splits; cannot change `organizer_id`; cannot insert/update any retired `sync_id` (`QP045`).

## 16. Edge Function Deployment Sequence

`[HOSTED]` Deploy all 4 coordinated Edge Functions while traffic remains restricted (keep `verify_jwt = true` enabled on all 4):

```powershell
$ProjectRef = "REVIEWED_PROJECT_REF"
foreach ($Function in @("guest-bill-sync", "get-payout-details", "send-payment-reminders", "delete-account")) {
  npx.cmd supabase functions deploy $Function --project-ref $ProjectRef
  if ($LASTEXITCODE) { throw "Deployment stopped at $Function" }
}
```

| Function | Auth Model | Requirement |
|---|---|---|
| `guest-bill-sync` | `verify_jwt = true`; signed-out guest (`anon` key + 64-hex `seatKey`) OR user JWT | Never treats gateway key as user identity; enforces `membershipId` & `claimRevision` on leave and `sync_id` lookup. |
| `get-payout-details` | `verify_jwt = true`; organizer JWT OR single bound live guest (`seatKey`/JWT) | Returns `{ payout: null }` for wrong `seatKey`, stranger, deleted, or expired bills. |
| `send-payment-reminders` | `verify_jwt = true`; cron `service_role` Bearer **only** | Rejects `anon` and user JWTs (`403`). Refuses external `exp.host` on local gateways without `EXPO_PUSH_API_URL`. |
| `delete-account` | `verify_jwt = true`; authenticated user JWT **only** | Deletes `receipt-images/<uid>/`, `bill_splits`, `bills`, `user_payout_details`, `user_account_state`, `user_push_tokens`, `quota_accounts`; verifies `0` residual rows before `auth.admin.deleteUser`. |

## 17. Release Artifacts — Clear Distinction (Do NOT Confuse)

| Artifact | Purpose | Build / Deploy Mechanism | Current Status |
|---|---|---|---|
| **Local APK** | Direct sideload / QA testing | `android/gradlew.bat assembleDebug` (note: no release keystore stored in repo) | Not distributed; JS/Hermes export verified (`6.2 MB`) |
| **Google Play AAB** | Google Play closed testing / production track | `eas build --platform android --profile production` (`build-android-apk.yml`, remote keystore + remote `appVersionSource`) | Not built/published |
| **Expo OTA Update** | JS/asset update to installed APKs matching `runtimeVersion: "1.2.0"` | `eas update` (`.github/workflows/ota-update.yml` `439953230` — currently `disabled_manually`) | **Paused / NO-GO** until cutover & real-device checks pass |
| **Web Container Image** | Production web app + Express server (`https://quotapay.me`) | `ghcr.io/efekankati/quota-pay` (`.github/workflows/deploy.yml` `409495122` — currently `disabled_manually`) | **Paused / NO-GO**; local export & Express smoke verified (`200` on all 5 endpoints) |

### Android `versionCode` Status (Future Release Operation Only)
- `app.json` (`expo.android.versionCode`): **`12`** (unchanged)
- `android/app/build.gradle` (`defaultConfig.versionCode`): **`13`** (unchanged)
- `eas.json`: `cli.appVersionSource: "remote"` and `autoIncrement: true` on `production`, `preview-cloud`, `preview-proxmox`
- Do **not** bump `versionCode` during database migration prep; reconcile/bump only as a separate future release commit when submitting a new Google Play AAB.

## 18. Web & Android Compatibility Deployment (Before Activating Cache Cleanup)

1. Deploy the Phase 4.6 Web bundle (matching `fix/phase45-46-supabase-integration-validation`) behind maintenance mode.
2. Verify `https://quotapay.me` serves the new bundle, edge proxy injects `public/_headers` CSP (`https://*.supabase.co`, `https://api.quotapay.me`), and `/.well-known/assetlinks.json` returns `200 application/json`.
   *(Note: Express `server/dist/index.js` alone does not emit `public/_headers` CSP; verify on the reverse proxy/CDN edge!)*
3. Roll out the coordinated Android artifact to Google Play **closed testing** only — hold production promotion until real-device checks pass.

## 19. Explicit Server-Controlled Cache Migration Activation (`07`)

Client cache pruning stays **strictly inactive** (`capability: 'phase45_inactive', active: false`) after `04` and `05`. Only **after** Sections 14–18 pass:
1. Open a private copy of `supabase/phase45/07_activate_client_cache_cleanup.sql`, set `approved := true`, and execute as database owner.
2. Confirm returned row: `client_cleanup_enabled = true`, `generation = 'phase45_reset_v1'`, non-null `activated_at`.
3. Phase 4.6 clients detect `capability: 'phase45_v1'` on next online launch/sync, check candidate IDs in batches of 200 (strictly caller-scoped via `retired_principals`), prune only confirmed retired IDs + their drafts (`billId !== null`) + their bill-scoped guest keys, verify read-back, and persist `completed`.

## 20. Real-Device Verification

Execute the full checklist in `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` with synthetic test data across Android organizer, signed-out Web guest, second browser guest, and unrelated authenticated account.

## 21. Controlled Reopening of Application Traffic

1. Lift Web maintenance gate (`503` → live).
2. Restore the saved `quota_daily_payment_reminders` `pg_cron` schedule.
3. Monitor Supabase logs for 30 minutes before expanding closed-testing notice.

## 22. OTA Publication Prerequisites

Only **after** Sections 20 & 21 succeed:
1. Verify target installed APKs share `runtimeVersion: "1.2.0"` (zero native dependency upgrades in Phase 4.5/4.6).
2. Trigger manual OTA per channel (`preview-cloud` → `preview-proxmox` → `production`), or re-enable workflow `439953230` only when intentional.

## 23. Incident Containment and Recovery (`06_rollback.sql`)

> [!WARNING]
> **`06_rollback.sql` IS CONTAINMENT ONLY.** It **CANNOT** restore the 182 historical rows deleted by `02`. Restoring deleted historical records requires the verified 6-artifact encrypted backup (`financial.dump` / `application.dump`) restored into an **isolated** destination first.

`[RECOVERY]`
- **Before `02` commits:** `ROLLBACK;` aborts cleanly with zero changes.
- **After `02` commits:** Keep the writer freeze active. Restore the 6-artifact backup into an isolated project to inspect/extract any approved missing IDs; never overwrite live Auth, groups, Storage, or newly created bills.
- **After `03`/`04` (or `07`) with zero new bills/splits:** Set `approved := true` in a private copy of `06_rollback.sql` after taking a fresh backup. `06` re-applies `phase45_pause`, resets `migration_control.client_cleanup_enabled = false`, revokes `check_retired_bills`, reverts the empty `bill_splits` layout to UUIDs, and **retains** `sync_id`, `quota_phase45.retired`, `phase45_guard`, and `orphan_group_refs`. Requires a reviewed forward repair before reopening.
- **If new bills or splits exist:** `06` refuses to run; archive new state and write a reviewed forward repair.

## 24. Verification Scope Distinction (Read Before Authorizing)

- **Synthetic / PGlite / Node tests:** Verify pure logic, storage migration state machine, invariants, and static types (no real PostgREST/JWT/Realtime).
- **Real Local Docker Supabase Integration (PASSED on PG 17.12):** Verifies real `01` → `05` → `07` + `06` clone, `NOWAIT` locking, PostgREST, GoTrue JWTs, `verify_jwt = true` Edge Runtime, local HTTP push double, Realtime `postgres_changes`, multi-currency DB invariants, and `delete-account` E2E cleanup.
- **Physical Device / Hosted Production Verification (NOT EXECUTED):** Required in Sections 10, 14–21 before production promotion.

## 25. Monitoring After Deployment

Monitor for the first 48 hours:
- `QP045` error counts (expected brief spike as stale devices reconnect, tapering to zero).
- `check_retired_bills` latency, `401`/`403` rates, and `22023` (>200 ID) errors.
- `bill_splits` projection failures, CAS conflicts (`409`), and RLS denials (`42501`).
- `guest-bill-sync`, `get-payout-details`, and `delete-account` 4xx/5xx rates.
- `send-payment-reminders` run logs (confirm pending reports do **not** trigger reminders).
- Auth user count, Storage object count, and `quota_groups` manifest count.
