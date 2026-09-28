"""Доменные типы подсистемы obsidian-todo.

Контракт совместим с MCP-сервером obsidian-todo (бывший tools/obsidian-todo-mcp)
и, через алиасы инструментов, с chronosmanager: идентификаторы задач — UUID,
проект — каталог верхнего уровня в ``<vault>/Projects``, колонка/статус —
подкаталог проекта.

Инварианты:
- только чистые структуры данных; 100% in-memory тестируемость, нулевой хостовый I/O;
- имена файлов/каталогов проходят санитизацию перед любым использованием на диске.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from typing import Optional

Priority = str  # "low" | "medium" | "high" | "critical"

VALID_PRIORITIES = ("low", "medium", "high", "critical")

#: Управляющие символы и запрещённые в именах файлов Windows символы.
_FILENAME_FORBIDDEN = re.compile(r'[\\/*?:"<>|\x00-\x1f]')

#: Максимальная длина имени файла карточки (без расширения).
_MAX_FILENAME_LEN = 150


def sanitize_filename(name: str) -> str:
    """Санитизирует имя файла карточки: запрещённые символы → пробел, схлопывание пробелов.

    Args:
        name: исходное имя файла (обычно заголовок задачи).

    Returns:
        Безопасное имя файла без расширения, обрезанное до 150 символов.
    """
    cleaned = _FILENAME_FORBIDDEN.sub(" ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:_MAX_FILENAME_LEN]


def sanitize_folder_name(name: str) -> str:
    """Санитизирует имя каталога (проекта или колонки): без обрезки длины.

    Args:
        name: исходное имя каталога.

    Returns:
        Безопасное имя каталога.
    """
    cleaned = _FILENAME_FORBIDDEN.sub(" ", name)
    return re.sub(r"\s+", " ", cleaned).strip()


def generate_id() -> str:
    """Генерирует UUIDv4-идентификатор задачи/колонки/проекта/подзадачи."""
    return str(uuid.uuid4())


@dataclass
class Subtask:
    """Подзадача (строка чеклиста) внутри карточки.

    Attributes:
        id: UUID либо последовательный строковый идентификатор ("1", "2", ...).
        title: текст подзадачи.
        done: признак выполнения.
        position: порядковая позиция в списке подзадач.
    """

    id: str
    title: str
    done: bool = False
    position: int = 0


@dataclass
class Task:
    """Карточка задачи Obsidian Vault.

    Attributes:
        id: UUID задачи (стабилен между переименованиями файлов).
        project: имя проекта (каноническое из ``_project.md``).
        column: имя колонки (подкаталога), где лежит карточка.
        status: синоним ``column`` (дублируется во frontmatter для совместимости).
        title: заголовок задачи.
        description: markdown-тело карточки без frontmatter и заголовка H1.
        priority: одна из ``VALID_PRIORITIES``.
        labels: список ярлыков.
        subtasks: подзадачи (frontmatter + синхронизация с чекбоксами тела).
        created_at: ISO 8601 создания.
        completed_at: ISO 8601 завершения либо None.
        due_date: срок (ISO строка) либо None.
        submodule: тег сабмодуля без скобок (например "hermes"), если известен.
        position: позиция карточки (порядок создания в колонке).
        file_path: абсолютный путь к ``.md`` файлу (заполняется адаптером).
        tokens_in / tokens_out / cost_est / duration_sec: телеметрия завершения.
    """

    id: str
    project: str
    column: str
    status: str
    title: str
    description: str = ""
    priority: Priority = "medium"
    labels: list[str] = field(default_factory=list)
    subtasks: list[Subtask] = field(default_factory=list)
    created_at: str = ""
    completed_at: Optional[str] = None
    due_date: Optional[str] = None
    submodule: Optional[str] = None
    position: int = 0
    file_path: Optional[str] = None
    tokens_in: Optional[int] = None
    tokens_out: Optional[int] = None
    cost_est: Optional[float] = None
    duration_sec: Optional[float] = None

    def incomplete_subtasks(self) -> list[Subtask]:
        """Возвращает незавершённые подзадачи (для инварианта закрытия задач)."""
        return [s for s in self.subtasks if not s.done]

    def to_dict(self) -> dict:
        """Сериализация в JSON-совместимый словарь для ответов MCP-инструментов."""
        return {
            "id": self.id,
            "project": self.project,
            "column": self.column,
            "status": self.status,
            "title": self.title,
            "description": self.description,
            "priority": self.priority,
            "labels": list(self.labels),
            "subtasks": [
                {
                    "id": s.id,
                    "title": s.title,
                    "done": s.done,
                    "position": s.position,
                }
                for s in self.subtasks
            ],
            "created_at": self.created_at,
            "completed_at": self.completed_at,
            "due_date": self.due_date,
            "submodule": self.submodule,
            "position": self.position,
            "filePath": self.file_path,
            "tokens_in": self.tokens_in,
            "tokens_out": self.tokens_out,
            "cost_est": self.cost_est,
            "duration_sec": self.duration_sec,
        }


@dataclass
class Column:
    """Колонка канбана проекта.

    Attributes:
        id: UUID колонки.
        name: человекочитаемое имя (совпадает с именем подкаталога проекта).
        position: порядковый номер.
        board_id: UUID проекта-владельца (заполняется при сводных выборках).
    """

    id: str
    name: str
    position: int = 0
    board_id: Optional[str] = None

    def to_dict(self) -> dict:
        """Сериализация в JSON-совместимый словарь для ответов MCP-инструментов."""
        payload = {"id": self.id, "name": self.name, "position": self.position}
        if self.board_id:
            payload["board_id"] = self.board_id
        return payload


DEFAULT_COLUMNS = (
    ("To Do", 0),
    ("In Progress", 1),
    ("Done", 2),
)


@dataclass
class Project:
    """Проект Obsidian Vault: каталог в ``Projects/`` с метаданными ``_project.md``.

    Attributes:
        id: UUID проекта.
        name: отображаемое имя.
        folder: имя каталога в ``Projects/``.
        color: hex-цвет.
        columns: колонки канбана.
        created_at: ISO 8601 создания.
        position: позиция в общем списке проектов.
    """

    id: str
    name: str
    folder: str
    color: str = "#4f46e5"
    columns: list[Column] = field(default_factory=list)
    created_at: str = ""
    position: int = 0

    def to_dict(self) -> dict:
        """Сериализация в JSON-совместимый словарь для ответов MCP-инструментов."""
        return {
            "id": self.id,
            "name": self.name,
            "folder": self.folder,
            "color": self.color,
            "columns": [c.to_dict() for c in self.columns],
            "created_at": self.created_at,
            "position": self.position,
        }
