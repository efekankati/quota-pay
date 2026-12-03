# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-34a1fbb5fe`
- **Status:** `PASSED`
- **Scenario / Bill Mode:** `4-visible` / `analyze-receipt`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `20261125`
- **Total Duration:** `399.0s`
- **Telemetry Overhead:** `10.696ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T162519Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T162519Z_timeline.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7272.7ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=18998MB \| ai_proxy=http://192.168.178.128 (started=False) |
| 2. Emulator Boot & ADB Ready | **PASSED** | `87242.8ms` | `0` | all 4 emulators ready — booted in 87.24s |
| 3. APK Deploy & Debug Host | **PASSED** | `4429.9ms` | `0` | APK ready on 4 device(s) — prepared in 4.43s |
| 4. Organizer Bill Creation | **PASSED** | `69084.0ms` | `0` | bill created & published to Supabase — bill_id=bill_1795624051720, items=6, total=EUR 110.00 |
| 5. Guests Join & Live Sync | **PASSED** | `44929.3ms` | `0` | 3/3 guests joined & hydrated — 6 items synced across all 4 phones |
| 6. Conflict Barriers & Claims | **PASSED** | `70772.7ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=11000c |
| 7. Payments & Settlement | **PASSED** | `59326.0ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **PASSED** | `55932.6ms` | `0` | UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked — remaining_emulators=0 (shut down) \| host_ws=9748.6MB oom=0 lmk=0 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `26` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `20` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `20` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `19` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=18998 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=9748.6 MB`, `Private=11301.4 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2794.5 MB / 3183.1 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1024 MB / 960.3 MB` | `2369.3 MB / 2806.4 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1024 MB / 960.3 MB` | `2246.5 MB / 2616.0 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1024 MB / 960.3 MB` | `2338.3 MB / 2695.9 MB` | `cold` | `OOM=0, LMK=0` |

### AI Receipt OCR Telemetry

- **Receipt Fixture / Image:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\e2e\fixtures\receipt_4p.jpg`
- **AI Proxy:** `http://192.168.178.128` (started_by_runner=`False`, health=`70.7ms`)
- **Gemini Vision Parse:** `model=gemini-3.8-flash`, `response_time_ms=5553`, `parsed_items=7`, `coperto_total=EUR 10`, `grand_total=EUR 110`

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795624111919_kn3o5w5l', 'part_1795624112082_65p1k00f', 'part_1795624117279_31cacta9']
- **`conflict_test_2_passed`**: qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795624111919_kn3o5w5l': 1, 'part_1795624112082_65p1k00f': 1}
- **Randomized Allocations (`seed=20261125`):** `{"seed": 20261125, "organizer_item_idx": 0, "shared_conflict_idx": 1, "race_conflict_idx": 2, "remaining_allocations": {"3": ["Marco"], "4": ["Sara", "Sara"], "5": ["Elena", "Marco"]}}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795624051720` (`quota://bill/bill_1795624051720?mode=guest`)
- **Phone 1 Live UI:** `collected=€110.00`, `badge=100% SETTLED`, `sum_cents=11000`, `diff_cents=0`
- **Supabase DB State:** `bills.id=ea0e2da0-a95b-4576-8199-c4987038aaca`, `bills.status=completed`, `cloud_paid_sum_cents=11000`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.50` | `€16.50` |
| 1 | Marco | `Settled • GOOGLE PAY` | `€47.50` | `€47.50` |
| 2 | Sara | `Settled • SEPA IBAN` | `€28.50` | `€28.50` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€17.50` | `€17.50` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T162519Z_timeline.jsonl`

- `16:25:19.615Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `16:25:26.888Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7272.7ms) — 4 AVDs on ports 8091..8094 | free_ram=18998MB | ai_proxy=http://192.168.178.128 (started=False)
- `16:26:54.133Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (87242.8ms) — booted in 87.24s
- `16:26:58.563Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (4429.9ms) — prepared in 4.43s
- `16:28:07.648Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795624051720 total=€110.00 org_share=€16.50
- `16:28:07.648Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (69084.0ms) — bill_id=bill_1795624051720, items=6, total=EUR 110.00
- `16:28:52.578Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (44929.3ms) — 6 items synced across all 4 phones
- `16:29:02.123Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795624111919_kn3o5w5l', 'part_1795624112082_65p1k00f', 'part_1795624117279_31cacta9']
- `16:29:13.926Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795624111919_kn3o5w5l': 1, 'part_1795624112082_65p1k00f': 1}
- `16:30:03.353Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (70772.7ms) — pre-payment total=11000c
- `16:31:02.680Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (59326.0ms) — Organizer & all guests marked paid
- `16:31:58.614Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (55932.6ms) — remaining_emulators=0 (shut down) | host_ws=9748.6MB oom=0 lmk=0
- `16:31:58.614Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (398991.0ms) — total=EUR 110.00, diff=0c
