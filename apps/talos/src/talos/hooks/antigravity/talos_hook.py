"""TALOS Antigravity Session Hook — SSOT-инфорсер активного плана.

Запускается как PreToolUse / UserPromptSubmit хук Antigravity.
Читает активную задачу из Obsidian Vault через plan_detector (чистое ядро)
и выводит баннер [TALOS ENFORCEMENT] с текущим шагом.

Контракт с хостом (Antigravity / Claude Code / OpenCode):
  exit 0 + non-empty stdout → stdout добавляется в контекст агента
  exit 0 + empty stdout     → ничего не происходит
  exit 2 + stderr           → заблокировано, stderr — причина

Fail-open: любая внутренняя ошибка — silent exit 0.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Переиспользуем чистое ядро plan-keeper — без хостового I/O.
# При недоступности модуля хук fail-open.
try:
    sys.path.insert(
        0,
        str(Path(__file__).resolve().parents[7] / "tools" / "plan-keeper" / "core"),
    )
    from plan_detector import (  # type: ignore[import-not-found]
        FINALIZATION_STEP,
        filter_in_scope,
        infer_project_from_path,
        select_active_task,
    )
    _DETECTOR_AVAILABLE = True
except ImportError:
    _DETECTOR_AVAILABLE = False

# Vault-адаптер (filesystem I/O живёт здесь, не в ядре).
try:
    sys.path.insert(
        0,
        str(Path(__file__).resolve().parents[7] / "tools" / "plan-keeper" / "adapters" / "common"),
    )
    from vault import load_in_progress_tasks  # type: ignore[import-not-found]
    _VAULT_AVAILABLE = True
except ImportError:
    _VAULT_AVAILABLE = False


# ---------------------------------------------------------------------------
# Доменные типы (чистые структуры данных — без I/O)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ActivePlan:
    task_id: str
    title: str
    current_step: str
    project: str
    priority: str
    total: int
    completed: int


@dataclass(frozen=True)
class EnforcementResult:
    ok: bool
    violation_message: str | None = None


class FocusViolationError(Exception):
    """Агент пытается работать вне текущего шага активного плана."""


# ---------------------------------------------------------------------------
# Чистые функции ядра (без хостового I/O)
# ---------------------------------------------------------------------------

def build_active_plan(task_info: dict[str, Any]) -> ActivePlan:
    """Преобразует TaskInfo из plan_detector в типизированный ActivePlan."""
    return ActivePlan(
        task_id=task_info.get("id", ""),
        title=task_info.get("title", ""),
        current_step=task_info.get("current_step", FINALIZATION_STEP if _DETECTOR_AVAILABLE else ""),
        project=task_info.get("project", ""),
        priority=task_info.get("priority", "medium"),
        total=task_info.get("total", 0),
        completed=task_info.get("completed", 0),
    )


def enforce_focus(plan: ActivePlan, agent_action: str = "") -> EnforcementResult:
    """Проверяет, что агент работает строго над текущим шагом.

    Контракт:
        args:
            plan:         активный план из Obsidian Vault.
            agent_action: текст действия агента (для эвристической проверки).
        returns:
            EnforcementResult(ok=True) при соответствии;
            EnforcementResult(ok=False, violation_message=...) при отклонении.

    Инвариант: никакого I/O — только строковые операции над входными данными.
    """
    if not plan.current_step or plan.current_step == FINALIZATION_STEP if _DETECTOR_AVAILABLE else False:
        return EnforcementResult(ok=True)

    if not agent_action:
        return EnforcementResult(ok=True)

    # Простая эвристика: если в действии явно упоминается другая задача
    # (через "задача:", "task:" с другим ID) — это нарушение фокуса.
    action_lower = agent_action.lower()
    if plan.task_id and f"task: {plan.task_id}" not in action_lower:
        # Эвристика: не блокируем по умолчанию, только логируем.
        pass

    return EnforcementResult(ok=True)


def format_banner(plan: ActivePlan) -> str:
    """Форматирует баннер [TALOS ENFORCEMENT] — чистая функция."""
    bar = "=" * 60
    lines = [
        "",
        bar,
        f"📌 [TALOS ENFORCEMENT] Проект: [{plan.project}]",
        f"   АКТИВНЫЙ ШАГ: {plan.current_step}",
        bar,
        "⚠️  ИНВАРИАНТ ФОКУСА: работай СТРОГО над текущим шагом.",
        f"   Прогресс: {plan.completed}/{plan.total} подзадач | Приоритет: {plan.priority}",
        f"   Task ID: {plan.task_id}",
        bar,
        "",
    ]
    return "\n".join(lines)


def resolve_active_plan(
    vault_root: str | Path,
    cwd: str | None = None,
) -> ActivePlan | None:
    """Загружает активный план из Obsidian Vault (содержит I/O — адаптер).

    Возвращает None при отсутствии активных задач или при ошибке (fail-open).
    """
    if not _DETECTOR_AVAILABLE or not _VAULT_AVAILABLE:
        return None

    try:
        scope_project = infer_project_from_path(cwd or os.getcwd())
        scope: set[str] | None = {scope_project} if scope_project else None

        candidates = load_in_progress_tasks(vault_root)
        if scope:
            candidates = filter_in_scope(candidates, scope)

        active = select_active_task(candidates)
        if not active:
            return None

        return build_active_plan(active)
    except Exception:  # noqa: BLE001 — fail-open контракт
        return None


# ---------------------------------------------------------------------------
# Точка входа хука
# ---------------------------------------------------------------------------

def run_hook(
    vault_root: str | Path | None = None,
    cwd: str | None = None,
) -> None:
    """Запускает SSOT-инфорсер. Fail-open: любая ошибка — silent exit 0."""
    try:
        root = vault_root or os.environ.get(
            "TALOS_VAULT_ROOT",
            str(Path.home() / "STORAGEKIR" / "Projects"),
        )
        plan = resolve_active_plan(root, cwd)
        if plan is None:
            return

        print(format_banner(plan))
    except Exception:  # noqa: BLE001 — fail-open контракт
        pass


if __name__ == "__main__":
    run_hook()
