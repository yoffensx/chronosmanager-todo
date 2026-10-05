"""Обработчики специализированных инструментов Chronos MCP: гейты и оконная проекция контекста."""

from __future__ import annotations

import os
from typing import TYPE_CHECKING, Any
from uuid import uuid4

if TYPE_CHECKING:
    from chronos_store.chronos_sqlite import ChronosTaskStore
    from talos_core.config import TalosPipelineConfig


def resolve_gate_config(cwd: str) -> TalosPipelineConfig | None:
    """Загружает talos.yaml из cwd или TALOS_CONFIG. Возвращает None если не найден."""
    from talos_core.config import TalosPipelineConfig

    cfg_path = os.environ.get("TALOS_CONFIG") or os.path.join(cwd, "talos.yaml")
    try:
        return TalosPipelineConfig.load_from_file(cfg_path)
    except (FileNotFoundError, Exception):
        return None


def run_gate_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Запускает один гейт по имени."""
    from talos_gates.runner import GateRunner

    gate_name = str(args.get("gate") or "")
    if not gate_name:
        raise ValueError("gate: обязательный параметр")

    task_id = str(args["task_id"]) if args.get("task_id") else None
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    session_id = str(args.get("session") or "")

    cfg = resolve_gate_config(cwd)
    if cfg is None or gate_name not in cfg.gates:
        builtin_gates = {
            "quality_guard": "python -m talos_gates.quality_guard",
            "god_file_guard": "python -m talos_gates.god_file_guard",
            "test_tamper_guard": "python -m talos_gates.test_tamper --strict",
            "ast_security_guard": "python -m talos_gates.ast_guard --strict",
        }
        if gate_name not in builtin_gates:
            raise ValueError(
                f"Гейт '{gate_name}' не найден ни в talos.yaml, ни в встроенных. "
                f"Доступные встроенные: {list(builtin_gates)}"
            )
        from talos_core.config import GateDefinition

        gates = {gate_name: GateDefinition(command=builtin_gates[gate_name])}
    else:
        gates = {gate_name: cfg.gates[gate_name]}

    runner = GateRunner(gates, cwd=cwd)
    result = runner.run_gate(gate_name)

    # optional-гейт (advisory): провал не блокирует lifecycle задачи
    skipped_advisory = result.status == "skipped" and not result.passed

    if task_id is None:
        active = store.get_active_task()
        task_id = active.id if active else None

    if task_id and not skipped_advisory:
        if not result.passed:
            store.block_task(task_id, reason=f"Gate failed: {gate_name} (exit {result.exit_code})")
        else:
            task = store.get_task(task_id)
            if task and task.status == "Blocked":
                store.unblock_task(task_id)

    snapshot_hash = result.snapshot or ""
    if not snapshot_hash:
        from talos_gates.verifier import get_snapshot_hash

        snapshot_hash = get_snapshot_hash(cwd)

    if task_id and hasattr(store, "path") and store.path:
        try:
            from talos_gates.verifier import VerificationStore

            vstore = VerificationStore(str(store.path))
            vstore.save(
                task_id=task_id,
                gate_name=gate_name,
                snapshot_hash=snapshot_hash,
                passed=result.passed,
                exit_code=result.exit_code,
                output=result.output,
                duration_sec=result.duration_sec,
                cwd=cwd,
                session_id=session_id,
            )
        except Exception:
            pass

    return {
        "gate": gate_name,
        "passed": result.passed,
        "skipped": result.status == "skipped",
        "exit_code": result.exit_code,
        "duration_sec": round(result.duration_sec, 2),
        "output": result.output[:4000] if result.output else "",
        "task_id": task_id,
        "snapshot_hash": snapshot_hash,
        "lifecycle": (
            "advisory_skipped"
            if skipped_advisory
            else "blocked"
            if not result.passed and task_id
            else "unblocked"
            if result.passed
            else "no_task"
        ),
    }


def run_all_gates_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Прогоняет все гейты из talos.yaml."""
    from talos_gates.runner import GateRunner

    task_id = str(args["task_id"]) if args.get("task_id") else None
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    session_id = str(args.get("session") or "")

    if task_id is None:
        active = store.get_active_task()
        task_id = active.id if active else None

    cfg = resolve_gate_config(cwd)
    if cfg is None or not cfg.gates:
        from talos_core.config import GateDefinition

        gates = {
            "test_tamper_guard": GateDefinition(
                command="python -m talos_gates.test_tamper --strict", fail_fast=True
            ),
            "ast_security_guard": GateDefinition(
                command="python -m talos_gates.ast_guard --strict", fail_fast=True
            ),
            "quality_guard": GateDefinition(
                command="python -m talos_gates.quality_guard", fail_fast=True
            ),
            "god_file_guard": GateDefinition(
                command="python -m talos_gates.god_file_guard", fail_fast=False
            ),
        }
    else:
        gates = cfg.gates

    runner = GateRunner(gates, cwd=cwd)
    results = runner.run_all()

    # optional-гейты (advisory) не блокируют: failed — только блокирующие провалы
    failed = [r for r in results if not r.passed and r.status != "skipped"]
    all_passed = len(failed) == 0

    if task_id:
        if not all_passed:
            reason = f"Gates failed: {', '.join(r.gate_name for r in failed)}"
            store.block_task(task_id, reason=reason)
        else:
            task = store.get_task(task_id)
            if task and task.status == "Blocked":
                store.unblock_task(task_id)

    from talos_gates.verifier import get_snapshot_hash

    current_snapshot = get_snapshot_hash(cwd)

    if task_id and hasattr(store, "path") and store.path:
        try:
            from talos_gates.verifier import VerificationStore

            vstore = VerificationStore(str(store.path))
            for r in results:
                if r.status == "skipped" and r.passed:
                    # optional-гейт исключён из пакетного прогона — не прогонялся,
                    # фиктивный PASS в Verifier не пишем
                    continue
                vstore.save(
                    task_id=task_id,
                    gate_name=r.gate_name,
                    snapshot_hash=r.snapshot or current_snapshot,
                    passed=r.passed,
                    exit_code=r.exit_code,
                    output=r.output,
                    duration_sec=r.duration_sec,
                    cwd=cwd,
                    session_id=session_id,
                )
        except Exception:
            pass

    summary = [
        {
            "gate": r.gate_name,
            "passed": r.passed,
            "skipped": r.status == "skipped",
            "exit_code": r.exit_code,
            "duration_sec": round(r.duration_sec, 2),
            "output": r.output[:1000] if r.output else "",
            "snapshot": r.snapshot or current_snapshot,
        }
        for r in results
    ]

    return {
        "all_passed": all_passed,
        "total": len(results),
        "passed": len(results) - len(failed),
        "failed": len(failed),
        "task_id": task_id,
        "snapshot_hash": current_snapshot,
        "lifecycle": (
            f"blocked (reason: {', '.join(r.gate_name for r in failed)})"
            if not all_passed and task_id
            else "unblocked"
            if all_passed and task_id
            else "no_task"
        ),
        "gates": summary,
    }


