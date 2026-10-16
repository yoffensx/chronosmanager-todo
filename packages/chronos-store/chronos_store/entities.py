"""chronos_store.entities — чистые доменные сущности (без I/O, без адаптеров).

TaskCard/Subtask/BaseTaskStore — контракты данных хранилища задач.
SSOT типов; совместимые ре-экспорты (talos.core.entities, talos.storage.base)
удалены в ходе рефакторинга таксономии (ADR-0009).
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


@dataclass
class Subtask:
    id: str
    title: str
    done: bool = False
    status: str = "todo"
    required_role: str | None = None
    branch: str | None = None


@dataclass
class SubtaskLease:
    task_id: str
    subtask_id: str
    holder: str
    generation: int
    expires_at: str
    branch: str = ""
    created_at: str = ""


@dataclass
class TaskLease:
    task_id: str
    holder: str
    generation: int
    expires_at: str
    created_at: str = ""


@dataclass
class TaskLock:
    task_id: str
    agent_name: str
    session_id: str
    acquired_at: float
    expires_at: float
    mutation_lock: bool = False


@dataclass
class TaskCard:
    id: str
    title: str
    status: str  # To Do | In Progress | Done (проекция раннера — отдельно)
    description: str
    invariants: list[str] = field(default_factory=list)
    gates: list[str] = field(default_factory=list)
    subtasks: list[Subtask] = field(default_factory=list)
    phase: str | None = None
    priority: str = "medium"
    raw_path: str | None = None
    # Имя доски (канбан-проекта): заполняется стором при чтении задачи.
    # Позволяет агенту в get_context / get_task знать контекст маршрутизации
    # без дополнительных запросов к list_boards.
    board: str = ""
    # Сессионные метаданные (например, mutation_lock=true при аудите zaebal).
    # Персистентность — не в схеме SSOT (она принадлежит миграциям приложения
    # chronosmanager), а в lease-файле LockManager (.talos/locks.json).
    meta: dict[str, object] = field(default_factory=dict)
    # Нормализованная спецификация (goal, scope, dod, invariants, gates)
    spec: dict[str, Any] = field(default_factory=dict)

    @property
    def goal(self) -> str:
        return str(self.spec.get("goal") or "")

    @property
    def scope(self) -> list[str]:
        val = self.spec.get("scope") or []
        return val if isinstance(val, list) else [str(val)]

    @property
    def dod(self) -> list[str]:
        val = self.spec.get("dod") or []
        return val if isinstance(val, list) else [str(val)]

    def to_markdown_description(self) -> str:
        """Динамическая проекция Markdown из структурированного spec без regex-парсинга."""
        if not self.spec and self.description:
            return self.description
        goal = self.goal or "Цель не указана"
        scope_str = "\n".join(f"- {s}" for s in self.scope) if self.scope else "По контексту задачи"
        dod_str = "\n".join(f"- {d}" for d in self.dod) if self.dod else "Тесты green"
        inv_str = (
            "\n".join(f"- {i}" for i in (self.invariants or self.spec.get("invariants", [])))
            or "Без регрессий"
        )
        return f"## 🎯 Цель и контекст\n{goal}\n\n## 📂 Скоуп (файлы и модули)\n{scope_str}\n\n## ✅ Критерии сдачи (DoD)\n{dod_str}\n\n## 🛡️ Ограничения и инварианты\n{inv_str}"

    def __getitem__(self, item: str) -> Any:
        try:
            return getattr(self, item)
        except AttributeError as err:
            raise KeyError(item) from err

    def __contains__(self, item: object) -> bool:
        return isinstance(item, str) and hasattr(self, item)


class BaseTaskStore(ABC):
    @abstractmethod
    def list_tasks(self, status: str | None = None, project: str | None = None) -> list[TaskCard]:
        """Получить список задач (опционально с фильтром по статусу и/или доске)."""
        pass

    @abstractmethod
    def get_task(self, task_id: str) -> TaskCard | None:
        """Получить конкретную задачу по ID или названию."""
        pass

    @abstractmethod
    def list_subtasks(self, task_id: str) -> list[Subtask]:
        """Получить подзадачи карточки (в порядке position)."""
        pass

    @abstractmethod
    def get_active_task(self) -> TaskCard | None:
        """Получить текущую задачу в работе ('In Progress')."""
        pass

    @abstractmethod
    def set_task_status(self, task_id: str, status: str) -> bool:
        """Переместить задачу в новый статус."""
        pass

    @abstractmethod
    def update_subtask(self, task_id: str, subtask_title_or_id: str, done: bool) -> bool:
        """Атомарно отметить подзадачу без прямого редактирования агентом."""
        pass
