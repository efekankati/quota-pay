# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-1398353ca9`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795540771`
- **Total Duration:** `495.82s`
- **Telemetry Overhead:** `37.372ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T171931Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T171931Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7234.2ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=22039MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `18264.5ms` | `0` | all 4 emulators ready — booted in 18.26s |
| 3. APK Deploy & Debug Host | **PASSED** | `877.0ms` | `0` | APK ready on 4 device(s) — prepared in 0.88s |
| 4. Organizer Manual Bill | **PASSED** | `248792.3ms` | `0` | bill created & published to Supabase — bill_id=bill_1795540839698, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `32643.8ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `86984.6ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `41034.5ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `59988.1ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=8016.3MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `75` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | visible window | **RUNNING** | `18` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | visible window | **RUNNING** | `21` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | visible window | **RUNNING** | `17` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=22039 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=8016.3 MB`, `Private=9099.3 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2853.7 MB / 3245.1 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2` (`emulator-5556`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1786.2 MB / 2020.8 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3` (`emulator-5558`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1688.1 MB / 1910.0 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4` (`emulator-5560`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1688.3 MB / 1923.4 MB` | `clean_ready` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795540839698_k1cmi47e', 'part_1795540839698_pjcx6j5j', 'part_1795540839698_y1p3s2tp']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795540839698_pjcx6j5j': 1, 'part_1795540839698_y1p3s2tp': 1}
- **Randomized Allocations (`seed=1795540771`):** item 4 single=`Elena`, multi-qty=`{"3": ["Marco", "Marco"], "5": ["Sara", "Sara", "Sara"], "6": ["Sara", "Sara"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795540839698` (`quota://bill/bill_1795540839698?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=163dc427-8dd9-49cf-8ae2-d3ae63ede29d`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€44.83` | `€44.83` |
| 2 | Sara | `Settled • SEPA IBAN` | `€73.33` | `€73.33` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€29.84` | `€29.84` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T171931Z.jsonl`

- `17:19:31.374Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `17:19:38.609Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7234.2ms) — 4 AVDs on ports 8091..8094 | free_ram=22039MB
- `17:19:56.873Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (18264.5ms) — booted in 18.26s
- `17:19:57.751Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (877.0ms) — prepared in 0.88s
- `17:24:06.543Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795540839698 total=€164.00
- `17:24:06.543Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (248792.3ms) — bill_id=bill_1795540839698, total=EUR 164.00
- `17:24:39.187Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (32643.8ms) — all 7 items + coperto synced cleanly
- `17:24:49.010Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795540839698_k1cmi47e', 'part_1795540839698_pjcx6j5j', 'part_1795540839698_y1p3s2tp']
- `17:25:01.303Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795540839698_pjcx6j5j': 1, 'part_1795540839698_y1p3s2tp': 1}
- `17:26:06.172Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (86984.6ms) — pre-payment total=16400c
- `17:26:47.206Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (41034.5ms) — Organizer & all guests marked paid
- `17:27:47.195Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (59988.1ms) — remaining_emulators=0 (shut down) | host_ws=8016.3MB oom=0 lmk=0
- `17:27:47.195Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (495821.2ms) — total=EUR 164.00, diff=0c