def get_context_handler(store: ChronosTaskStore, args: dict[str, Any]) -> str:
    """Оконная проекция активной задачи."""
    from talos_core.lock_manager import LockManager
    from talos_core.projector import WindowedContextProjector

    session = str(args.get("session")) if args.get("session") else None
    agent = str(args.get("agent") or "agent")
    if session is None:
        # Auto-claim без session: анонимная сессия проходит тот же lock-контур,
        # что и именованная (паритет: лок + промоция In Progress).
        session = f"anon-{uuid4().hex[:8]}"
    target = store.get_active_task()
    lock_manager = LockManager(os.environ.get("TALOS_LOCKS_PATH") or ".talos/locks.json")
    held = lock_manager.get_session_task(session)
    if held:
        target = store.get_task(held.task_id) or target
    if target is None:
        for candidate in store.get_ready_candidates():
            if lock_manager.is_locked(candidate.id, session_id=session, task_meta=candidate.meta):
                continue
            ok, _ = lock_manager.acquire_lock(
                candidate.id, session_id=session, agent_name=agent, task_meta=candidate.meta
            )
            if ok:
                if candidate.status in ("Ready", "Todo", "To Do"):
                    if not candidate.subtasks:
                        # ADR-0007: карточка без подзадач не входит в In Progress
                        lock_manager.release_lock(candidate.id, session_id=session)
                        continue
                    store.set_task_status(candidate.id, "In Progress")
                    target = store.get_task(candidate.id)
                else:
                    target = candidate
                break
        if target is None:
            return f"Все доступные задачи залочены другими сессиями; сессия '{session}' ожидает освобождения."
    if not target:
        return "Нет активной задачи в статусе 'In Progress'."
    cfg = resolve_gate_config(str(args.get("cwd") or os.environ.get("TALOS_CWD") or "."))
    budget = cfg.settings.context_budget_tokens if cfg else None
    return WindowedContextProjector.project_task(target, context_budget_tokens=budget).to_yaml()
