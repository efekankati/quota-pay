# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-d8f742ae72`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795567055`
- **Total Duration:** `461.83s`
- **Telemetry Overhead:** `36.803ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261125T003735Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T003735Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7228.3ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=20755MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `20543.3ms` | `0` | all 4 emulators ready — booted in 20.54s |
| 3. APK Deploy & Debug Host | **PASSED** | `725.1ms` | `0` | APK ready on 4 device(s) — prepared in 0.73s |
| 4. Organizer Manual Bill | **PASSED** | `229476.0ms` | `0` | bill created & published to Supabase — bill_id=bill_1795567124115, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `33424.0ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `79728.7ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `36811.6ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `53885.6ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=10291.8MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `77` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `19` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `19` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=20755 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=10291.8 MB`, `Private=11686.6 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2485.2 MB / 2837.9 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1536 MB / 1462.8 MB` | `2558.0 MB / 2896.5 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1536 MB / 1462.8 MB` | `2572.2 MB / 2915.7 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1536 MB / 1462.8 MB` | `2676.4 MB / 3036.5 MB` | `clean_ready` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795567124115_1l0cux2b', 'part_1795567124115_79u5zew', 'part_1795567124115_ocyfj21i']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795567124115_1l0cux2b': 1, 'part_1795567124115_79u5zew': 1}
- **Randomized Allocations (`seed=1795567055`):** item 4 single=`Marco`, multi-qty=`{"3": ["Marco", "Sara"], "5": ["Elena", "Elena", "Sara"], "6": ["Elena", "Marco"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795567124115` (`quota://bill/bill_1795567124115?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=a9c671fc-d599-4bcc-8756-cc0fa405d7b0`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€57.33` | `€57.33` |
| 2 | Sara | `Settled • SEPA IBAN` | `€39.83` | `€39.83` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€50.84` | `€50.84` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T003735Z.jsonl`

- `00:37:35.912Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `00:37:43.141Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7228.3ms) — 4 AVDs on ports 8091..8094 | free_ram=20755MB
- `00:38:03.685Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (20543.3ms) — booted in 20.54s
- `00:38:04.410Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (725.1ms) — prepared in 0.73s
- `00:41:53.888Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795567124115 total=€164.00
- `00:41:53.888Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (229476.0ms) — bill_id=bill_1795567124115, total=EUR 164.00
- `00:42:27.312Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (33424.0ms) — all 7 items + coperto synced cleanly
- `00:42:36.921Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795567124115_1l0cux2b', 'part_1795567124115_79u5zew', 'part_1795567124115_ocyfj21i']
- `00:42:48.125Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795567124115_1l0cux2b': 1, 'part_1795567124115_79u5zew': 1}
- `00:43:47.042Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (79728.7ms) — pre-payment total=16400c
- `00:44:23.854Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (36811.6ms) — Organizer & all guests marked paid
- `00:45:17.740Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (53885.6ms) — remaining_emulators=0 (shut down) | host_ws=10291.8MB oom=0 lmk=0
- `00:45:17.740Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (461824.4ms) — total=EUR 164.00, diff=0c
