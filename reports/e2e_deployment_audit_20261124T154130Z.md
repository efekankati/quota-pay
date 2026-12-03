# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-de6ff39ca2`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795534890`
- **Total Duration:** `567.24s`
- **Telemetry Overhead:** `39.070ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T154130Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T154130Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `128.5ms` | `0` | host infrastructure ready — 4 AVDs & proxies on ports 8091..8094 |
| 2. Emulator Boot & ADB Ready | **PASSED** | `56917.3ms` | `0` | all 4 emulators booted — booted in 56.92s |
| 3. APK Deploy & Debug Host | **PASSED** | `13164.8ms` | `0` | APK installed on 4 device(s) — prepared in 13.16s |
| 4. Organizer Manual Bill | **PASSED** | `283204.9ms` | `0` | bill created & published to Supabase — bill_id=bill_1795535038362, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `31754.3ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `86107.6ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `38665.1ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `57281.9ms` | `0` | UI & Supabase verified (+/-0.00 EUR); fleet shut down — remaining_emulators=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `76` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | visible window | **RUNNING** | `18` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | visible window | **RUNNING** | `19` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | visible window | **RUNNING** | `22` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795535038362_7z71gakl', 'part_1795535038362_f3r8nm8f', 'part_1795535038362_fdle79l']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795535038362_7z71gakl': 1, 'part_1795535038362_fdle79l': 1}
- **Randomized Allocations (`seed=1795534890`):** item 4 single=`Elena`, multi-qty=`{"3": ["Elena", "Elena"], "5": ["Sara", "Sara", "Elena"], "6": ["Marco", "Elena"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795535038362` (`quota://bill/bill_1795535038362?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=de2aac62-2f48-479b-9b36-2ae2c45d06ce`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€37.83` | `€37.83` |
| 2 | Sara | `Settled • SEPA IBAN` | `€20.83` | `€20.83` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€89.34` | `€89.34` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T154130Z.jsonl`

- `15:41:30.098Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible
- `15:41:30.227Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (128.5ms) — 4 AVDs & proxies on ports 8091..8094
- `15:42:27.144Z` **`PASSED`** `emulator_boot`: all 4 emulators booted (56917.3ms) — booted in 56.92s
- `15:42:40.309Z` **`PASSED`** `apk_deploy`: APK installed on 4 device(s) (13164.8ms) — prepared in 13.16s
- `15:47:23.512Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795535038362 total=€164.00
- `15:47:23.512Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (283204.9ms) — bill_id=bill_1795535038362, total=EUR 164.00
- `15:47:55.267Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (31754.3ms) — all 7 items + coperto synced cleanly
- `15:48:05.368Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795535038362_7z71gakl', 'part_1795535038362_f3r8nm8f', 'part_1795535038362_fdle79l']
- `15:48:17.813Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795535038362_7z71gakl': 1, 'part_1795535038362_fdle79l': 1}
- `15:49:21.374Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (86107.6ms) — pre-payment total=16400c
- `15:50:00.039Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (38665.1ms) — Organizer & all guests marked paid
- `15:50:57.321Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); fleet shut down (57281.9ms) — remaining_emulators=0
- `15:50:57.321Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (567226.5ms) — total=EUR 164.00, diff=0c
