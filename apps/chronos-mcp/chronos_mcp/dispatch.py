"""Диспетчеризация MCP-инструментов Chronos (SLOC <= 350)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from chronos_store.chronos_sqlite import (
    BOARD_ALIASES,
    ChronosTaskStore,
    normalize_board_name,
)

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
from chronos_mcp.task_enhancer import (
    decompose_task_handler,
    normalize_task_description,
)


def init_repo_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    board = str(args.get("board") or "").strip()
    if not board:
        raise ValueError("Missing required argument: board")
    norm = normalize_board_name(board)
    if norm in BOARD_ALIASES:
        norm = BOARD_ALIASES[norm]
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


def execute_tool(
    name: str, args: dict[str, Any], store: ChronosTaskStore, perms: frozenset[str], op_id: str
) -> Any:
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
        target = str(args.get("project") or args.get("board") or "").strip()
        if not target:
            raise ValueError("Missing required argument: project")
        res = store.set_active_board(target)
        invalidate_routing_cache()
        return res
    if name == "delete_board":
        target = str(args.get("project") or args.get("board") or "").strip()
        if not target:
            raise ValueError("Missing required argument: project")
        res = store.delete_board(target)
        invalidate_routing_cache()
        return res
    if name == "init_repo":
        return init_repo_handler(store, args)
    if name == "explain_board_routing":
        return explain_board_routing(
            store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
        )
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
        }
    if name == "create_task":
        title = str(args.get("title") or "").strip()
        if not title:
            raise ValueError("Missing required argument: title")
        desc = str(args.get("description") or "").strip()
        spec: dict[str, Any] = {}
        if args.get("goal") or args.get("dod") or args.get("scope") or args.get("invariants"):
            goal = str(args.get("goal") or "").strip()
            scope_raw = args.get("scope") or []
            scope_list = scope_raw if isinstance(scope_raw, list) else [s.strip("- ") for s in str(scope_raw).splitlines() if s.strip()]
            dod_raw = args.get("dod") or []
            dod_list = dod_raw if isinstance(dod_raw, list) else [d.strip("- ") for d in str(dod_raw).splitlines() if d.strip()]
            inv_raw = args.get("invariants") or []
            inv_list = inv_raw if isinstance(inv_raw, list) else [i.strip("- ") for i in str(inv_raw).splitlines() if i.strip()]
            spec = {
                "goal": goal,
                "scope": scope_list,
                "dod": dod_list,
                "invariants": inv_list,
            }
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
        card = store.create_task(project=proj, title=title, description=norm_desc, priority=prio, spec=spec)
        return {
            "id": card.id,
            "title": card.title,
            "status": card.status,
            "board": card.board,
            "board_source": board_src,
            "priority": card.priority,
            "spec": card.spec,
        }
    if name == "update_task":
        desc = args.get("description")
        if desc is not None and len(str(desc).strip()) < 50:
            raise ValueError("Описание задачи слишком короткое (< 50 символов).")
        norm_desc = normalize_task_description(str(desc)) if desc is not None else None
        ok = store.update_task(
            str(args["id"]),
            title=args.get("title"),
            description=norm_desc,
            priority=args.get("priority"),
        )
        if not ok:
            raise ValueError("Задача не найдена")
        card = store.get_task(str(args["id"]))
        return {
            "id": args["id"],
            "title": card.title if card else args.get("title"),
            "success": True,
        }
    if name == "decompose_task":
        return decompose_task_handler(store, args)
    if name == "move_task":
        if args.get("project"):
            return store.move_task_to_board(
                str(args["id"]),
                str(args["project"]),
                str(args["column"]) if args.get("column") else None,
            )
        if not args.get("column"):
            raise ValueError("column обязателен")
        ok = store.set_task_status(str(args["id"]), str(args["column"]))
        if not ok:
            raise ValueError("Задача не найдена")
        return {"id": args["id"], "column": args["column"]}
    if name == "create_subtask":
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
        return {"id": sub.id, "title": sub.title}
    if name == "update_subtask":
        tid = str(args.get("taskId") or "")
        sub_id = str(args.get("subtask") or args.get("title") or "")
        gen = int(args["lease_generation"]) if args.get("lease_generation") is not None else None
        if gen is not None:
            # Check subtask-level lease first, then fall back to task-level lease
            sub_lease = store.get_subtask_lease(tid, sub_id)
            if sub_lease is not None:
                store.validate_subtask_lease_generation(tid, sub_id, gen)
            else:
                store.validate_lease_generation(tid, gen)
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
                except Exception:
                    pass
            try:
                from chronos_store.event_bus import ChronosEvent
                store.publish_event(ChronosEvent(
                    event_type="subtask_completed",
                    task_id=tid,
                    subtask_id=sub_id,
                    payload={"status": "done", "holder": holder},
                ))
            except Exception:
                pass
        return {"success": True, "status": status}
    if name == "renew_lease":
        lease = store.renew_lease(
            str(args.get("task_id") or ""),
            holder=str(args.get("holder") or ""),
            generation=int(args["generation"]) if args.get("generation") is not None else None,
            ttl_seconds=int(args.get("ttl_seconds") or 1800),
        )
        return {
            "task_id": lease.task_id,
            "holder": lease.holder,
            "generation": lease.generation,
            "expires_at": lease.expires_at,
        }
    if name == "release_lease":
        ok = store.release_lease(
            str(args.get("task_id") or ""),
            holder=str(args.get("holder") or ""),
            generation=int(args["generation"]) if args.get("generation") is not None else None,
        )
    if name == "get_context":
        return get_context_handler(store, args)
    if name == "search_tasks":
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
    if name == "finalize_task":
        tid = str(args["id"])
        gen = int(args["lease_generation"]) if args.get("lease_generation") is not None else None
        if gen is not None:
            store.validate_lease_generation(tid, gen)
        force = bool(args.get("force"))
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
        if not force:
            try:
                from talos_gates.verifier import VerificationStore, get_snapshot_hash

                snapshot_hash = get_snapshot_hash(cwd)
                vstore = VerificationStore(str(store.path)) if getattr(store, "path", None) else None
                if vstore is not None:
                    gate_names = [str(r.get("gate_name")) for r in vstore.get_task_summary(task_id=tid)]
                    gate_names = [g for g in gate_names if g]
                    if gate_names:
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
            except ValueError:
                raise
            except Exception:
                pass
        out = store.finalize_task(
            tid,
            summary=args.get("summary"),
            force=bool(args.get("force")),
            lease_generation=gen,
        )
        # GC & prune isolated worktrees for this task
        try:
            from chronos_store.worktree_gc import WorktreeGC
            cleaned_wt = WorktreeGC.cleanup_task_worktrees(cwd, tid)
            out["cleaned_worktrees"] = cleaned_wt
        except Exception:
            out["cleaned_worktrees"] = []
        out["op_id"] = op_id
        out["verified"] = True
        out["snapshot_hash"] = snapshot_hash
        if idemp:
            store.record_idempotency(idemp, "finalize_task", json.dumps(out))
        return out
    if name == "run_gate":
        return run_gate_handler(store, args)
    if name == "run_all_gates":
        return run_all_gates_handler(store, args)
    if name == "format_commit_message":
        return format_commit_message_handler(store, args)
    raise ValueError(f"Unknown tool: {name}")
