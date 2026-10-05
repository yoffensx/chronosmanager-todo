"""Chronos MCP Server — единый SSOT-контракт задач и гейтов качества.

Запуск: ``python -m chronos_mcp.server`` (stdout — только протокол).
Логирование — только в stderr или файл, чтобы не портить JSON-RPC поток.
"""

from __future__ import annotations

import json
import os
import sys
import uuid as _uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from chronos_store.chronos_sqlite import (
    CANONICAL_BOARDS,
    ChronosTaskStore,
    default_chronos_db_path,
    normalize_board_name,
)

from chronos_mcp.handlers import (
    get_context_handler,
    resolve_gate_config,
    run_all_gates_handler,
    run_gate_handler,
)
from chronos_mcp.piggybacking import format_focus_footer, wrap_auto_inject_banner
from chronos_mcp.schemas import TOOLS

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
except ImportError:  # pragma: no cover
    Server = None  # type: ignore[assignment, misc]

_DEFAULT_DB = default_chronos_db_path()
DB_PATH = os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
_TOOL_NAMES = {tool["name"] for tool in TOOLS}
_TOOL_ALIASES = {f"chronos_{n}" for n in _TOOL_NAMES}
assert len(_TOOL_NAMES) == len(TOOLS), "Коллизия имён инструментов"
OUT_LIMIT = 20000

# Per-process flag для Auto-inject session context (ADR-0008)
_SESSION_CTX_SENT: bool = False


@dataclass
class ToolContext:
    """Контекст вызова на всех входах MCP (principal/perms/req-op ID/scope/timeout)."""

    principal: str = "local-agent"
    perms: frozenset[str] = field(default_factory=lambda: frozenset({"tasks:read", "tasks:write"}))
    req_id: str = ""
    op_id: str = ""
    scope: str = "chronos"
    timeout_sec: int = 30

    @classmethod
    def from_env(cls, args: dict[str, Any]) -> ToolContext:
        perms = os.environ.get("CHRONOS_PERMS", "tasks:read,tasks:write").split(",")
        return cls(
            principal=os.environ.get("CHRONOS_PRINCIPAL", "local-agent"),
            perms=frozenset(p.strip() for p in perms if p.strip()),
            req_id=str(args.pop("_req_id", "") or _uuid.uuid4()),
            op_id=str(args.pop("_op_id", "") or _uuid.uuid4()),
            scope=str(args.pop("_scope", "chronos")),
        )


def get_store() -> ChronosTaskStore:
    """Фабрика стора: PG (CHRONOS_PG_DSN, схема chronos — ADR-0011) или SQLite."""
    dsn = os.environ.get("CHRONOS_PG_DSN")
    if dsn:
        from chronos_store.chronos_pg import ChronosPgTaskStore

        return ChronosPgTaskStore(dsn)  # type: ignore[return-value]
    db = DB_PATH or os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
    if not db:
        raise ValueError("CHRONOS_DB_PATH не задан (Chronos — единственный SSOT)")
    store_instance = ChronosTaskStore(db)
    # Предупреждение при старте: дефолтная доска отсутствует в БД → агент будет создавать в пустоту.
    _def_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT") or "talos"
    try:
        _active = [b["name"] for b in store_instance.list_boards()]
        if _active and _def_proj not in _active:
            import sys as _sys

            _msg = (
                f"[talos-chronos] WARNING: дефолтная доска {_def_proj!r} отсутствует в БД. "
                f"Активные доски: {_active}. "
                f"Задайте CHRONOS_DEFAULT_PROJECT=<имя_доски>."
            )
            print(_msg, file=_sys.stderr)
    except Exception:
        pass
    return store_instance


# Историческое имя (внутренние вызовы); публичный вход — get_store()
_store = get_store


def _truncate(text: str) -> str:
    return text if len(text) <= OUT_LIMIT else text[:OUT_LIMIT] + "\n…[truncated]"


def _normalize_tool_name(name: str) -> str:
    """chronos_create_task → create_task (legacy-алиас), create_task → create_task."""
    return name[len("chronos_") :] if name.startswith("chronos_") else name


def _talos_gates_unavailable() -> ValueError:
    """Деградация gate-инструментов вне talos-окружения (монорепо ADR-0008)."""
    return ValueError(
        "Инструменты гейтов/советника недоступны: пакеты talos-core/talos-gates не "
        "установлены в окружение chronos-mcp. Варианты: (1) установить их рядом "
        "(editable из checkout talos) — инструменты включатся автоматически; "
        "(2) вызывать гейты через talos MCP-гейтвей (runtime-gateway :8790)."
    )


def _focus_footer(store: ChronosTaskStore | None = None) -> str:
    try:
        s = store if store is not None else _store()
        return format_focus_footer(s)
    except Exception:  # noqa: BLE001
        return ""


