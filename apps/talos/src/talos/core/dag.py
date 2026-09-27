"""
TALOS Deterministic DAG (Directed Acyclic Graph) Resolver.
"""

from __future__ import annotations

from typing import Dict, List, Set
from .config import StepDefinition, TalosPipelineConfig


class DagResolver:
    def __init__(self, config: TalosPipelineConfig):
        self.config = config
        self.steps_by_id: Dict[str, StepDefinition] = {s.id: s for s in config.steps}
        self._validate_and_build_graph()

    def _validate_and_build_graph(self) -> None:
        for s in self.config.steps:
            for dep in s.depends_on:
                if dep not in self.steps_by_id:
                    raise ValueError(
                        f"Шаг '{s.id}' зависит от неизвестного шага '{dep}'"
                    )

        # Проверка на циклы (Tarjan / DFS)
        visited: Dict[str, int] = {}  # 0: unvisited, 1: visiting, 2: visited

        def dfs(node: str, path: List[str]) -> None:
            visited[node] = 1
            path.append(node)
            for dep in self.steps_by_id[node].depends_on:
                if visited.get(dep, 0) == 1:
                    cycle = " -> ".join(path + [dep])
                    raise ValueError(f"Обнаружен цикл в DAG TALOS: {cycle}")
                if visited.get(dep, 0) == 0:
                    dfs(dep, path)
            visited[node] = 2
            path.pop()

        for step_id in self.steps_by_id:
            if visited.get(step_id, 0) == 0:
                dfs(step_id, [])

    def get_ready_steps(self, completed_ids: Set[str]) -> List[StepDefinition]:
        ready: List[StepDefinition] = []
        for s in self.config.steps:
            if s.id in completed_ids:
                continue
            # Готов, если ВСЕ его зависимости завершены
            if all(dep in completed_ids for dep in s.depends_on):
                ready.append(s)
        return ready

    def get_next_step(self, completed_ids: Set[str]) -> StepDefinition | None:
        ready = self.get_ready_steps(completed_ids)
        return ready[0] if ready else None
