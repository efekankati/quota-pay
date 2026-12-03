# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-4dd75d759b`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1795561150`
- **Total Duration:** `333.75s`
- **Telemetry Overhead:** `9.700ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261124T225910Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T225910Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `7263.1ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=21079MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `16495.7ms` | `0` | all 4 emulators ready — booted in 16.5s |
| 3. APK Deploy & Debug Host | **PASSED** | `1104.1ms` | `0` | APK ready on 4 device(s) — prepared in 1.1s |
| 4. Organizer Manual Bill | **FAILED** | `306370.4ms` | `0` | stage_failed — Timed out waiting for testID='summary-collected-text' on emulator-5554 (last_err=None) |
| 5. Guests Join & Live Sync | **PENDING** | `-` | `0` | waiting |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `68` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `4` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `4` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `4` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=21079 MB / 32561 MB`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Timed out waiting for testID='summary-collected-text' on emulator-5554 (last_err=None)`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T225910Z.jsonl`

- `22:59:10.543Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `22:59:17.806Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (7263.1ms) — 4 AVDs on ports 8091..8094 | free_ram=21079MB
- `22:59:34.303Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (16495.7ms) — booted in 16.5s
- `22:59:35.407Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (1104.1ms) — prepared in 1.1s
- `23:04:41.786Z` **`FAILED`** `organizer_bill`: stage_failed (306370.4ms) — Timed out waiting for testID='summary-collected-text' on emulator-5554 (last_err=None)
- `23:04:41.787Z` **`FAILED`** `pipeline`: e2e pipeline failed (331234.0ms) — Timed out waiting for testID='summary-collected-text' on emulator-5554 (last_err=None)
