# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-74efeaf693`
- **Status:** `PASSED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795539827`
- **Total Duration:** `938.78s`
- **Telemetry Overhead:** `75.222ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261124T170347Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T170347Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `8712.7ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=21609MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `194986.4ms` | `0` | all 10 emulators ready — booted in 194.99s |
| 3. APK Deploy & Debug Host | **PASSED** | `5543.5ms` | `0` | APK ready on 10 device(s) — prepared in 5.54s |
| 4. Organizer Manual Bill | **PASSED** | `288727.9ms` | `0` | bill created & published to Supabase — bill_id=bill_1795540115563, total=EUR 179.00 |
| 5. Guests Join & Live Sync | **PASSED** | `91964.1ms` | `0` | 9/9 guests joined & hydrated — all 7 items + coperto synced cleanly |
| 6. Conflict Barriers & Claims | **PASSED** | `137320.0ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=17900c |
| 7. Payments & Settlement | **PASSED** | `83573.7ms` | `0` | all 10 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `127942.0ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=17337.4MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `87` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `16` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `15` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `17` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `16` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `16` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `16` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `16` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `17` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=10752 MB`, `free_host_ram=21609 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=17337.4 MB`, `Private=20324.3 MB` across `10` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2882.6 MB / 3310.8 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2` (`emulator-5556`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1482.7 MB / 1701.5 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_3` (`emulator-5558`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1570.9 MB / 1789.9 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_4` (`emulator-5560`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1573.4 MB / 1791.6 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_5` (`emulator-5562`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1638.0 MB / 1950.8 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_6` (`emulator-5564`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1637.5 MB / 1946.1 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_7` (`emulator-5566`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1637.2 MB / 1925.3 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_8` (`emulator-5568`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1638.7 MB / 1941.8 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_9` (`emulator-5570`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1639.6 MB / 2022.0 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_10` (`emulator-5572`) | `aosp_atd` | `1024 MB / 960.3 MB` | `1636.8 MB / 1944.5 MB` | `cold` | `OOM=0, LMK=0` |

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 converged cleanly: ['part_1795540115563_3mtdnpy9', 'part_1795540115563_aavd71tw', 'part_1795540115563_tigxp4ob']
- **`conflict_test_2_passed`**: qty=2 concurrent race capped safely at 2/2: {'part_1795540115564_sj42ajn': 1, 'part_1795540115563_3mtdnpy9': 1}
- **Randomized Allocations (`seed=1795539827`):** item 4 single=`Davide`, multi-qty=`{"3": ["Chiara", "Luca"], "5": ["Matteo", "Giulia", "Sara"], "6": ["Sofia", "Davide"]}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795540115563` (`quota://bill/bill_1795540115563?mode=guest`)
- **Phone 1 Live UI:** `collected=€179.00`, `badge=100% SETTLED`, `sum_cents=17900`, `diff_cents=0`
- **Supabase DB State:** `bills.id=bd649b57-2012-42b8-bd9c-49e722da71fb`, `bills.status=completed`, `cloud_paid_sum_cents=17900`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.00` | `€16.00` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€21.84` | `€21.84` |
| 2 | Sara | `Settled • SEPA IBAN` | `€14.33` | `€14.33` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€7.83` | `€7.83` |
| 4 | Davide | `Settled • SEPA IBAN` | `€40.50` | `€40.50` |
| 5 | Giulia | `Settled • GOOGLE PAY` | `€9.00` | `€9.00` |
| 6 | Luca | `Settled • SEPA IBAN` | `€14.00` | `€14.00` |
| 7 | Chiara | `Settled • GOOGLE PAY` | `€14.00` | `€14.00` |
| 8 | Matteo | `Settled • SEPA IBAN` | `€9.00` | `€9.00` |
| 9 | Sofia | `Settled • GOOGLE PAY` | `€32.50` | `€32.50` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T170347Z.jsonl`

- `17:03:47.582Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=1024MB, batch=2
- `17:03:56.295Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (8712.7ms) — 10 AVDs on ports 8091..8100 | free_ram=21609MB
- `17:07:11.281Z` **`PASSED`** `emulator_boot`: all 10 emulators ready (194986.4ms) — booted in 194.99s
- `17:07:16.825Z` **`PASSED`** `apk_deploy`: APK ready on 10 device(s) (5543.5ms) — prepared in 5.54s
- `17:12:05.552Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795540115563 total=€179.00
- `17:12:05.552Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (288727.9ms) — bill_id=bill_1795540115563, total=EUR 179.00
- `17:13:37.516Z` **`PASSED`** `guests_join_sync`: 9/9 guests joined & hydrated (91964.1ms) — all 7 items + coperto synced cleanly
- `17:13:47.715Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 converged cleanly: ['part_1795540115563_3mtdnpy9', 'part_1795540115563_aavd71tw', 'part_1795540115563_tigxp4ob']
- `17:14:00.337Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race capped safely at 2/2: {'part_1795540115564_sj42ajn': 1, 'part_1795540115563_3mtdnpy9': 1}
- `17:15:54.837Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (137320.0ms) — pre-payment total=17900c
- `17:17:18.410Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 10 participants settled (83573.7ms) — Organizer & all guests marked paid
- `17:19:26.352Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (127942.0ms) — remaining_emulators=0 (shut down) | host_ws=17337.4MB oom=0 lmk=0
- `17:19:26.353Z` **`PASSED`** `pipeline`: 10-phone E2E pipeline PASSED (938772.1ms) — total=EUR 179.00, diff=0c
