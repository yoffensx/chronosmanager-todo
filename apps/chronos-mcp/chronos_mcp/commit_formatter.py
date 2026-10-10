"""chronos_mcp.commit_formatter — чистый генератор Conventional Commit сообщений по карточкам Chronos.

Разделение ответственности (Hexagonal Architecture):
- Чистое ядро: форматирование, инференс типа/скоупа, очистка заголовков и сборка тела коммита.
- Без хостового I/O, без сетевых вызовов, 100% детерминированное тестирование в памяти.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from chronos_store.entities import TaskCard


BOARD_TO_SCOPE_MAP: dict[str, str] = {
    "ops-meta": "ops",
    "chronosmanager": "chronos",
    "chronosmanager-todo": "chronos",
    "athena-brain": "brain",
    "argus-bot": "argus",
    "mirage-spoofing-system": "mirage",
    "netfp": "netfp",
    "behemoth-pentest": "pentest",
    "sybil-recon": "recon",
    "aegis-harness": "harness",
    "talos": "talos",
    "omniroute": "gateway",
    "patched-chromium": "chromium",
    "metis-notes-keeper": "metis",
    "sandbox-cage-system": "sandbox",
    "wifi-attack-system": "wifi",
}

CONVENTIONAL_PREFIX_RE = re.compile(
    r"^(feat|fix|refactor|test|tests|docs|doc|chore|perf|ci|build|style|security|sec)"
    r"(?:\(([^)]+)\))?:\s*(.*)$",
    re.IGNORECASE,
)

BRACKET_TAGS_RE = re.compile(r"^\[([a-zA-Z0-9_\-\.\/]+)\]\s*(.*)$")


@dataclass(frozen=True)
class FormattedCommit:
    """Результат генерации коммит-сообщения по карточке задачи."""

    task_id: str
    board: str
    type: str
    scope: str
    summary: str
    action: str
    header: str
    body: str
    footer: str
    commit_message: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "task_id": self.task_id,
            "board": self.board,
            "type": self.type,
            "scope": self.scope,
            "summary": self.summary,
            "action": self.action,
            "header": self.header,
            "body": self.body,
            "footer": self.footer,
            "commit_message": self.commit_message,
        }


def format_short_task_id(task_id: str) -> str:
    """Сокращает UUID до 8 символов; короткие идентификаторы оставляет как есть."""
    clean_id = task_id.strip()
    return clean_id[:8] if len(clean_id) > 8 and "-" in clean_id else clean_id


def infer_commit_type(title: str, description: str = "") -> str:
    """Выводит семантический тип коммита (feat, fix, refactor, test, docs, chore, perf, sec)."""
    clean_title = title.strip()

    # 1. Проверка префикса Conventional Commits: "fix: ...", "refactor(core): ..."
    m = CONVENTIONAL_PREFIX_RE.match(clean_title)
    if m:
        t = m.group(1).lower()
        if t in ("doc", "docs"):
            return "docs"
        if t in ("test", "tests"):
            return "test"
        if t in ("sec", "security"):
            return "security"
        return t

    # 2. Проверка тегов в квадратных скобках: "[fix] ...", "[refactor] ..."
    bm = BRACKET_TAGS_RE.match(clean_title)
    if bm:
        tag = bm.group(1).lower()
        if tag in ("fix", "bugfix", "hotfix"):
            return "fix"
        if tag in ("refactor", "refactoring"):
            return "refactor"
        if tag in ("test", "tests"):
            return "test"
        if tag in ("doc", "docs"):
            return "docs"
        if tag in ("perf", "optimization"):
            return "perf"
        if tag in ("chore", "cleanup", "clean"):
            return "chore"
        if tag in ("sec", "security"):
            return "security"

    title_lower = clean_title.lower()

    # 3. Ключевые слова в заголовке
    if any(
        k in title_lower
        for k in ("fix", "bug", "hotfix", "исправление", "починить", "баг", "ошибка")
    ):
        return "fix"
    if any(k in title_lower for k in ("refactor", "рефакторинг", "переработка", "чистка")):
        return "refactor"
    if re.search(r"\b(test|tests|тест|тесты|тестирование|coverage)\b", title_lower):
        return "test"
    if re.search(r"\b(docs|doc|документация|readme|changelog)\b", title_lower):
        return "docs"
    if re.search(r"\b(perf|performance|оптимизация|ускорение|профилирование)\b", title_lower):
        return "perf"
    if re.search(r"\b(chore|deps|зависимости|обновление)\b", title_lower):
        return "chore"
    if re.search(r"\b(sec|security|безопасность|уязвимость)\b", title_lower):
        return "security"

    return "feat"


def infer_commit_scope(title: str, board: str = "") -> str:
    """Извлекает или выводит область (scope) коммита из тега заголовка или доски."""
    clean_title = title.strip()

    # 1. Проверка явного скоупа в conventional префиксе: "feat(core): ..."
    m = CONVENTIONAL_PREFIX_RE.match(clean_title)
    if m and m.group(2):
        return m.group(2).strip().lower()

    # 2. Проверка первого тега в скобках: "[chronos-mcp] ..." -> "mcp" / "chronos-mcp"
    bm = BRACKET_TAGS_RE.match(clean_title)
    if bm:
        tag = bm.group(1).strip().lower()
        if tag not in (
            "feat",
            "fix",
            "bugfix",
            "hotfix",
            "refactor",
            "test",
            "tests",
            "docs",
            "doc",
            "chore",
            "perf",
            "sec",
            "security",
        ):
            # Если тег заканчивается на -mcp (e.g. chronos-mcp) -> mcp или полное имя
            return tag

    # 3. Сопоставление по имени доски (board)
    if board:
        board_norm = board.strip().lower()
        if board_norm in BOARD_TO_SCOPE_MAP:
            return BOARD_TO_SCOPE_MAP[board_norm]
        # Дефолтная нормализация: убираем суффиксы -todo, -system, -platform
        cleaned_board = re.sub(r"-(todo|system|platform|repos)$", "", board_norm)
        if cleaned_board:
            return cleaned_board

    return ""


def clean_commit_summary(title: str) -> str:
    """Очищает заголовок задачи от служебных префиксов и тегов для строки summary."""
    text = title.strip()

    # Убираем все ведущие теги в квадратных скобках: "[ops] [mcp] something" -> "something"
    while True:
        bm = BRACKET_TAGS_RE.match(text)
        if bm:
            text = bm.group(2).strip()
        else:
            break

    # Убираем conventional commit prefix, если есть: "feat: something" -> "something"
    cm = CONVENTIONAL_PREFIX_RE.match(text)
    if cm:
        text = cm.group(3).strip()

    # Убираем ведущие двоеточия/тире
    text = re.sub(r"^[:\-\–\—\s]+", "", text).strip()
    return text or title.strip()


def build_commit_header(
    commit_type: str,
    scope: str,
    summary: str,
    task_id: str,
    action: str = "closes",
) -> str:
    """Формирует первую строку коммита: <type>(<scope>): <summary> [<action>: <id>]."""
    short_id = format_short_task_id(task_id)

    action_normalized = action.strip().lower() if action else "closes"
    action_tag = ""
    if action_normalized in ("closes", "close"):
        action_tag = f" [closes: {short_id}]"
    elif action_normalized in ("fixes", "fix"):
        action_tag = f" [fixes: {short_id}]"
    elif action_normalized in ("refs", "ref", "task"):
        action_tag = f" [task: {short_id}]"
    elif action_normalized in ("none", ""):
        action_tag = ""
    else:
        action_tag = f" [{action_normalized}: {short_id}]"

    scope_part = f"({scope})" if scope else ""
    return f"{commit_type}{scope_part}: {summary}{action_tag}".strip()


def _format_description_body(description: str) -> str:
    """Извлекает содержательную суть из описания карточки (без избыточных заголовков)."""
    lines = description.strip().splitlines()
    body_lines: list[str] = []
    for line in lines:
        stripped = line.strip()
        # Пропускаем разделители и технические заголовки первого уровня
        if stripped.startswith("---") or stripped.startswith("# "):
            continue
        body_lines.append(line)
    return "\n".join(body_lines).strip()


def format_commit_from_task(
    task: TaskCard,
    *,
    override_type: str | None = None,
    override_scope: str | None = None,
    override_summary: str | None = None,
    action: str = "closes",
    include_subtasks: bool = True,
    include_invariants: bool = True,
    include_gates: bool = True,
    breaking_change: str | None = None,
    extra_body: str | None = None,
) -> FormattedCommit:
    """Генерирует строгое структурированное Conventional Commit сообщение по сущности TaskCard."""
    commit_type = (override_type.strip().lower() if override_type else None) or infer_commit_type(
        task.title, task.description
    )
    scope = override_scope.strip().lower() if override_scope is not None else None
    if scope is None:
        scope = infer_commit_scope(task.title, task.board)

    summary = (override_summary.strip() if override_summary else None) or clean_commit_summary(
        task.title
    )

    header = build_commit_header(
        commit_type=commit_type,
        scope=scope,
        summary=summary,
        task_id=task.id,
        action=action,
    )

    body_sections: list[str] = []

    # 1. Основное описание
    clean_desc = _format_description_body(task.description)
    if clean_desc:
        body_sections.append(clean_desc)

    if extra_body and extra_body.strip():
        body_sections.append(extra_body.strip())

    # 2. Подзадачи (чеклист реализации)
    if include_subtasks and task.subtasks:
        subtask_lines: list[str] = ["Subtasks completed:"]
        for sub in task.subtasks:
            marker = "x" if sub.done else " "
            subtask_lines.append(f"- [{marker}] {sub.title}")
        body_sections.append("\n".join(subtask_lines))

    # 3. Инварианты и гейты качества
    quality_lines: list[str] = []
    if include_invariants and task.invariants:
        quality_lines.append("Invariants:")
        for inv in task.invariants:
            quality_lines.append(f"- {inv}")

    if include_gates and task.gates:
        quality_lines.append(f"Gates: {', '.join(task.gates)}")

    if quality_lines:
        body_sections.append("\n".join(quality_lines))

    # 4. Breaking changes
    if breaking_change and breaking_change.strip():
        body_sections.append(f"BREAKING CHANGE: {breaking_change.strip()}")

    # 5. Футер с метаданными задачи
    footer_lines = [
        f"Task-Id: {task.id}",
        f"Board: {task.board or 'default'}",
        f"Status: {task.status}",
    ]
    footer = "\n".join(footer_lines)

    full_body = "\n\n".join(body_sections).strip()
    full_message = (
        f"{header}\n\n{full_body}\n\n{footer}".strip() if full_body else f"{header}\n\n{footer}"
    )

    return FormattedCommit(
        task_id=task.id,
        board=task.board,
        type=commit_type,
        scope=scope,
        summary=summary,
        action=action,
        header=header,
        body=full_body,
        footer=footer,
        commit_message=full_message,
    )
