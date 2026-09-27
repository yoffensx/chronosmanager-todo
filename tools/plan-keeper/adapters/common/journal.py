#!/usr/bin/env python3
"""journal.py — адаптер Memory Keeper: детерминированный журнал сессий из git-фактов.

Память платформы между сессиями. Запись выполняет Stop-хук (по завершении витка
работы агента), чтение — SessionStart-хук следующей сессии. Ключевое свойство:
в журнал попадают ТОЛЬКО детерминированные факты (ветка, коммиты, изменённые
файлы — из git; заголовок и ID — из Obsidian-карточки), поэтому память
физически не может быть галлюцинацией.

Хранение: `<$AEGIS_DATA>/plan-keeper/journal/<проект>/<YYYY-MM-DD>.md` —
инвариант единого корня данных; группировка по проекту Obsidian позволяет
SessionStart инъецировать только релевантную историю.

Все функции fail-soft: ошибки git/файловой системы не покидают модуль.
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

# Каталог core/ — в sys.path (конвенция репозитория).
_CORE_DIR = Path(__file__).resolve().parent.parent.parent / "core"
if str(_CORE_DIR) not in sys.path:
    sys.path.insert(0, str(_CORE_DIR))

from plan_detector import infer_project_from_path

from session_state import collect, recent_commits
from vault import data_root, load_project_routes

# Ограничения (хук не должен тормозить и раздувать контекст).
_MAX_COMMITS = 10
_MAX_FILES = 10
_RECENT_DAYS = 3
_RECENT_MAX_CHARS = 1800

_ENTRY_SEPARATOR = "---"


def _resolve_project(projects_dir: Path, cwd: str) -> str:
    """Проект Obsidian по cwd (внешние маршруты поверх встроенных) или 'common'."""
    routes = load_project_routes(projects_dir)
    return infer_project_from_path(cwd, routes) or "common"


def journal_dir(projects_dir: Path, cwd: str) -> Path:
    """Каталог журнала проекта: `<data_root>/plan-keeper/journal/<проект>/`."""
    project = _resolve_project(projects_dir, cwd)
    return data_root_or_default() / "plan-keeper" / "journal" / project


def data_root_or_default() -> Path:
    """data_root() с гарантированным фолбэком ~/.aegis/data (для записи журнала)."""
    root = data_root()
    return root if root else Path.home() / ".aegis" / "data"


def write_stop_entry(
    cwd: str,
    task_info: dict[str, Any] | None,
    todos: list[dict[str, Any]] | None = None,
) -> Path | None:
    """Append-запись журнала по факту витка работы (вызывает Stop-хук).

    Контракт:
        args:
            cwd:       рабочий каталог клиента;
            task_info: TaskInfo активной задачи (или None — сессия без задачи).
        returns:
            Путь файла журнала или None при ошибке (fail-soft).
        invariant:
            Только детерминированные факты: git (ветка/коммиты/файлы) и
            Obsidian-карточка. Повторные записи в тот же файл дописываются
            с меткой времени.
    """
    if not cwd or not Path(cwd).is_dir():
        return None
    projects_dir = _projects_dir_soft()
    try:
        out_dir = (
            journal_dir(projects_dir, cwd)
            if projects_dir
            else data_root_or_default() / "plan-keeper" / "journal" / "common"
        )
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"{datetime.now():%Y-%m-%d}.md"  # noqa: DTZ005 — журнал в локальном времени машины

        state = collect(cwd)
        now = datetime.now()  # noqa: DTZ005 — журнал в локальном времени машины
        title = (task_info or {}).get("title") or "сессия без активной задачи"
        task_id = (task_info or {}).get("id") or "-"

        lines = [
            f"## {now:%H:%M} — {title}",
            f"- задача: {task_id}",
        ]
        if state.get("is_git"):
            lines.append(
                f"- ветка: {state.get('branch', '-')}; последний коммит: {state.get('last_commit') or '-'}"
            )
            commits = recent_commits(cwd, limit=_MAX_COMMITS)
            if commits:
                lines.append("- коммиты витка (git, 6ч):")
                lines.extend(f"  {c}" for c in commits)
            if state.get("dirty_count"):
                files = ", ".join(state.get("dirty_files", []))
                more = state["dirty_count"] - len(state.get("dirty_files", []))
                suffix = f" (+{more})" if more > 0 else ""
                lines.append(
                    f"- незакоммичено ({state['dirty_count']}): {files}{suffix}"
                )
        else:
            lines.append("- вне git-репозитория")

        if todos:
            lines.append("- todo-лист на конец сессии:")
            for todo in todos:
                if isinstance(todo, dict):
                    content = str(
                        todo.get("content") or todo.get("title") or ""
                    ).strip()
                    if content:
                        status = str(todo.get("status") or "pending")
                        mark = {"completed": "x", "in_progress": "/"}.get(status, " ")
                        lines.append(f"  - [{mark}] {content}")

        header = "" if out_path.exists() else f"# Журнал: {out_path.parent.name}\n\n"
        with out_path.open("a", encoding="utf-8") as fp:
            fp.write(header + "\n".join(lines) + "\n\n")
        return out_path
    except OSError:
        return None


def _projects_dir_soft():
    """Резолв каталога проектов без исключений (для маршрутизации журнала)."""
    try:
        from vault import resolve_projects_dir

        return resolve_projects_dir()
    except Exception:  # noqa: BLE001 — журнал не должен ломать Stop-хук
        return None


def load_recent(
    projects_dir: Path, cwd: str, max_chars: int = _RECENT_MAX_CHARS
) -> str:
    """Возвращает свежие записи журнала проекта для инъекции в новую сессию.

    Контракт:
        args:
            projects_dir: каталог проектов vault (для маршрутизации проекта);
            cwd:          рабочий каталог клиента;
            max_chars:    потолок объёма (контекст не раздуваем).
        returns:
            Markdown-блок «Что делали раньше» (новое сверху, до _RECENT_DAYS
            файлов) или пустая строка, если журнала ещё нет.
    """
    project = _resolve_project(projects_dir, cwd)
    journal_root = data_root_or_default() / "plan-keeper" / "journal"
    blocks: list[str] = []
    remaining = max_chars
    for day in range(_RECENT_DAYS):
        day_path = (
            journal_root
            / project
            / f"{(datetime.now() - timedelta(days=day)):%Y-%m-%d}.md"  # noqa: DTZ005 — локальное время
        )
        try:
            content = day_path.read_text(encoding="utf-8").strip()
        except OSError:
            continue
        entries = [
            e.strip()
            for e in re.split(r"\n(?=## )", content)
            if e.strip().startswith("## ")
        ]
        for entry in reversed(entries):  # свежие записи — сверху
            block = entry if len(entry) <= remaining else entry[:remaining] + "…"
            blocks.append(block)
            remaining -= len(block) + 2
            if remaining <= 0:
                break
        if remaining <= 0:
            break
    if not blocks:
        return ""
    return (
        "🧠 Что делали раньше (журнал сессий, детерминированные git-факты):\n"
        + "\n".join(blocks)
    )


def reset_counter_state(session_id: str) -> None:
    """Сбрасывает счётчик правок сессии (после срабатывания nudge или Stop)."""
    try:
        state_path(_session_state_dir(), session_id).unlink(missing_ok=True)
    except OSError:
        pass


def _session_state_dir() -> Path:
    return data_root_or_default() / "plan-keeper" / "state"


def state_path(base_dir: Path, session_id: str) -> Path:
    """Путь файла счётчика правок сессии (session_id санитизируется)."""
    safe = re.sub(r"[^a-zA-Z0-9_-]", "-", session_id or "unknown")[:80]
    return base_dir / f"{safe}.json"


def bump_edit_counter(session_id: str, task_file: str | None) -> dict[str, Any]:
    """Инкрементирует счётчик правок сессии (PostToolUse Edit/Write).

    Контракт:
        args:
            session_id: идентификатор сессии из payload хука;
            task_file:  путь файла активной карточки (для порога напоминания).
        returns:
            {"count": int, "task_file": str|None, "task_mtime": float|None}.
        invariant:
            Фиксируем mtime карточки на первый правке сессии: если после N правок
            mtime не изменился — карточка не обновлялась, Stop-хук напомнит.
    """
    base_dir = _session_state_dir()
    path = state_path(base_dir, session_id)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    count = int(data.get("count", 0)) + 1
    task_mtime: float | None = data.get("task_mtime")
    if task_mtime is None and task_file:
        try:
            task_mtime = Path(task_file).stat().st_mtime
        except OSError:
            task_mtime = None
    result = {"count": count, "task_file": task_file, "task_mtime": task_mtime}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result), encoding="utf-8")
    except OSError:
        pass
    return result


_TODOS_STATE = "last-todos.json"
_TODOS_MAX_AGE_HOURS = 24


def save_last_todos(
    session_id: str, project: str | None, todos: list[dict[str, Any]]
) -> None:
    """Сохраняет последний известный todo-лист сессии (PostToolUse TodoWrite).

    Контракт:
        args:
            session_id: идентификатор сессии из payload хука;
            project:    проект Obsidian сессии (для фильтра при восстановлении);
            todos:      массив записей todowrite из tool_input.
        invariant:
            Это ground truth «последнего известного todo-листа»: пишется напрямую
            из payload хука, без участия модели — восстановление не галлюцинирует.
    """
    base = data_root_or_default() / "plan-keeper" / "state"
    data = {
        "session_id": session_id,
        "ts": datetime.now().isoformat(timespec="seconds"),  # noqa: DTZ005 — локальное время
        "project": project or "",
        "todos": todos,
    }
    try:
        base.mkdir(parents=True, exist_ok=True)
        (base / _TODOS_STATE).write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf-8"
        )
    except (OSError, TypeError):
        pass


def load_last_todos(
    project: str | None = None, max_age_hours: int = _TODOS_MAX_AGE_HOURS
) -> list[dict[str, Any]]:
    """Возвращает последний сохранённый todo-лист (свежий и совпадающий по проекту).

    Контракт:
        args:
            project:       проект текущей сессии; если оба проекта известны и
                различаются — список не тот, возвращается пустой массив;
            max_age_hours: потолок свежести записи.
        returns:
            Массив записей todowrite или пустой список.
    """
    path = data_root_or_default() / "plan-keeper" / "state" / _TODOS_STATE
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    saved_project = str(data.get("project") or "")
    if project and saved_project and saved_project != project:
        return []
    saved_at_raw = str(data.get("ts") or "")
    if saved_at_raw:
        try:
            saved_at = datetime.fromisoformat(saved_at_raw)
            if datetime.now() - saved_at > timedelta(hours=max_age_hours):  # noqa: DTZ005 — локальное время
                return []
        except ValueError:
            return []
    todos = data.get("todos")
    return todos if isinstance(todos, list) else []


def mark_nudge_if_stale(session_id: str, threshold: int = 6) -> None:
    """Ставит отложенное напоминание, если правок много, а карточка не менялась.

    Контракт:
        args:
            session_id: идентификатор сессии из payload хука;
            threshold:  порог числа правок (Edit/Write) без обновления карточки.
        invariant:
            Порог достигнут И mtime карточки не изменился с первой правки →
            в state-файл пишется поле "nudge"; само напоминание УХОДИТ в
            следующем UserPromptSubmit (consume_nudge) — Stop не внедряет
            additionalContext. Счётчик сбрасывается, чтобы напоминать не чаще
            одного раза за окно правок.
    """
    path = state_path(_session_state_dir(), session_id)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if int(data.get("count", 0)) < threshold:
        return
    task_file = data.get("task_file")
    stale = True
    if task_file and data.get("task_mtime") is not None:
        try:
            stale = Path(task_file).stat().st_mtime <= float(data["task_mtime"])
        except OSError:
            stale = True
    data["count"] = 0
    if stale and task_file:
        data["nudge"] = (
            "✏️ Напоминание (Plan Keeper): внесено много правок, но карточка задачи в Obsidian "
            f"не обновлялась ({task_file}). Закрой выполненные шаги чеклиста, чтобы план оставался правдой."
        )
    try:
        path.write_text(json.dumps(data), encoding="utf-8")
    except OSError:
        pass


def consume_nudge(session_id: str) -> str:
    """Возвращает и снимает отложенное напоминание (вызывает UserPromptSubmit).

    Контракт:
        returns:
            Текст напоминания или пустую строку (напоминания нет).
    """
    path = state_path(_session_state_dir(), session_id)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    nudge = str(data.pop("nudge", "") or "")
    if not nudge:
        return ""
    try:
        path.write_text(json.dumps(data), encoding="utf-8")
    except OSError:
        pass
    return nudge
