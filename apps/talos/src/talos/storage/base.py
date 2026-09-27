"""
TALOS Abstract Task Store Interface.
Изолирует агента от файловой системы. Агент никогда не обращается к FS напрямую.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Dict, List, Optional


@dataclass
class Subtask:
    id: str
    title: str
    done: bool = False


@dataclass
class TaskCard:
    id: str
    title: str
    status: str  # Triage | Todo | Ready | In Progress | Blocked | Review | Done
    description: str
    invariants: List[str] = field(default_factory=list)
    gates: List[str] = field(default_factory=list)
    subtasks: List[Subtask] = field(default_factory=list)
    phase: Optional[str] = None
    priority: str = "medium"
    raw_path: Optional[str] = None


class BaseTaskStore(ABC):
    @abstractmethod
    def list_tasks(self, status: Optional[str] = None) -> List[TaskCard]:
        """Получить список задач."""
        pass

    @abstractmethod
    def get_task(self, task_id: str) -> Optional[TaskCard]:
        """Получить конкретную задачу по ID или названию."""
        pass

    @abstractmethod
    def get_active_task(self) -> Optional[TaskCard]:
        """Получить текущую задачу в работе ('In Progress')."""
        pass

    @abstractmethod
    def set_task_status(self, task_id: str, status: str) -> bool:
        """Переместить задачу в новый статус ('To Do' -> 'In Progress' -> 'Done')."""
        pass

    @abstractmethod
    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        """Атомарно отметить подзадачу (чекер) без прямого редактирования файла агентом."""
        pass
