#!/usr/bin/env python3
"""
Quota Pay — Session Guard & Dead Man's Switch Controller (backed by `tf_agent`).
"""

from __future__ import annotations

import atexit
import ctypes
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

from tf_agent import AppManifest, CostGuard, WorkspaceManager

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

DESTROY_SCRIPT = PROJECT_ROOT / "scripts" / "destroy_all.py"
_TEARDOWN_CALLED = False


def execute_teardown(reason: str = "Session ended") -> None:
    global _TEARDOWN_CALLED
    if _TEARDOWN_CALLED:
        return
    _TEARDOWN_CALLED = True
    print(f"\n\n[Session Guard] Triggering full auto-destruction ({reason})...")
    try:
        subprocess.run([sys.executable, str(DESTROY_SCRIPT)], check=False)
    except Exception as exc:
        print(f"Error during teardown: {exc}")


atexit.register(execute_teardown, reason="Process exit")


def signal_handler(signum, frame) -> None:
    execute_teardown(reason=f"Signal {signum}")
    sys.exit(0)


signal.signal(signal.SIGINT, signal_handler)
signal.signal(signal.SIGTERM, signal_handler)

if sys.platform == "win32":
    HandlerRoutine = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_ulong)

    def console_ctrl_handler(ctrl_type):
        execute_teardown(reason=f"Console Event {ctrl_type}")
        return True

    _global_handler = HandlerRoutine(console_ctrl_handler)
    ctypes.windll.kernel32.SetConsoleCtrlHandler(_global_handler, True)


def resolve_targets():
    cloud_ip = os.environ.get("CLOUD_IP")
    edge_ip = os.environ.get("EDGE_IP") or "192.168.178.128"
    if cloud_ip:
        return cloud_ip, edge_ip
    try:
        manifest = AppManifest.from_file(PROJECT_ROOT / "tf-agent.manifest.yaml")
        meta = WorkspaceManager().read_meta(manifest.app_id, manifest.env)
        endpoints = meta.get("endpoints") or {}
        return endpoints.get("cloud_ip"), endpoints.get("edge_ip") or edge_ip
    except Exception:
        return None, edge_ip


def ping_heartbeat(cloud_ip, edge_ip: str) -> None:
    targets = [f"http://{edge_ip}/api/heartbeat", "http://localhost:3000/api/heartbeat"]
    if cloud_ip:
        targets.insert(0, f"http://{cloud_ip}:3000/api/heartbeat")
    for url in targets:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, method="GET"), timeout=1.5):
                pass
        except Exception:
            pass


def main() -> None:
    manifest = AppManifest.from_file(PROJECT_ROOT / "tf-agent.manifest.yaml")
    guard = CostGuard(manifest=manifest, poll_interval_sec=60.0)
    guard.start_background_thread()
    cloud_ip, edge_ip = resolve_targets()

    print("=" * 70)
    print("QUOTA PAY SESSION GUARD + TF-AGENT COSTGUARD")
    print(f"  Cloud Target : {cloud_ip or 'none'}")
    print(f"  Edge Target  : {edge_ip}")
    print("  Type 'q' or 'exit' to destroy and exit.")
    print("=" * 70)

    def heartbeat_loop() -> None:
        while not _TEARDOWN_CALLED:
            ping_heartbeat(cloud_ip, edge_ip)
            time.sleep(25)

    threading.Thread(target=heartbeat_loop, daemon=True).start()
    try:
        while not _TEARDOWN_CALLED:
            user_input = input("quota-session [running] > ").strip().lower()
            if user_input in ("q", "quit", "exit", "destroy", "stop"):
                execute_teardown(reason="Operator requested exit")
                break
    except (KeyboardInterrupt, EOFError):
        execute_teardown(reason="KeyboardInterrupt")
    finally:
        guard.stop()
    sys.exit(0)


if __name__ == "__main__":
    main()
