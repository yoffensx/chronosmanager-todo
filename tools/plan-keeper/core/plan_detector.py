#!/usr/bin/env python3
"""plan_detector.py — чистое ядро Plan Keeper (без хостового I/O).

Домен Plan Keeper: по массиву задач, находящихся в работе, определить единственную
активную задачу, вычислить её текущий фокусный шаг и остаток чеклиста. Ядро оперирует
исключительно строками и словарями в памяти — чтение файлов, окружения и сетевые
операции выполняют адаптеры (`adapters/common/vault.py`, `adapters/common/plan_keeper_cli.py`).

Контракт типов:
    TaskInfo — словарь вида:
        {
            "title": str,            # заголовок задачи (stem файла-карточки)
            "project": str,          # имя проекта Obsidian (каталог верхнего уровня vault)
            "id": str,               # идентификатор из frontmatter (может быть пустым)
            "priority": str,         # приоритет из frontmatter (default "medium")
            "subtasks": [{"title": str, "done": bool}, ...],
            "current_step": str,     # первый незавершённый пункт илиfallback-фраза
            "total": int,            # всего пунктов чеклиста
            "completed": int,        # выполнено пунктов
        }

Инварианты:
    * функции не читают диск, окружение и сеть — детерминированы относительно входов;
    * отсутствие активного шага выражается непустым `current_step` (fallback-фраза),
      а не None — потребители гарантированно получают строку;
    * `PROJECT_ROUTES` — доменное правило маршрутизации «каталог workspace → проект
      Obsidian», синхронизировано с таблицей маршрутизации задач корневого AGENTS.md.
"""

from __future__ import annotations

import re
from typing import Any

# Маршрутизация: фрагмент пути рабочего каталога → имя проекта в Obsidian Vault.
# Синхронизировано с таблицей «Маршрутизация задач» корневого AGENTS.md workspace.
PROJECT_ROUTES: dict[str, str] = {
    "argus-bot": "argus-bot",
    "athena-brain": "athena-brain",
    "sybil-recon": "sybil-recon",
    "behemoth-pentest": "behemoth-pentest",
    "netfp": "netfp",
    "ops-meta": "ops-meta",
    "talos": "talos-orchestrator",
    "talos-orchestrator": "talos-orchestrator",
    "hephaestus-tools": "ops-meta",
    "mirage-spoofing-system": "mirage-spoofing-system",
    "patched-chromium": "patched-chromium",
    "metis-notes-keeper": "metis-notes-keeper",
    "poe-bot": "poe-bot",
}

# Финальная стадия задачи без явных чекбоксов — приёмка и закрытие.
FINALIZATION_STEP = "Финализация и сдача задачи"

# Чекбокс Obsidian-карточки: "- [ ] текст" / "- [x] текст".
CHECKBOX_PATTERN = re.compile(r"^-\s*\[([ xX])\]\s*(.+)$")


def infer_project_from_path(
    path_hint: str, routes: dict[str, str] | None = None
) -> str | None:
    """Определяет проект Obsidian по фрагменту пути или произвольной строке-подсказке.

    Контракт:
        args:
            path_hint: строка, содержащая фрагмент файлового пути (любые разделители);
            routes:    внешние переопределения маршрутизации (фрагмент → проект),
                например из `<projects_dir>/_config.json` (ключ `planKeeper.routes`).
                Переопределяют встроенные PROJECT_ROUTES при конфликте ключей.
        returns:
            Имя проекта Obsidian, если подсказка содержит известный каталог
            workspace, иначе None. Сопоставление регистронезависимое, по подстроке.
    """
    merged = dict(PROJECT_ROUTES)
    if routes:
        merged.update(routes)
    lowered = path_hint.lower().replace("\\", "/")
    for repo_fragment, project in merged.items():
        if repo_fragment in lowered:
            return project
    return None


