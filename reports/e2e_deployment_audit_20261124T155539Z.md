# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-39d4c4e5d2`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795535739`
- **Total Duration:** `410.3s`
- **Telemetry Overhead:** `23.629ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261124T155539Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T155539Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `140.6ms` | `0` | host infrastructure ready — 10 AVDs & proxies on ports 8091..8100 |
| 2. Emulator Boot & ADB Ready | **FAILED** | `401613.3ms` | `0` | stage_failed — Emulator emulator-5572 exited unexpectedly (1): \| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0 INFO         \| Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0 INFO         \| Guest GLES Driver: Auto (ext controls) library_mode swiftshader_indirect gpu mode swiftshader_indirect INFO         \| Checking system compatibility: INFO         \|   Checking: hasCompatibleHypervisor INFO         \|      Ok: Hypervisor compatibility to run avd: `Quota_Phone_10` are met INFO         \|   Checking: hasSufficientSystem INFO         \|      Ok: System requirements to run avd: `Quota_Phone_10` are met INFO         \|   Checking: hasSufficientHwGpu INFO         \|      Ok: Hardware GPU compatibility checks are not required INFO         \|   Checking: hasSufficientDiskSpace INFO         \|      Error: Your device does not have enough disk space to run avd: `Quota_Phone_10` FATAL        \| Your device does not have enough disk space to run avd: `Quota_Phone_10`.  |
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
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `3` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `2` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `3` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `2` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `2` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `2` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `2` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `2` |

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Emulator emulator-5572 exited unexpectedly (1):
| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Guest GLES Driver: Auto (ext controls)
library_mode swiftshader_indirect gpu mode swiftshader_indirect
INFO         | Checking system compatibility:
INFO         |   Checking: hasCompatibleHypervisor
INFO         |      Ok: Hypervisor compatibility to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientSystem
INFO         |      Ok: System requirements to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientHwGpu
INFO         |      Ok: Hardware GPU compatibility checks are not required
INFO         |   Checking: hasSufficientDiskSpace
INFO         |      Error: Your device does not have enough disk space to run avd: `Quota_Phone_10`
FATAL        | Your device does not have enough disk space to run avd: `Quota_Phone_10`.
`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261124T155539Z.jsonl`

- `15:55:39.134Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless
- `15:55:39.275Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (140.6ms) — 10 AVDs & proxies on ports 8091..8100
- `16:02:20.886Z` **`FAILED`** `emulator_boot`: stage_failed (401613.3ms) — Emulator emulator-5572 exited unexpectedly (1):
| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Guest GLES Driver: Auto (ext controls)
library_mode swiftshader_indirect gpu mode swiftshader_indirect
INFO         | Checking system compatibility:
INFO         |   Checking: hasCompatibleHypervisor
INFO         |      Ok: Hypervisor compatibility to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientSystem
INFO         |      Ok: System requirements to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientHwGpu
INFO         |      Ok: Hardware GPU compatibility checks are not required
INFO         |   Checking: hasSufficientDiskSpace
INFO         |      Error: Your device does not have enough disk space to run avd: `Quota_Phone_10`
FATAL        | Your device does not have enough disk space to run avd: `Quota_Phone_10`.

- `16:02:20.888Z` **`FAILED`** `pipeline`: e2e pipeline failed (401755.9ms) — Emulator emulator-5572 exited unexpectedly (1):
| Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: c0d2:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: d8d8:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 48e1:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 30f7:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: 80ff:45da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Ignore IPv6 address: a005:46da:f201:0:cd:45da:f201:0
INFO         | Guest GLES Driver: Auto (ext controls)
library_mode swiftshader_indirect gpu mode swiftshader_indirect
INFO         | Checking system compatibility:
INFO         |   Checking: hasCompatibleHypervisor
INFO         |      Ok: Hypervisor compatibility to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientSystem
INFO         |      Ok: System requirements to run avd: `Quota_Phone_10` are met
INFO         |   Checking: hasSufficientHwGpu
INFO         |      Ok: Hardware GPU compatibility checks are not required
INFO         |   Checking: hasSufficientDiskSpace
INFO         |      Error: Your device does not have enough disk space to run avd: `Quota_Phone_10`
FATAL        | Your device does not have enough disk space to run avd: `Quota_Phone_10`.

