"""
TALOS Lifecycle Hook for OpenCode.
Синхронизирует сайдбар todowrite и шаги TALOS в OpenCode.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from talos.core.config import TalosPipelineConfig
from talos.core.dag import DagResolver
from talos.core.state_store import StateStore


def export_opencode_todos() -> str:
    config_path = Path("talos.yaml").resolve()
    if not config_path.exists():
        return "[]"

    config = TalosPipelineConfig.load_from_file(config_path)
    dag = DagResolver(config)
    state_store = StateStore(config_path.parent / ".talos" / "state.json")

    completed = state_store.get_completed_step_ids()
    ready = {s.id for s in dag.get_ready_steps(completed)}

    todos = []
    for step in config.steps:
        if step.id in completed:
            status = "completed"
        elif step.id in ready:
            status = "in_progress"
        else:
            status = "pending"

        todos.append({
            "id": step.id,
            "title": f"[{step.role}] {step.title}",
            "status": status,
        })

    return json.dumps(todos, indent=2, ensure_ascii=False)


if __name__ == "__main__":
    print(export_opencode_todos())
