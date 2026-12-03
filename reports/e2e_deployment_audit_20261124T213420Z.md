# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-9aed6859ad`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795556060`
- **Total Duration:** `254.83s`
- **Telemetry Overhead:** `20.659ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T213420Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T213420Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `6702.7ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=21231MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `16525.8ms` | `0` | all 4 emulators ready — booted in 16.53s |
| 3. APK Deploy & Debug Host | **PASSED** | `854.3ms` | `0` | APK ready on 4 device(s) — prepared in 0.85s |
| 4. Organizer Manual Bill | **FAILED** | `228796.8ms` | `0` | stage_failed — Expected organizer share EUR 16.00 (13.50+2.50), got €20.00 |
| 5. Guests Join & Live Sync | **PENDING** | `-` | `0` | waiting |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `64` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `4` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `4` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `4` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=21231 MB / 32561 MB`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Expected organizer share EUR 16.00 (13.50+2.50), got €20.00`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T213420Z.jsonl`

- `21:34:20.526Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `21:34:27.229Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (6702.7ms) — 4 AVDs on ports 8091..8094 | free_ram=21231MB
- `21:34:43.754Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (16525.8ms) — booted in 16.53s
- `21:34:44.609Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (854.3ms) — prepared in 0.85s
- `21:38:33.406Z` **`FAILED`** `organizer_bill`: stage_failed (228796.8ms) — Expected organizer share EUR 16.00 (13.50+2.50), got €20.00
- `21:38:33.406Z` **`FAILED`** `pipeline`: e2e pipeline failed (252880.5ms) — Expected organizer share EUR 16.00 (13.50+2.50), got €20.00
