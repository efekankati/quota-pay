# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-74a6cfe6dc`
- **Status:** `FAILED`
- **Scenario / Bill Mode:** `4-visible` / `analyze-receipt`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795635761`
- **Total Duration:** `209.62s`
- **Telemetry Overhead:** `16.538ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T194241Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T194241Z_timeline.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7730.5ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=18795MB \| ai_proxy=http://192.168.178.128 (started=False) |
| 2. Emulator Boot & ADB Ready | **PASSED** | `75182.7ms` | `0` | all 4 emulators ready — booted in 75.18s |
| 3. APK Deploy & Debug Host | **PASSED** | `3905.6ms` | `0` | APK ready on 4 device(s) — prepared in 3.91s |
| 4. Organizer Bill Creation | **PASSED** | `66785.6ms` | `0` | bill created & published to Supabase — bill_id=bill_1795635878363, items=6, total=EUR 110.00 |
| 5. Guests Join & Live Sync | **RUNNING** | `56007.8ms` | `0` | shutdown_complete — Shutdown complete. |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **PASSED** | `22` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `10` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `10` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `10` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=18795 MB / 32561 MB`

### AI Receipt OCR Telemetry

- **Receipt Fixture / Image:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\e2e\fixtures\receipt_4p.jpg`
- **AI Proxy:** `http://192.168.178.128` (started_by_runner=`False`, health=`74.7ms`)
- **Gemini Vision Parse:** `model=gemini-3.8-flash`, `response_time_ms=5664`, `parsed_items=7`, `coperto_total=EUR 10`, `grand_total=EUR 110`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- _Settlement verification data not recorded._

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T194241Z_timeline.jsonl`

- `19:42:41.383Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `19:42:49.114Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7730.5ms) — 4 AVDs on ports 8091..8094 | free_ram=18795MB | ai_proxy=http://192.168.178.128 (started=False)
- `19:44:04.298Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (75182.7ms) — booted in 75.18s
- `19:44:08.204Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (3905.6ms) — prepared in 3.91s
- `19:45:14.990Z` **`RUNNING`** `organizer_bill`: [emulator-5554] bill_published — bill_id=bill_1795635878363 total=€110.00 org_share=€16.50
- `19:45:14.990Z` **`PASSED`** `organizer_bill`: [emulator-5554] bill created & published to Supabase (66785.6ms) — bill_id=bill_1795635878363, items=6, total=EUR 110.00
