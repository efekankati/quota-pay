# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-93deb68c72`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795619550`
- **Total Duration:** `917.23s`
- **Telemetry Overhead:** `107.307ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261125T151230Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T151230Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `12979.3ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=19830MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `190835.6ms` | `0` | all 10 emulators ready — booted in 190.84s |
| 3. APK Deploy & Debug Host | **PASSED** | `1977.3ms` | `0` | APK ready on 10 device(s) — prepared in 1.98s |
| 4. Organizer Manual Bill | **PASSED** | `271895.2ms` | `0` | bill created & published to Supabase — bill_id=bill_1795619831112, total=EUR 179.00 |
| 5. Guests Join & Live Sync | **PASSED** | `91684.5ms` | `0` | 9/9 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `139738.9ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=17900c |
| 7. Payments & Settlement | **PASSED** | `84759.1ms` | `0` | all 10 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `123318.2ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=14791.7MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `89` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `19` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `18` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `18` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=9600 MB`, `free_host_ram=19830 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=14791.7 MB`, `Private=17217.7 MB` across `10` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2714.8 MB / 3152.8 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2` (`emulator-5556`) | `aosp_atd` | `896 MB / 834.3 MB` | `1343.9 MB / 1561.7 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_3` (`emulator-5558`) | `aosp_atd` | `896 MB / 834.3 MB` | `1336.1 MB / 1558.0 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_4` (`emulator-5560`) | `aosp_atd` | `896 MB / 834.3 MB` | `1340.9 MB / 1550.5 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_5` (`emulator-5562`) | `aosp_atd` | `896 MB / 834.3 MB` | `1341.7 MB / 1579.8 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_6` (`emulator-5564`) | `aosp_atd` | `896 MB / 834.3 MB` | `1341.7 MB / 1547.0 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_7` (`emulator-5566`) | `aosp_atd` | `896 MB / 834.3 MB` | `1341.9 MB / 1564.2 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_8` (`emulator-5568`) | `aosp_atd` | `896 MB / 834.3 MB` | `1341.1 MB / 1569.2 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_9` (`emulator-5570`) | `aosp_atd` | `896 MB / 834.3 MB` | `1343.7 MB / 1561.6 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_10` (`emulator-5572`) | `aosp_atd` | `896 MB / 834.3 MB` | `1345.9 MB / 1572.9 MB` | `cold` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795619831113_h4jxjzch', 'part_1795619831113_lqr3k7jh', 'part_1795619831113_mq5q78']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795619831113_lqr3k7jh': 1, 'part_1795619831113_jq0i0eas': 1}
- **Randomized Allocations (`seed=1795619550`):** item 4 single=`Luca`, multi-qty=`{"3": ["Davide", "Giulia"], "5": ["Chiara", "Matteo", "Sofia"], "6": ["Davide", "Marco"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795619831112` (`quota://bill/bill_1795619831112?mode=guest`)
- **Phone 1 Live UI:** `collected=€179.00`, `badge=100% SETTLED`, `sum_cents=17900`, `diff_cents=0`
- **Supabase DB State:** `bills.id=6c3a49fc-538a-480f-ae82-1da9d6b15738`, `bills.status=completed`, `cloud_paid_sum_cents=17900`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€37.83` | `€37.83` |
| 2 | Sara | `Settled • SEPA IBAN` | `€7.84` | `€7.84` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€7.83` | `€7.83` |
| 4 | Davide | `Settled • SEPA IBAN` | `€30.00` | `€30.00` |
| 5 | Giulia | `Settled • GOOGLE PAY` | `€14.00` | `€14.00` |
| 6 | Luca | `Settled • SEPA IBAN` | `€24.50` | `€24.50` |
| 7 | Chiara | `Settled • GOOGLE PAY` | `€9.00` | `€9.00` |
| 8 | Matteo | `Settled • SEPA IBAN` | `€9.00` | `€9.00` |
| 9 | Sofia | `Settled • GOOGLE PAY` | `€23.00` | `€23.00` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T151230Z.jsonl`

- `15:12:30.586Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=896MB, batch=2
- `15:12:43.566Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (12979.3ms) — 10 AVDs on ports 8091..8100 | free_ram=19830MB
- `15:15:54.403Z` **`PASSED`** `emulator_boot`: all 10 emulators ready (190835.6ms) — booted in 190.84s
- `15:15:56.381Z` **`PASSED`** `apk_deploy`: APK ready on 10 device(s) (1977.3ms) — prepared in 1.98s
- `15:20:28.277Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795619831112 total=€179.00
- `15:20:28.278Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (271895.2ms) — bill_id=bill_1795619831112, total=EUR 179.00
- `15:21:59.963Z` **`PASSED`** `guests_join_sync`: 9/9 guests joined & hydrated (91684.5ms) — all 7 items + coperto synced cleanly
- `15:22:09.998Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795619831113_h4jxjzch', 'part_1795619831113_lqr3k7jh', 'part_1795619831113_mq5q78']
- `15:22:21.778Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795619831113_lqr3k7jh': 1, 'part_1795619831113_jq0i0eas': 1}
- `15:24:19.703Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (139738.9ms) — pre-payment total=17900c
- `15:25:44.462Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 10 participants settled (84759.1ms) — Organizer & all guests marked paid
- `15:27:47.782Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (123318.2ms) — remaining_emulators=0 (shut down) | host_ws=14791.7MB oom=0 lmk=0
- `15:27:47.782Z` **`PASSED`** `pipeline`: 10-phone E2E pipeline PASSED (917190.4ms) — total=EUR 179.00, diff=0c
