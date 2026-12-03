# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-fdf5235f00`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795615329`
- **Total Duration:** `103.86s`
- **Telemetry Overhead:** `13.047ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261125T140209Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140209Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `9950.2ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=19775MB |
| 2. Emulator Boot & ADB Ready | **FAILED** | `89188.2ms` | `0` | stage_failed — Command '['C:\\Users\\efeka\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe', '-s', 'emulator-5566', 'shell', 'ping', '-c', '1', '-W', '1', 'supabase.co']' timed out after 6 seconds |
| 3. APK Deploy & Debug Host | **PENDING** | `-` | `0` | waiting |
| 4. Organizer Manual Bill | **PENDING** | `-` | `0` | waiting |
| 5. Guests Join & Live Sync | **PENDING** | `-` | `0` | waiting |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `5` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `5` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `5` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `5` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `1` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=10752 MB`, `free_host_ram=19775 MB / 32561 MB`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Command '['C:\\Users\\efeka\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe', '-s', 'emulator-5566', 'shell', 'ping', '-c', '1', '-W', '1', 'supabase.co']' timed out after 6 seconds`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140209Z.jsonl`

- `14:02:09.375Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=1024MB, batch=2
- `14:02:19.326Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (9950.2ms) — 10 AVDs on ports 8091..8100 | free_ram=19775MB
- `14:03:48.515Z` **`FAILED`** `emulator_boot`: stage_failed (89188.2ms) — Command '['C:\\Users\\efeka\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe', '-s', 'emulator-5566', 'shell', 'ping', '-c', '1', '-W', '1', 'supabase.co']' timed out after 6 seconds
- `14:03:48.515Z` **`FAILED`** `pipeline`: e2e pipeline failed (99139.3ms) — Command '['C:\\Users\\efeka\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe', '-s', 'emulator-5566', 'shell', 'ping', '-c', '1', '-W', '1', 'supabase.co']' timed out after 6 seconds
