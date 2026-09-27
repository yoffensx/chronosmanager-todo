"""
TALOS State Machine & Journal Store.
Управляет состоянием шагов графа (pending, ready, running, completed, failed) и аудитом.
"""

from __future__ import annotations

import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Set


@dataclass
class StepExecutionState:
    step_id: str
    status: str = "pending"  # pending | ready | running | completed | failed
    retries: int = 0
    started_at: Optional[float] = None
    completed_at: Optional[float] = None
    last_error: Optional[str] = None
    git_commit: Optional[str] = None
    gate_results: List[Dict[str, any]] = field(default_factory=list)


class StateStore:
    def __init__(self, state_file_path: str | Path):
        self.path = Path(state_file_path).resolve()
        self.states: Dict[str, StepExecutionState] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            for k, v in raw.get("steps", {}).items():
                self.states[k] = StepExecutionState(**v)
        except Exception:
            self.states = {}

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        raw = {
            "version": "1.0",
            "updated_at": time.time(),
            "steps": {k: asdict(v) for k, v in self.states.items()},
        }
        temp_path = self.path.with_suffix(".tmp")
        with open(temp_path, "w", encoding="utf-8") as f:
            json.dump(raw, f, indent=2, ensure_ascii=False)
        temp_path.replace(self.path)

    def get_completed_step_ids(self) -> Set[str]:
        return {
            step_id
            for step_id, st in self.states.items()
            if st.status == "completed"
        }

    def mark_running(self, step_id: str) -> None:
        st = self.states.setdefault(step_id, StepExecutionState(step_id=step_id))
        st.status = "running"
        st.started_at = time.time()
        self.save()

    def mark_completed(self, step_id: str, git_commit: Optional[str] = None) -> None:
        st = self.states.setdefault(step_id, StepExecutionState(step_id=step_id))
        st.status = "completed"
        st.completed_at = time.time()
        st.git_commit = git_commit
        st.last_error = None
        self.save()

    def mark_failed(self, step_id: str, error: str) -> None:
        st = self.states.setdefault(step_id, StepExecutionState(step_id=step_id))
        st.status = "failed"
        st.retries += 1
        st.last_error = error
        self.save()

    def reset_step(self, step_id: str) -> None:
        if step_id in self.states:
            self.states[step_id].status = "pending"
            self.states[step_id].last_error = None
            self.save()