# Алиасы функций для совместимости с тестами
_resolve_gate_config = resolve_gate_config
_run_gate = run_gate_handler
_run_all_gates = run_all_gates_handler
_get_context = get_context_handler


def _detect_board_from_path(target_path: Path) -> str | None:
    """Сопоставляет путь рабочей директории с каноническими досками платформы."""
    try:
        resolved = target_path.resolve()
        parts = [p.lower() for p in resolved.parts]
        for part in reversed(parts):
            normalized = normalize_board_name(part)
            if normalized in CANONICAL_BOARDS:
                return normalized
            dir_mapping = {
                "chronosmanager": "chronosmanager-todo",
                "athena": "athena-brain",
                "metis": "metis-notes-keeper",
                "mirage": "mirage-spoofing-system",
                "argus": "argus-bot",
                "behemoth": "behemoth-pentest",
                "sybil": "sybil-recon",
                "platform": "ops-meta",
            }
            if part in dir_mapping:
                return dir_mapping[part]
    except Exception:
        pass
    return None


def resolve_default_board(store: ChronosTaskStore, cwd: str | None = None) -> str:
    """Автоматически определяет целевую доску канбана без зависимости от AGENTS.md:

    1. Поле board в talos.yaml (в TALOS_CONFIG или TALOS_CWD / cwd / .);
    2. Переменная окружения CHRONOS_DEFAULT_PROJECT;
    3. Явно установленная активная доска в БД (is_active = 1, get_active_board);
    4. Авто-определение по каталогу рабочего пространства (сопоставление с CANONICAL_BOARDS);
    5. Доска текущей активной задачи (если есть задача в работе);
    6. Fallback на канонический 'talos'.
    """
    eff_cwd = cwd or os.environ.get("TALOS_CWD") or "."
    cfg_path = os.environ.get("TALOS_CONFIG") or os.path.join(eff_cwd, "talos.yaml")
    if os.path.isfile(cfg_path):
        try:
            import yaml

            with open(cfg_path, encoding="utf-8") as f:
                raw_yaml = yaml.safe_load(f) or {}
                if isinstance(raw_yaml, dict):
                    b = raw_yaml.get("board") or raw_yaml.get("settings", {}).get("board")
                    if b and isinstance(b, str) and b.strip():
                        return normalize_board_name(b.strip())
        except Exception:
            pass

    env_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT")
    if env_proj and env_proj.strip():
        return normalize_board_name(env_proj.strip())

    try:
        if hasattr(store, "get_active_board"):
            active_b = store.get_active_board()
            if active_b and active_b.get("name"):
                return normalize_board_name(str(active_b["name"]))
    except Exception:
        pass

    detected = _detect_board_from_path(Path(eff_cwd))
    if detected:
        return detected

    try:
        active = store.get_active_task()
        if active and getattr(active, "board", None) and active.board:
            return normalize_board_name(active.board)
    except Exception:
        pass

    return "talos"


