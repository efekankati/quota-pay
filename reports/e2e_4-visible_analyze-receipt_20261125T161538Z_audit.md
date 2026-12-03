# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-b681bde0ee`
- **Status:** `PASSED`
- **Scenario / Bill Mode:** `4-visible` / `analyze-receipt`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `20261125`
- **Total Duration:** `391.13s`
- **Telemetry Overhead:** `10.975ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T161538Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T161538Z_timeline.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `13249.4ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=18117MB \| ai_proxy=http://127.0.0.1:3000 (started=True) |
| 2. Emulator Boot & ADB Ready | **PASSED** | `77032.9ms` | `0` | all 4 emulators ready — booted in 77.03s |
| 3. APK Deploy & Debug Host | **PASSED** | `3744.0ms` | `0` | APK ready on 4 device(s) — prepared in 3.74s |
| 4. Organizer Bill Creation | **PASSED** | `68123.6ms` | `0` | bill created & published to Supabase — bill_id=bill_1795623466089, items=6, total=EUR 110.00 |
| 5. Guests Join & Live Sync | **PASSED** | `39327.5ms` | `0` | 3/3 guests joined & hydrated — 6 items synced across all 4 phones |
| 6. Conflict Barriers & Claims | **PASSED** | `71234.6ms` | `0` | conflict tests & claims converged (100% claimed) — pre-payment total=11000c |
| 7. Payments & Settlement | **PASSED** | `58700.9ms` | `0` | all 4 participants settled — Organizer & all guests marked paid |
| 8. Verification, Cleanup & Report | **RUNNING** | `59585.6ms` | `0` | ai_proxy_stopped — stopped runner-managed proxy on :3000 |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `26` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `20` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `18` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `19` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=18117 MB / 32561 MB`
- **Measured Host QEMU RAM:** `WorkingSet=9764.8 MB`, `Private=11217.8 MB` across `4` QEMU process(es)
- **Logcat OOM / LMK Status:** `any_memory_issue=False` (OOM=`0`, LMK kills=`0`)

| AVD / Serial | Image Tag | QEMU RAM / Guest Total | Host WS / Private | Snapshot | Logcat OOM / LMK |
| --- | --- | --- | --- | --- | --- |
| `Quota_Phone_1` (`emulator-5554`) | `default` | `1536 MB / 1462.8 MB` | `2800.3 MB / 3135.3 MB` | `clean_ready` | `OOM=0, LMK=0` |
| `Quota_Phone_2_Visible` (`emulator-5556`) | `default` | `1024 MB / 960.3 MB` | `2245.7 MB / 2601.5 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_3_Visible` (`emulator-5558`) | `default` | `1024 MB / 960.3 MB` | `2347.1 MB / 2731.1 MB` | `cold` | `OOM=0, LMK=0` |
| `Quota_Phone_4_Visible` (`emulator-5560`) | `default` | `1024 MB / 960.3 MB` | `2371.7 MB / 2749.9 MB` | `cold` | `OOM=0, LMK=0` |

### AI Receipt OCR Telemetry

- **Receipt Fixture / Image:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\e2e\fixtures\receipt_4p.jpg`
- **AI Proxy:** `http://127.0.0.1:3000` (started_by_runner=`True`, health=`589.6ms`)
- **Gemini Vision Parse:** `model=gemini-3.8-flash`, `response_time_ms=6310`, `parsed_items=7`, `coperto_total=EUR 10`, `grand_total=EUR 110`

---

## 3. Conflict Handling & Sync Verification

- **`conflict_test_1_passed`**: 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795623508300_9s1q0p6b', 'part_1795623523393_924hvh15', 'part_1795623524472_7rdhuyg9']
- **`conflict_test_2_passed`**: qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795623523393_924hvh15': 1, 'part_1795623508300_9s1q0p6b': 1}
- **Randomized Allocations (`seed=20261125`):** `{"seed": 20261125, "organizer_item_idx": 0, "shared_conflict_idx": 1, "race_conflict_idx": 2, "remaining_allocations": {"3": ["Marco"], "4": ["Sara", "Sara"], "5": ["Elena", "Marco"]}}`

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Bill ID:** `bill_1795623466089` (`quota://bill/bill_1795623466089?mode=guest`)
- **Phone 1 Live UI:** `collected=€110.00`, `badge=100% SETTLED`, `sum_cents=11000`, `diff_cents=0`
- **Supabase DB State:** `bills.id=757c33e5-d2fd-41c1-829d-e1768e9f4791`, `bills.status=completed`, `cloud_paid_sum_cents=11000`, `diff_cents=0`

| # | Participant | UI Status | UI Amount | Supabase Paid |
| ---: | --- | --- | ---: | ---: |
| 0 | Ilaria di Piu Bella in Mondo | `Settled` | `€16.50` | `€16.50` |
| 1 | Sara | `Settled • SEPA IBAN` | `€28.50` | `€28.50` |
| 2 | Marco | `Settled • GOOGLE PAY` | `€47.50` | `€47.50` |
| 3 | Elena | `Settled • GOOGLE PAY` | `€17.50` | `€17.50` |

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T161538Z_timeline.jsonl`

- `16:15:38.770Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `16:15:52.020Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (13249.4ms) — 4 AVDs on ports 8091..8094 | free_ram=18117MB | ai_proxy=http://127.0.0.1:3000 (started=True)
- `16:17:09.054Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (77032.9ms) — booted in 77.03s
- `16:17:12.799Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (3744.0ms) — prepared in 3.74s
- `16:18:20.924Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795623466089 total=€110.00 org_share=€16.50
- `16:18:20.924Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (68123.6ms) — bill_id=bill_1795623466089, items=6, total=EUR 110.00
- `16:19:00.252Z` **`PASSED`** `guests_join_sync`: 3/3 guests joined & hydrated (39327.5ms) — 6 items synced across all 4 phones
- `16:19:10.018Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_1_passed — 3-way overlapping claim on item 1 (Tagliere Salumi Formaggi) converged cleanly: ['part_1795623508300_9s1q0p6b', 'part_1795623523393_924hvh15', 'part_1795623524472_7rdhuyg9']
- `16:19:21.607Z` **`RUNNING`** `claims_and_conflicts`: [emulator-5554] conflict_test_2_passed — qty=2 concurrent race on item 2 (Pizza Margherita) capped safely at 2/2: {'part_1795623523393_924hvh15': 1, 'part_1795623508300_9s1q0p6b': 1}
- `16:20:11.488Z` **`PASSED`** `claims_and_conflicts`: conflict tests & claims converged (100% claimed) (71234.6ms) — pre-payment total=11000c
- `16:21:10.191Z` **`PASSED`** `payments_settlement`: [emulator-5554] all 4 participants settled (58700.9ms) — Organizer & all guests marked paid
- `16:22:09.778Z` **`PASSED`** `audit_and_cleanup`: UI & Supabase verified (+/-0.00 EUR); RAM & OOM checked (59585.6ms) — remaining_emulators=0 (shut down) | host_ws=9764.8MB oom=0 lmk=0
- `16:22:09.778Z` **`PASSED`** `pipeline`: 4-phone E2E pipeline PASSED (390999.6ms) — total=EUR 110.00, diff=0c
