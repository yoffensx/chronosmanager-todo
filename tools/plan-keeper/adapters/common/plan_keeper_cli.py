#!/usr/bin/env python3
"""plan_keeper_cli.py — единая точка входа Plan Keeper для хуков всех AI-клиентов.

Тонкий фасад (точка входа по hexagonal-архитектуре): маршрутизирует вызов
«клиент + событие» к цепочке адаптер vault → ядро plan_detector → формировщик
протокола (core/formats). Используется:

    * хуками ZCode / Claude Code / Codex (JSON-конвенция Claude Code:
      hookSpecificOutput.additionalContext);
    * хуком Antigravity (injectSteps.ephemeralMessage; сам файл адаптера
      adapters/antigravity/plan_keeper_hook.py делегирует сюда);
    * хуком Kimi CLI (plain-текст на stdout);
    * плагином OpenCode (adapters/opencode/plan-keeper.js — spawn c --format plain);
    * человеком в терминале для отладки.

Fail-open контракт: ЛЮБАЯ ошибка (нет vault, нет активной задачи, битый stdin,
исключение ядра) приводит к пустому выводу и коду выхода 0 — хук никогда не
блокирует и не ломает сессию клиента. Код 2 (блокировка) не используется.

Примеры:
    python plan_keeper_cli.py --hook --client zcode --event UserPromptSubmit
    python plan_keeper_cli.py --hook --client antigravity --event PreInvocation
    python plan_keeper_cli.py --format plain
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

# Конвенция репозитория: каталоги core/ и собственный каталог адаптеров — в sys.path.
_TOOL_ROOT = Path(__file__).resolve().parent.parent.parent
for _dir in (_TOOL_ROOT / "core", _TOOL_ROOT / "adapters" / "common"):
    if str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

from formats import (
    antigravity_payload,
    claude_hook_payload,
    drift_warning_block,
    kimi_payload,
    session_state_block,
    sticky_banner,
    todos_restore_block,
)
from plan_detector import infer_project_from_path

import journal
import session_state
from vault import (
    in_scope_projects,
    load_active_task,
    load_project_routes,
    resolve_projects_dir,
    resolve_workspace_scope_root,
)

# Клиенты с JSON-конвенцией Claude Code (одинаковый payload, различие — только
# в способе регистрации хука, которым занимается install.py).
CLAUDE_STYLE_CLIENTS = ("zcode", "claude", "codex")

KNOWN_CLIENTS = ("zcode", "claude", "codex", "antigravity", "kimi")

# Порог правок, после которого Stop-хук ставит напоминание об обновлении карточки.
NUDGE_EDIT_THRESHOLD = 6


def read_stdin_payload() -> dict[str, Any]:
    """Читает JSON-полезную нагрузку хука из stdin (если она передана).

    Контракт:
        returns:
            Распарсенный словарь payload клиента (Claude-конвенция: session_id,
            cwd, prompt, ...) или пустой словарь — для tty, пустого stdin и
            невалидного JSON (fail-open: payload не обязателен).
    """
    try:
        if sys.stdin is None or sys.stdin.isatty():
            return {}
        raw = sys.stdin.read()
        if not raw.strip():
            return {}
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (OSError, ValueError):
        return {}


def build_banner(
    vault: Path | None,
    project: str | None,
    cwd_hint: str | None = None,
    explicit_vault: Path | None = None,
) -> str:
    """Вычисляет баннер активной задачи: резолвинг vault → выбор задачи → рендер.

    Контракт:
        args:
            vault:          уже зарезолвленный каталог проектов (может быть None);
            project:        явный фильтр проекта (приоритетнее вывода из cwd_hint);
            cwd_hint:       рабочий каталог клиента (payload.cwd / os.getcwd()) —
                по нему определяется проект Obsidian, если фильтр не задан;
            explicit_vault: путь vault, переданный явно (проверяется первым).
        returns:
            Markdown-баннер активной задачи или пустая строка (нет vault/задачи).
    """
    projects_dir = vault or resolve_projects_dir(explicit_vault)
    if not projects_dir:
        return ""
    if not project and cwd_hint:
        # Маршрутизация: внешние переопределения из vault-конфига поверх встроенных.
        routes = load_project_routes(projects_dir)
        project = infer_project_from_path(cwd_hint, routes)
    task_info = load_active_task(projects_dir, project)
    return sticky_banner(task_info)


def run_hook(
    client: str,
    event: str,
    vault: Path | None = None,
    project: str | None = None,
    cwd_hint: str | None = None,
    stdin_payload: dict[str, Any] | None = None,
    explicit_vault: Path | None = None,
) -> str:
    """Выполняет один виток хука и возвращает строку для stdout клиента.

    Контракт:
        args:
            client:        один из KNOWN_CLIENTS;
            event:         событие клиента (SessionStart/UserPromptSubmit/PreInvocation/...);
            vault:         зарезолвленный каталог проектов (None → авто-поиск);
            project:       явный фильтр проекта;
            cwd_hint:      рабочий каталог клиента для вывода проекта;
            stdin_payload: payload хука (если None — читается stdin);
            explicit_vault: путь vault из CLI (--vault).
        returns:
            Строка для печати в stdout (может быть пустой — «нет внедрения»).
        invariant:
            Не выбрасывает исключений: любое неожиданное состояние даёт пустой
            вывод (fail-open). Код выхода всегда 0.
    """
    try:
        payload = stdin_payload if stdin_payload is not None else read_stdin_payload()
        hint = cwd_hint or (
            str(payload.get("cwd")) if payload.get("cwd") else os.getcwd()
        )
        projects_dir = vault or resolve_projects_dir(explicit_vault)
        routes = load_project_routes(projects_dir) if projects_dir else {}
        if not project and hint:
            project = infer_project_from_path(hint, routes)

        # Изоляция workspace: активная задача выбирается только среди проектов
        # workspace, которому принадлежит cwd сессии (payload.cwd). Задача из
        # репозитория вне скоупа сессию не возглавляет — разработка в каждом
        # workspace изолирована.
        scope: set[str] | None = None
        if hint:
            scope = in_scope_projects(
                resolve_workspace_scope_root(Path(hint)), routes
            )

        if client == "antigravity":
            task = (
                load_active_task(projects_dir, project, scope=scope)
                if projects_dir
                else None
            )
            return json.dumps(
                antigravity_payload(sticky_banner(task)), ensure_ascii=False
            )
        if client == "kimi":
            task = (
                load_active_task(projects_dir, project, scope=scope)
                if projects_dir
                else None
            )
            return kimi_payload(sticky_banner(task))

        if client in CLAUDE_STYLE_CLIENTS:
            if event not in ("SessionStart", "UserPromptSubmit", "PostToolUse", "Stop"):
                return ""
            task = (
                load_active_task(projects_dir, project, scope=scope)
                if projects_dir
                else None
            )
            banner = sticky_banner(task)
            session_id = str(payload.get("session_id") or "unknown")

            if event == "Stop":
                # Memory Keeper: детерминированная запись журнала (с финальным
                # todo-листом) + постановка напоминания (само напоминание уйдёт
                # в следующем промпте — additionalContext гарантированно
                # поддержан только там).
                journal.write_stop_entry(hint, task, journal.load_last_todos(project))
                journal.mark_nudge_if_stale(session_id, NUDGE_EDIT_THRESHOLD)
                return ""

            if event == "PostToolUse":
                # Drift-guard: правка вне проекта активной задачи — мягкое
                # предупреждение (не блок). Плюс счётчик правок для nudge.
                task_file = (task or {}).get("file")
                journal.bump_edit_counter(session_id, task_file)
                tool_input = payload.get("tool_input")
                if not isinstance(tool_input, dict):
                    return ""
                if payload.get("tool_name") == "TodoWrite" and isinstance(
                    tool_input.get("todos"), list
                ):
                    # Ground truth «последнего известного todo-листа» — прямо
                    # из payload хука; восстановление не галлюцинирует.
                    journal.save_last_todos(session_id, project, tool_input["todos"])
                file_path = str(
                    tool_input.get("file_path")
                    or tool_input.get("path")
                    or tool_input.get("notebook_path")
                    or ""
                )
                if task and file_path:
                    file_project = infer_project_from_path(file_path, routes)
                    warning = drift_warning_block(
                        task.get("title", ""),
                        task.get("project", ""),
                        file_project or "",
                        file_path,
                    )
                    hook_payload = claude_hook_payload(event, warning)
                    if hook_payload:
                        return json.dumps(hook_payload, ensure_ascii=False)
                return ""

            # SessionStart / UserPromptSubmit: план + ground-truth репо
            # (+ журнал и отложенное напоминание на старте сессии).
            parts = [banner] if banner else []
            state = session_state.collect(hint)
            state_block = session_state_block(
                state, compact=(event == "UserPromptSubmit")
            )
            if state_block:
                parts.append(state_block)
            if event == "SessionStart" and projects_dir:
                recent = journal.load_recent(projects_dir, hint)
                if recent:
                    parts.append(recent)
            if event == "SessionStart":
                # Восстановление todo-листа: новая сессия/краш — виджет пуст.
                todos_block = todos_restore_block(journal.load_last_todos(project))
                if todos_block:
                    parts.append(todos_block)
            if event == "UserPromptSubmit":
                nudge = journal.consume_nudge(session_id)
                if nudge:
                    parts.append(nudge)
            combined = "\n\n".join(part for part in parts if part)
            hook_payload = claude_hook_payload(event, combined)
            return json.dumps(hook_payload, ensure_ascii=False) if hook_payload else ""

        # Неизвестный клиент — plain-баннер (осторожный общий знаменатель).
        task = (
            load_active_task(projects_dir, project, scope=scope)
            if projects_dir
            else None
        )
        return sticky_banner(task)
    except Exception:  # noqa: BLE001 — fail-open: хук никогда не падает
        return ""


def main() -> None:
    """Разбирает аргументы CLI и печатает результат run_hook (см. docstring модуля)."""
    parser = argparse.ArgumentParser(
        description="Plan Keeper — universal sticky-plan hook runner for AI coding clients"
    )
    parser.add_argument(
        "--hook",
        action="store_true",
        help="режим хука: вывод форматируется по протоколу --client",
    )
    parser.add_argument(
        "--client",
        choices=(*KNOWN_CLIENTS, "plain"),
        default="plain",
        help="клиент, вызвавший хук (определяет протокол вывода)",
    )
    parser.add_argument(
        "--event",
        default="SessionStart",
        help="событие клиента (SessionStart, UserPromptSubmit, PreInvocation, ...)",
    )
    parser.add_argument(
        "--vault", type=Path, default=None, help="явный путь каталога проектов vault"
    )
    parser.add_argument("--project", default=None, help="явный фильтр проекта Obsidian")
    parser.add_argument(
        "--cwd", default=None, help="рабочий каталог клиента (для вывода проекта)"
    )
    parser.add_argument(
        "--format",
        choices=("plain", "json"),
        default=None,
        help="утилитный вывод для человека/плагина OpenCode (вне режима --hook)",
    )
    args = parser.parse_args()

    explicit_vault = args.vault if args.vault and args.vault.is_dir() else None

    if not args.hook:
        # Утилитный режим: баннер/JSON активной задачи для отладки и OpenCode-плагина.
        projects_dir = resolve_projects_dir(explicit_vault)
        project = args.project or (
            infer_project_from_path(args.cwd) if args.cwd else None
        )
        task_info = load_active_task(projects_dir, project) if projects_dir else None
        if args.format == "json":
            print(json.dumps(task_info or {}, ensure_ascii=False, indent=2))
        else:
            print(sticky_banner(task_info))
        return

    output = run_hook(
        client=args.client,
        event=args.event,
        project=args.project,
        cwd_hint=args.cwd,
        explicit_vault=explicit_vault,
    )
    if output:
        print(output)


if __name__ == "__main__":
    main()