def dispatch_tool(name: str, args: dict[str, Any]) -> Any:
    name = _normalize_tool_name(name)
    args = dict(args or {})
    ctx = ToolContext.from_env(args)
    store = _store()

    if name == "list_projects":
        return store.list_projects()
    if name == "list_boards":
        return store.list_boards(str(args["project"]) if args.get("project") else None)
    if name == "get_active_board":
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
    if name == "set_active_board":
        target = str(args.get("project") or args.get("board") or "")
        if not target:
            raise ValueError("Missing required argument: project")
        return store.set_active_board(target)
    if name == "list_tasks":
        status = str(args["status"]) if args.get("status") else None
        project = str(args["project"]) if args.get("project") else None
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
            for c in store.list_tasks(status=status, project=project)
        ]
    if name == "get_task":
        card = store.get_task(str(args["id"]))
        if card is None:
            raise ValueError("Задача не найдена")
        return {
            "id": card.id,
            "title": card.title,
            "status": card.status,
            "board": card.board,
            "description": card.description,
            "priority": card.priority,
            "phase": card.phase,
            "invariants": card.invariants,
            "gates": card.gates,
            "subtasks": [{"id": s.id, "title": s.title, "done": s.done} for s in card.subtasks],
            "meta": card.meta,
        }
    if name == "create_task":
        if not args.get("title"):
            raise ValueError("Missing required argument: title")
        title = str(args["title"]).strip()
        if not title:
            raise ValueError("title не может быть пустым")

        description = str(args.get("description") or "").strip()
        if len(description) < 50:
            raise ValueError(
                "Описание задачи (description) слишком короткое (< 50 символов) или отсутствует. "
                "Опишите задачу подробно: (1) цель и суть, (2) затронутые файлы/модули (пути), "
                "(3) критерии готовности (DoD), (4) ограничения и инварианты."
            )

        project_arg = str(args.get("project") or "").strip()
        if project_arg:
            project = normalize_board_name(project_arg)
        else:
            project = resolve_default_board(
                store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
            )

        card = store.create_task(
            project=project,
            title=title,
            column=str(args.get("column") or "Ready"),
            description=description,
            priority=str(args.get("priority") or "medium"),
            dependency_ids=list(args["depends_on"]) if args.get("depends_on") else None,
        )
        return {
            "id": card.id,
            "status": card.status,
            "title": card.title,
            "board": getattr(card, "board", project),
        }
    if name == "update_task":
        patch = {
            k: args[k] for k in ("title", "description", "priority") if args.get(k) is not None
        }
        return store.update_task_fields(str(args["id"]), patch)
    if name == "move_task":
        if str(args.get("column")) == "Done":
            raise ValueError("Прямой move в Done запрещён — используйте finalize_task")
        if args.get("project"):
            # Перенос на другую доску: column опционален — по умолчанию сохраняется
            # kind-роль текущей колонки на целевой доске (ADR-0006).
            return store.move_task_to_board(
                str(args["id"]),
                str(args["project"]),
                str(args["column"]) if args.get("column") else None,
            )
        if not args.get("column"):
            raise ValueError("column обязателен (или укажите project для переноса на другую доску)")
        ok = store.set_task_status(str(args["id"]), str(args["column"]))
        if not ok:
            raise ValueError("Задача не найдена")
        return {"id": args["id"], "column": args["column"]}
    if name == "create_subtask":
        if not args.get("taskId"):
            raise ValueError("Missing required argument: taskId")
        if not args.get("title"):
            raise ValueError("Missing required argument: title")
        title = str(args["title"]).strip()
        if len(title) < 10:
            raise ValueError(
                "Название подзадачи (title) слишком короткое (< 10 символов). "
                "Сформулируйте конкретный шаг реализации (например: '[core] Реализация парсера: src/parser.py, DoD: unit-тесты passed')."
            )
        sub = store.create_subtask(str(args["taskId"]), title)
        return {"id": sub.id, "title": sub.title}
    if name == "update_subtask":
        ok = store.update_subtask(
            str(args["taskId"]),
            str(args.get("subtask") or args.get("title") or ""),
            bool(args.get("done", True)),
        )
        if not ok:
            raise ValueError("Подзадача не найдена")
        return {"success": True}
    if name == "get_context":
        return get_context_handler(store, args)
    if name == "search_tasks":
        q = str(args.get("query") or "")
        if not q:
            raise ValueError("Missing required argument: query")
        return store.search_tasks(q, int(args.get("limit") or 10))
    if name == "finalize_task":
        if "tasks:write" not in ctx.perms:
            raise ValueError("Нет полномочия tasks:write для finalize")
        if args.get("force") and not args.get("reason"):
            raise ValueError("force требует reason (полномочие+причина+аудит)")
        task_id = str(args["id"])
        cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
        skip_gates = bool(args.get("skip_gates")) and bool(args.get("force"))
        gate_result: dict[str, Any] = {}
        if not skip_gates:
            finalize_session_raw = str(args.get("session") or "")
            gate_result = _run_all_gates(
                store, {"task_id": task_id, "cwd": cwd, "session": finalize_session_raw}
            )
            if not gate_result["all_passed"]:
                failed_names = [g["gate"] for g in gate_result["gates"] if not g["passed"]]
                raise ValueError(
                    f"finalize_task отклонён: гейты не прошли — {', '.join(failed_names)}. "
                    f"Задача переведена в Blocked. Исправьте код и вызовите run_all_gates."
                )
            store_path = getattr(store, "path", None)
            if isinstance(store_path, (str, Path)):
                from talos_gates.verifier import VerificationStore, get_snapshot_hash

                vstore = VerificationStore(str(store_path))
                # optional-гейты (advisory) не участвуют в верификации финализации
                gate_names = [
                    g["gate"] for g in gate_result.get("gates", []) if not g.get("skipped")
                ]
                # lease-механика снимка: PASS другой сессии не засчитывается
                finalize_session = finalize_session_raw or None
                all_current, stale = vstore.all_gates_current_pass(
                    task_id=task_id, gate_names=gate_names, cwd=cwd, session_id=finalize_session
                )
                if not all_current:
                    now_hash = get_snapshot_hash(cwd)
                    raise ValueError(
                        f"finalize_task отклонён Verifier: кодовая база изменилась после "
                        f"прогона гейтов, либо PASS принадлежит другой сессии. "
                        f"Гейты без актуального PASS для снимка '{now_hash}': {', '.join(stale)}. "
                        f"Повторите run_all_gates (с тем же session, если использовали)."
                    )
        out = store.finalize_task(
            task_id,
            str(args.get("summary")) if args.get("summary") else None,
            bool(args.get("force")),
        )
        out["op_id"] = ctx.op_id
        if not skip_gates and gate_result.get("snapshot_hash"):
            out["snapshot_hash"] = gate_result["snapshot_hash"]
            out["verified"] = True
        return out

    if name == "audit_tasks":
        return store.audit_tasks(
            stale_days=int(args.get("stale_days") or 7),
            project=str(args["project"]) if args.get("project") else None,
        )
    if name == "run_gate":
        try:
            return _run_gate(store, args)
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc
    if name == "run_all_gates":
        try:
            return _run_all_gates(store, args)
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc
    if name == "suggest_improvements":
        try:
            from talos_core.advisor import analyze_codebase_health, format_markdown_report
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc

        path_arg = args.get("path") or "."
        cat_arg = args.get("category")
        report = analyze_codebase_health(root_dir=path_arg, category_filter=cat_arg)
        return format_markdown_report(report)
    if name == "enhance_prompt":
        try:
            from talos_core.prompt_enhancer import enhance_prompt, format_markdown_spec
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc

        raw_p = str(args.get("prompt", ""))
        intent_p = args.get("intent")
        spec = enhance_prompt(raw_p, override_intent=intent_p)
        return format_markdown_spec(spec)
    raise ValueError(f"Unknown tool: {name}")


