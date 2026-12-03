# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-2791d7a3b6`
- **Status:** `FAILED`
- **Scenario / Bill Mode:** `4-visible` / `analyze-receipt`
- **Diners:** `1 Organizer + 3 Guest(s) (4 total)`
- **Window Mode:** `ALL WINDOWS SHOWN`
- **Random Seed:** `20261125`
- **Total Duration:** `161.67s`
- **Telemetry Overhead:** `4.378ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T160935Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T160935Z_timeline.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `13499.1ms` | `0` | host infrastructure ready — 4 AVDs on ports 8091..8094 \| free_ram=18191MB \| ai_proxy=http://127.0.0.1:3000 (started=True) |
| 2. Emulator Boot & ADB Ready | **PASSED** | `86470.7ms` | `0` | all 4 emulators ready — booted in 86.47s |
| 3. APK Deploy & Debug Host | **PASSED** | `5035.0ms` | `0` | APK ready on 4 device(s) — prepared in 5.04s |
| 4. Organizer Bill Creation | **FAILED** | `54076.7ms` | `0` | stage_failed — Timed out automating native Android Photo Picker on emulator-5554 (tapped_photo=False, last_xml_snippet='<?xml version=\'1.0\' encoding=\'UTF-8\' standalone=\'yes\' ?><hierarchy rotation="0"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[72,474][647,769]"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[96,498][623,745]"><node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" pack') |
| 5. Guests Join & Live Sync | **PENDING** | `-` | `0` | waiting |
| 6. Conflict Barriers & Claims | **PENDING** | `-` | `0` | waiting |
| 7. Payments & Settlement | **PENDING** | `-` | `0` | waiting |
| 8. Verification, Cleanup & Report | **PENDING** | `-` | `0` | waiting |

---

## 2. Emulator Fleet Provisioning & Device Trace

| Serial | Role / Name | AVD | Proxy Port | Mode | Final State | Action Count |
| --- | --- | --- | ---: | --- | --- | ---: |
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `15` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2_Visible` | `8092` | visible window | **RUNNING** | `4` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3_Visible` | `8093` | visible window | **RUNNING** | `6` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4_Visible` | `8094` | visible window | **RUNNING** | `4` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=4608 MB`, `free_host_ram=18191 MB / 32561 MB`

### AI Receipt OCR Telemetry

- **Receipt Fixture / Image:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\e2e\fixtures\receipt_4p.jpg`
- **AI Proxy:** `http://127.0.0.1:3000` (started_by_runner=`True`, health=`602.5ms`)

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Timed out automating native Android Photo Picker on emulator-5554 (tapped_photo=False, last_xml_snippet='<?xml version=\'1.0\' encoding=\'UTF-8\' standalone=\'yes\' ?><hierarchy rotation="0"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[72,474][647,769]"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[96,498][623,745]"><node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" pack')`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_4-visible_analyze-receipt_20261125T160935Z_timeline.jsonl`

- `16:09:35.396Z` **`RUNNING`** `pipeline`: starting 4-phone E2E pipeline — diners=1+3, mode=visible, guest_ram=1024MB, batch=2
- `16:09:48.896Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (13499.1ms) — 4 AVDs on ports 8091..8094 | free_ram=18191MB | ai_proxy=http://127.0.0.1:3000 (started=True)
- `16:11:15.367Z` **`PASSED`** `emulator_boot`: all 4 emulators ready (86470.7ms) — booted in 86.47s
- `16:11:20.402Z` **`PASSED`** `apk_deploy`: APK ready on 4 device(s) (5035.0ms) — prepared in 5.04s
- `16:12:14.479Z` **`FAILED`** `organizer_bill`: stage_failed (54076.7ms) — Timed out automating native Android Photo Picker on emulator-5554 (tapped_photo=False, last_xml_snippet='<?xml version=\'1.0\' encoding=\'UTF-8\' standalone=\'yes\' ?><hierarchy rotation="0"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[72,474][647,769]"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[96,498][623,745]"><node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" pack')
- `16:12:14.479Z` **`FAILED`** `pipeline`: e2e pipeline failed (159082.0ms) — Timed out automating native Android Photo Picker on emulator-5554 (tapped_photo=False, last_xml_snippet='<?xml version=\'1.0\' encoding=\'UTF-8\' standalone=\'yes\' ?><hierarchy rotation="0"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[72,474][647,769]"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[96,498][623,745]"><node index="0" text="" resource-id="android:id/content" class="android.widget.FrameLayout" pack')
