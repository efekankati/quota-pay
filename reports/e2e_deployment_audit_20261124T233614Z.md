# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-4c5cfe18b2`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795563374`
- **Total Duration:** `488.78s`
- **Telemetry Overhead:** `39.253ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T233614Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T233614Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `6528.5ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=20700MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `20941.1ms` | `0` | all 4 emulators ready — booted in 20.94s |
| 3. APK Deploy & Debug Host | **PASSED** | `823.4ms` | `0` | APK ready on 4 device(s) — prepared in 0.82s |
| 4. Organizer Manual Bill | **PASSED** | `243184.2ms` | `0` | bill created & published to Supabase — bill_id=bill_1795563445086, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `34222.9ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `84197.8ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `39297.8ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `59575.2ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=10557.0MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `77` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `20` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `18` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=20700 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=10557.0 MB`, `Private=12075.6 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2747.9 MB / 3183.4 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1536 MB / 1462.8 MB` | `2562.6 MB / 2924.1 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1536 MB / 1462.8 MB` | `2660.6 MB / 3040.5 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1536 MB / 1462.8 MB` | `2585.9 MB / 2927.6 MB` | `clean_ready` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795563445086_110353z8', 'part_1795563445087_ad2tdksl', 'part_1795563445087_cz4kpz3g']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795563445087_ad2tdksl': 1, 'part_1795563445086_110353z8': 1}
- **Randomized Allocations (`seed=1795563374`):** item 4 single=`Elena`, multi-qty=`{"3": ["Marco", "Elena"], "5": ["Sara", "Marco", "Sara"], "6": ["Marco", "Marco"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795563445086` (`quota://bill/bill_1795563445086?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=4907cdaa-1ba0-4f62-b44f-47f66ddcb8dd`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€71.84` | `€71.84` |
| 2 | Sara | `Settled • SEPA IBAN` | `€20.83` | `€20.83` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€55.33` | `€55.33` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T233614Z.jsonl`

- `23:36:14.345Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `23:36:20.874Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (6528.5ms) — 4 AVDs on ports 8091..8094 | free_ram=20700MB
- `23:36:41.815Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (20941.1ms) — booted in 20.94s
- `23:36:42.639Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (823.4ms) — prepared in 0.82s
- `23:40:45.827Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795563445086 total=€164.00
- `23:40:45.827Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (243184.2ms) — bill_id=bill_1795563445086, total=EUR 164.00
- `23:41:20.051Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (34222.9ms) — all 7 items + coperto synced cleanly
- `23:41:30.386Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795563445086_110353z8', 'part_1795563445087_ad2tdksl', 'part_1795563445087_cz4kpz3g']
- `23:41:42.239Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795563445087_ad2tdksl': 1, 'part_1795563445086_110353z8': 1}
- `23:42:44.250Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (84197.8ms) — pre-payment total=16400c
- `23:43:23.549Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (39297.8ms) — Organizer & all guests marked paid
- `23:44:23.126Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (59575.2ms) — remaining_emulators=0 (shut down) | host_ws=10557.0MB oom=0 lmk=0
- `23:44:23.126Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (488772.8ms) — total=EUR 164.00, diff=0c
