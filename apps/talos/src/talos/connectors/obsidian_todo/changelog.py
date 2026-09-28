"""Движок синхронизации changelog'ов платформы.

Единый источник правды — завершённые задачи Obsidian Vault (колонка ``Done``).
Генератор обновляет корневой ``<vault>/Projects/_changelog.md`` (полная
статистика зонтика) и ``docs/CHANGELOG.md`` каждого модуля workspace
(Recent Actions + полная хронология).

Инварианты:
- функции генерации контента — чистые, 100% in-memory тестируемы;
- репозитории, отсутствующие на диске, пропускаются без ошибок.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .types import Task

#: Соответствие модулей/репозиториев зонтика проектам и сабмодулям Vault.
MODULE_REPO_MAP: dict[str, dict] = {
    "aegis-platform": {
        "repoDir": ".",
        "submodules": [
            "aegis",
            "ops-meta",
            "ops",
            "deploy",
            "compose",
            "fleet",
            "backup",
            "hephaestus",
            "talos",
            "gateway",
        ],
        "vaultProjects": ["aegis-platform"],
    },
    "argus-bot": {
        "repoDir": "argus-bot",
        "submodules": [
            "argus",
            "android-farm",
            "android-bot",
            "identity",
            "ocr",
            "ocr-captcha",
            "browser",
        ],
        "vaultProjects": ["argus-bot"],
    },
    "athena-brain": {
        "repoDir": "athena-brain",
        "submodules": [
            "athena",
            "hermes",
            "llm-gateway",
            "bitwarden",
            "vault-sync",
            "telegram-bot",
            "control-api",
        ],
        "vaultProjects": ["athena-brain"],
    },
    "behemoth-pentest": {
        "repoDir": "behemoth-pentest",
        "submodules": ["behemoth", "killchain", "cve", "fuzz", "intel"],
        "vaultProjects": ["behemoth-pentest"],
    },
    "talos": {
        "repoDir": "talos",
        "submodules": [
            "talos",
            "hephaestus",
            "choirboy",
            "obsidian",
            "obsidian-todo",
            "flare",
            "zaebal",
            "chronos",
            "plan-keeper",
        ],
        "vaultProjects": ["talos", "talos-orchestrator", "aegis-platform"],
    },
    "mirage-spoofing-system": {
        "repoDir": "mirage-spoofing-system",
        "submodules": ["mirage", "proteus", "fingerprint", "stealth"],
        "vaultProjects": ["mirage-spoofing-system"],
    },
    "netfp": {
        "repoDir": "netfp",
        "submodules": ["netfp", "netstack", "egress", "tunnel"],
        "vaultProjects": ["netfp"],
    },
    "ops-meta": {
        "repoDir": "ops-meta",
        "submodules": ["ops", "deploy", "compose", "fleet", "backup", "ci", "gates"],
        "vaultProjects": ["ops-meta", "aegis-platform"],
    },
    "sybil-recon": {
        "repoDir": "sybil-recon",
        "submodules": [
            "sybil",
            "surface-recon",
            "totalen",
            "totalen-seeker",
            "zeroday",
            "zeroday-seeker",
        ],
        "vaultProjects": ["sybil-recon"],
    },
}

_DATE_RE = re.compile(r"(\d{4}[-/.]\d{2}[-/.]\d{2})")

_SUMMARY_SECTION_RE = re.compile(
    r"##\s+(?:Отчёт о реализации|Отчет о реализации|Summary|Изменения|Результаты|Результаты реализации|Метаданные завершения)[\s\S]*?(?=\n##\s+|$)",
    re.IGNORECASE,
)


@dataclass
class ChangelogSyncResult:
    """Итог синхронизации changelog'ов.

    Attributes:
        vault_changelog_path: путь к корневому ``_changelog.md`` Vault.
        module_changelog_paths: обновлённые ``docs/CHANGELOG.md`` модулей.
        total_done_tasks: всего завершённых задач в выборке.
        updated_at: ISO 8601 момент синхронизации.
    """

    vault_changelog_path: str
    module_changelog_paths: list[str] = field(default_factory=list)
    total_done_tasks: int = 0
    updated_at: str = ""


def parse_task_date(task: Task) -> str:
    """Извлекает надёжную дату ``YYYY-MM-DD`` из задачи (completed_at → created_at)."""
    raw = task.completed_at or task.created_at
    if not raw or raw in ("null", "undefined"):
        return ""
    match = _DATE_RE.search(str(raw))
    if match:
        return match.group(1).replace("/", "-").replace(".", "-")
    return ""


def format_date(iso_str: Optional[str]) -> str:
    """Форматирует ISO-дату в ``YYYY-MM-DD``; для пустых значений — ``N/A``."""
    if not iso_str or iso_str in ("null", "undefined"):
        return "N/A"
    match = _DATE_RE.search(str(iso_str).strip())
    if match:
        return match.group(1).replace("/", "-").replace(".", "-")
    return str(iso_str)[:10]


def extract_task_summary(description: str, max_lines: int = 4) -> str:
    """Извлекает краткую сводку из описания завершённой задачи.

    Приоритет — секции отчёта (``## Результаты реализации``, ``## Summary`` и
    т.п.); фолбэк — первые значимые строки (не заголовки, не чекбоксы, не код).

    Args:
        description: markdown-тело карточки.
        max_lines: максимум строк сводки.

    Returns:
        Сводка (до ``max_lines`` строк) либо пустая строка.
    """
    if not description or not description.strip():
        return ""

    match = _SUMMARY_SECTION_RE.search(description)
    if match:
        body = re.sub(r"^##\s+[^\n]+\n", "", match.group(0)).strip()
        lines = [line for line in body.split("\n") if line.strip()]
        if lines:
            return "\n".join(lines[:max_lines]).strip()

    meaningful: list[str] = []
    for line in description.split("\n"):
        trimmed = line.strip()
        if (
            not trimmed
            or trimmed.startswith("#")
            or trimmed.startswith("- [")
            or trimmed.startswith("```")
            or trimmed.startswith("<!--")
        ):
            continue
        meaningful.append(trimmed)
        if len(meaningful) >= max_lines:
            break
    return "\n".join(meaningful).strip()


def is_task_for_module(task: Task, module_key: str) -> bool:
    """Определяет принадлежность задачи модулю/репозиторию.

    Логика: корневой changelog ``aegis-platform`` содержит все задачи;
    выделенные проекты матчатся по имени проекта; остальные — по сабмодулю
    (точное/частичное вхождение), тегам заголовка (``[sub]``, ``[sub-``,
    ``sub:``) и ключу модуля в заголовке/сабмодуле.
    """
    info = MODULE_REPO_MAP.get(module_key)
    if not info:
        return False

    task_project = (task.project or "").lower()
    task_submodule = (task.submodule or "").lower()
    task_title = (task.title or "").lower()

    if module_key == "aegis-platform":
        return True

    if module_key not in ("talos", "ops-meta") and task_project in [
        p.lower() for p in info["vaultProjects"]
    ]:
        return True

    for sub in info["submodules"]:
        sub_lower = sub.lower()
        if task_submodule == sub_lower or sub_lower in task_submodule:
            return True
        if (
            f"[{sub_lower}]" in task_title
            or f"[{sub_lower}-" in task_title
            or f"{sub_lower}:" in task_title
        ):
            return True

    if f"[{module_key.lower()}]" in task_title or module_key.lower() in task_submodule:
        return True

    return False


def _is_done(task: Task) -> bool:
    return task.status == "Done" or task.column == "Done"


def sort_done_tasks(tasks: list[Task]) -> list[Task]:
    """Сортирует завершённые задачи: свежие валидные даты — первыми.

    Порядок: задачи с валидной датой `YYYY-MM-DD` идут раньше недатированных;
    внутри групп — по убыванию строки даты (completed_at → created_at).
    Две стабильные сортировки: сначала по «сырой» дате по убыванию, затем
    по наличию валидной даты по убыванию.
    """
    ordered = sorted(
        tasks,
        key=lambda t: t.completed_at or t.created_at or "",
        reverse=True,
    )
    ordered.sort(key=lambda t: 1 if parse_task_date(t) else 0, reverse=True)
    return ordered


def _generate_header(total_count: int, tasks: list[Task], default_min: str = "2025-07-03") -> tuple[str, str]:
    valid_dates = sorted(
        d for d in (parse_task_date(t) for t in tasks) if d.startswith("20")
    )
    min_date = valid_dates[0] if valid_dates else default_min
    max_date = valid_dates[-1] if valid_dates else format_date(_now_iso())
    return min_date, max_date


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def generate_vault_changelog_content(tasks: list[Task]) -> str:
    """Генерирует содержимое корневого ``_changelog.md`` Obsidian Vault.

    Args:
        tasks: все задачи всех проектов.

    Returns:
        Markdown с накопленной статистикой, Recent Actions (топ-30) и
        разбивкой по проектам.
    """
    done_tasks = sort_done_tasks([t for t in tasks if _is_done(t)])
    total_count = len(done_tasks)
    min_date, max_date = _generate_header(total_count, done_tasks)

    project_groups: dict[str, list[Task]] = {}
    for task in done_tasks:
        project_groups.setdefault(task.project or "aegis-platform", []).append(task)

    recent_lines = []
    for task in done_tasks[:30]:
        date = format_date(task.completed_at or task.created_at)
        sub = f"`[{task.submodule}]` " if task.submodule else ""
        prio = " 🔥" if task.priority == "critical" else (" ⚡" if task.priority == "high" else "")
        summary = extract_task_summary(task.description, 2)
        summary_text = f"\n  > {summary.replace(chr(10), chr(10) + '  > ')}" if summary else ""
        recent_lines.append(f"- **{sub}{task.title}** (`{date}`){prio}{summary_text}")

    project_sections = []
    for p_name, p_tasks in project_groups.items():
        items = "\n".join(
            f"- **{t.title}** (`{format_date(t.completed_at or t.created_at)}`)"
            for t in p_tasks
        )
        project_sections.append(f"## 📦 `{p_name}` ({len(p_tasks)} задач)\n\n{items}")

    joined_sections = "\n\n---\n\n".join(project_sections)

    parts = [
        f"# 🚀 Aegis Platform Changelog ({min_date} — {max_date})",
        "",
        f"> **Всего завершено задач:** {total_count}  ",
        f"> **Период:** с {min_date} по {max_date}  ",
        f"> **Последняя синхронизация:** `{_now_iso()}`  ",
        "> **Источник правды:** Obsidian Vault (`D:\\STORAGEKIR\\Projects`)",
        "",
        "---",
        "",
        "## ⚡ Недавние действия платформы (Recent Actions)",
        "",
        "\n".join(recent_lines),
    ]
    if joined_sections:
        parts.extend(["", "---", "", joined_sections, ""])
    return "\n".join(parts)


def generate_module_changelog_content(module_key: str, tasks: list[Task]) -> str:
    """Генерирует содержимое ``docs/CHANGELOG.md`` для конкретного модуля.

    Args:
        module_key: ключ модуля из ``MODULE_REPO_MAP``.
        tasks: все задачи всех проектов (фильтрация по модулю внутри).

    Returns:
        Markdown с Recent Actions (топ-15) и полной хронологией модуля.
    """
    module_tasks = sort_done_tasks(
        [t for t in tasks if _is_done(t) and is_task_for_module(t, module_key)]
    )
    total_count = len(module_tasks)
    min_date, max_date = _generate_header(total_count, module_tasks)

    if module_tasks:
        recent_blocks = []
        for task in module_tasks[:15]:
            date = format_date(task.completed_at or task.created_at)
            sub = f"`[{task.submodule}]` " if task.submodule else ""
            prio_badge = (
                " `[critical]`"
                if task.priority == "critical"
                else (" `[high]`" if task.priority == "high" else "")
            )
            summary = extract_task_summary(task.description, 3)
            summary_md = f"\n\n{summary}" if summary else ""
            recent_blocks.append(
                f"### 🔹 {sub}{task.title}\n- **Дата:** `{date}` | **Приоритет:**{prio_badge or ' `[normal]`'}{summary_md}"
            )
        recent = "\n\n".join(recent_blocks)
    else:
        recent = "_Пока нет завершённых задач в данном модуле._"

    if module_tasks:
        history = "\n".join(
            f"- **{t.title}** (`{format_date(t.completed_at or t.created_at)}`)"
            for t in module_tasks
        )
    else:
        history = "_История пуста._"

    return f"""# 📜 Changelog — {module_key}

> **Модуль / Подсистема:** `{module_key}`  
> **Всего завершено задач:** {total_count}  
> **Период:** с {min_date} по {max_date}  
> **Последнее обновление:** `{_now_iso()}`  
> **Источник:** Obsidian Task Tracker (`talos` / нативный obsidian-todo)

---

## ⚡ Недавние действия (Recent Actions)

{recent}

---

## 📋 Полная хронология задач ({total_count})

{history}
"""


def sync_all_changelogs(
    projects_dir: str | Path,
    aegis_root: str | Path,
    tasks: list[Task],
) -> ChangelogSyncResult:
    """Синхронизирует все changelog-файлы зонтика.

    Args:
        projects_dir: каталог ``<vault>/Projects``.
        aegis_root: корень workspace ``aegis-platform``.
        tasks: все задачи всех проектов.

    Returns:
        ChangelogSyncResult с путями обновлённых файлов и статистикой.
    """
    projects = Path(projects_dir)
    root = Path(aegis_root)

    vault_path = projects / "_changelog.md"
    vault_path.write_text(generate_vault_changelog_content(tasks), encoding="utf-8")

    updated_docs: list[str] = []
    for module_key, info in MODULE_REPO_MAP.items():
        repo_dir = (root / info["repoDir"]).resolve()
        if not repo_dir.is_dir():
            continue
        docs_dir = repo_dir / "docs"
        docs_dir.mkdir(parents=True, exist_ok=True)
        changelog_file = docs_dir / "CHANGELOG.md"
        changelog_file.write_text(
            generate_module_changelog_content(module_key, tasks), encoding="utf-8"
        )
        updated_docs.append(str(changelog_file))

    return ChangelogSyncResult(
        vault_changelog_path=str(vault_path),
        module_changelog_paths=updated_docs,
        total_done_tasks=sum(1 for t in tasks if _is_done(t)),
        updated_at=_now_iso(),
    )


def detect_aegis_root() -> str:
    """Определяет корень workspace ``aegis-platform``.

    Порядок: переменная ``AEGIS_ROOT`` → усечение текущего каталога по
    вхождению ``aegis-platform`` → дефолт ``D:\\git\\aegis-platform``.
    """
    env = os.environ.get("AEGIS_ROOT")
    if env:
        return env
    cwd = os.getcwd().lower()
    idx = cwd.find("aegis-platform")
    if idx != -1:
        return os.getcwd()[: idx + len("aegis-platform")]
    return "D:\\git\\aegis-platform"
