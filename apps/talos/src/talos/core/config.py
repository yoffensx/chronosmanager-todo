"""
TALOS Pipeline Configuration Loader and Validator.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional
import yaml


@dataclass
class GateDefinition:
    command: str
    fail_fast: bool = True
    timeout_sec: int = 60


@dataclass
class StepDefinition:
    id: str
    title: str
    role: str = "coder"
    runner: str = "agent"  # agent | script | deterministic
    agent_driver: str = "hermes"  # hermes | antigravity | claude | opencode
    command: Optional[str] = None
    depends_on: List[str] = field(default_factory=list)
    gates: List[str] = field(default_factory=list)
    spec_file: Optional[str] = None


@dataclass
class PipelineSettings:
    workspace_root: str = "."
    stop_on_gate_failure: bool = True
    atomic_git_commit: bool = True
    max_retries_per_step: int = 3
    task_store: str = "markdown"  # markdown | sqlite
    tasks_dir: str = "specs"


@dataclass
class TalosPipelineConfig:
    version: str
    name: str
    description: str
    settings: PipelineSettings
    gates: Dict[str, GateDefinition]
    steps: List[StepDefinition]

    @classmethod
    def load_from_file(cls, path: str | Path) -> TalosPipelineConfig:
        p = Path(path)
        if not p.exists():
            raise FileNotFoundError(f"TALOS manifest not found: {p}")

        with open(p, "r", encoding="utf-8") as f:
            data = yaml.safe_load(f) or {}

        settings_raw = data.get("settings", {})
        settings = PipelineSettings(
            workspace_root=settings_raw.get("workspace_root", "."),
            stop_on_gate_failure=settings_raw.get("stop_on_gate_failure", True),
            atomic_git_commit=settings_raw.get("atomic_git_commit", True),
            max_retries_per_step=settings_raw.get("max_retries_per_step", 3),
            task_store=settings_raw.get("task_store", "markdown"),
            tasks_dir=settings_raw.get("tasks_dir", "specs"),
        )

        gates: Dict[str, GateDefinition] = {}
        for g_id, g_val in data.get("gates", {}).items():
            gates[g_id] = GateDefinition(
                command=g_val.get("command", ""),
                fail_fast=g_val.get("fail_fast", True),
                timeout_sec=g_val.get("timeout_sec", 60),
            )

        steps: List[StepDefinition] = []
        for s_val in data.get("steps", []):
            steps.append(
                StepDefinition(
                    id=s_val["id"],
                    title=s_val.get("title", s_val["id"]),
                    role=s_val.get("role", "coder"),
                    runner=s_val.get("runner", "agent"),
                    agent_driver=s_val.get("agent_driver", "hermes"),
                    command=s_val.get("command"),
                    depends_on=s_val.get("depends_on", []),
                    gates=s_val.get("gates", []),
                    spec_file=s_val.get("spec_file"),
                )
            )

        return cls(
            version=str(data.get("version", "1.0")),
            name=data.get("name", "unnamed-pipeline"),
            description=data.get("description", ""),
            settings=settings,
            gates=gates,
            steps=steps,
        )
