"""Модуль Tool Response Piggybacking & Session Context Auto-inject (ADR-0008)."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from chronos_store.chronos_sqlite import ChronosTaskStore


def format_focus_footer(store: ChronosTaskStore | None) -> str:
    """Генерирует компактную плашку активной задачи для Tool Response Piggybacking.

    Fail-open: возвращает пустую строку при любой ошибке.
    """
    if store is None:
        return ""
    try:
        task = store.get_active_task()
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
        bar = "─" * 60
        return (
            f"\n{bar}\n"
            f"📌 [TALOS] {task.title[:65]}  [{short_id}]\n"
            f"🎯 {step_text}\n"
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
