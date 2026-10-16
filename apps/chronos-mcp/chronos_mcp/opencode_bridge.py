"""Автоматический мост Chronos ⇄ OpenCode TUI (sidebar-todo).

Транслирует шаги активной задачи Chronos в .opencode/todos.json и todowrite-формат,
устраняя необходимость ручного двойного ведения задач (todowrite + chronos__*).
Все операции fail-open: ошибка записи никогда не ломает транзакцию Chronos.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

logger = logging.getLogger("chronos.opencode_bridge")


def find_workspace_root(cwd: str | None = None) -> Path:
    """Находит корень рабочего репозитория (поиск .git вверх по дереву)."""
    env_root = os.environ.get("OPENCODE_WORKSPACE_DIR")
    if env_root and os.path.isdir(env_root):
        return Path(env_root).resolve()

    start = Path(cwd or os.getcwd()).resolve()
    curr: Path | None = start
    while curr is not None:
        if (curr / ".git").exists() or (curr / ".opencode").exists():
            return curr
        parent = curr.parent
        if parent == curr:
            break
        curr = parent
    return start


def sync_opencode_todos(
    store: Any,
    task_id: str | None,
    cwd: str | None = None,
    force_all_done: bool = False,
) -> bool:
    """Транслирует подзадачи Chronos в локальные файлы .opencode/todos.json и .opencode/todo.json."""
    if not task_id:
        return False

    try:
        task = store.get_task(task_id) if hasattr(store, "get_task") else None
        if not task:
            return False

        subtasks = getattr(task, "subtasks", []) or []
        is_task_done = force_all_done or getattr(task, "status", "").lower() in ("done", "closed")

        todos: list[dict[str, Any]] = []
        found_in_progress = False

        if subtasks:
            for s in subtasks:
                sub_id = str(getattr(s, "id", "") or "")
                title = str(getattr(s, "title", "") or "")
                done = bool(getattr(s, "done", False))

                if is_task_done or done:
                    status = "completed"
                elif not found_in_progress:
                    status = "in_progress"
                    found_in_progress = True
                else:
                    status = "pending"

                todos.append(
                    {
                        "id": sub_id,
                        "content": title,
                        "status": status,
                    }
                )
        else:
            todos.append(
                {
                    "id": str(getattr(task, "id", task_id)),
                    "content": str(getattr(task, "title", "Task")),
                    "status": "completed" if is_task_done else "in_progress",
                }
            )

        workspace = find_workspace_root(cwd)
        opencode_dir = workspace / ".opencode"
        try:
            opencode_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass

        payload = json.dumps(todos, ensure_ascii=False, indent=2)

        # Атомарная запись в todos.json и todo.json
        for filename in ("todos.json", "todo.json"):
            target_file = opencode_dir / filename
            temp_file = opencode_dir / f"{filename}.tmp.{os.getpid()}"
            try:
                temp_file.write_text(payload, encoding="utf-8")
                temp_file.replace(target_file)
            except Exception as write_err:
                logger.debug("opencode_bridge: write failed for %s: %s", target_file, write_err)
                if temp_file.exists():
                    try:
                        temp_file.unlink()
                    except OSError:
                        pass

        return True
    except Exception as exc:
        logger.debug("opencode_bridge: sync failed for task %s: %s", task_id, exc)
        return False
