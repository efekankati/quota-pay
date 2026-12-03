# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-beedcb0183`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795615640`
- **Total Duration:** `46.91s`
- **Telemetry Overhead:** `8.988ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261125T140720Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140720Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `5183.9ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=13744MB |
| 2. Emulator Boot & ADB Ready | **FAILED** | `21126.3ms` | `0` | stage_failed — Emulator emulator-5558 exited unexpectedly (0): c4jaDvRrHS64tWOFgl3kXN+te/eF32cWL6TZMc3T1u9RZ7rYQFbXAVXexFkieg2os7o+P0uN7iod8Tov6JjdReiQe7yS0ERSC8OFk8jc0tEpog21QMXaeFF6AgpjhBrLPo5WufQXmt4lWUCDIXEywEAAQA= @unknown INFO         \|   androidboot.qemu.avd_name=Quota_Phone_3 INFO         \|   androidboot.qemu.camera_hq_edge_processing=0 INFO         \|   androidboot.qemu.camera_protocol_ver=1 INFO         \|   androidboot.qemu.cpuvulkan.version=4202496 INFO         \|   androidboot.qemu.gltransport.drawFlushInterval=800 INFO         \|   androidboot.qemu.gltransport.name=pipe INFO         \|   androidboot.qemu.hwcodec.avcdec=2 INFO         \|   androidboot.qemu.hwcodec.hevcdec=2 INFO         \|   androidboot.qemu.hwcodec.vpxdec=2 INFO         \|   androidboot.qemu.settings.system.screen_off_timeout=2147483647 INFO         \|   androidboot.qemu.virtiowifi=1 INFO         \|   androidboot.qemu.vsync=60 INFO         \|   androidboot.serialno=EMULATOR36X2X12X0 INFO         \|   androidboot.vbmeta.digest=c1e86741137421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c INFO         \|   androidboot.vbmeta.hash_alg=sha256 INFO         \|   androidboot.vbmeta.size=6208 INFO         \|   androidboot.veritymode=enforcing WHPX on Windows 10.0.26300 detected. Windows Hypervisor Platform accelerator is operational INFO         \| Activated packet streamer for bluetooth emulation INFO         \| Monitoring duration of emulator setup. INFO         \| Setting display: 0 configuration to: 720x1280, dpi: 240x240  INFO         \| setDisplayActiveConfig 0 USER_INFO    \| Emulator is performing a full startup. This may take upto two minutes, or more. INFO         \| Wait for emulator (pid 31680) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)  WARNING      \| Not saving state: RAM not mapped as shared INFO         \| Saving snapshot 'default_boot' using 3 ms WARNING      \| Emulator client has not yet been configured.. Call configure me first!  |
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
| `emulator-5554` | Organizer | `Quota_Phone_1` | `8091` | visible window | **RUNNING** | `6` |
| `emulator-5556` | Guest (Marco) | `Quota_Phone_2` | `8092` | headless (`-no-window`) | **RUNNING** | `4` |
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `5` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `5` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `1` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=10752 MB`, `free_host_ram=13744 MB / 32561 MB`
- **RAM Warning:** WARNING: Estimated emulator RAM (14252 MB = 10752 MB guest + overhead) exceeds available host free RAM (13744 MB of 32561 MB total). Close unused apps or lower --guests / --guest-ram-mb.

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Emulator emulator-5558 exited unexpectedly (0):
c4jaDvRrHS64tWOFgl3kXN+te/eF32cWL6TZMc3T1u9RZ7rYQFbXAVXexFkieg2os7o+P0uN7iod8Tov6JjdReiQe7yS0ERSC8OFk8jc0tEpog21QMXaeFF6AgpjhBrLPo5WufQXmt4lWUCDIXEywEAAQA= @unknown
INFO         |   androidboot.qemu.avd_name=Quota_Phone_3
INFO         |   androidboot.qemu.camera_hq_edge_processing=0
INFO         |   androidboot.qemu.camera_protocol_ver=1
INFO         |   androidboot.qemu.cpuvulkan.version=4202496
INFO         |   androidboot.qemu.gltransport.drawFlushInterval=800
INFO         |   androidboot.qemu.gltransport.name=pipe
INFO         |   androidboot.qemu.hwcodec.avcdec=2
INFO         |   androidboot.qemu.hwcodec.hevcdec=2
INFO         |   androidboot.qemu.hwcodec.vpxdec=2
INFO         |   androidboot.qemu.settings.system.screen_off_timeout=2147483647
INFO         |   androidboot.qemu.virtiowifi=1
INFO         |   androidboot.qemu.vsync=60
INFO         |   androidboot.serialno=EMULATOR36X2X12X0
INFO         |   androidboot.vbmeta.digest=c1e86741137421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Wait for emulator (pid 31680) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 3 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!
`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140720Z.jsonl`

- `14:07:20.774Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=1024MB, batch=2
- `14:07:25.958Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (5183.9ms) — 10 AVDs on ports 8091..8100 | free_ram=13744MB
- `14:07:47.085Z` **`FAILED`** `emulator_boot`: stage_failed (21126.3ms) — Emulator emulator-5558 exited unexpectedly (0):
c4jaDvRrHS64tWOFgl3kXN+te/eF32cWL6TZMc3T1u9RZ7rYQFbXAVXexFkieg2os7o+P0uN7iod8Tov6JjdReiQe7yS0ERSC8OFk8jc0tEpog21QMXaeFF6AgpjhBrLPo5WufQXmt4lWUCDIXEywEAAQA= @unknown
INFO         |   androidboot.qemu.avd_name=Quota_Phone_3
INFO         |   androidboot.qemu.camera_hq_edge_processing=0
INFO         |   androidboot.qemu.camera_protocol_ver=1
INFO         |   androidboot.qemu.cpuvulkan.version=4202496
INFO         |   androidboot.qemu.gltransport.drawFlushInterval=800
INFO         |   androidboot.qemu.gltransport.name=pipe
INFO         |   androidboot.qemu.hwcodec.avcdec=2
INFO         |   androidboot.qemu.hwcodec.hevcdec=2
INFO         |   androidboot.qemu.hwcodec.vpxdec=2
INFO         |   androidboot.qemu.settings.system.screen_off_timeout=2147483647
INFO         |   androidboot.qemu.virtiowifi=1
INFO         |   androidboot.qemu.vsync=60
INFO         |   androidboot.serialno=EMULATOR36X2X12X0
INFO         |   androidboot.vbmeta.digest=c1e86741137421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Wait for emulator (pid 31680) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 3 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!

- `14:07:47.085Z` **`FAILED`** `pipeline`: e2e pipeline failed (26311.1ms) — Emulator emulator-5558 exited unexpectedly (0):
c4jaDvRrHS64tWOFgl3kXN+te/eF32cWL6TZMc3T1u9RZ7rYQFbXAVXexFkieg2os7o+P0uN7iod8Tov6JjdReiQe7yS0ERSC8OFk8jc0tEpog21QMXaeFF6AgpjhBrLPo5WufQXmt4lWUCDIXEywEAAQA= @unknown
INFO         |   androidboot.qemu.avd_name=Quota_Phone_3
INFO         |   androidboot.qemu.camera_hq_edge_processing=0
INFO         |   androidboot.qemu.camera_protocol_ver=1
INFO         |   androidboot.qemu.cpuvulkan.version=4202496
INFO         |   androidboot.qemu.gltransport.drawFlushInterval=800
INFO         |   androidboot.qemu.gltransport.name=pipe
INFO         |   androidboot.qemu.hwcodec.avcdec=2
INFO         |   androidboot.qemu.hwcodec.hevcdec=2
INFO         |   androidboot.qemu.hwcodec.vpxdec=2
INFO         |   androidboot.qemu.settings.system.screen_off_timeout=2147483647
INFO         |   androidboot.qemu.virtiowifi=1
INFO         |   androidboot.qemu.vsync=60
INFO         |   androidboot.serialno=EMULATOR36X2X12X0
INFO         |   androidboot.vbmeta.digest=c1e86741137421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Wait for emulator (pid 31680) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 3 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!

