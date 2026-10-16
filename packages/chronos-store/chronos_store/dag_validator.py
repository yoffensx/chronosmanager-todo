"""DAG Cycle Validator for Chronos Tasks & Subtasks (ADR-0013 / ADR-0014).

Предотвращает циклические дедлоки зависимостей (Kahn / 3-color DFS).
При обнаружении цикла возбуждает CyclicDependencyError с точным маршрутом цикла.
"""

from __future__ import annotations

import json
import logging
import sqlite3
from collections import defaultdict

logger = logging.getLogger("chronos.dag")


class CyclicDependencyError(ValueError):
    """Возбуждается при обнаружении цикла в графе зависимостей."""

    def __init__(self, cycle_path: list[str]) -> None:
        self.cycle_path = cycle_path
        cycle_str = " -> ".join(cycle_path)
        super().__init__(
            f"Циклическая зависимость (CYCLIC_DEPENDENCY_DETECTED): cycle detected in dependency graph: {cycle_str}"
        )


def detect_cycle_dfs(nodes: list[str], adj: dict[str, list[str]]) -> list[str] | None:
    """3-color DFS для поиска цикла и восстановления точного пути: White (0), Gray (1), Black (2)."""
    color: dict[str, int] = {n: 0 for n in nodes}
    parent: dict[str, str | None] = {n: None for n in nodes}

    for start_node in nodes:
        if color[start_node] != 0:
            continue

        stack = [(start_node, 0)]
        color[start_node] = 1

        while stack:
            u, neighbor_idx = stack.pop()
            neighbors = adj.get(u, [])

            if neighbor_idx < len(neighbors):
                v = neighbors[neighbor_idx]
                stack.append((u, neighbor_idx + 1))

                if v not in color:
                    color[v] = 0
                    parent[v] = None

                if color[v] == 1:
                    # Цикл найден: восстанавливаем путь от v до u и обратно в v
                    cycle = [v]
                    curr: str | None = u
                    while curr is not None and curr != v:
                        cycle.append(curr)
                        curr = parent.get(curr)
                    cycle.append(v)
                    cycle.reverse()
                    return cycle
                elif color[v] == 0:
                    color[v] = 1
                    parent[v] = u
                    stack.append((v, 0))
            else:
                color[u] = 2

    return None


def validate_no_cycles(nodes: list[str], edges: list[tuple[str, str]]) -> None:
    """Проверяет граф на ацикличность. edges: (u, v) означает u зависит от v (v -> u)."""
    all_nodes = set(nodes)
    adj: dict[str, list[str]] = defaultdict(list)
    for u, v in edges:
        all_nodes.add(u)
        all_nodes.add(v)
        adj[v].append(u)  # Directed edge: v must complete before u can run

    cycle = detect_cycle_dfs(list(all_nodes), adj)
    if cycle:
        raise CyclicDependencyError(cycle)


def validate_task_dependencies(
    con: sqlite3.Connection, task_id: str, new_dep_ids: list[str]
) -> None:
    """Валидирует граф зависимостей карточек задач в SQLite перед сохранением."""
    if not new_dep_ids:
        return

    # Запрет тривиального self-loop: A -> A
    if task_id in new_dep_ids:
        raise CyclicDependencyError([task_id, task_id])

    # Считываем все существующие зависимости задач
    rows = con.execute(
        "SELECT id, dependency_ids FROM tasks WHERE deleted_at IS NULL AND dependency_ids IS NOT NULL"
    ).fetchall()

    nodes = [task_id, *new_dep_ids]
    edges: list[tuple[str, str]] = []

    for dep in new_dep_ids:
        edges.append((task_id, dep))

    for r in rows:
        tid = str(r["id"])
        if tid == task_id:
            continue  # заменяем новыми зависимостями
        raw = r["dependency_ids"]
        if not raw:
            continue
        try:
            val = json.loads(str(raw))
            deps = [str(x) for x in val] if isinstance(val, list) else []
        except Exception as exc:
            logger.debug("dependency_ids CSV fallback for %s: %s", tid, exc)
            deps = [x.strip() for x in str(raw).split(",") if x.strip()]

        nodes.append(tid)
        for dep in deps:
            nodes.append(dep)
            edges.append((tid, dep))

    validate_no_cycles(list(set(nodes)), edges)
