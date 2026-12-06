"""
Thin delegating wrapper for Quota Pay TerraformActuator backed by `tf_agent`.
Preserves backward-compatible method signatures while isolating state and
delegating lifecycle + hooks to `terraform-agentic-applier`.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, Optional

from tf_agent import (
    AppManifest,
    HookContext,
    HookExecutor,
    PlacementPlan as GenericPlacementPlan,
    TerraformAgentEngine,
    TerraformRunner,
    WorkspaceManager,
)
from tf_agent.hooks.dotenv_bindings import run_dotenv_binding_hook
from tf_agent.hooks.proxmox_lxc_sync import run_proxmox_lxc_sync_hook
from tf_agent.hooks.webhook_registry import run_webhook_registry_hook

from .schema import PlacementPlan


def _to_generic_plan(plan: PlacementPlan, manifest: AppManifest) -> GenericPlacementPlan:
    return GenericPlacementPlan.model_validate(
        {
            "version": plan.version,
            "app_id": manifest.app_id,
            "scenario": plan.scenario,
            "nodes": {
                k: {
                    "target_provider": v.target_provider,
                    "target_node": v.target_node,
                    "cpu_cores": v.cpu_cores,
                    "memory_mb": v.memory_mb,
                    "services": [s if isinstance(s, str) else s.value for s in v.services],
                    "compose_target": v.compose_target,
                    "ip_address": v.ip_address,
                    "metadata": v.metadata,
                }
                for k, v in plan.nodes.items()
            },
            "metadata": plan.metadata,
            "created_at": plan.created_at,
        }
    )


class TerraformActuator:
    """Backward-compatible facade delegating to `tf_agent`."""

    def __init__(self, project_root: Optional[Path] = None) -> None:
        if project_root is None:
            self.project_root = Path(__file__).resolve().parent.parent.parent
        else:
            self.project_root = Path(project_root).resolve()

        self.infra_dir = self.project_root / "infra"
        self.docker_dir = self.project_root / "docker"
        self.manifest_path = self.project_root / "tf-agent.manifest.yaml"
        self.manifest = AppManifest.from_file(self.manifest_path)
        self.workspace_manager = WorkspaceManager()
        self.runner = TerraformRunner(workspace_manager=self.workspace_manager)
        self.engine = TerraformAgentEngine(
            manifest=self.manifest,
            workspace_home=self.workspace_manager.home_dir,
            runner=self.runner,
        )

    def load_root_dotenv(self) -> Dict[str, str]:
        env_map = self.manifest.load_host_dotenv()
        for k, v in env_map.items():
            if not os.environ.get(k):
                os.environ[k] = v
        return env_map

    def export_tfvars_json(
        self,
        plan: PlacementPlan,
        output_path: Optional[Path] = None,
        exclude_proxmox: bool = False,
    ) -> Path:
        generic_plan = _to_generic_plan(plan, self.manifest)
        ws_tfvars = self.runner.export_tfvars(
            self.manifest,
            generic_plan,
            exclude_proxmox=exclude_proxmox,
        )
        if output_path is not None:
            target = Path(output_path)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(ws_tfvars.read_text(encoding="utf-8"), encoding="utf-8")
            return target
        return ws_tfvars

    def generate_placement_env(
        self,
        plan: PlacementPlan,
        edge_ip: str = "192.168.178.128",
        cloud_ip: str = "15.160.125.0",
        output_path: Optional[Path] = None,
        gemini_api_key: str = "",
        supabase_url: str = "https://nnamvsnorjbsruwhkker.supabase.co",
        supabase_anon_key: str = "",
    ) -> Path:
        generic_plan = _to_generic_plan(plan, self.manifest)
        extra_env: Dict[str, str] = {}
        if gemini_api_key:
            extra_env["GEMINI_API_KEY"] = gemini_api_key
        if supabase_url:
            extra_env["SUPABASE_URL"] = supabase_url
        if supabase_anon_key:
            extra_env["SUPABASE_ANON_KEY"] = supabase_anon_key

        ctx = HookContext(
            manifest=self.manifest,
            plan=generic_plan,
            endpoints={"edge_ip": edge_ip, "cloud_ip": cloud_ip},
            dry_run=False,
            base_dir=self.project_root,
            extra_env=extra_env,
        )
        env_map = self.manifest.build_interpolation_env(extra_env=extra_env)
        _, secrets = self.manifest.resolve_env_passthrough(extra_env=extra_env)

        for cfg in self.manifest.hooks.dotenv_bindings:
            if cfg.name == "docker-placement-env":
                target_cfg = cfg.model_copy(
                    update={"path": str(output_path) if output_path else cfg.path}
                )
                run_dotenv_binding_hook(target_cfg, ctx, env_map, secrets)
                return (
                    Path(target_cfg.path)
                    if Path(target_cfg.path).is_absolute()
                    else (self.project_root / target_cfg.path).resolve()
                )
        return self.docker_dir / ".env.placement"

    def init(self) -> Dict[str, Any]:
        return self.runner.init(self.manifest, backend=True).to_dict()

    def validate(self) -> Dict[str, Any]:
        ws = self.workspace_manager.ensure_workspace(self.manifest.app_id, self.manifest.env)
        if not (ws.hcl_root / ".terraform").is_dir():
            init_res = self.runner.init(self.manifest, backend=False)
            if not init_res.success:
                return init_res.to_dict()
        return self.runner.validate(self.manifest).to_dict()

    def plan(self, var_file: Optional[str] = None) -> Dict[str, Any]:
        return self.runner.plan(self.manifest).to_dict()

    def apply(self, var_file: Optional[str] = None, auto_approve: bool = True) -> Dict[str, Any]:
        return self.runner.apply(self.manifest, auto_approve=auto_approve).to_dict()

    def destroy(self, var_file: Optional[str] = None, auto_approve: bool = True) -> Dict[str, Any]:
        return self.runner.destroy(
            self.manifest.app_id,
            self.manifest.env,
            manifest=self.manifest,
            auto_approve=auto_approve,
        ).to_dict()

    def get_topology(self) -> Dict[str, Any]:
        return self.runner.output(self.manifest.app_id, self.manifest.env, manifest=self.manifest)

    def resolve_live_ips_from_topology(
        self,
        default_edge_ip: str = "192.168.178.128",
        default_cloud_ip: str = "15.160.125.0",
    ) -> Dict[str, str]:
        self.manifest.infra.default_edge_ip = default_edge_ip
        self.manifest.infra.default_cloud_ip = default_cloud_ip
        eps = self.runner.resolve_endpoints(self.manifest, dry_run=False)
        return {"edge_ip": eps["edge_ip"], "cloud_ip": eps["cloud_ip"]}

    def update_root_env_ai_proxy(self, ai_proxy_url: str) -> None:
        root_env = self.project_root / ".env"
        if not root_env.exists():
            return
        lines = root_env.read_text(encoding="utf-8").splitlines()
        updated = []
        found = False
        for line in lines:
            if line.strip().startswith("EXPO_PUBLIC_AI_PROXY_URL="):
                updated.append(f"EXPO_PUBLIC_AI_PROXY_URL={ai_proxy_url}")
                found = True
            else:
                updated.append(line)
        if not found:
            updated.append(f"EXPO_PUBLIC_AI_PROXY_URL={ai_proxy_url}")
        root_env.write_text("\n".join(updated) + "\n", encoding="utf-8")

    def publish_endpoints_to_supabase(
        self,
        scenario: str,
        edge_ip: str,
        cloud_ip: str,
    ) -> bool:
        plan = GenericPlacementPlan(
            app_id=self.manifest.app_id,
            scenario=scenario,
            nodes={"edge": {"target_provider": "proxmox", "cpu_cores": 1, "memory_mb": 256, "services": ["quota-ingress"]}},
        )
        ctx = HookContext(
            manifest=self.manifest,
            plan=plan,
            endpoints={"edge_ip": edge_ip, "cloud_ip": cloud_ip},
            dry_run=False,
            base_dir=self.project_root,
        )
        env_map = self.manifest.build_interpolation_env()
        _, secrets = self.manifest.resolve_env_passthrough()
        for cfg in self.manifest.hooks.webhook_registry:
            res = run_webhook_registry_hook(cfg, ctx, env_map, secrets)
            return res.status == "applied"
        return False

    def sync_edge_upstreams(
        self,
        pve_host: str = "192.168.178.125",
        container_id: int = 101,
        scenario: str = "hybrid",
    ) -> bool:
        cfg = self.manifest.hooks.proxmox_lxc_sync
        if cfg is None:
            return False
        updated_cfg = cfg.model_copy(update={"pve_host": pve_host, "container_id": container_id})
        plan = GenericPlacementPlan(
            app_id=self.manifest.app_id,
            scenario=scenario,
            nodes={"edge": {"target_provider": "proxmox", "cpu_cores": 1, "memory_mb": 256, "services": ["quota-ingress"]}},
        )
        ctx = HookContext(
            manifest=self.manifest,
            plan=plan,
            endpoints={},
            dry_run=False,
            base_dir=self.project_root,
        )
        res = run_proxmox_lxc_sync_hook(updated_cfg, ctx)
        return res.status == "applied"