def parse_frontmatter(content: str) -> tuple[dict[str, Any], str]:
    """Разделяет markdown-карточку на простое YAML-frontmatter и тело.

    Контракт:
        args:
            content: полный текст карточки (UTF-8).
        returns:
            Кортеж (frontmatter, body). frontmatter — плоский словарь скаляров
            (строки/bool/None); значения-массивы и вложенности не поддерживаются
            сознательно: карточкам задач достаточно скаляров. body — текст после
            закрывающего "---" (или исходный текст, если frontmatter отсутствует).
    """
    if not content.startswith("---"):
        return {}, content
    parts = content.split("---", 2)
    if len(parts) < 3:
        return {}, content
    frontmatter: dict[str, Any] = {}
    for line in parts[1].splitlines():
        if ":" not in line:
            continue
        key, val = line.split(":", 1)
        key = key.strip()
        val = val.strip().strip("\"'")
        if val.lower() == "true":
            frontmatter[key] = True
        elif val.lower() == "false":
            frontmatter[key] = False
        elif val.lower() == "null" or val == "":
            frontmatter[key] = None if val.lower() == "null" else val
        else:
            frontmatter[key] = val
    return frontmatter, parts[2]


def parse_task_content(content: str, *, project: str, title: str) -> dict[str, Any]:
    """Разбирает текст карточки задачи в TaskInfo (чистая функция).

    Контракт:
        args:
            content: полный текст markdown-карточки.
            project: имя проекта Obsidian (метаданные, добавляются адаптером).
            title:   заголовок задачи (обычно stem имени файла).
        returns:
            TaskInfo (см. модульный docstring). Чекбокс собираются из всего тела
            карточки (включая вложенные секции); порядок — как в файле.
        invariant:
            `current_step` всегда непустая строка: при незакрытых шагах — первый
            незавершённый, при пустом чеклисте — FINALIZATION_STEP.
    """
    frontmatter, body = parse_frontmatter(content)
    priority = str(frontmatter.get("priority") or "medium")

    subtasks: list[dict[str, Any]] = []
    for line in body.splitlines():
        match = CHECKBOX_PATTERN.match(line.strip())
        if match:
            subtasks.append(
                {
                    "title": match.group(2).strip(),
                    "done": match.group(1).lower() == "x",
                }
            )

    current_step: str | None = None
    todos: list[dict[str, Any]] = []
    found_active = False
    for item in subtasks:
        if item["done"]:
            todos.append(
                {"content": item["title"], "status": "completed", "priority": priority}
            )
        elif not found_active:
            current_step = item["title"]
            todos.append(
                {"content": item["title"], "status": "in_progress", "priority": "high"}
            )
            found_active = True
        else:
            todos.append(
                {"content": item["title"], "status": "pending", "priority": priority}
            )

    return {
        "id": str(frontmatter.get("id") or ""),
        "title": title,
        "project": project,
        "priority": priority,
        "subtasks": subtasks,
        "todos": todos,
        "current_step": current_step or (title if not subtasks else FINALIZATION_STEP),
        "total": len(subtasks),
        "completed": sum(1 for s in subtasks if s["done"]),
    }


def select_active_task(candidates: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Выбирает активную задачу из упорядоченного списка кандидатов.

    Контракт:
        args:
            candidates: TaskInfo-словари, уже упорядоченные адаптером по убыванию
                времени последней модификации файла-карточки.
        returns:
            Первый кандидат или None для пустого списка. Правило «последняя
            тронутая карточка — активная» фиксируется здесь, в ядре, чтобы все
            клиенты получали одинаковый выбор.
    """
    return candidates[0] if candidates else None


def filter_in_scope(
    candidates: list[dict[str, Any]], scope: set[str] | None
) -> list[dict[str, Any]]:
    """Фильтрует кандидатов по скоупу сессии — изоляция workspace (чистая функция).

    Контракт:
        args:
            candidates: TaskInfo-словари;
            scope:      имена проектов Obsidian, разрешённые сессии, или None —
                ограничение не задано (поведение без изоляции).
        returns:
            Кандидаты, чей `project` входит в scope; при scope=None вход без
            изменений. Задача проекта вне скоупа сессии не может стать активной.
    """
    if scope is None:
        return candidates
    return [task for task in candidates if task.get("project") in scope]
