"""Диспетчеризация MCP-инструментов Chronos через типизированный реестр обработчиков."""

from __future__ import annotations

import inspect
import json
import logging
import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from chronos_store.chronos_sqlite import (
    BOARD_ALIASES,
    CANONICAL_BOARDS,
    DOMAIN_BOARDS_HINT,
    ChronosTaskStore,
    normalize_board_name,
)

from chronos_mcp.audit import audit_tool_call
from chronos_mcp.board_resolver import (
    invalidate_routing_cache,
    resolve_board_with_source,
    resolve_default_board,
)
from chronos_mcp.handlers import (
    format_commit_message_handler,
    get_context_handler,
    run_all_gates_handler,
    run_gate_handler,
)
from chronos_mcp.opencode_bridge import sync_opencode_todos
from chronos_mcp.task_enhancer import (
    decompose_task_handler,
    normalize_task_description,
)

ToolHandler = Callable[[ChronosTaskStore, dict[str, Any], frozenset[str], str], Any]

logger = logging.getLogger("chronos.dispatch")
TOOL_REGISTRY: dict[str, ToolHandler] = {}

# Zero-Trust карта прав: инструмент -> требуемое разрешение сессии.
# Проверяется в execute_tool до вызова обработчика; TALOS_PERMS задаёт набор
# разрешений сессии (см. server.ToolContext.from_env).
TOOL_PERMISSIONS: dict[str, str] = {
    "list_projects": "tasks:read",
    "list_boards": "tasks:read",
    "get_active_board": "tasks:read",
    "explain_board_routing": "tasks:read",
    "list_tasks": "tasks:read",
    "get_task": "tasks:read",
    "search_tasks": "tasks:read",
    "get_context": "tasks:read",
    "audit_tasks": "tasks:read",
    "get_summary": "tasks:read",
    "list_events": "tasks:read",
    "format_commit_message": "tasks:read",
    "suggest_improvements": "tasks:read",
    "enhance_prompt": "tasks:read",
    "create_task": "tasks:write",
    "update_task": "tasks:write",
    "move_task": "tasks:write",
    "create_subtask": "tasks:write",
    "decompose_task": "tasks:write",
    "update_subtask": "tasks:write",
    "set_active_board": "tasks:write",
    "delete_board": "tasks:write",
    "set_board_group": "tasks:write",
    "merge_board": "tasks:write",
    "init_repo": "tasks:write",
    "finalize_task": "tasks:write",
    "renew_lease": "tasks:write",
    "release_lease": "tasks:write",
    "run_gate": "gates:run",
    "run_all_gates": "gates:run",
}


def check_permissions(name: str, perms: frozenset[str]) -> str:
    """Проверяет право сессии на инструмент; возвращает имя требуемого права."""
    required = TOOL_PERMISSIONS.get(name)
    if required is None:
        raise ValueError(f"Unknown tool: {name}")
    if required not in perms:
        raise PermissionError(
            f"Отказано: инструмент '{name}' требует право '{required}'; "
            f"сессия имеет: {sorted(perms)}"
        )
    return required


def register_tool(name: str):
    """Декоратор для регистрации обработчика MCP-инструмента."""

    def decorator(fn: ToolHandler) -> ToolHandler:
        TOOL_REGISTRY[name] = fn
        return fn

    return decorator


