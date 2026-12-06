#!/usr/bin/env python3
"""
Quota Pay — Autonomous FinOps Monetary Circuit Breaker wrapper delegating to `tf_agent.CostGuard`.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Dict, Optional

from tf_agent import AppManifest, CostGuard

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
MANIFEST_PATH = PROJECT_ROOT / "tf-agent.manifest.yaml"


def load_dotenv_file() -> None:
    manifest = AppManifest.from_file(MANIFEST_PATH)
    for k, v in manifest.load_host_dotenv().items():
        if k not in os.environ:
            os.environ[k] = v


class CostGuardMonitor:
    """Backward-compatible wrapper around `tf_agent.CostGuard`."""

    def __init__(
        self,
        max_budget_usd: float = 5.00,
        spot_hourly_rate_usd: float = 0.005,
        poll_interval_sec: float = 15.0,
        dry_run: bool = False,
    ) -> None:
        manifest = AppManifest.from_file(MANIFEST_PATH)
        manifest.budget.max_total_usd = float(
            os.environ.get("FINOPS_HARD_CAP_USD", os.environ.get("AI_MAX_BUDGET_USD", max_budget_usd))
        )
        manifest.budget.spot_hourly_rate_usd = float(
            os.environ.get("SPOT_HOURLY_RATE_USD", spot_hourly_rate_usd)
        )
        self._guard = CostGuard(
            manifest=manifest,
            poll_interval_sec=poll_interval_sec,
            dry_run=dry_run,
        )

    @property
    def circuit_tripped(self) -> bool:
        return self._guard.circuit_tripped

    def evaluate_budget(
        self,
        simulated_token_cost_usd: Optional[float] = None,
        simulated_uptime_hours: Optional[float] = None,
    ) -> Dict[str, object]:
        snap = self._guard.evaluate(
            simulated_probe_cost_usd=simulated_token_cost_usd,
            simulated_uptime_hours=simulated_uptime_hours,
        )
        return snap.to_dict()

    def start_background_thread(self):
        return self._guard.start_background_thread()

    def stop(self) -> None:
        self._guard.stop()


if __name__ == "__main__":
    load_dotenv_file()
    is_dry = "--dry-run" in sys.argv
    is_once = "--once" in sys.argv
    guard = CostGuardMonitor(dry_run=is_dry)
    if is_once:
        print(json.dumps(guard.evaluate_budget(), indent=2))
    else:
        thread = guard.start_background_thread()
        try:
            while thread.is_alive():
                time.sleep(1.0)
        except KeyboardInterrupt:
            guard.stop()
