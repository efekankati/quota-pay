#!/usr/bin/env python3
"""
Quota Pay — Full Infrastructure & Stack Auto-Destruction Engine (delegating to `tf_agent`).
"""

from __future__ import annotations

import argparse
import os
import socket
import subprocess
import sys
from pathlib import Path
from typing import Optional

from tf_agent import TerraformAgentEngine

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))


def load_env() -> None:
    env_file = PROJECT_ROOT / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k and k not in os.environ:
                    os.environ[k] = v


def is_host_reachable(ip: str, port: int = 22, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except (socket.timeout, OSError):
        return False


def stop_local_processes(dry_run: bool = False) -> None:
    print("\n[1/3] Cleaning up local processes (AI proxy, etc.)...")
    if dry_run:
        print("   [DRY-RUN] Would terminate processes listening on :3000.")
        return
    try:
        netstat_out = subprocess.check_output(
            "netstat -ano | findstr :3000 | findstr LISTENING",
            shell=True,
            text=True,
            stderr=subprocess.DEVNULL,
        )
        pids = {
            line.strip().split()[-1]
            for line in netstat_out.strip().splitlines()
            if len(line.strip().split()) >= 5
        }
        for pid in pids:
            if pid and pid != "0":
                subprocess.run(f"taskkill /F /PID {pid}", shell=True, capture_output=True)
    except Exception:
        pass
    print("   Local dev processes cleared.")


def destroy_proxmox_edge(purge_container: bool = False, dry_run: bool = False) -> None:
    print("\n[2/3] Teardown Proxmox Edge Node (Container 101)...")
    pve_ip = os.environ.get("PROXMOX_HOST", "192.168.178.125")
    if dry_run:
        print(f"   [DRY-RUN] Would stop Docker Compose on Container 101 ({pve_ip}).")
        return
    if not is_host_reachable(pve_ip, port=22, timeout=1.5):
        print(f"   Proxmox host ({pve_ip}) unreachable; edge stack skipped.")
        return

    try:
        subprocess.run(
            f'ssh -o StrictHostKeyChecking=no -o ConnectTimeout=3 root@{pve_ip} '
            '"pct exec 101 -- docker compose -f /opt/quota-pay/docker/docker-compose.edge.yml down -v"',
            shell=True,
            capture_output=True,
            timeout=20,
        )
        subprocess.run(
            f'ssh -o StrictHostKeyChecking=no -o ConnectTimeout=3 root@{pve_ip} "pct stop 101"',
            shell=True,
            capture_output=True,
            timeout=15,
        )
        if purge_container:
            subprocess.run(
                f'ssh -o StrictHostKeyChecking=no -o ConnectTimeout=3 root@{pve_ip} "pct destroy 101"',
                shell=True,
                capture_output=True,
                timeout=15,
            )
    except Exception as exc:
        print(f"   Notice while stopping Edge node: {exc}")


def destroy_aws_cloud(dry_run: bool = False) -> None:
    print("\n[3/3] Teardown AWS Cloud Spot Infrastructure via tf-agent...")
    engine = TerraformAgentEngine.from_manifest(PROJECT_ROOT / "tf-agent.manifest.yaml")
    res = engine.destroy(auto_approve=True, dry_run=dry_run, reason="destroy_all.py teardown")
    print(f"   tf-agent destroy: success={res.success} dry_run={res.dry_run}")


def main(argv: Optional[list[str]] = None) -> None:
    parser = argparse.ArgumentParser(description="Full auto-destruction for Quota Pay")
    parser.add_argument("--purge-edge-container", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    load_env()
    stop_local_processes(dry_run=args.dry_run)
    destroy_proxmox_edge(purge_container=args.purge_edge_container, dry_run=args.dry_run)
    destroy_aws_cloud(dry_run=args.dry_run)
    print("\nTEARDOWN COMPLETE.")


if __name__ == "__main__":
    main()
