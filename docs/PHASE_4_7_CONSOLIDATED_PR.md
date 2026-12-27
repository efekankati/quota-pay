# Prepare the financial reset, protect offline data and verify Android release safeguards

**Base** `main` at `68f48c9` · **Head** `fix/phase47b-final-release-corrections` · [Commit and file inventory](PHASE_4_7B_FINAL_REVIEW.md#commit-record)

## Why this change

The reviewed legacy dataset mixes financial records, repeated logical bills, compact tombstones and protected group manifests. A reset without coordinated client handling could restore retired data from an offline device or discard legitimate unsent work. The old policies also allow email-based bill reads and omit explicit parent ownership checks on splits.

**Review only.** Keep publishing paused. Approval of this PR does not authorize a hosted reset, client cleanup, release or workflow change.

## Scope

- **4.5** adds owner diagnostics, snapshot and dependency checks, transaction guards and a reviewed inventory for the one-time reset. Preserve five manifests, including one isolated unmatched UUID. Archive the single orphan association privately, retire 143 distinct logical IDs from 182 rows, align split keys and replace the financial policies. The RPC only reports IDs attributed to its caller.
- **4.6** reconciles per-account caches, pending writes, associated drafts, invitations and guest sessions. Preserve offline work, accounts, groups and unrelated keys. Add translated recovery messaging, synthetic regressions and real local Supabase tests. Require authenticated deletion, explicit payout cleanup, storage cleanup and residual checks.
- **4.7A** gates direct `QP045` handling on server activation, defers retries without deleting local state, paginates nested Storage cleanup and verifies failures. Adds manifest artifact validation, backup controls, a rollout runbook and device checks.
- **4.7B** validates the actual group structure, organizer and sync identity separately from Auth membership. Rehearses the legacy authorization conditions, isolates Docker test inputs, blocks microphone recording, shortens native Windows build paths and removes release debug-signing fallback. Fixes the compiled App Links test runner and reconciles the owner’s Play and database findings.

## Evidence for reviewers

- All 24 TypeScript test suites passed, including both Docker Supabase suites. The rehearsal checks drift, concurrent locks, rollback, unchanged group data, access isolation and activation. Integration exercises real JWTs, four Edge Functions, Realtime, guest concurrency, financial invariants and account deletion with 105 Storage objects. A local push double isolates reminders.
- TypeScript, Expo Doctor, translation parity, release check, server build, local HTTP smoke, Deno, guest read-scope SQL, Web and Android exports passed. See the [complete verification record](PHASE_4_7B_FINAL_REVIEW.md#verification).
- A four-ABI debug APK assembled locally. Release and debug manifests and the decoded APK match `me.quotapay.app.MainActivity`, both hosts, seven routes and separate `quota://`. Camera access remains and microphone access is absent. Signing configuration was tested locally with synthetic inputs. No distributable release was produced.
- Dependency versions, lockfile, app version, runtime, EAS profiles and workflows are unchanged. The package script change preserves dynamic import when compiling the link test.

## Review focus and rollout

1. Check the fail-closed inventory and preservation rules in SQL 00–05. The unmatched manifest must stay inaccessible and unchanged. Confirm the email fallback is removed and split operations require parent ownership.
2. Check retirement before and after 07, account switches, offline drafts, guest rejoin and deletion recovery. Verify [device matrix](PHASE_4_7_DEVICE_TEST_MATRIX.md) coverage.
3. Keep OTA and container publishing manually disabled. Require independent CI and owner approval, a complete writer freeze, a new encrypted six-artifact backup with isolated restore verification, fresh diagnostics and an exact snapshot before 02. **06 contains an incident and cannot restore deleted rows.**
4. Follow the [runbook](PHASE_4_7_DEPLOYMENT_RUNBOOK.md) for SQL, coordinated Edge and client rollout, smoke checks and separate 07 approval. Confirm the [Play listing](https://play.google.com/apps/testing/me.quotapay.app) and highest code across tracks. If 14 remains highest and EAS is uninitialized, initialize at 14 and require at least 15 with auto-increment. Verify the existing upload key and release permissions. Native changes require a new binary.
5. Hold promotion until physical checks and monitoring pass. Review compatible runtimes before any OTA. [Deployment decisions](QUOTA_DEPLOYMENT_READINESS.md) remain separate from PR review.
