# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-01b65821fe`
- **Status:** `PASSED`
- **Scenario / Bill Mode:** `4-visible` / `analyze-receipt`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795641172`
- **Total Duration:** `386.18s`
- **Telemetry Overhead:** `28.052ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T211252Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T211252Z_timeline.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7010.1ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=18863MB \| ai_proxy=http://192.168.178.128 (started=False) |
| 2. Emulator Boot & ADB Ready | **PASSED** | `84963.1ms` | `0` | all 4 emulators ready — booted in 84.96s |
| 3. APK Deploy & Debug Host | **PASSED** | `3895.6ms` | `0` | APK ready on 4 device(s) — prepared in 3.9s |
| 4. Organizer Bill Creation | **PASSED** | `66403.0ms` | `0` | bill created & published to Supabase — bill_id=bill_1795641298962, items=6, total=EUR 110.00 |
| 5. Guests Join & Live Sync | **PASSED** | `39248.8ms` | `0` | 3/3 guests joined & hydrated — 6 items synced across all 4 phones |
| 6. Conflict Barriers & Claims | **PASSED** | `70409.6ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=11000c |
| 7. Payments & Settlement | **PASSED** | `57910.1ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `56333.6ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=9820.7MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `26` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `19` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `19` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `21` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=18863 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=9820.7 MB`, `Private=11379.8 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2882.2 MB / 3286.2 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1024 MB / 960.3 MB` | `2346.4 MB / 2708.9 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1024 MB / 960.3 MB` | `2337.2 MB / 2734.3 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1024 MB / 960.3 MB` | `2254.9 MB / 2650.4 MB` | `cold` | `OOM=0, LMK=0` |

### AI Receipt OCR Telemetry

- **Receipt Fixture / Image:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\e2e\fixtures\receipt_4p.jpg`
- **AI Proxy:** `http://192.168.178.128` (started_by_runner=`False`, health=`66.9ms`)
- **Gemini Vision Parse:** `model=gemini-3.8-flash`, `response_time_ms=5872`, `parsed_items=7`, `coperto_total=EUR 10`, `grand_total=EUR 110`

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795641358024_vx936cmy', 'part_1795641358352_p1qd5jjg', 'part_1795641358383_5a1dc8qk']
- **`conflict_test_2_passed`**: qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795641358383_5a1dc8qk': 1, 'part_1795641358024_vx936cmy': 1}
- **Randomized Allocations (`seed=1795641172`):** `{"seed": 1795641172, "organizer_item_idx": 0, "shared_conflict_idx": 1, "race_conflict_idx": 2, "remaining_allocations": {"3": ["Elena"], "4": ["Elena", "Sara"], "5": ["Marco", "Elena"]}}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795641298962` (`quota://bill/bill_1795641298962?mode=guest`)
- **Phone 1 Live UI:** `collected=€110.00`, `badge=100% SETTLED`, `sum_cents=11000`, `diff_cents=0`
- **Supabase DB State:** `bills.id=9afd07c4-40de-48bf-af98-f6826ae64cda`, `bills.status=completed`, `cloud_paid_sum_cents=11000`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.50` | `€16.50` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€17.50` | `€17.50` |
| 2 | Sara | `Settled • SEPA IBAN` | `€25.50` | `€25.50` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€50.50` | `€50.50` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T211252Z_timeline.jsonl`

- `21:12:52.808Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `21:12:59.818Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7010.1ms) — 4 AVDs on ports 8091..8094 | free_ram=18863MB | ai_proxy=http://192.168.178.128 (started=False)
- `21:14:24.782Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (84963.1ms) — booted in 84.96s
- `21:14:28.678Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (3895.6ms) — prepared in 3.9s
- `21:15:35.082Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795641298962 total=€110.00 org_share=€16.50
- `21:15:35.082Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (66403.0ms) — bill_id=bill_1795641298962, items=6, total=EUR 110.00
- `21:16:14.331Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (39248.8ms) — 6 items synced across all 4 phones
- `21:16:23.784Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795641358024_vx936cmy', 'part_1795641358352_p1qd5jjg', 'part_1795641358383_5a1dc8qk']
- `21:16:35.602Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795641358383_5a1dc8qk': 1, 'part_1795641358024_vx936cmy': 1}
- `21:17:24.741Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (70409.6ms) — pre-payment total=11000c
- `21:18:22.652Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (57910.1ms) — Organizer & all guests marked paid
- `21:19:18.986Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (56333.6ms) — remaining_emulators=0 (shut down) | host_ws=9820.7MB oom=0 lmk=0
- `21:19:18.986Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (386175.8ms) — total=EUR 110.00, diff=0c
