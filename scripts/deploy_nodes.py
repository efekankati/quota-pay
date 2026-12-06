#!/usr/bin/env python3
"""
Quota Pay — Multi-Node Orchestration Deployment Script (thin wrapper over `tf_agent`).
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from tf_agent import AppManifest, PlacementPlan, TerraformAgentEngine

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from src.orchestrator.actuator import TerraformActuator
from src.orchestrator.agent_orchestrator import AgenticOrchestrator
from src.orchestrator.figaro_adapter import FigaroPlacementAdapter
from src.orchestrator.figaro_connector import FigaroConnector


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Deploy Quota Pay across Proxmox VE Edge and AWS Cloud Spot"
    )
    parser.add_argument("--scenario", choices=["hybrid", "all_edge", "cloud_burst"], default="hybrid")
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--destroy", action="store_true")
    parser.add_argument("--purge-edge-container", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--prompt", type=str, default=None)
    parser.add_argument("--edge-ip", default="192.168.178.128")
    parser.add_argument("--cloud-ip", default="15.160.125.0")
    parser.add_argument("--use-existing-edge", action="store_true")
    args = parser.parse_args()

    actuator = TerraformActuator(project_root=PROJECT_ROOT)
    actuator.load_root_dotenv()

    if args.destroy:
        from scripts.destroy_all import main as destroy_main

        sub_args = []
        if args.purge_edge_container:
            sub_args.append("--purge-edge-container")
        if args.dry_run:
            sub_args.append("--dry-run")
        destroy_main(sub_args)
        return

    manifest = AppManifest.from_file(PROJECT_ROOT / "tf-agent.manifest.yaml")
    manifest.infra.default_edge_ip = args.edge_ip
    manifest.infra.default_cloud_ip = args.cloud_ip
    engine = TerraformAgentEngine(manifest=manifest)

    print("=" * 70)
    print("QUOTA PAY MULTI-NODE ORCHESTRATION PIPELINE (tf-agent)")
    print(f"  App / Env       : {manifest.app_id} / {manifest.env}")
    print(f"  Mode            : {'PREPARE ONLY' if args.prepare_only or not args.apply else ('DRY-RUN' if args.dry_run else 'LIVE APPLY')}")
    print("=" * 70)

    if args.prompt:
        agent = AgenticOrchestrator(project_root=PROJECT_ROOT)
        agent_out = agent.plan_from_prompt(args.prompt)
        quota_plan = agent_out["plan"]
        generic_plan = PlacementPlan.from_figaro_decision(
            {"scenario": quota_plan.scenario, "nodes": {k: v.model_dump() for k, v in quota_plan.nodes.items()}},
            manifest=manifest,
        )
    elif os.getenv("FIGARO_MODE", "mock").strip().lower() != "mock":
        quota_plan = FigaroConnector().solve()
        generic_plan = PlacementPlan.from_figaro_decision(
            {"scenario": quota_plan.scenario, "nodes": {k: v.model_dump() for k, v in quota_plan.nodes.items()}},
            manifest=manifest,
        )
    else:
        quota_plan = FigaroPlacementAdapter.generate_mock_plan(scenario=args.scenario)
        generic_plan = PlacementPlan.from_figaro_decision(
            {"scenario": quota_plan.scenario, "nodes": {k: v.model_dump() for k, v in quota_plan.nodes.items()}},
            manifest=manifest,
        )

    if args.prepare_only or not args.apply:
        tfvars_path = engine.runner.export_tfvars(
            manifest,
            generic_plan,
            exclude_proxmox=args.use_existing_edge,
        )
        outcome = engine.plan(decision=generic_plan)
        print(f"Serialized Terraform tfvars : {tfvars_path}")
        print(f"Multi-Agent Review & Gate   : approved={outcome.approved} status={outcome.status}")
        if not outcome.approved:
            print(f"Rejection reasons: {outcome.rejection_reasons}", file=sys.stderr)
            sys.exit(1)
        return

    outcome = engine.apply(
        plan=generic_plan,
        auto_approve=True,
        dry_run=args.dry_run,
        exclude_proxmox=args.use_existing_edge,
    )
    if not outcome.approved or outcome.status == "failed":
        print(f"Deployment failed: {outcome.rejection_reasons or outcome.terraform_result}", file=sys.stderr)
        sys.exit(1)

    print(f"Deployment status={outcome.status} endpoints={outcome.endpoints}")


if __name__ == "__main__":
    main()
