# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-28164f2fd2`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `1796318267`
- **Total Duration:** `161.1s`
- **Telemetry Overhead:** `11.733ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4_android_phones_20261203T171747Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261203T171747Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `17199.0ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=12241MB |
| 2. Emulator Boot & ADB Ready | **PASSED** | `94919.2ms` | `0` | all 4 emulators ready — booted in 94.92s |
| 3. APK Deploy & Debug Host | **PASSED** | `1026.2ms` | `0` | APK ready on 4 device(s) — prepared in 1.03s |
| 4. Organizer Manual Bill | **RUNNING** | `47943.6ms` | `0` | shutdown_complete — Shutdown complete. |
| 5. Guests Join & Live Sync | **PENDING** | `-` | `0` | waiting |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `9` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `6` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `6` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `6` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=6144 MB`, `free_host_ram=12241 MB / 32561 MB`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- _Settlement verification data not recorded._

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261203T171747Z.jsonl`

- `17:17:47.063Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1536MB, batch=2
- `17:18:04.261Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (17199.0ms) — 4 AVDs on ports 8091..8094 | free_ram=12241MB
- `17:19:39.179Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (94919.2ms) — booted in 94.92s
- `17:19:40.205Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (1026.2ms) — prepared in 1.03s
