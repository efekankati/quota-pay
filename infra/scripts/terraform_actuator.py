#!/usr/bin/env python3
"""
Quota Pay — Autonomous Terraform Actuator wrapper delegating to `tf_agent`.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

from tf_agent import PlacementPlan, TerraformAgentEngine

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
MANIFEST_PATH = PROJECT_ROOT / "tf-agent.manifest.yaml"


def deploy_spot_instance(dry_run: bool = False) -> Dict[str, Any]:
    timestamp = datetime.now(timezone.utc).isoformat()
    engine = TerraformAgentEngine.from_manifest(MANIFEST_PATH)
    plan = PlacementPlan(
        app_id=engine.manifest.app_id,
        scenario="cloud_burst",
        nodes={
            "cloud-spot-01": {
                "target_provider": "aws",
                "target_node": f"{engine.manifest.infra.aws_region}a",
                "cpu_cores": 2,
                "memory_mb": 2048,
                "services": ["quota-ingress", "quota-web-frontend", "quota-ai-proxy"],
            }
        },
        estimated_cost_usd_hourly=engine.manifest.infra.aws_spot_hourly_rate_usd,
    )
    outcome = engine.apply(plan=plan, auto_approve=True, dry_run=dry_run)
    if not outcome.approved or outcome.status == "failed":
        raise RuntimeError(f"Spot deployment failed: {outcome.rejection_reasons or outcome.terraform_result}")

    cloud_ip = outcome.endpoints.get("cloud_ip")
    return {
        "status": "deployed" if not dry_run else "dry_run",
        "region": engine.manifest.infra.aws_region,
        "timestamp": timestamp,
        "server_public_ip": cloud_ip,
        "guest_share_origin": f"http://{cloud_ip}.sslip.io" if cloud_ip else None,
        "endpoints": outcome.endpoints,
    }


def emergency_destroy(reason: str, dry_run: bool = False) -> Dict[str, Any]:
    timestamp = datetime.now(timezone.utc).isoformat()
    engine = TerraformAgentEngine.from_manifest(MANIFEST_PATH)
    res = engine.destroy(auto_approve=True, dry_run=dry_run, reason=reason)
    if not res.success:
        raise RuntimeError(f"terraform destroy failed (exit {res.returncode}): {res.stderr}")
    return {
        "status": "destroyed",
        "reason": reason,
        "region": engine.manifest.infra.aws_region,
        "hourly_cost_usd": 0.0,
        "dry_run": dry_run,
        "timestamp": timestamp,
    }


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "status"
    is_dry = "--dry-run" in sys.argv
    if action in ("up", "deploy"):
        print(json.dumps(deploy_spot_instance(dry_run=is_dry), indent=2))
    elif action == "destroy":
        reason_arg = (
            sys.argv[2]
            if len(sys.argv) > 2 and not sys.argv[2].startswith("--")
            else "Manual operator teardown"
        )
        print(json.dumps(emergency_destroy(reason_arg, dry_run=is_dry), indent=2))
    else:
        print("Usage: python terraform_actuator.py [deploy|destroy] [reason] [--dry-run]")
