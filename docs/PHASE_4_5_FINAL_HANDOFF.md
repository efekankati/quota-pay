# Phase 4.5C â€” Final Handoff & Validation Report

**Branch:** `fix/phase45-final-validation-and-recovery` (branched from `main` at `68f48c93f387f23a668616863a940a3a487d3675`)
**Status:** Local SQL review, hardening, RPC capability addition, and PGlite synthetic verification **COMPLETE**. Real Docker/Supabase local integration rehearsal **BLOCKED** (Docker Desktop not installed on this Windows machine). Hosted cutover **NOT AUTHORIZED / NOT EXECUTED**.

---

## 1. Inherited Codex Work (Preserved)

The following uncommitted edits from Codex CLI on `main` were preserved verbatim onto `fix/phase45-final-validation-and-recovery` (`main` left untouched at `68f48c9`):

- `supabase/phase45/01_preflight_read_only.sql`
- `supabase/phase45/02_backup_and_cleanup_test_bills.sql`
- `supabase/phase45/05_post_migration_verification.sql`
- `scripts/testDatabaseCompatibility.ts`
- `docs/PHASE_4_5_DATABASE_ROLLOUT.md`

Verified internal Supabase recovery copies (`quota_reset_backup.bills`, `quota_reset_backup.bill_splits`) and external encrypted Windows backup directory (`%LOCALAPPDATA%\QuotaPay\Phase45-20261226-230904`) were **not modified, opened, or printed**.

---

## 2. Phase 4.5C Code Review Findings & Fixes

| # | File | Finding | Fix Applied |
|---|---|---|---|
| 1 | `01_preflight_read_only.sql`, `02_backup_and_cleanup_test_bills.sql` | **Real crash bug found by new negative test:** `unprotected` CTE called `jsonb_array_elements(m.title::jsonb->'groups')` without checking `jsonb_typeof(...)='array'`, throwing `cannot extract elements from a scalar` instead of classifying malformed manifests as `STOP`. | Guarded with `case when jsonb_typeof(m.title::jsonb->'groups')='array' then ... else '[]'::jsonb end`. |
| 2 | `01_preflight_read_only.sql` | Unmatched manifest owner check reported only a count, giving the operator no non-PII way to classify the record. | Added non-PII structural diagnostic (`physical_id`, `organizer_kind`, `group_count`, `manifest_updated_at`). No emails, names, or group titles returned. |
| 3 | `03_schema_alignment.sql` | Line 40 manifest guard omitted `jsonb_typeof(title::jsonb->'groups')='array'`, unlike `01`, `02`, and `guard_bill()`. | Added explicit array type check. |
| 4 | `03_schema_alignment.sql`, `04_rls_hardening.sql`, `05_post_migration_verification.sql`, `06_rollback.sql` | Phase 4.6 client cache migration needs an authorization-aware, non-enumerating server signal to confirm retired bill IDs without exposing `quota_phase45.retired`. | Added `public.check_retired_bills(p_sync_ids text[])` (`SECURITY DEFINER`, `search_path=''`, auth-required `42501`, max 200 IDs `22023`, strict regex filter, exact match intersection only, returns `{capability:'phase45_v1', generation:'phase45_reset_v1', retired_ids:[...]}`). Paused in `03`, granted only to `authenticated`/`service_role` in `04`, verified in `05`, revoked in `06`. |
| 5 | `05_post_migration_verification.sql` | Owner mismatch query returned raw `id` without distinguishing an unresolved manifest owner from a broken bill owner or identity mismatch. | Added `kind` classification (`unmatched_manifest_owner`, `unmatched_bill_owner`, `identity_mismatch`). Check is **never** suppressed. |
| 6 | `scripts/testDatabaseCompatibility.ts` | Missing coverage for unmatched manifest owners, invalid manifest shapes, repeated script execution, `check_retired_bills` RPC auth/bounds/results, and rollback RPC revocation. | Added full assertions covering 4 valid + 1 missing Auth manifest owner, invalid organizer/userId/groups/duplicate-q_id manifests, repeated `02`/`03` fail-closed behavior, RPC permissions/bounds, and `06` revocation. |

