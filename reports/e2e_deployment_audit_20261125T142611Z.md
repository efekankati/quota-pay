# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-28e39607fe`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795616771`
- **Total Duration:** `912.79s`
- **Telemetry Overhead:** `32.411ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261125T142611Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T142611Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `9411.9ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=20248MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `187087.7ms` | `0` | all 10 emulators ready — booted in 187.09s |
| 3. APK Deploy & Debug Host | **PASSED** | `2018.9ms` | `0` | APK ready on 10 device(s) — prepared in 2.02s |
| 4. Organizer Manual Bill | **PASSED** | `277300.5ms` | `0` | bill created & published to Supabase — bill_id=bill_1795617047214, total=EUR 179.00 |
| 5. Guests Join & Live Sync | **PASSED** | `93361.2ms` | `0` | 9/9 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `135013.0ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=17900c |
| 7. Payments & Settlement | **PASSED** | `82490.6ms` | `0` | all 10 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `126088.0ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=15844.4MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `89` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `18` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `19` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `18` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `17` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=10752 MB`, `free_host_ram=20248 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=15844.4 MB`, `Private=18289.0 MB` across `10` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2752.6 MB / 3174.2 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2` (`emulator-5556`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1465.7 MB / 1720.2 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3` (`emulator-5558`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1466.1 MB / 1692.4 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4` (`emulator-5560`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1373.9 MB / 1607.1 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_5` (`emulator-5562`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1466.6 MB / 1678.8 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_6` (`emulator-5564`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1462.3 MB / 1692.9 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_7` (`emulator-5566`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1464.8 MB / 1672.3 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_8` (`emulator-5568`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1461.2 MB / 1696.2 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_9` (`emulator-5570`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1465.0 MB / 1680.1 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_10` (`emulator-5572`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1466.2 MB / 1674.8 MB` | `cold` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795617047214_08gay4oi', 'part_1795617047214_5i9f59o', 'part_1795617047214_qgf2f4i']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795617047214_qgf2f4i': 1, 'part_1795617047214_gv2elyan': 1}
- **Randomized Allocations (`seed=1795616771`):** item 4 single=`Luca`, multi-qty=`{"3": ["Davide", "Matteo"], "5": ["Giulia", "Chiara", "Matteo"], "6": ["Davide", "Davide"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795617047214` (`quota://bill/bill_1795617047214?mode=guest`)
- **Phone 1 Live UI:** `collected=€179.00`, `badge=100% SETTLED`, `sum_cents=17900`, `diff_cents=0`
- **Supabase DB State:** `bills.id=d9960c48-f54b-42a0-a01b-43a13515ed65`, `bills.status=completed`, `cloud_paid_sum_cents=17900`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€7.83` | `€7.83` |
| 2 | Sara | `Settled • SEPA IBAN` | `€21.83` | `€21.83` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€7.84` | `€7.84` |
| 4 | Davide | `Settled • SEPA IBAN` | `€46.00` | `€46.00` |
| 5 | Giulia | `Settled • GOOGLE PAY` | `€9.00` | `€9.00` |
| 6 | Luca | `Settled • SEPA IBAN` | `€24.50` | `€24.50` |
| 7 | Chiara | `Settled • GOOGLE PAY` | `€9.00` | `€9.00` |
| 8 | Matteo | `Settled • SEPA IBAN` | `€20.50` | `€20.50` |
| 9 | Sofia | `Settled • GOOGLE PAY` | `€16.50` | `€16.50` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T142611Z.jsonl`

- `14:26:11.165Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=1024MB, batch=2
- `14:26:20.577Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (9411.9ms) — 10 AVDs on ports 8091..8100 | free_ram=20248MB
- `14:29:27.666Z` **`PASSED`** `emulator_boot`: all 10 emulators ready (187087.7ms) — booted in 187.09s
- `14:29:29.685Z` **`PASSED`** `apk_deploy`: APK ready on 10 device(s) (2018.9ms) — prepared in 2.02s
- `14:34:06.987Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795617047214 total=€179.00
- `14:34:06.987Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (277300.5ms) — bill_id=bill_1795617047214, total=EUR 179.00
- `14:35:40.349Z` **`PASSED`** `guests_join_sync`: 9/9 guests joined & hydrated (93361.2ms) — all 7 items + coperto synced cleanly
- `14:35:50.645Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795617047214_08gay4oi', 'part_1795617047214_5i9f59o', 'part_1795617047214_qgf2f4i']
- `14:36:02.820Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795617047214_qgf2f4i': 1, 'part_1795617047214_gv2elyan': 1}
- `14:37:55.363Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (135013.0ms) — pre-payment total=17900c
- `14:39:17.854Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 10 participants settled (82490.6ms) — Organizer & all guests marked paid
- `14:41:23.943Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (126088.0ms) — remaining_emulators=0 (shut down) | host_ws=15844.4MB oom=0 lmk=0
- `14:41:23.943Z` **`PASSED`** `pipeline`: 10-phone E2E pipeline PASSED (912772.8ms) — total=EUR 179.00, diff=0c
