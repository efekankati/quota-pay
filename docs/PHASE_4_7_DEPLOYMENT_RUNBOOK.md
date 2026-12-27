# Quota Pay — Phase 4.7 Coordinated Deployment Runbook

**Status:** PREPARATION ONLY — **DO NOT EXECUTE HOSTED OPERATIONS** until the owner explicitly approves a maintenance window and reviews all prerequisites.
**Target:** Quota Pay (`me.quotapay.app`, Android + Web + Supabase PostgreSQL + Edge Functions).
**Review branch** `fix/phase47b-final-release-corrections` includes the consolidated history through [4.7C and final addendum](PHASE_4_7C_FINAL_REVIEW.md). [PR #145](https://github.com/efekankati/quota-pay/pull/145) is prepared for review (do NOT merge or deploy without owner approval).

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
- [ ] Reconfirm the reviewed unmatched UUID manifest stays unchanged and isolated. Stop on any difference from Section 10.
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

## 7. Verify Encryption, Private ACLs & Refresh the Full 6-Artifact Backup Under Write Freeze

> [!IMPORTANT]
> Always produce **all 6 artifacts** matching the previously verified external recovery backup (`Phase45-20261226-230904\backup`):
> - `roles.sql` (relevant role definitions & settings, **excluding role passwords** via `--no-role-passwords`)
> - `schema.sql` (application DDL, functions, policies, grants — including private recovery schema `quota_reset_backup`)
> - `data.sql` (`COPY` data export matching the proven Supabase CLI pipeline)
> - `application.dump` (custom-format archive covering `public` **AND** private recovery schema `quota_reset_backup` + `quota_phase45` if present)
> - `financial.dump` (custom-format archive covering `public.bills`, `public.bill_splits`, **AND** `quota_reset_backup.bills`, `quota_reset_backup.bill_splits`)
> - `managed-schema.dump` (custom-format `--schema-only` archive covering `auth` and `storage` definitions)
>
> **Prefer the proven Supabase CLI `--dry-run` pipelines** (`npx.cmd supabase db dump --dry-run --role-only`, `--dry-run`, `--dry-run --data-only --use-copy`) paired with portable PostgreSQL `17.12` tools (`--quote-all-identifiers`, `--no-role-passwords`, LF line-ending handling on Windows). Keep the Windows EFS encryption certificate & private key recoverable (`cipher.exe /X`).

`[HOSTED]` / `[LOCAL]`

```powershell
# 1. Create backup folder outside Git, restrict NTFS permissions to current account ONLY,
#    and VERIFY Windows EFS encryption BEFORE dumping any data.
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $env:LOCALAPPDATA "QuotaPay\Phase45-Cutover-$Stamp\backup"
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

# Private account-only NTFS ACL (remove inherited Users / Authenticated Users access)
$OwnerPrincipal = "$($env:USERDOMAIN)\$($env:USERNAME)"
icacls.exe $BackupDir /inheritance:r /grant:r "${OwnerPrincipal}:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE) { throw "ABORT: Failed to restrict NTFS ACL on $BackupDir" }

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
Write-Host "Verified EFS encryption & private NTFS ACL on $BackupDir"

# Check optional private schemas before passing --schema flags
$ExtraSchemas = @()
$HasResetBackup = (psql.exe -X -Atc "SELECT to_regnamespace('quota_reset_backup') IS NOT NULL" -d "service=quota_source") -eq "t"
if ($HasResetBackup) { $ExtraSchemas += "--schema=quota_reset_backup" }
$HasPhase45 = (psql.exe -X -Atc "SELECT to_regnamespace('quota_phase45') IS NOT NULL" -d "service=quota_source") -eq "t"
if ($HasPhase45) { $ExtraSchemas += "--schema=quota_phase45" }

# 2. Export all 6 recovery artifacts (using protected pg_service.conf entry; NO inline passwords)
#    (a) roles.sql — excludes role password hashes via PostgreSQL --no-role-passwords
#        (Equivalent to `npx.cmd supabase db dump --role-only` pipeline, which also sets --no-role-passwords)
pg_dumpall.exe --dbname="service=quota_source" --roles-only --no-role-passwords --quote-all-identifiers --no-comments --file="$BackupDir\roles.sql"
if ($LASTEXITCODE) { throw "roles.sql failed" }

#    (b) schema.sql (application DDL, functions, policies, grants — incl. quota_reset_backup, excl. platform internals)
#        (Equivalent to `npx.cmd supabase db dump --dry-run` pipeline with platform --exclude-schema list)
pg_dump.exe --dbname="service=quota_source" --schema-only --quote-all-identifiers --schema=public @ExtraSchemas --file="$BackupDir\schema.sql"
if ($LASTEXITCODE) { throw "schema.sql failed" }

#    (c) data.sql (COPY data export — matches proven Supabase CLI `--data-only --use-copy` format;
#        excludes non-restorable platform migration/vector tables)
pg_dump.exe --dbname="service=quota_source" --data-only --quote-all-identifiers `
  --exclude-schema="information_schema|pg_*|graphql|graphql_public|pgsodium|pgsodium_masks|pgtle|repack|tiger|tiger_data|timescaledb_*|_timescaledb_*|topology|vault|etl|extensions|pgbouncer|realtime|supabase_migrations|_analytics|_realtime|_supavisor" `
  --exclude-table="auth.schema_migrations" `
  --exclude-table="storage.migrations" `
  --exclude-table="supabase_functions.migrations" `
  --exclude-table="storage.buckets_vectors" `
  --exclude-table="storage.vector_indexes" `
  --schema="*" `
  --file="$BackupDir\data.sql"
if ($LASTEXITCODE) { throw "data.sql failed" }

#    (d) application.dump (native public + private recovery schemas and data, custom format)
pg_dump.exe --dbname="service=quota_source" --format=custom --quote-all-identifiers --schema=public @ExtraSchemas --file="$BackupDir\application.dump"
if ($LASTEXITCODE) { throw "application.dump failed" }

#    (e) financial.dump (both financial tables + their private recovery copies, custom format)
$FinTables = @("--table=public.bills", "--table=public.bill_splits")
if ($HasResetBackup) {
  $FinTables += @("--table=quota_reset_backup.bills", "--table=quota_reset_backup.bill_splits")
}
pg_dump.exe --dbname="service=quota_source" --format=custom --quote-all-identifiers @FinTables --file="$BackupDir\financial.dump"
if ($LASTEXITCODE) { throw "financial.dump failed" }

#    (f) managed-schema.dump (Auth & Storage schema definitions ONLY, custom format)
pg_dump.exe --dbname="service=quota_source" --format=custom --schema-only --quote-all-identifiers --schema=auth --schema=storage --file="$BackupDir\managed-schema.dump"
if ($LASTEXITCODE) { throw "managed-schema.dump failed" }

# 3. Generate machine-readable SHA256SUMS, SHA256SUMS.txt (<hash> *<file>) and SHA256SUMS.json
$Files = @("roles.sql","schema.sql","data.sql","application.dump","financial.dump","managed-schema.dump")
$SumLines = @()
$SumObjects = @()
foreach ($F in $Files) {
  $Full = Join-Path $BackupDir $F
  $H = (Get-FileHash -Path $Full -Algorithm SHA256).Hash.ToLowerInvariant()
  $Size = (Get-Item $Full).Length
  $SumLines += "$H *$F"
  $SumObjects += [pscustomobject]@{ file = $F; sha256 = $H; bytes = $Size }
}
$SumLines | Set-Content -Path (Join-Path $BackupDir "SHA256SUMS") -Encoding ASCII
$SumLines | Set-Content -Path (Join-Path $BackupDir "SHA256SUMS.txt") -Encoding ASCII
$SumObjects | ConvertTo-Json -Depth 3 | Set-Content -Path (Join-Path $BackupDir "SHA256SUMS.json") -Encoding UTF8
```

## 8. Verify Encryption, ACLs, Password Exclusion, Checksums, Archive Streams & Restoration Checks

`[LOCAL]` Run reproducible verification against `SHA256SUMS.txt`, verify NTFS ACLs & EFS encryption on every file, confirm zero role password hashes leaked into `roles.sql`, verify private recovery table coverage inside custom archives, and decode all 3 custom dumps:

```powershell
# 1. Confirm EFS encryption attribute on all 6 artifacts + checksum files
Get-ChildItem -Path $BackupDir -File | ForEach-Object {
  if (-not ($_.Attributes -band [System.IO.FileAttributes]::Encrypted)) {
    throw "UNENCRYPTED ARTIFACT DETECTED: $($_.Name)"
  }
}

# 2. Confirm NTFS ACL grants no broad principal access
$AclText = (icacls.exe $BackupDir) -join "`n"
if ($AclText -match 'BUILTIN\\Users|Everyone|NT AUTHORITY\\Authenticated Users') {
  throw "ABORT: Overly permissive NTFS ACL on $BackupDir`n$AclText"
}

# 3. Confirm roles.sql contains zero password hashes
if (Select-String -Path (Join-Path $BackupDir "roles.sql") -Pattern "PASSWORD\s*'" -Quiet) {
  throw "ABORT: Password literal detected in roles.sql (verify --no-role-passwords)"
}

# 4. Reproducible SHA-256 verification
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

# 5. Full catalog, private recovery table coverage & stream-decode checks for custom dumps
foreach ($Dump in @("application.dump","financial.dump","managed-schema.dump")) {
  $Path = Join-Path $BackupDir $Dump
  $Catalog = pg_restore.exe --list $Path
  if ($LASTEXITCODE) { throw "Catalog failed for $Dump" }
  if ($Dump -in @("application.dump","financial.dump")) {
    if (-not ($Catalog -match 'TABLE DATA quota_reset_backup bills')) {
      throw "Missing quota_reset_backup.bills in $Dump"
    }
    if (-not ($Catalog -match 'TABLE DATA quota_reset_backup bill_splits')) {
      throw "Missing quota_reset_backup.bill_splits in $Dump"
    }
  }
  pg_restore.exe --file=- $Path > $null
  if ($LASTEXITCODE) { throw "Stream decode failed for $Dump" }
  Write-Host "STREAM_OK $Dump"
}
```

**Isolated non-production restoration verification checklist (before cutover):**
1. Restore into a disposable local PostgreSQL / PGlite instance (never target the hosted project).
2. Normalize Windows CRLF if loading CLI-generated SQL pipelines across POSIX tools.
3. Verify table row counts and sorted row content SHA-256 fingerprints match the source.
4. Verify all RLS flags, policies (incl. all 8 financial policies), client grants, and public application functions match the source.
5. Run `supabase/phase45/01_preflight_read_only.sql` against the restored database and confirm exact 187-row classification with `0` `STOP` rows.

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

`[READ-ONLY]` Execute the standalone read-only SQL file [`../supabase/phase45/00_owner_diagnostics_read_only.sql`](../supabase/phase45/00_owner_diagnostics_read_only.sql) privately as database owner before authorizing `02`:

```powershell
psql.exe -X -v ON_ERROR_STOP=1 -d "service=quota_source" `
  -f supabase/phase45/00_owner_diagnostics_read_only.sql `
  > "$BackupDir\00_owner_diagnostics_output.txt" 2>&1
```

The file executes strictly inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; ... COMMIT;` (zero DDL/DML, zero PII or financial amounts) and audits:
1. **All protected group manifests.** Check five rows with `manifest_valid`, `organizer_matches`, `sync_id_matches`, `groups_is_array` and `all_groups_structurally_valid` true. The owner observed counts 0, 2, 1, 1 and 1 (order can vary). Exactly four match Auth. The remaining UUID owner stays isolated. Review its physical ID and metadata privately. A group has a unique nonblank string ID within its manifest, nonblank string name, valid ISO date or zoned timestamp in `createdAt` and optional string emoji. No membership list is required. PostgreSQL 16+ is needed for `pg_input_is_valid`. Check the generated sync ID again after alignment.
2. **Inbound & outbound foreign keys + delete/update rules (`pg_constraint` `contype = 'f'`):** covers `public.{bills, bill_splits, bill_items, user_payout_details, quota_accounts, user_account_state, user_push_tokens, welcome_email_log}`, `storage.{objects, buckets}`, `auth.users` (inbound), `quota_reset_backup.*`, and `quota_phase45.*`.
3. **Non-internal triggers (`pg_trigger` where `NOT t.tgisinternal`):** inspects `public`, `storage.{objects, buckets}`, `auth.users`, `quota_reset_backup`, and `quota_phase45` with `enabled_state`, `function_signature`, and `pg_get_triggerdef`.
4. **Row-Level Security posture (`relrowsecurity`, `relforcerowsecurity`):** across all target tables.
5. **Active RLS policies (`pg_policies`):** across `public`, `storage.{objects, buckets}`, `quota_reset_backup`, and `quota_phase45`.
6. **Table, routine & private-schema privileges:** checks `PUBLIC`, `anon`, `authenticated`, and `service_role` grants plus `has_function_privilege` on `public.get_organizer_payout_details` and `public.check_retired_bills` and `has_schema_privilege` on `quota_reset_backup` / `quota_phase45`.

The owner already checked the hosted baseline read-only. Reconfirm under freeze. Both financial tables have RLS, four policies each and zero user triggers. Deleting a bill cascades to its splits. There is no `bill_items`. The legacy bills read policy allows email matching and split policies rely on organizer ID alone. Step 04 replaces the complete set and verifies parent ownership for splits. Payout details have no outgoing FK or user trigger, so account deletion must explicitly remove them. Welcome mail rows cascade from Auth. Storage objects have RLS, three policies, two user triggers and a bucket FK. Do not disable these triggers. Both recovery tables have RLS. Reconfirm that `anon`, `authenticated` and `service_role` lack recovery schema usage and table privileges. Stop on drift.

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
| `delete-account` | `verify_jwt = true`; authenticated user JWT **only** | Deletes `receipt-images/<uid>/`, `bill_splits`, `bills`, `user_payout_details`, `user_account_state`, `user_push_tokens`, `quota_accounts`; requires exact zero residual counts including splits and verified empty Storage before Auth deletion. Retry incomplete verification. Confirm separate backup retention controls. |

## 17. Release Artifacts & Android Version Audit — Clear Distinction

| Artifact | Purpose | Build / Deploy Mechanism | Current Status |
|---|---|---|---|
| **Local QA APK** | Debug verification with local Metro | Fresh short worktree and per-project CMake staging on Windows | [4.7B APK](PHASE_4_7B_FINAL_REVIEW.md) predates overlay and `WRITE_SETTINGS` removal. Use fresh generated output from `1.3.0` |
| **Google Play Closed-Testing AAB** | Closed testing | Production EAS profile with the existing upload key | Pending owner approval and signing checks (EAS remote `versionCode = 14` already set; next `≥ 15`) |
| **Production AAB** | Google Play production track | Promote tested closed-testing AAB in Play Console (or build from tagged release commit) | Not built/published |
| **Expo OTA Update** | JS/asset update to installed APKs matching `runtimeVersion: "1.3.0"` | `eas update` (`.github/workflows/ota-update.yml` `439953230` — currently `disabled_manually`) | **Paused / NO-GO** until cutover & real-device checks pass |
| **Web Container Image** | Production web app + Express server (`https://quotapay.me`) | `ghcr.io/efekankati/quota-pay` (`.github/workflows/deploy.yml` `409495122` — currently `disabled_manually`) | **Paused / NO-GO**; local export verified |

### Android Release Version Audit (`1.3.0` Aligned; EAS Remote Authoritative)
- **Authoritative release `applicationId`:** `me.quotapay.app` (`app.json` `expo.android.package`).
- Clean CNG generates `me.quotapay.app.MainActivity`. The older Android Developer Console registration `eu.quotapay.app` is separate. Keep the current package.
- **Application `versionName` & `runtimeVersion`:** **`1.3.0`** (aligned across `app.json`, root `package.json`/`package-lock.json`, and app metadata; stale `EXPO_PUBLIC_APP_VERSION` overrides removed from `eas.json` and `.env.example`).
- **Stale local `app.json` `versionCode`:** **`12` removed** to avoid competing version sources under remote EAS versioning (fresh local prebuild defaults to `1` and must never be used as a Play code).
- **Play & EAS remote counter (owner-confirmed):** Google Play `me.quotapay.app` latest upload is **`versionCode 14`, `versionName 1.2.0`** ([official testing URL](https://play.google.com/apps/testing/me.quotapay.app)). The owner **already executed `eas build:version:set --platform android --profile production` and verified EAS remote `versionCode = 14`**. Do **not** modify or re-set the remote counter. With `autoIncrement: true`, the next Play build is expected **`15` or higher**.
- Confirm `SYSTEM_ALERT_WINDOW` and `WRITE_SETTINGS` are absent from the merged release manifest (`WRITE_SETTINGS` is also blocked in debug; QR sharing uses window-only brightness). Debug keeps `SYSTEM_ALERT_WINDOW` for the React Native developer overlay. Verify `CAMERA`, absence of `RECORD_AUDIO`, window-only QR brightness, notifications and launcher badges on devices.
- Runtime **`1.3.0`** isolates new native builds from existing `1.2.0` installations so incompatible updates cannot reach `1.2.0` binaries. Native App Links and permission changes require a new Android binary.
- Preserve the existing remote upload key. EAS injects credentials into the release signing configuration after prebuild. Local signing needs a private `android/key.properties` with storeFile (absolute or relative to android/app), storePassword, keyAlias and keyPassword. Never commit or replace a key. Verify the signed AAB against the registered upload certificate, then Play-distributed APKs against Play signing certificates and the four association pins.

### Future Release Procedures (Execute ONLY After Owner Cutover Approval)
1. **Local QA APK.** Use a new, empty short-path worktree. Run `npm.cmd ci`, `npx.cmd expo prebuild --platform android --no-install`, then from `android` run `.\gradlew.bat :app:processReleaseMainManifest :app:processDebugMainManifest :app:assembleDebug`. From the worktree root run `node scripts/validateAndroidAppLinks.mjs --export`. Never reuse stale ignored Gradle output or clean a directory holding credentials.
2. **Closed testing.** EAS remote `versionCode` is **already initialized and verified at `14`**. Recheck Play Console tracks only to confirm nothing higher than `14` was uploaded in the meantime; do **not** re-set or manually increment the EAS counter. Run `eas build --platform android --profile production` only when authorized (`autoIncrement: true` produces `≥ 15`). Verify the production AAB code (`≥ 15`) and `versionName` (`1.3.0`) before upload. Ignore local release checker arithmetic for Play numbering.
3. **Production AAB:** Promote the verified closed-testing AAB inside Google Play Console after all 41 rows of `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` pass.
4. **OTA.** Follow Section 22 only after native rollout and device verification.

## 18. Web & Android Compatibility Deployment (Before Activating Cache Cleanup)

1. Deploy the reviewed consolidated Web bundle behind maintenance mode.
2. Verify `https://quotapay.me` serves the new bundle, edge proxy injects `public/_headers` CSP (`https://*.supabase.co`, `https://api.quotapay.me`), and `/.well-known/assetlinks.json` returns `200 application/json`.
   *(Note: Express `server/dist/index.js` alone does not emit `public/_headers` CSP; verify on the reverse proxy/CDN edge!)*
3. Roll out the coordinated Android artifact to Google Play **closed testing** only — hold production promotion until real-device checks pass.

## 19. Explicit Server-Controlled Cache Migration Activation (`07`)

Client cache pruning stays **strictly inactive** (`capability: 'phase45_inactive', active: false`) after `04` and `05`. Only **after** Sections 14–18 pass:
1. Open a private copy of `supabase/phase45/07_activate_client_cache_cleanup.sql`, set `approved := true`, and execute as database owner.
2. Confirm returned row: `client_cleanup_enabled = true`, `generation = 'phase45_reset_v1'`, non-null `activated_at`.
3. Phase 4.6 clients detect `capability: 'phase45_v1'` on next online launch/sync, check candidate IDs in batches of 200 (strictly caller-scoped via `retired_principals`), prune only confirmed retired IDs + their drafts (`billId !== null`) + their bill-scoped guest keys, verify read-back, and persist `completed`.

4. Treat completion as a generation scan checkpoint. On active sync, verify held IDs remain recoverable after stopping before the first retry and midway through a batch. Verify one attempt per eligible revision per sync, with a fresh active check on QP045. Leave missing, draft-only, unresolved guest and failed entries intact. A failed storage handoff must retain the original pending revision.
5. Check account switching, concurrent tabs and offline creates on separate devices. Stop expansion on lost drafts, premature removal or repeat writes. Preserve the affected local state privately. Never clear storage globally to resolve a backlog.

## 20. Real-Device Verification

Execute the full checklist in `docs/PHASE_4_7_DEVICE_TEST_MATRIX.md` with synthetic test data across Android organizer, signed-out Web guest, second browser guest, and unrelated authenticated account.

## 21. Controlled Reopening of Application Traffic

1. Lift Web maintenance gate (`503` → live).
2. Restore the saved `quota_daily_payment_reminders` `pg_cron` schedule.
3. Monitor Supabase logs for 30 minutes before expanding closed-testing notice.

## 22. OTA Publication Prerequisites

Only **after** Sections 20 & 21 succeed:
1. Inventory all installed binaries reachable on each channel. Matching runtime strings alone do not prove compatibility. Check older binaries sharing `1.2.0`, native APIs, permissions and link behavior. If incompatible, isolate the runtime in a separate approved native release first.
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
- **Pending** physical devices, frozen-source reconfirmation, hosted migration, deployment and production checks. Owner read-only findings are recorded in Section 10.

## 25. Monitoring After Deployment

Monitor for the first 48 hours:
- `QP045` error counts (expected brief spike as stale devices reconnect, tapering to zero).
- `check_retired_bills` latency, `401`/`403` rates, and `22023` (>200 ID) errors.
- `bill_splits` projection failures, CAS conflicts (`409`), and RLS denials (`42501`).
- `guest-bill-sync`, `get-payout-details`, and `delete-account` 4xx/5xx rates.
- `send-payment-reminders` run logs (confirm pending reports do **not** trigger reminders).
- Auth user count, Storage object count, and `quota_groups` manifest count.