### Reviewed Legacy Contract Findings (Section 9)
- Zero references to obsolete `bill_items` or legacy `guest_name` DB columns remain in `src/`, `server/src/`, or `supabase/functions/`.
- All four active Edge Functions (`guest-bill-sync`, `get-payout-details`, `send-payment-reminders`, `delete-account`) pass `deno check --no-lock`.
- **Follow-up note (not modified here):** `supabase/functions/delete-account/index.ts` deletes from `bills`, `user_account_state`, `user_push_tokens`, and `quota_accounts`, but does **not** explicitly delete from `public.user_payout_details` (which has no FK to `auth.users` in `20261219000001_payout_details_and_rls.sql`). Verify live FK/cascade behavior during preflight `01` and schedule an explicit delete if absent.

---

## 3. Unmatched Manifest Owner â€” Analysis & Safe Resolution Strategy

The hosted preflight inventory reports **5 protected `quota_groups` manifests**, of which **1 has no matching row in `auth.users`**.

- **Why live investigation is not possible in this session:** No read-only hosted DB credential is authorized/executed here. Operators must run the new non-PII diagnostic query in `01_preflight_read_only.sql` during the read-only preflight check.
- **Likely causes:** deleted historical test account, pre-UUID literal placeholder (`user_me`), or obsolete test UUID from an earlier Auth reset.
- **Safety guarantee (verified in PGlite `unmatchedManifestCase`):**
  1. `02` preserves all 5 manifests unchanged.
  2. `03` and `04` keep the unmatched manifest **invisible** to `anon`, `authenticated` (all other users), and **unmodifiable** even by privileged SQL updates (`guard_bill()` raises `Unknown organizer`).
  3. `05` explicitly surfaces the single row with `kind = 'unmatched_manifest_owner'`. It is **never** silently suppressed, never reassigned by email, and never backed by a fake Auth user.
- **Opt-in Operator Quarantine Proposal (NOT executed, requires explicit approval):**
  If the owner determines during preflight that the unmatched manifest belongs to a deleted test account and wishes to clear the `05` flag *after* `04`:
  1. Archive the exact row (matching reviewed physical `id` and `organizer_id`) into a private owner-only table `quota_phase45.quarantined_manifests` (RLS enabled, all privileges revoked from `public, anon, authenticated, service_role`).
  2. Verify byte-for-byte `to_jsonb` equality between source and archive.
  3. Delete only that exact physical `id` from `public.bills` inside the same transaction.
  4. Re-run `05_post_migration_verification.sql` and confirm zero unmatched rows.

---

## 4. Verification Status & Tooling Blockers

| Check | Tool / Environment | Status |
|---|---|---|
| `npx.cmd tsx scripts/testDatabaseCompatibility.ts` | PGlite PostgreSQL (synthetic) | **PASS** (`DB_COMPAT=0`) â€” upgraded, clean, unmatched manifest (4+1), invalid manifests, repeated `02`/`03`, `check_retired_bills` RPC, rollback revocation |
| `npx.cmd --yes deno check --no-lock ...` (4 Edge Functions) | Deno 2.9.10 (static type check) | **PASS** (`DENO=0`) |
| Real local Supabase integration (`supabase start`) | Docker Desktop + Supabase CLI 3.8.0 | **BLOCKED** â€” Docker Desktop is NOT installed on this Windows host (`C:\Program Files\Docker\Docker\Docker Desktop.exe` not found) |

### Windows Setup Instructions for Local Supabase Integration Rehearsal
1. Install Docker Desktop for Windows (WSL 2 backend enabled) and verify `docker version` succeeds.
2. Start Docker Desktop, then from a disposable working copy (do **not** point at hosted production credentials) initialize local Supabase or run `npx.cmd supabase start`.
3. Disable outbound hooks (no SMTP/Resend, no Expo push keys, no webhook URLs).
4. Load the synthetic legacy fixture matching `scripts/testDatabaseCompatibility.ts` (including the 1 unmatched manifest owner) and run `01` â†’ `02` â†’ `03` â†’ `04` â†’ `05` via `psql.exe` against the local container, verifying PostgREST `/rest/v1/rpc/check_retired_bills`, real JWT RLS, Edge Functions via `supabase functions serve --no-verify-jwt`, and Realtime subscriptions.
5. Rehearse `06_rollback.sql` separately on a cloned local DB.

---

## 5. Next Action for Phase 4.6

Branch `fix/phase46-client-cache-migration` starts from this branch (`fix/phase45-final-validation-and-recovery`) and implements the client-side `QP045` + `public.check_retired_bills` cache migration state machine with safe gating so it stays inactive against the unmigrated hosted backend.
