"""
Thin delegating wrapper for Quota Pay AgenticOrchestrator backed by `tf_agent`.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from tf_agent import AppManifest, TerraformAgentEngine

from .figaro_adapter import FigaroPlacementAdapter
from .figaro_connector import FigaroConnector
from .schema import (
    ClusterTelemetrySnapshot,
    OptimizationConstraints,
    PlacementDecision,
    PlacementPlan,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


class AgenticOrchestrator:
    """Delegates prompt-based planning + multi-agent council + gate to `tf_agent`."""

    def __init__(self, project_root: Optional[Path] = None) -> None:
        self.project_root = Path(project_root).resolve() if project_root else PROJECT_ROOT
        self.connector = FigaroConnector()
        self.manifest = AppManifest.from_file(self.project_root / "tf-agent.manifest.yaml")

    def _write_audit_report(
        self,
        prompt: str,
        telemetry: ClusterTelemetrySnapshot,
        constraints: OptimizationConstraints,
        decision: PlacementDecision,
        plan: PlacementPlan,
        reasoning: str,
        engine_used: str,
        output_report_path: Optional[Path] = None,
    ) -> Path:
        report_path = output_report_path or (self.project_root / "docs" / "last_agent_decision.md")
        report_path.parent.mkdir(parents=True, exist_ok=True)
        tfvars_payload = json.dumps(plan.to_terraform_vars(), indent=2)
        md = f"""# Quota Pay — Agentic Orchestrator Decision Audit

**Generated At:** `{datetime.now(timezone.utc).isoformat()}`  
**Reasoning Engine:** `{engine_used}`  
**Selected Scenario:** `{plan.scenario}`  

---

## 1. Operator Prompt
> {prompt}

---

## 2. Agent Reasoning
{reasoning}

---

## 3. Live Cluster Telemetry Snapshot
```json
{json.dumps(telemetry.model_dump(), indent=2)}
```

---

## 4. Extracted Optimization Constraints
```json
{json.dumps(constraints.model_dump(), indent=2)}
```

---

## 5. Synthesized FIGARO Placement Decision
```json
{json.dumps(decision.model_dump(), indent=2)}
```

---

## 6. Serialized Terraform Inputs (`generated.tfvars.json`)
```json
{tfvars_payload}
```
"""
        report_path.write_text(md, encoding="utf-8")
        return report_path

    def plan_from_prompt(
        self,
        prompt: str,
        telemetry: Optional[ClusterTelemetrySnapshot] = None,
        use_live_llm: bool = True,
        output_report_path: Optional[Path] = None,
    ) -> Dict[str, Any]:
        active_telemetry = telemetry or self.connector.collect_live_telemetry()
        engine = TerraformAgentEngine(
            manifest=self.manifest,
            enable_llm=use_live_llm,
        )
        outcome = engine.plan(
            prompt=prompt,
            telemetry={
                "proxmox_reachable": active_telemetry.proxmox_reachable,
                "proxmox_available_cores": active_telemetry.proxmox_available_cores,
                "proxmox_available_memory_mb": active_telemetry.proxmox_available_memory_mb,
                "current_spend_usd": active_telemetry.current_token_spend_usd,
            },
        )
        if outcome.plan is None:
            raise RuntimeError(f"Agent planning rejected: {outcome.rejection_reasons}")

        plan = FigaroPlacementAdapter.parse_output(outcome.plan.model_dump(mode="json"))
        if os.environ.get("FIGARO_MODE", "mock").strip().lower() != "mock":
            constraints = OptimizationConstraints(
                max_hourly_budget_usd=self.manifest.budget.max_hourly_usd,
                allow_cloud_burst=self.manifest.budget.allow_cloud_burst,
                prefer_edge=(plan.scenario != "cloud_burst"),
            )
            plan = self.connector.solve(constraints=constraints, telemetry=active_telemetry)
        else:
            constraints = OptimizationConstraints(
                max_hourly_budget_usd=(
                    0.0 if plan.scenario == "all_edge" else self.manifest.budget.max_hourly_usd
                ),
                allow_cloud_burst=(plan.scenario != "all_edge"),
                prefer_edge=(plan.scenario != "cloud_burst"),
            )

        decision = PlacementDecision(
            decision_id=f"tf-agent-{plan.scenario}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}",
            algorithm="tf-agent-langgraph",
            objective=constraints.objective,
            scenario=plan.scenario,
            allocations=[
                {"node_id": nid, **node.model_dump()} for nid, node in plan.nodes.items()
            ],
            estimated_cost_usd_hourly=float(outcome.plan.estimated_cost_usd_hourly or 0.0),
            estimated_latency_ms=float(outcome.plan.estimated_latency_ms or 15.0),
            notes=str(outcome.architect_report.get("summary") or "tf-agent multi-agent council"),
        )
        reasoning = str(outcome.architect_report.get("summary") or decision.notes)
        engine_used = str(outcome.plan.metadata.get("planner") or "tf-agent")

        report_path = self._write_audit_report(
            prompt=prompt,
            telemetry=active_telemetry,
            constraints=constraints,
            decision=decision,
            plan=plan,
            reasoning=reasoning,
            engine_used=engine_used,
            output_report_path=output_report_path,
        )

        return {
            "prompt": prompt,
            "telemetry": active_telemetry,
            "constraints": constraints,
            "decision": decision,
            "plan": plan,
            "reasoning": reasoning,
            "engine_used": engine_used,
            "report_path": report_path,
            "tf_agent_outcome": outcome.to_dict(),
        }
