# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-3d32e89cae`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795562775`
- **Total Duration:** `507.61s`
- **Telemetry Overhead:** `15.785ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T232615Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T232615Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7192.1ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=20747MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `21018.2ms` | `0` | all 4 emulators ready — booted in 21.02s |
| 3. APK Deploy & Debug Host | **PASSED** | `812.5ms` | `0` | APK ready on 4 device(s) — prepared in 0.81s |
| 4. Organizer Manual Bill | **PASSED** | `253438.9ms` | `0` | bill created & published to Supabase — bill_id=bill_1795562849007, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `37485.9ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `88310.2ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `40566.5ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `58772.5ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=10372.9MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `77` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `19` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `19` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=20747 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=10372.9 MB`, `Private=11727.7 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2481.6 MB / 2803.4 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1536 MB / 1462.8 MB` | `2558.5 MB / 2887.9 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1536 MB / 1462.8 MB` | `2660.1 MB / 3001.6 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1536 MB / 1462.8 MB` | `2672.7 MB / 3034.8 MB` | `clean_ready` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795562849007_mkpwy3ip', 'part_1795562849007_vitxakgg', 'part_1795562849008_h0cduwm3']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795562849007_vitxakgg': 1, 'part_1795562849008_h0cduwm3': 1}
- **Randomized Allocations (`seed=1795562775`):** item 4 single=`Marco`, multi-qty=`{"3": ["Elena", "Elena"], "5": ["Sara", "Elena", "Marco"], "6": ["Marco", "Sara"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795562849007` (`quota://bill/bill_1795562849007?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=eef04607-bb32-46c4-8e9a-e5cd8f915467`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€66.33` | `€66.33` |
| 2 | Sara | `Settled • SEPA IBAN` | `€30.34` | `€30.34` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€51.33` | `€51.33` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T232615Z.jsonl`

- `23:26:15.164Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `23:26:22.356Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7192.1ms) — 4 AVDs on ports 8091..8094 | free_ram=20747MB
- `23:26:43.375Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (21018.2ms) — booted in 21.02s
- `23:26:44.187Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (812.5ms) — prepared in 0.81s
- `23:30:57.631Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795562849007 total=€164.00
- `23:30:57.632Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (253438.9ms) — bill_id=bill_1795562849007, total=EUR 164.00
- `23:31:35.118Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (37485.9ms) — all 7 items + coperto synced cleanly
- `23:31:46.349Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795562849007_mkpwy3ip', 'part_1795562849007_vitxakgg', 'part_1795562849008_h0cduwm3']
- `23:31:59.002Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795562849007_vitxakgg': 1, 'part_1795562849008_h0cduwm3': 1}
- `23:33:03.430Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (88310.2ms) — pre-payment total=16400c
- `23:33:43.997Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (40566.5ms) — Organizer & all guests marked paid
- `23:34:42.771Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (58772.5ms) — remaining_emulators=0 (shut down) | host_ws=10372.9MB oom=0 lmk=0
- `23:34:42.771Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (507597.8ms) — total=EUR 164.00, diff=0c
