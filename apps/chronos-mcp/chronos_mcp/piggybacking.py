"""Модуль Tool Response Piggybacking & Session Context Auto-inject (ADR-0008).

DEPRECATED: не подключается к контрактному пути call_tool (server.py) —
ответы инструментов обязаны оставаться чистыми. Функция сохраняется как
библиотечная util-фича с собственными red-тестами до планового вывода.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from chronos_store.chronos_sqlite import ChronosTaskStore


def _suggest_next_action(
    pending_subs: list, total: int, done_count: int, task_title: str = ""
) -> str:
    """Генерирует умную подсказку следующего шага через TALOS Tool Router (Jev Oracle + FastPath + Cache)."""
    if total == 0:
        return "💡 Следующий шаг: вызовите decompose_task или create_subtask"
    if not pending_subs:
        return "💡 Следующий шаг: вызовите run_all_gates, затем finalize_task"

    active_title = pending_subs[0].title
    try:
        from talos_core.operations.tool_router import route_next_action

        rec = route_next_action(
            task_title=task_title,
            active_subtask=active_title,
            has_modified_files=done_count > 0,
            gates_passed=False,
        )
        tools_str = ", ".join(rec.recommended_tools)
        return (
            f"🎯 [Фокус: {rec.action.upper()}] ({rec.source}, уверенность: {rec.confidence:.0%})\n"
            f"👉 Рекомендуемые инструменты: {tools_str}\n"
            f"💡 Обоснование: {rec.reasoning}"
        )
    except Exception:
        # Безопасный фолбэк при недоступности talos_core
        current_title = active_title.lower()
        if any(k in current_title for k in ("test", "тест", "проверк", "dod")):
            return f"💡 Рекомендуемый инструмент: run_gate('unit_tests') или update_subtask('{pending_subs[0].id}', done=True)"
        return f"💡 Текущий фокус: выполните правки для '{active_title[:40]}' -> update_subtask"


def _session_task(store: ChronosTaskStore, session: str):
    """Задача, закреплённая за сессией: сперва session-lock, затем лиз по holder."""
    try:
        held = store.get_session_task(session)
    except Exception:
        held = None
    if held is not None:
        task = store.get_task(held.task_id)
        if task is not None:
            return task
    try:
        lease = store.get_lease_by_holder(session)
    except Exception:
        lease = None
    if lease is not None:
        return store.get_task(lease.task_id)
    return None


def _unambiguous_active_task(store: ChronosTaskStore):
    """Задача активной работы без session — только когда активный лиз ровно один.

    При нуле или нескольких параллельных лизах однозначности нет: показывать
    первую попавшуюся In Progress задачу чужой сессии нельзя.
    """
    try:
        leases = store.list_active_leases()
    except Exception:
        return None
    if len(leases) == 1:
        return store.get_task(leases[0].task_id)
    return None


def format_focus_footer(store: ChronosTaskStore | None, session: str | None = None) -> str:
    """Генерирует компактную плашку активной задачи для Tool Response Piggybacking.

    Плашка привязана к работе сессии: с session показывается задача, залоченная
    или залезенная этой сессией; без session — только если активный лиз в SSOT
    ровно один. Задачи чужих сессий не подставляются никогда.
    Fail-open: возвращает пустую строку при любой ошибке.
    """
    if store is None:
        return ""
    try:
        task = _session_task(store, session) if session else _unambiguous_active_task(store)
        if task is None:
            return ""
        short_id = task.id[:8]
        subs = store.list_subtasks(task.id) if hasattr(store, "list_subtasks") else []
        total = len(subs)
        done_count = sum(1 for sub in subs if getattr(sub, "done", False))
        pending = [sub for sub in subs if not getattr(sub, "done", False)]
        if pending:
            progress = f"[{done_count}/{total} ✓] " if total > 0 else ""
            step_text = f"{progress}{pending[0].title[:70]}"
        elif total > 0:
            step_text = f"[{total}/{total} ✓] все подзадачи выполнены — вызови run_all_gates"
        else:
            step_text = "⚠ подзадачи не созданы — декомпозируй через create_subtask"

        suggestion = _suggest_next_action(
            pending, total, done_count, task_title=getattr(task, "title", "")
        )
        bar = "─" * 60
        return (
            f"\n{bar}\n"
            f"📌 [TALOS] {task.title[:65]}  [{short_id}]\n"
            f"🎯 {step_text}\n"
            f"{suggestion}\n"
            f"⚠️  Работай ТОЛЬКО над этим шагом. Сдача: chronos__finalize_task\n"
            f"{bar}"
        )
    except Exception:  # noqa: BLE001
        return ""


def wrap_auto_inject_banner(ctx_text: str) -> str:
    """Оборачивает текст задачи в яркий баннер восстановления сессии."""
    if not ctx_text or not ctx_text.strip():
        return ""
    return (
        "╔══ ⚠️  TALOS SESSION RESUME — контекст задачи (get_context не был вызван) ══╗\n"
        + ctx_text.strip()
        + "\n╚══ конец контекста — продолжается ответ инструмента ══╝\n\n"
    )
