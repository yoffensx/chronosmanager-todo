"""
TALOS Windowed Context Projector (Оконная проекция плана).
Формирует компактный срез контекста (~1000-1500 токенов) для агента.
Защищает от переполнения контекста (Lost in the Middle) и галлюцинаций.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from typing import Any, Dict, List, Optional
import yaml

from ..storage.base import TaskCard


@dataclass
class WindowedSlice:
    task_id: str
    title: str
    phase: Optional[str]
    status: str
    spec_summary: str
    active_subtasks: List[str]
    completed_subtasks: List[str]
    invariants: List[str]
    blocking_gates: List[str]
    instructions_for_agent: str

    def to_yaml(self) -> str:
        return yaml.dump(asdict(self), allow_unicode=True, default_flow_style=False)

    def to_json(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False, indent=2)


class WindowedContextProjector:
    @staticmethod
    def project_task(card: TaskCard, max_spec_chars: int = 4000) -> WindowedSlice:
        active_sts = [st.title for st in card.subtasks if not st.done]
        completed_sts = [st.title for st in card.subtasks if st.done]

        spec = card.description
        if len(spec) > max_spec_chars:
            spec = spec[:max_spec_chars] + "\n... [спецификация усечена для защиты контекста] ..."

        instructions = (
            "Сфокусируйтесь строго на первой незавершенной подзадаче. "
            "Не трогайте другие модули или файлы вне ТЗ. "
            "После написания кода вызовите 'talos gate run' для верификации."
        )

        return WindowedSlice(
            task_id=card.id,
            title=card.title,
            phase=card.phase or "Execution",
            status=card.status,
            spec_summary=spec,
            active_subtasks=active_sts,
            completed_subtasks=completed_sts,
            invariants=card.invariants or ["Не изменять тестовые файлы для обхода ошибок", "Соблюдать строгие типы"],
            blocking_gates=card.gates or ["unit_tests", "test_tamper_guard"],
            instructions_for_agent=instructions,
        )
