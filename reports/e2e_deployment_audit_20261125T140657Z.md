# Quota Pay — Multi-Emulator Android Deployment & E2E Audit Report

- **Run ID:** `e2e-018d87b129`
- **Status:** `FAILED`
- **Diners:** `1 Organizer + 9 Guest(s) (10 total)`
- **Window Mode:** `HEADLESS GUESTS`
- **Random Seed:** `1795615617`
- **Total Duration:** `59.09s`
- **Telemetry Overhead:** `3.970ms`
- **JSON Report:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_10_android_phones_20261125T140657Z.json`
- **State Timeline:** `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140657Z.jsonl`

---

## 1. Deployment & E2E Process Stage Summary

| Stage | Status | Duration | Retries | Final Action / Output |
| --- | --- | ---: | ---: | --- |
| 1. Fleet & Metro Bootstrap | **PASSED** | `8520.0ms` | `0` | host infrastructure ready — 10 AVDs on ports 8091..8100 \| free_ram=19879MB |
| 2. Emulator Boot & ADB Ready | **FAILED** | `37898.4ms` | `0` | stage_failed — Emulator emulator-5558 exited unexpectedly (0): 7421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c INFO         \|   androidboot.vbmeta.hash_alg=sha256 INFO         \|   androidboot.vbmeta.size=6208 INFO         \|   androidboot.veritymode=enforcing WHPX on Windows 10.0.26300 detected. Windows Hypervisor Platform accelerator is operational netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:100 - netsim artifacts path: "C:\\Users\\efeka\\AppData\\Local\\Temp\\netsimd" netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:103 - NetsimdArgs {     fd_startup_str: None,     no_cli_ui: true,     no_web_ui: true,     pcap: false,     disable_address_reuse: false,     hci_port: None,     connector_instance: None,     instance: None,     logtostderr: false,     dev: false,     forward_host_mdns: false,     vsock: None,     config: None,     host_dns: Some(         "8.8.8.8,1.1.1.1",     ),     http_proxy: None,     wifi_tap: None,     wifi: None,     test_beacons: false,     no_test_beacons: false,     no_shutdown: false,     verbose: false,     version: false,     debug: DebugArgs {         debug_no_traffic: false,         debug_no_network: false,         debug_no_wmedium: false,         debug_no_mdns_wmedium: false,         debug_no_guest_to_host_mdns: false,     },     rssi: None, } INFO         \| Monitoring duration of emulator setup. INFO         \| Setting display: 0 configuration to: 720x1280, dpi: 240x240  INFO         \| setDisplayActiveConfig 0 USER_INFO    \| Emulator is performing a full startup. This may take upto two minutes, or more. INFO         \| Activated packet streamer for bluetooth emulation INFO         \| Wait for emulator (pid 21000) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)  WARNING      \| Not saving state: RAM not mapped as shared INFO         \| Saving snapshot 'default_boot' using 2 ms WARNING      \| Emulator client has not yet been configured.. Call configure me first!  |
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
| `emulator-5558` | Guest (Sara) | `Quota_Phone_3` | `8093` | headless (`-no-window`) | **RUNNING** | `4` |
| `emulator-5560` | Guest (Elena) | `Quota_Phone_4` | `8094` | headless (`-no-window`) | **RUNNING** | `4` |
| `emulator-5562` | Guest (Davide) | `Quota_Phone_5` | `8095` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5564` | Guest (Giulia) | `Quota_Phone_6` | `8096` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5566` | Guest (Luca) | `Quota_Phone_7` | `8097` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5568` | Guest (Chiara) | `Quota_Phone_8` | `8098` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5570` | Guest (Matteo) | `Quota_Phone_9` | `8099` | headless (`-no-window`) | **RUNNING** | `1` |
| `emulator-5572` | Guest (Sofia) | `Quota_Phone_10` | `8100` | headless (`-no-window`) | **RUNNING** | `1` |

### Hardware, RAM & Logcat Memory Health

- **Pre-Flight Check:** `accel=WHPX(10.0.26300) is installed and usable.`, `requested_guest_ram=10752 MB`, `free_host_ram=19879 MB / 32561 MB`

---

## 3. Conflict Handling & Sync Verification

- _Conflict barrier assertions not reached or no conflict events recorded._

---

## 4. Final Settlement & Math Reconciliation (Phone 1 Live UI vs Supabase)

- **Failure Error:** `Emulator emulator-5558 exited unexpectedly (0):
7421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:100 - netsim artifacts path: "C:\\Users\\efeka\\AppData\\Local\\Temp\\netsimd"
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:103 - NetsimdArgs {
    fd_startup_str: None,
    no_cli_ui: true,
    no_web_ui: true,
    pcap: false,
    disable_address_reuse: false,
    hci_port: None,
    connector_instance: None,
    instance: None,
    logtostderr: false,
    dev: false,
    forward_host_mdns: false,
    vsock: None,
    config: None,
    host_dns: Some(
        "8.8.8.8,1.1.1.1",
    ),
    http_proxy: None,
    wifi_tap: None,
    wifi: None,
    test_beacons: false,
    no_test_beacons: false,
    no_shutdown: false,
    verbose: false,
    version: false,
    debug: DebugArgs {
        debug_no_traffic: false,
        debug_no_network: false,
        debug_no_wmedium: false,
        debug_no_mdns_wmedium: false,
        debug_no_guest_to_host_mdns: false,
    },
    rssi: None,
}
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Wait for emulator (pid 21000) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 2 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!
`

---

## 5. Full Process Event Timeline

- Full append-only JSONL stream: `C:\Users\efeka\.gemini\antigravity-ide\scratch\quota\reports\e2e_state_timeline_20261125T140657Z.jsonl`

- `14:06:57.570Z` **`RUNNING`** `pipeline`: starting 10-phone E2E pipeline — diners=1+9, mode=headless, guest_ram=1024MB, batch=2
- `14:07:06.090Z` **`PASSED`** `fleet_bootstrap`: host infrastructure ready (8520.0ms) — 10 AVDs on ports 8091..8100 | free_ram=19879MB
- `14:07:43.989Z` **`FAILED`** `emulator_boot`: stage_failed (37898.4ms) — Emulator emulator-5558 exited unexpectedly (0):
7421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:100 - netsim artifacts path: "C:\\Users\\efeka\\AppData\\Local\\Temp\\netsimd"
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:103 - NetsimdArgs {
    fd_startup_str: None,
    no_cli_ui: true,
    no_web_ui: true,
    pcap: false,
    disable_address_reuse: false,
    hci_port: None,
    connector_instance: None,
    instance: None,
    logtostderr: false,
    dev: false,
    forward_host_mdns: false,
    vsock: None,
    config: None,
    host_dns: Some(
        "8.8.8.8,1.1.1.1",
    ),
    http_proxy: None,
    wifi_tap: None,
    wifi: None,
    test_beacons: false,
    no_test_beacons: false,
    no_shutdown: false,
    verbose: false,
    version: false,
    debug: DebugArgs {
        debug_no_traffic: false,
        debug_no_network: false,
        debug_no_wmedium: false,
        debug_no_mdns_wmedium: false,
        debug_no_guest_to_host_mdns: false,
    },
    rssi: None,
}
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Wait for emulator (pid 21000) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 2 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!

- `14:07:43.989Z` **`FAILED`** `pipeline`: e2e pipeline failed (46419.0ms) — Emulator emulator-5558 exited unexpectedly (0):
7421a70899921b4089e01ff7304ecf34b38de16f7fe1a9bcca0f4c
INFO         |   androidboot.vbmeta.hash_alg=sha256
INFO         |   androidboot.vbmeta.size=6208
INFO         |   androidboot.veritymode=enforcing
WHPX on Windows 10.0.26300 detected.
Windows Hypervisor Platform accelerator is operational
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:100 - netsim artifacts path: "C:\\Users\\efeka\\AppData\\Local\\Temp\\netsimd"
netsimd I 11-25 14:07:26.691 daemon\src\rust_main.rs:103 - NetsimdArgs {
    fd_startup_str: None,
    no_cli_ui: true,
    no_web_ui: true,
    pcap: false,
    disable_address_reuse: false,
    hci_port: None,
    connector_instance: None,
    instance: None,
    logtostderr: false,
    dev: false,
    forward_host_mdns: false,
    vsock: None,
    config: None,
    host_dns: Some(
        "8.8.8.8,1.1.1.1",
    ),
    http_proxy: None,
    wifi_tap: None,
    wifi: None,
    test_beacons: false,
    no_test_beacons: false,
    no_shutdown: false,
    verbose: false,
    version: false,
    debug: DebugArgs {
        debug_no_traffic: false,
        debug_no_network: false,
        debug_no_wmedium: false,
        debug_no_mdns_wmedium: false,
        debug_no_guest_to_host_mdns: false,
    },
    rssi: None,
}
INFO         | Monitoring duration of emulator setup.
INFO         | Setting display: 0 configuration to: 720x1280, dpi: 240x240 
INFO         | setDisplayActiveConfig 0
USER_INFO    | Emulator is performing a full startup. This may take upto two minutes, or more.
INFO         | Activated packet streamer for bluetooth emulation
INFO         | Wait for emulator (pid 21000) 20 seconds to shutdown gracefully before kill;you can set environment variable ANDROID_EMULATOR_WAIT_TIME_BEFORE_KILL(in seconds) to change the default value (20 seconds)

WARNING      | Not saving state: RAM not mapped as shared
INFO         | Saving snapshot 'default_boot' using 2 ms
WARNING      | Emulator client has not yet been configured.. Call configure me first!