def init_repo_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    board = str(args.get("board") or "").strip()
    if not board:
        raise ValueError("Missing required argument: board")
    norm = normalize_board_name(board)
    if norm in BOARD_ALIASES:
        norm = BOARD_ALIASES[norm]
    # Allowlist канонических досок: SSOT не должен засоряться новыми досками
    # вне согласованного списка (аудит 2026-10-15: 40 досок против 11 канонических).
    allow_override = bool(args.get("allow_override"))
    if norm not in CANONICAL_BOARDS and not allow_override:
        raise ValueError(
            f"Доска '{norm}' не входит в канонический список CANONICAL_BOARDS. "
            f"{DOMAIN_BOARDS_HINT}\n"
            "Для осознанного обхода передайте allow_override=true."
        )
    cwd = Path(str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")).resolve()
    marker = cwd / ".chronos"
    marker.write_text(f"board: {norm}\n", encoding="utf-8")
    invalidate_routing_cache()
    return {"status": "ok", "success": True, "path": str(marker), "board": norm}


def explain_board_routing(store: ChronosTaskStore, cwd: str) -> dict[str, Any]:
    board, source = resolve_board_with_source(store, cwd)
    return {
        "selected_board": board,
        "matching_source": source,
        "evaluation_chain": [{"step": 1, "source": source, "matched": True}],
        "cwd": str(Path(cwd).resolve()),
    }


@register_tool("list_projects")
def _handle_list_projects(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return store.list_projects()


@register_tool("list_boards")
def _handle_list_boards(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return store.list_boards(str(args["project"]) if args.get("project") else None)


@register_tool("get_active_board")
def _handle_get_active_board(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    b = store.get_active_board()
    return (
        b
        if b
        else {
            "message": "Активная доска не выбрана явно (используется авто-определение)",
            "resolved_default": resolve_default_board(
                store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
            ),
        }
    )


@register_tool("set_active_board")
def _handle_set_active_board(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    target = str(args.get("project") or args.get("board") or "").strip()
    if not target:
        raise ValueError("Missing required argument: project")
    res = store.set_active_board(target)
    invalidate_routing_cache()
    return res


@register_tool("delete_board")
def _handle_delete_board(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    target = str(args.get("project") or args.get("board") or "").strip()
    if not target:
        raise ValueError("Missing required argument: project")
    res = store.delete_board(target)
    invalidate_routing_cache()
    return res


@register_tool("set_board_group")
def _handle_set_board_group(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    target = str(args.get("project") or args.get("board") or "").strip()
    if not target:
        raise ValueError("Missing required argument: project")
    res = store.set_board_group(target, args.get("group"))
    invalidate_routing_cache()
    return res


@register_tool("merge_board")
def _handle_merge_board(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    source = str(args.get("source") or "").strip()
    target = str(args.get("target") or "").strip()
    if not source or not target:
        raise ValueError("Missing required arguments: source and target")
    res = store.merge_board(source, target)
    invalidate_routing_cache()
    return res


@register_tool("init_repo")
def _handle_init_repo(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return init_repo_handler(store, args)


@register_tool("explain_board_routing")
def _handle_explain_board_routing(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return explain_board_routing(store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or "."))


@register_tool("list_tasks")
def _handle_list_tasks(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    status = str(args["status"]) if args.get("status") else None
    project = str(args["project"]) if args.get("project") else None
    # Пагинация: limit по умолчанию 100; limit=0 — без лимита (прежнее поведение).
    limit_raw = args.get("limit")
    limit = int(limit_raw) if limit_raw is not None else 100
    if limit < 0:
        raise ValueError("limit: неотрицательное число (0 — без лимита)")
    offset_raw = args.get("offset")
    offset = int(offset_raw) if offset_raw is not None else 0
    if offset < 0:
        raise ValueError("offset: неотрицательное число")
    cards = store.list_tasks(
        status=status,
        project=project,
        limit=None if limit == 0 else limit,
        offset=offset,
    )
    return [
        {
            "id": c.id,
            "title": c.title,
            "status": c.status,
            "priority": c.priority,
            "board": c.board,
            "subtasks_done": sum(1 for s in c.subtasks if s.done),
            "subtasks_total": len(c.subtasks),
        }
        for c in cards
    ]


@register_tool("get_task")
def _handle_get_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    card = store.get_task(str(args["id"]))
    if card is None:
        raise ValueError("Задача не найдена")
    description = card.description or ""
    max_chars_raw = args.get("max_chars")
    if max_chars_raw is not None:
        max_chars = int(max_chars_raw)
        if max_chars <= 0:
            raise ValueError("max_chars: положительное число")
        if len(description) > max_chars:
            description = (
                description[:max_chars].rstrip()
                + f"\n\n…[обрезано: всего {len(card.description or '')} символов, "
                f"передайте max_chars больше или читайте файл карточки]"
            )
    return {
        "id": card.id,
        "title": card.title,
        "status": card.status,
        "board": card.board,
        "description": description,
        "priority": card.priority,
        "type": (card.spec or {}).get("type"),
        "phase": card.phase,
        "invariants": card.invariants,
        "gates": card.gates,
        "subtasks": [{"id": s.id, "title": s.title, "done": s.done} for s in card.subtasks],
    }


def _parse_list_field(val: Any) -> list[str]:
    if not val:
        return []
    if isinstance(val, list):
        return [str(x) for x in val]
    return [s.strip("- ") for s in str(val).splitlines() if s.strip()]


#: Допустимые типы изменения: те же имена, что BUDGET_PROFILES в talos
#: (паритет контракта `spec.type` с квотой diff_budget).
TASK_TYPES = frozenset(
    {"feat", "fix", "chore", "perf", "test", "doc", "refactor", "migration"}
)


def _parse_task_type(args: dict[str, Any]) -> str:
    """Тип изменения карточки: валидированный `type` (пустая строка — не задан)."""
    raw = str(args.get("type") or "").strip().lower()
    if not raw:
        return ""
    if raw not in TASK_TYPES:
        raise ValueError(f"Недопустимый type '{raw}': ожидается одно из {sorted(TASK_TYPES)}")
    return raw


def _parse_task_spec(args: dict[str, Any], desc: str) -> tuple[dict[str, Any], str]:
    if not any(args.get(k) for k in ("goal", "dod", "scope", "invariants", "type")):
        return {}, desc
    goal = str(args.get("goal") or "").strip()
    scope_list = _parse_list_field(args.get("scope"))
    dod_list = _parse_list_field(args.get("dod"))
    inv_list = _parse_list_field(args.get("invariants"))
    spec = {
        "goal": goal,
        "scope": scope_list,
        "dod": dod_list,
        "invariants": inv_list,
    }
    task_type = _parse_task_type(args)
    if task_type:
        # spec_json — единственное персистентное место типа: поле meta у
        # TaskCard не сохраняется, и без spec.type pull всегда давал feat.
        spec["type"] = task_type
    if not desc:
        scope = "\n".join(f"- {s}" for s in scope_list)
        dod = "\n".join(f"- {d}" for d in dod_list)
        inv = "\n".join(f"- {i}" for i in inv_list)
        desc = (
            f"## 🎯 Цель и контекст\n{goal}\n\n"
            f"## 📂 Скоуп (файлы и модули)\n{scope or 'По контексту задачи'}\n\n"
            f"## ✅ Критерии сдачи (DoD)\n{dod}\n\n"
            f"## 🛡️ Ограничения и инварианты\n{inv or 'Без регрессий'}"
        )
    return spec, desc


@register_tool("create_task")
def _handle_create_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    title = str(args.get("title") or "").strip()
    if not title:
        raise ValueError("Missing required argument: title")
    desc = str(args.get("description") or "").strip()
    spec, desc = _parse_task_spec(args, desc)
    if len(desc) < 50:
        raise ValueError(
            "Описание задачи (description) слишком короткое (< 50 символов). "
            "Передайте структурные поля (goal, scope, dod) или канонический шаблон: "
            "Цель, Скоуп (файлы), Критерии сдачи (DoD) и Ограничения."
        )
    norm_desc = normalize_task_description(desc)
    prio = str(args.get("priority") or "medium")
    cwd_param = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    board_src = "explicit"
    if args.get("project"):
        proj = str(args["project"])
    else:
        proj, board_src = resolve_board_with_source(store, cwd_param)
    card = store.create_task(
        project=proj, title=title, description=norm_desc, priority=prio, spec=spec
    )
    return {
        "id": card.id,
        "title": card.title,
        "status": card.status,
        "board": card.board,
        "board_source": board_src,
        "priority": card.priority,
        "type": (card.spec or {}).get("type"),
        "spec": card.spec,
    }


@register_tool("update_task")
def _handle_update_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    desc = args.get("description")
    if desc is not None and len(str(desc).strip()) < 50:
        raise ValueError("Описание задачи слишком короткое (< 50 символов).")
    norm_desc = normalize_task_description(str(desc)) if desc is not None else None
    task_type = _parse_task_type(args)
    spec: dict[str, Any] | None = None
    if task_type:
        card_before = store.get_task(str(args["id"]))
        if card_before is None:
            raise ValueError("Задача не найдена")
        spec = dict(card_before.spec or {})
        spec["type"] = task_type
    kwargs: dict[str, Any] = {
        "title": args.get("title"),
        "description": norm_desc,
        "priority": args.get("priority"),
    }
    if spec is not None:
        if "spec" not in inspect.signature(store.update_task).parameters:
            raise ValueError("Хранилище не поддерживает spec: обновление type недоступно")
        kwargs["spec"] = spec
    ok = store.update_task(str(args["id"]), **kwargs)
    if not ok:
        raise ValueError("Задача не найдена")
    card = store.get_task(str(args["id"]))
    return {
        "id": args["id"],
        "title": card.title if card else args.get("title"),
        "type": (card.spec or {}).get("type") if card else task_type or None,
        "success": True,
    }


@register_tool("decompose_task")
def _handle_decompose_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    res = decompose_task_handler(store, args)
    task_id_arg = str(args.get("taskId") or args.get("id") or "")
    if task_id_arg:
        sync_opencode_todos(store, task_id_arg)
    return res


@register_tool("move_task")
def _handle_move_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    tid = str(args["id"])
    raw_column = str(args.get("column") or "").strip().lower()
    if raw_column == "done":
        auto = _try_autofinalize(store, tid, args, perms, op_id)
        if auto is not None:
            sync_opencode_todos(store, tid)
            return auto
    if args.get("project"):
        res = store.move_task_to_board(
            tid,
            str(args["project"]),
            str(args["column"]) if args.get("column") else None,
        )
        sync_opencode_todos(store, tid)
        return res
    if not args.get("column"):
        raise ValueError("column обязателен")
    ok = store.set_task_status(tid, str(args["column"]))
    if not ok:
        raise ValueError("Задача не найдена")
    sync_opencode_todos(store, tid)
    return {"id": tid, "column": args["column"]}


def _try_autofinalize(
    store: ChronosTaskStore,
    tid: str,
    args: dict[str, Any],
    perms: frozenset[str],
    op_id: str,
) -> dict[str, Any] | None:
    """move_task(column=Done) без ступора: готовая к финализации задача
    закрывается через тот же контракт finalize_task.

    Возвращает None, если авто-закрытие невозможно (нет карточки, незакрытые
    подзадачи, отказ от fencing-контракта) — тогда путь падает в прежний
    ValueError уровня store с текстом 'finalize_task'
    (контракт test_integrity_fixes сохранён).
    """
    card = store.get_task(tid)
    if card is None or card.status == "Done":
        return None
    subs = store.get_subtasks(tid)
    if any(not getattr(s, "done", False) for s in subs):
        return None
    fargs: dict[str, Any] = {"id": tid}
    gen = int(args["lease_generation"]) if args.get("lease_generation") is not None else None
    if gen is None:
        lease = store.get_lease(tid)
        gen = lease.generation if lease is not None else None
    if gen is not None:
        fargs["lease_generation"] = gen
    out = _handle_finalize_task(store, fargs, perms, op_id)
    out["autofinalized"] = True
    return out


@register_tool("create_subtask")
def _handle_create_subtask(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    tid = str(args.get("taskId") or "")
    if not tid or not args.get("title"):
        raise ValueError("Missing required arguments: taskId and title")
    title = str(args["title"]).strip()
    if len(title) < 10:
        raise ValueError(
            "Название подзадачи (title) слишком короткое (< 10 символов). "
            "Сформулируйте конкретный шаг реализации (например: '[core] Реализация парсера: src/parser.py, DoD: unit-тесты passed')."
        )
    if args.get("lease_generation") is not None:
        store.validate_lease_generation(tid, int(args["lease_generation"]))
    sub = store.create_subtask(tid, title)
    sync_opencode_todos(store, tid)
    return {"id": sub.id, "title": sub.title}


@register_tool("update_subtask")
def _handle_update_subtask(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    tid = str(args.get("taskId") or "")
    sub_id = str(args.get("subtask") or args.get("title") or "")
    # Мягкий резолвинг: точный id → точный title → lower → substring.
    # Резолв ДО лизов: lease-контур всегда ключует по uuid подзадачи.
    resolved = store.resolve_subtask_id(tid, sub_id) if sub_id else None
    if resolved:
        sub_id = resolved
    gen = int(args["lease_generation"]) if args.get("lease_generation") is not None else None
    # Check subtask-level lease first, then fall back to task-level lease
    sub_lease = store.get_subtask_lease(tid, sub_id)
    if sub_lease is not None:
        store.validate_subtask_lease_generation(tid, sub_id, gen, strict=True)
    else:
        store.validate_lease_generation(tid, gen, strict=True)
    is_done = bool(args.get("done", True))
    status = "done" if is_done else str(args.get("status") or "todo")
    ok = store.update_subtask(tid, sub_id, is_done, status=status, fencing_token=gen)
    if not ok:
        raise ValueError("Подзадача не найдена")
    if is_done:
        # Release subtask lease if held
        holder = str(args.get("holder") or "")
        if holder:
            try:
                store.release_subtask_lease(tid, sub_id, holder=holder, generation=gen)
            except Exception as exc:
                logger.warning("subtask lease release failed for %s/%s: %s", tid, sub_id, exc)
        try:
            from chronos_store.event_bus import ChronosEvent

            store.publish_event(
                ChronosEvent(
                    event_type="subtask_completed",
                    task_id=tid,
                    subtask_id=sub_id,
                    payload={"status": "done", "holder": holder},
                )
            )
        except Exception as exc:
            logger.debug("subtask_completed event not published: %s", exc)

    sync_opencode_todos(store, tid)
    return {"success": True, "status": status}


@register_tool("renew_lease")
def _handle_renew_lease(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    lease = store.renew_lease(
        str(args.get("task_id") or ""),
        holder=str(args.get("holder") or ""),
        generation=int(args["generation"]) if args.get("generation") is not None else None,
        ttl_seconds=int(args.get("ttl_seconds") or 300),
    )
    return {
        "task_id": lease.task_id,
        "holder": lease.holder,
        "generation": lease.generation,
        "expires_at": lease.expires_at,
    }


@register_tool("release_lease")
def _handle_release_lease(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    ok = store.release_lease(
        str(args.get("task_id") or ""),
        holder=str(args.get("holder") or ""),
        generation=int(args["generation"]) if args.get("generation") is not None else None,
    )
    return {"success": ok}


@register_tool("get_context")
def _handle_get_context(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return get_context_handler(store, args)


@register_tool("search_tasks")
def _handle_search_tasks(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    results = store.search_tasks(str(args.get("query") or ""), int(args.get("limit") or 10))
    return [
        {
            "id": c.id,
            "title": c.title,
            "status": c.status,
            "priority": c.priority,
            "board": c.board,
            "subtasks_done": sum(1 for s in c.subtasks if s.done),
            "subtasks_total": len(c.subtasks),
        }
        for c in results
    ]


@register_tool("audit_tasks")
def _handle_audit_tasks(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    project = str(args["project"]) if args.get("project") else None
    stale_raw = args.get("stale_days")
    stale_days = float(stale_raw) if stale_raw is not None else 3.0
    result = dict(store.audit_tasks(project, stale_days=stale_days))
    # Сводка колонок в том же ответе: Blocked/stale видны без второго вызова.
    result["summary"] = store.get_kanban_summary(project)
    return result


@register_tool("list_events")
def _handle_list_events(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    since_raw = args.get("since_id")
    since_id = int(since_raw) if since_raw is not None else 0
    limit_raw = args.get("limit")
    limit = int(limit_raw) if limit_raw is not None else 50
    event_type = str(args["event_type"]) if args.get("event_type") else None
    return store.list_events(since_id=since_id, limit=limit, event_type=event_type)


@register_tool("get_summary")
def _handle_get_summary(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    project = str(args["project"]) if args.get("project") else None
    return {"project": project, "summary": store.get_kanban_summary(project)}


def _talos_backend_unavailable(tool: str, backend: str) -> dict[str, Any]:
    """Честная деградация: бэкенд talos-core не установлен в окружении MCP."""
    return {
        "status": "not_available",
        "tool": tool,
        "reason": f"бэкенд {backend} поставляется пакетом talos-core и "
        "недоступен в окружении chronos-mcp",
        "remedy": "установите talos-core в окружение MCP или вызывайте анализ через talos",
    }


@register_tool("suggest_improvements")
def _handle_suggest_improvements(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    try:
        from talos_core.advisor import analyze_codebase_health, format_markdown_report
    except ImportError:
        return _talos_backend_unavailable("suggest_improvements", "код-анализа (Code Advisor)")

    path = str(args["path"]) if args.get("path") else None
    category = str(args["category"]) if args.get("category") else None
    root = Path(path).resolve() if path else Path.cwd()
    if not root.is_dir():
        return {
            "status": "error",
            "tool": "suggest_improvements",
            "reason": f"каталог анализа не найден: {root}",
        }
    report = analyze_codebase_health(root, category_filter=category)
    return {
        "status": "ok",
        "tool": "suggest_improvements",
        "path": str(root),
        "category": category,
        "markdown": format_markdown_report(report),
        "report": report,
    }


@register_tool("enhance_prompt")
def _handle_enhance_prompt(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    try:
        from dataclasses import asdict

        from talos_core.prompt_enhancer import enhance_prompt, format_markdown_spec
    except ImportError:
        return _talos_backend_unavailable("enhance_prompt", "промпт-инжинира (Prompt Enhancer)")

    prompt = str(args["prompt"])
    intent = str(args["intent"]) if args.get("intent") else None
    spec = enhance_prompt(prompt, override_intent=intent)
    return {
        "status": "ok",
        "tool": "enhance_prompt",
        "markdown": format_markdown_spec(spec),
        "spec": asdict(spec),
    }


def _verify_finalize_gates(
    store: ChronosTaskStore, tid: str, cwd: str, session: str
) -> tuple[str, bool, str]:
    """Верификация гейтов задачи перед финализацией.

    Возвращает (snapshot_hash, verified, reason). verified=True только когда
    для задачи есть актуальные PASS-записи прогонов гейтов. Отсутствие пакета
    talos_gates, отсутствие записей прогонов и ошибки верификации честно
    помечаются как пропуск с причиной, а не подменяются успехом.
    Устаревшие гейты (код изменён после прогона) — жёсткий отказ ValueError.
    """
    try:
        from talos_gates.verifier import VerificationStore, get_snapshot_hash
    except ImportError:
        return "", False, "talos_gates_unavailable: пакет talos не установлен в окружении MCP"

    snapshot_hash = get_snapshot_hash(cwd)
    vstore = VerificationStore(str(store.path)) if getattr(store, "path", None) else None
    if vstore is None:
        return snapshot_hash, False, "verification_store_unavailable: стор без пути к SSOT"
    summary_rows = vstore.get_task_summary(task_id=tid)
    # Контур верификации = гейты ПОСЛЕДНЕГО прогона (кластер записей в пределах
    # 300 с от новейшей). Записи более старых прогонов (профиль контура менялся:
    # experimental-гейты вне core) не блокируют финализацию — иначе карточка
    # со старыми записями вне-контурных гейтов никогда не завершается
    # (карточка talos 28471943). Свежесть контура проверяется полностью.
    newest_run = max((float(r.get("last_run") or 0) for r in summary_rows), default=0.0)
    gate_names = [
        str(r.get("gate_name"))
        for r in summary_rows
        if r.get("gate_name") and newest_run - float(r.get("last_run") or 0) <= 300
    ]
    if not gate_names:
        return (
            snapshot_hash,
            False,
            "no_gate_runs_recorded: для задачи нет записанных прогонов гейтов",
        )
    ok, stale = vstore.all_gates_current_pass(
        task_id=tid,
        gate_names=gate_names,
        cwd=cwd,
        session_id=session or None,
    )
    if not ok:
        raise ValueError(
            "кодовая база изменилась после прогона гейтов: "
            f"устаревшие гейты: {', '.join(stale) if stale else 'нет актуальных PASS'}"
        )
    return snapshot_hash, True, ""


def _cleanup_worktrees(cwd: str, tid: str) -> list[str]:
    """Best-effort GC worktrees с дедлайном: хвост не блокирует finalize.

    Бюджет задаёт WorktreeGC (env CHRONOS_WORKTREE_GC_BUDGET, дефолт 10 с);
    здесь фиксируется фактическая длительность, чтобы медленный GC был виден
    в логах, но не превращался в серверный таймаут finalize_task.
    """
    started = time.monotonic()
    try:
        from chronos_store.worktree_gc import WorktreeGC, worktree_gc_budget_sec

        budget = worktree_gc_budget_sec()
        cleaned = WorktreeGC.cleanup_task_worktrees(cwd, tid, budget_sec=budget)
    except Exception as exc:
        logger.warning("worktree cleanup failed for task %s: %s", tid, exc)
        return []
    elapsed = time.monotonic() - started
    if elapsed > 1.0:
        logger.info(
            "worktree cleanup for task %s took %.2fs (budget %.1fs)", tid, elapsed, budget
        )
    else:
        logger.debug("worktree cleanup for task %s took %.2fs", tid, elapsed)
    return cleaned


@register_tool("finalize_task")
def _handle_finalize_task(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    tid = str(args["id"])
    gen = int(args["lease_generation"]) if args.get("lease_generation") is not None else None
    if gen is not None:
        store.validate_lease_generation(tid, gen)
    force = bool(args.get("force"))
    skip_gates = bool(args.get("skip_gates"))
    if skip_gates and not force:
        raise ValueError(
            "skip_gates=true допустим только вместе с force=true: финализация "
            "без гейтов — осознанный обход контракта, а не умолчание."
        )
    if not force:
        subs = store.get_subtasks(tid)
        unclosed = [s.title for s in subs if not s.done]
        if unclosed:
            raise ValueError(
                f"Невозможно завершить задачу '{tid}': остались незакрытые подзадачи ({', '.join(unclosed)}). "
                "Закройте их через update_subtask или используйте force=True."
            )
    idemp = str(args.get("idempotency_key") or "")
    if idemp:
        cached = store.get_idempotency(idemp)
        if cached:
            return json.loads(cached)
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    session = str(args.get("session") or "")
    snapshot_hash = ""
    verified = False
    gates_reason = ""
    if force or skip_gates:
        gates_reason = (
            "forced: finalize выполнен с force=True без верификации гейтов"
            if force
            else "skipped: finalize выполнен со skip_gates=true и force=True"
        )
    else:
        try:
            snapshot_hash, verified, gates_reason = _verify_finalize_gates(store, tid, cwd, session)
        except ValueError:
            # Устаревший снапшот (код менялся после прогонов) — жёсткий отказ
            # наверх: перезапуск гейтов stale-ситуацию не лечит.
            raise
        except Exception as exc:
            # Отсутствие прогонов/стора — не отказ, а повод для свежего
            # прогона (контракт: «runs all gates first») — но только когда
            # стор вообще пригоден для записи верификации (см. ниже).
            verified, gates_reason = False, f"gate_verification_recheck: {exc}"
        # Стор «пригоден» = его SSOT-файл существует на диске (у реального
        # ChronosTaskStore db создаётся в конструкторе). Авто-прогон выполняется
        # только для такого стора: иначе (мок в тестах хост-репозитория, битый
        # путь) имитация «runs all gates first» исполняла бы полный гейт-контур
        # хост-репозитория из тестового процесса — рекурсия unit_tests внутри
        # pytest-xdist, карточка talos 28471943. Решение остаётся за
        # store.finalize_task, честная причина — в gates_skipped_reason.
        store_path = getattr(store, "path", None)
        store_recordable = bool(store_path) and Path(str(store_path)).is_file()
        if not verified and store_recordable:
            # Контракт схемы finalize_task: «runs all gates first (fail →
            # Blocked)». Прежний fail-open (verified=False с причиной и Done
            # без гейтов) давал вакуумную финализацию — карточка 55be5d17:
            # две карточки 2026-11-05 закрылись в Done при 0 прогонов.
            try:
                gate_out = run_all_gates_handler(
                    store, {"cwd": cwd, "session": session, "task_id": tid}
                )
            except Exception as exc:
                raise ValueError(
                    f"finalize отклонён: контур гейтов недоступен ({exc}). "
                    "Почините окружение (talos_gates / talos.yaml) или "
                    "используйте force=True со skip_gates=True осознанно."
                ) from exc
            if not gate_out.get("all_passed"):
                failed = ", ".join(
                    str(g.get("gate"))
                    for g in gate_out.get("gates", [])
                    if not g.get("passed") and not g.get("skipped")
                )
                raise ValueError(
                    f"finalize отклонён: гейты не зелёные ({failed or 'см. журнал гейтов'}). "
                    "Карточка переведена в Blocked; после исправления повторите finalize."
                )
            snapshot_hash = str(gate_out.get("snapshot_hash") or "")
            verified = True
            gates_reason = ""
    out = store.finalize_task(
        tid,
        summary=args.get("summary"),
        force=bool(args.get("force")),
        lease_generation=gen,
        idempotency_key=idemp or None,
    )
    sync_opencode_todos(store, tid, cwd=cwd, force_all_done=True)
    out["cleaned_worktrees"] = _cleanup_worktrees(cwd, tid)
    out["op_id"] = op_id
    out["verified"] = verified
    out["snapshot_hash"] = snapshot_hash
    if gates_reason:
        out["gates_skipped_reason"] = gates_reason
    if idemp:
        store.record_idempotency(idemp, "finalize_task", json.dumps(out))
    return out


@register_tool("run_gate")
def _handle_run_gate(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return run_gate_handler(store, args)


@register_tool("run_all_gates")
def _handle_run_all_gates(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return run_all_gates_handler(store, args)


@register_tool("format_commit_message")
def _handle_format_commit_message(
    store: ChronosTaskStore, args: dict[str, Any], perms: frozenset[str], op_id: str
) -> Any:
    return format_commit_message_handler(store, args)


def execute_tool(
    name: str,
    args: dict[str, Any],
    store: ChronosTaskStore,
    perms: frozenset[str],
    op_id: str,
) -> Any:
    """Выполняет MCP-инструмент через зарегистрированный обработчик.

    Zero-Trust: перед запуском проверяется право сессии по карте
    TOOL_PERMISSIONS; неизвестный инструмент и недостаток прав отклоняются
    до вызова обработчика. Каждый вызов (accepted/rejected) фиксируется
    audit-квитанцией; сбой записи аудита не ломает инструмент (fail-open).
    """
    try:
        check_permissions(name, perms)
    except PermissionError:
        audit_tool_call(
            name,
            accepted=False,
            rejection_class="missing_permission",
            session=op_id,
            arguments=args,
        )
        raise
    except ValueError:
        audit_tool_call(
            name, accepted=False, rejection_class="unknown_tool", session=op_id, arguments=args
        )
        raise
    try:
        result = TOOL_REGISTRY[name](store, args, perms, op_id)
    except Exception:
        audit_tool_call(
            name, accepted=False, rejection_class="error", session=op_id, arguments=args
        )
        raise
    audit_tool_call(name, accepted=True, rejection_class=None, session=op_id, arguments=args)
    return result