def get_phase_tools(store: ChronosTaskStore | None = None) -> list[dict]:
    """Возвращает динамический список инструментов в зависимости от фазы активной задачи.

    Инвариант: finalize_task и run_all_gates скрыты до 100% выполнения подзадач.
    """
    if os.environ.get("TALOS_PHASE_AWARE", "1") == "0":
        return TOOLS

    try:
        s = store or _store()
        task = s.get_active_task()
        if not task:
            # Фаза Planning/Triage: задачи нет в работе
            allowed_names = {
                "get_context",
                "list_projects",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "list_tasks",
                "get_task",
                "create_task",
                "create_subtask",
                "move_task",
                "update_task",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        subs = s.list_subtasks(task.id) if hasattr(s, "list_subtasks") else []
        total = len(subs)
        pending = [sub for sub in subs if not getattr(sub, "done", False)]

        if total == 0:
            # Фаза Design/Decomposition: задача взята, но подзадач нет -> нужно декомпозировать
            allowed_names = {
                "get_context",
                "get_task",
                "list_tasks",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "create_subtask",
                "update_task",
                "move_task",
                "update_subtask",
                "run_gate",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        if pending:
            # Фаза Implementation: есть незавершённые подзадачи
            # finalize_task и run_all_gates скрыты от ИИ, чтобы предотвратить преждевременную сдачу
            allowed_names = {
                "get_context",
                "get_task",
                "list_tasks",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "create_subtask",
                "update_subtask",
                "update_task",
                "move_task",
                "run_gate",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        # Фаза Acceptance: 100% подзадач выполнено -> открываются run_all_gates и finalize_task
        return TOOLS
    except Exception:
        return TOOLS


if Server is not None:
    server = Server("talos-chronos")

    @server.list_tools()
    async def _list_tools() -> list:
        import mcp.types as types

        tools_to_expose = get_phase_tools()
        return [
            types.Tool(name=t["name"], description=t["description"], inputSchema=t["inputSchema"])
            for t in tools_to_expose
        ]

    @server.call_tool()
    async def _call_tool(name: str, arguments: dict[str, Any] | None) -> list:
        global _SESSION_CTX_SENT
        import mcp.types as types

        norm = _normalize_tool_name(name)
        if name not in (_TOOL_NAMES | _TOOL_ALIASES):
            raise ValueError(f"Unknown tool: {name}")
        try:
            result = dispatch_tool(name, arguments or {})
        except Exception as exc:
            raise ValueError(f"Error: {exc}") from exc
        text = (
            result
            if isinstance(result, str)
            else json.dumps(result, ensure_ascii=False, indent=2, default=str)
        )

        prefix = ""
        if norm == "get_context":
            _SESSION_CTX_SENT = True
        elif not _SESSION_CTX_SENT:
            try:
                ctx_text = _get_context(_store(), {})
                prefix = wrap_auto_inject_banner(ctx_text)
                _SESSION_CTX_SENT = True
            except Exception:  # noqa: BLE001
                pass

        text = prefix + _truncate(text) + _focus_footer()
        return [types.TextContent(type="text", text=text)]


def main() -> None:
    if Server is None:
        print("MCP SDK не установлен. Запустите: pip install mcp", file=sys.stderr)
        sys.exit(1)
    import asyncio

    async def _run() -> None:
        async with stdio_server() as (read_stream, write_stream):
            await server.run(read_stream, write_stream, server.create_initialization_options())

    print("[talos-chronos] MCP via stdio. SSOT: Chronos", file=sys.stderr)
    asyncio.run(_run())


if __name__ == "__main__":
    main()
