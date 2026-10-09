"""Нормализация описания задач, валидация полей и авто-декомпозиция (SLOC <= 350)."""

from __future__ import annotations

import re
from typing import Any

from chronos_store.chronos_sqlite import ChronosTaskStore


def normalize_task_description(desc: str) -> str:
    """Приводит описание задачи к 4 каноническим секциям Markdown."""
    raw = (desc or "").strip()
    sections = [
        "## 🎯 Цель и контекст",
        "## 📂 Скоуп (файлы и модули)",
        "## ✅ Критерии сдачи (DoD)",
        "## 🛡️ Ограничения и инварианты",
    ]

    has_canonical = all(s in raw for s in ["Цель", "Скоуп", "Критерии", "Ограничения"])
    if has_canonical:
        return raw

    goal = raw
    files = "Не указаны явно"
    dod = "- [ ] Реализация завершена и проверена тестами"
    invariants = "diff < 250 строк, чистая архитектура"

    m_goal = re.search(r"(?:Цель|Goal)[:\s]+(.*?)(?=(?:Файлы|Files|DoD|Критерии|Ограничения|$))", raw, re.DOTALL | re.IGNORECASE)
    if m_goal:
        goal = m_goal.group(1).strip()

    m_files = re.search(r"(?:Файлы|Files|Scope)[:\s]+(.*?)(?=(?:DoD|Критерии|Ограничения|Цель|$))", raw, re.DOTALL | re.IGNORECASE)
    if m_files:
        files = m_files.group(1).strip()

    m_dod = re.search(r"(?:DoD|Критерии|Acceptance)[:\s]+(.*?)(?=(?:Ограничения|Invariants|Файлы|Цель|$))", raw, re.DOTALL | re.IGNORECASE)
    if m_dod:
        dod = m_dod.group(1).strip()

    m_inv = re.search(r"(?:Ограничения|Invariants)[:\s]+(.*?)$", raw, re.DOTALL | re.IGNORECASE)
    if m_inv:
        invariants = m_inv.group(1).strip()

    return f"""## 🎯 Цель и контекст
{goal}

## 📂 Скоуп (файлы и модули)
{files}

## ✅ Критерии сдачи (DoD)
{dod}

## 🛡️ Ограничения и инварианты
{invariants}"""


def decompose_task_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    task_id = str(args.get("taskId") or args.get("task_id") or "")
    if not task_id:
        raise ValueError("Missing required argument: taskId")

    card = store.get_task(task_id)
    if not card:
        raise ValueError(f"Задача '{task_id}' не найдена")

    steps: list[str] = []
    if args.get("steps") and isinstance(args["steps"], list):
        steps = [str(s).strip() for s in args["steps"] if len(str(s).strip()) >= 10]
    else:
        # Автогенерация шагов из описания (секций DoD или файлов)
        raw_dod = ""
        for line in card.description.splitlines():
            if line.strip().startswith("- [ ]") or line.strip().startswith("- "):
                clean = line.strip().lstrip("- [ ]").lstrip("- ").strip()
                if len(clean) >= 10:
                    steps.append(f"[core] {clean}")

        if not steps:
            steps = [
                f"[core] Разработка и реализация {card.title[:30]}: src/, DoD: unit-тесты green",
                f"[test] Написание тестов и верификация: tests/, DoD: make test passed",
            ]

    created = []
    for st in steps:
        sub = store.create_subtask(card.id, st)
        created.append({"id": sub.id, "title": sub.title})

    return {
        "taskId": card.id,
        "task_id": card.id,
        "subtasks": created,
        "count": len(created),
        "created_count": len(created),
    }
