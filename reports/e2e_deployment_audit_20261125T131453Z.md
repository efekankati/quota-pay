# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-d9a0816158`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795612493`
- **Total Duration:** `476.86s`
- **Telemetry Overhead:** `35.565ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261125T131453Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T131453Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `13592.6ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=20231MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `22782.9ms` | `0` | all 4 emulators ready — booted in 22.78s |
| 3. APK Deploy & Debug Host | **PASSED** | `774.4ms` | `0` | APK ready on 4 device(s) — prepared in 0.77s |
| 4. Organizer Manual Bill | **PASSED** | `231778.6ms` | `0` | bill created & published to Supabase — bill_id=bill_1795612571650, total=EUR 164.00 |
| 5. Guests Join & Live Sync | **PASSED** | `34297.0ms` | `0` | 3/3 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `81537.5ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=16400c |
| 7. Payments & Settlement | **PASSED** | `38647.1ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `53431.0ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=10467.7MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `77` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `17` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `19` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `20` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=20231 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=10467.7 MB`, `Private=11865.2 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2736.9 MB / 3145.9 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1536 MB / 1462.8 MB` | `2569.6 MB / 2904.2 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1536 MB / 1462.8 MB` | `2574.3 MB / 2917.4 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1536 MB / 1462.8 MB` | `2586.9 MB / 2897.7 MB` | `clean_ready` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795612571651_2tu1v6ch', 'part_1795612571651_7eoybu2r', 'part_1795612571651_vjn8q33b']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795612571651_vjn8q33b': 1, 'part_1795612571651_7eoybu2r': 1}
- **Randomized Allocations (`seed=1795612493`):** item 4 single=`Sara`, multi-qty=`{"3": ["Elena", "Sara"], "5": ["Marco", "Elena", "Sara"], "6": ["Elena", "Elena"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795612571650` (`quota://bill/bill_1795612571650?mode=guest`)
- **Phone 1 Live UI:** `collected=€164.00`, `badge=100% SETTLED`, `sum_cents=16400`, `diff_cents=0`
- **Supabase DB State:** `bills.id=84a77eec-1926-438a-a9ad-496b285d1af1`, `bills.status=completed`, `cloud_paid_sum_cents=16400`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€28.33` | `€28.33` |
| 2 | Sara | `Settled • SEPA IBAN` | `€47.84` | `€47.84` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€71.83` | `€71.83` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T131453Z.jsonl`

- `13:14:53.741Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `13:15:07.334Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (13592.6ms) — 4 AVDs on ports 8091..8094 | free_ram=20231MB
- `13:15:30.117Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (22782.9ms) — booted in 22.78s
- `13:15:30.892Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (774.4ms) — prepared in 0.77s
- `13:19:22.672Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795612571650 total=€164.00
- `13:19:22.672Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (231778.6ms) — bill_id=bill_1795612571650, total=EUR 164.00
- `13:19:56.969Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (34297.0ms) — all 7 items + coperto synced cleanly
- `13:20:06.939Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795612571651_2tu1v6ch', 'part_1795612571651_7eoybu2r', 'part_1795612571651_vjn8q33b']
- `13:20:18.298Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795612571651_vjn8q33b': 1, 'part_1795612571651_7eoybu2r': 1}
- `13:21:18.507Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (81537.5ms) — pre-payment total=16400c
- `13:21:57.155Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (38647.1ms) — Organizer & all guests marked paid
- `13:22:50.587Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (53431.0ms) — remaining_emulators=0 (shut down) | host_ws=10467.7MB oom=0 lmk=0
- `13:22:50.587Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (476843.1ms) — total=EUR 164.00, diff=0c
