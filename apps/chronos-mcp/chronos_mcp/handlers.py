"""Обработчики специализированных инструментов Chronos MCP: гейты и оконная проекция контекста."""

from __future__ import annotations

import logging
import os
import time
from typing import TYPE_CHECKING, Any, NamedTuple
from uuid import uuid4

if TYPE_CHECKING:
    from chronos_store.chronos_sqlite import ChronosTaskStore
    from chronos_store.entities import TaskCard
    from talos_core.config import TalosPipelineConfig


logger = logging.getLogger("chronos.handlers")


def _make_gate_runner(gates: Any, cwd: str, total: int) -> Any:
    """GateRunner с прогресс-колбэком; старый talos-gates без kwarg — без прогресса.

    chronos-mcp намеренно не зависит от talos_gates (extra отсутствует):
    в окружении без пакета вызов handler'а падает раньше (ImportError),
    а со старой версией пакета — TypeError на progress-kwarg; во втором
    случае деградируем в прежнее поведение (гейты работают, событий нет).
    """
    from talos_gates.runner import GateRunner

    try:
        return GateRunner(gates, cwd=cwd, progress=_gate_progress_cb(total))
    except TypeError:
        return GateRunner(gates, cwd=cwd)


def _gate_progress_cb(total: int) -> Any:
    """Колбэк прогресса GateRunner → очередь MCP-уведомлений (fail-open).

    Формат событий: «гейты [i/N]: имя — вердикт за Xs». Потокобезопасен
    (queue.put), вызывается в том числе из воркеров run_parallel.
    """
    from chronos_mcp.progress import emit_progress

    state = {"done": 0}

    def on_progress(event: str, gate_name: str, result: Any) -> None:
        if event == "started":
            emit_progress(f"гейты [{state['done'] + 1}/{total}]: {gate_name} — запуск…")
            return
        if result is None:
            return
        state["done"] += 1
        if result.status == "skipped":
            verdict = "skipped"
        elif result.passed:
            verdict = "OK (кэш)" if result.cache_hit else "OK"
        else:
            verdict = f"FAIL (exit {result.exit_code})"
        emit_progress(
            f"гейты [{state['done']}/{total}]: {gate_name} — {verdict} за {result.duration_sec:.1f}s"
        )

    return on_progress


def resolve_gate_config(cwd: str) -> TalosPipelineConfig | None:
    """Загружает talos.yaml из cwd или TALOS_CONFIG. Возвращает None если не найден."""
    try:
        from talos_core.config import TalosPipelineConfig

        cfg_path = os.environ.get("TALOS_CONFIG") or os.path.join(cwd, "talos.yaml")
        return TalosPipelineConfig.load_from_file(cfg_path)
    except (ImportError, FileNotFoundError, Exception):
        return None


def _resolve_single_gate(gate_name: str, cfg: TalosPipelineConfig | None) -> dict[str, Any]:
    """Разрешает конфигурацию одиночного гейта из talos.yaml или встроенных."""
    if cfg is not None and gate_name in cfg.gates:
        return {gate_name: cfg.gates[gate_name]}

    builtin_gates = {
        "quality_guard": "python -m talos_gates.quality.quality_guard",
        "god_file_guard": "python -m talos_gates.god_file_guard",
        "test_tamper_guard": "python -m talos_gates.tamper.test_tamper --strict",
        "ast_security_guard": "python -m talos_gates.tripwire.ast_guard --strict",
    }
    if gate_name not in builtin_gates:
        raise ValueError(
            f"Гейт '{gate_name}' не найден ни в talos.yaml, ни в встроенных. "
            f"Доступные встроенные: {list(builtin_gates)}"
        )
    from talos_core.config import GateDefinition

    return {gate_name: GateDefinition(command=builtin_gates[gate_name])}


def _resolve_all_gates(cfg: TalosPipelineConfig | None) -> dict[str, Any]:
    """Разрешает полный набор гейтов."""
    if cfg is not None and cfg.gates:
        return cfg.gates

    from talos_core.config import GateDefinition

    return {
        "test_tamper_guard": GateDefinition(
            command="python -m talos_gates.tamper.test_tamper --strict", fail_fast=True
        ),
        "ast_security_guard": GateDefinition(
            command="python -m talos_gates.tripwire.ast_guard --strict", fail_fast=True
        ),
        "quality_guard": GateDefinition(
            command="python -m talos_gates.quality.quality_guard", fail_fast=True
        ),
        "god_file_guard": GateDefinition(
            command="python -m talos_gates.god_file_guard", fail_fast=False
        ),
    }


def _save_gate_verification(
    store: Any,
    task_id: str | None,
    gate_name: str,
    snapshot_hash: str,
    result: Any,
    cwd: str,
    session_id: str,
) -> None:
    """Сохраняет запись верификации в VerificationStore."""
    if not task_id or not hasattr(store, "path") or not store.path:
        return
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
    except Exception as exc:
        logger.warning("gate verification save failed for %s: %s", gate_name, exc)


def _sync_task_status(
    store: ChronosTaskStore, task_id: str | None, passed: bool, fail_reason: str
) -> None:
    """Синхронизирует статус задачи в зависимости от прохождения гейтов."""
    if not task_id:
        return
    if not passed:
        store.block_task(task_id, reason=fail_reason)
    else:
        task = store.get_task(task_id)
        if task and task.status == "Blocked":
            store.unblock_task(task_id)


def run_gate_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Запускает один гейт по имени."""
    from talos_gates.verifier import get_snapshot_hash

    gate_name = str(args.get("gate") or "")
    if not gate_name:
        raise ValueError("gate: обязательный параметр")

    task_id = str(args["task_id"]) if args.get("task_id") else None
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    session_id = str(args.get("session") or "")

    cfg = resolve_gate_config(cwd)
    gates = _resolve_single_gate(gate_name, cfg)

    runner = _make_gate_runner(gates, cwd, 1)
    result = runner.run_gate(gate_name)

    skipped_advisory = result.status == "skipped" and not result.passed
    if task_id is None:
        active = store.get_active_task()
        task_id = active.id if active else None

    if not skipped_advisory:
        _sync_task_status(
            store, task_id, result.passed, f"Gate failed: {gate_name} (exit {result.exit_code})"
        )

    # Канон записи — ревизионный хэш get_snapshot_hash (v1, тот же алгоритм,
    # что сверяет all_gates_current_pass при финализации). result.snapshot
    # у python-гейтов — контентный v2-дайджест: сравнение v2-записи с v1-хэшем
    # верификатора делало ВСЕ записи устаревшими и блокировало finalize
    # (карточка talos 28471943).
    snapshot_hash = get_snapshot_hash(cwd) or result.snapshot
    _save_gate_verification(store, task_id, gate_name, snapshot_hash, result, cwd, session_id)

    lifecycle = (
        "advisory_skipped"
        if skipped_advisory
        else "blocked"
        if not result.passed and task_id
        else "unblocked"
        if result.passed
        else "no_task"
    )

    return {
        "gate": gate_name,
        "passed": result.passed,
        "skipped": result.status == "skipped",
        "exit_code": result.exit_code,
        "duration_sec": round(result.duration_sec, 2),
        "output": result.output[:4000] if result.output else "",
        "task_id": task_id,
        "snapshot_hash": snapshot_hash,
        "lifecycle": lifecycle,
    }


def _save_all_gate_verifications(
    store: Any,
    task_id: str | None,
    results: list[Any],
    current_snapshot: str,
    cwd: str,
    session_id: str,
) -> None:
    """Сохраняет записи верификации для всех выполненных гейтов."""
    for r in results:
        # Skipped-advisory тоже записывается (их семантика — passed-плейсхолдер,
        # «гейт не требовался»): иначе старая запись гейта остаётся единственной
        # и верификатор финализации объявляет его устаревшим.
        _save_gate_verification(
            store, task_id, r.gate_name, current_snapshot, r, cwd, session_id
        )


def _build_gate_summary(results: list[Any], current_snapshot: str) -> list[dict[str, Any]]:
    """Формирует список сводки результатов гейтов."""
    return [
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


def run_all_gates_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Прогоняет все гейты из talos.yaml."""
    from talos_gates.verifier import get_snapshot_hash

    task_id = str(args["task_id"]) if args.get("task_id") else None
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
    session_id = str(args.get("session") or "")

    if task_id is None:
        active = store.get_active_task()
        task_id = active.id if active else None

    cfg = resolve_gate_config(cwd)
    gates = _resolve_all_gates(cfg)

    from chronos_mcp.progress import emit_progress

    emit_progress(f"гейты: запуск {len(gates)} по конфигу ({cwd})")
    started_at = time.monotonic()
    runner = _make_gate_runner(gates, cwd, len(gates))
    results = runner.run_all()
    failed_names = [r.gate_name for r in results if not r.passed and r.status != "skipped"]
    emit_progress(
        f"гейты: готово за {time.monotonic() - started_at:.1f}s — "
        f"passed={len(results) - len(failed_names)} failed={len(failed_names)}"
    )

    failed = [r for r in results if not r.passed and r.status != "skipped"]
    all_passed = len(failed) == 0

    reason = f"Gates failed: {', '.join(r.gate_name for r in failed)}" if not all_passed else ""
    _sync_task_status(store, task_id, all_passed, reason)

    current_snapshot = get_snapshot_hash(cwd)
    _save_all_gate_verifications(store, task_id, results, current_snapshot, cwd, session_id)
    summary = _build_gate_summary(results, current_snapshot)

    lifecycle = (
        f"blocked (reason: {', '.join(r.gate_name for r in failed)})"
        if not all_passed and task_id
        else "unblocked"
        if all_passed and task_id
        else "no_task"
    )

    return {
        "all_passed": all_passed,
        "total": len(results),
        "passed": len(results) - len(failed),
        "failed": len(failed),
        "task_id": task_id,
        "snapshot_hash": current_snapshot,
        "lifecycle": lifecycle,
        "gates": summary,
    }


def _project_context_fallback(target: TaskCard, lease_generation: int = 1) -> str:
    subtasks_list = "\n".join(
        [
            f"  - id: '{s.id}'\n    title: '{s.title}'\n    done: {str(s.done).lower()}"
            for s in target.subtasks
        ]
    )
    return f"""task_id: '{target.id}'
title: '{target.title}'
status: '{target.status}'
priority: '{target.priority}'
board: '{target.board}'
lease_generation: {lease_generation}
description: |
  {target.description}
subtasks:
{subtasks_list}
"""


def _read_only_context(store: ChronosTaskStore, project: str | None, cwd: str) -> str:
    """Read-only проекция активной задачи: без лизов, локов, промоций и reaper'а."""
    target = store.get_active_task(project)
    if target is None:
        candidates = store.get_ready_candidates(project)
        target = candidates[0] if candidates else None
    if target is None:
        scope = f" на доске '{project}'" if project else ""
        return (
            f"Нет активной задачи{scope}. "
            "Это read-only проекция; для claim задачи передайте session, agent или task_id."
        )
    lease = store.get_lease(target.id)
    lease_gen = lease.generation if lease else 0
    cfg = resolve_gate_config(cwd)
    budget = cfg.settings.context_budget_tokens if cfg else None
    try:
        from talos_core.projector import WindowedContextProjector

        res_yaml = WindowedContextProjector.project_task(
            target, context_budget_tokens=budget
        ).to_yaml()
        if "lease_generation:" not in res_yaml:
            res_yaml += f"\nlease_generation: {lease_gen}\n"
        return res_yaml
    except ImportError:
        # Явная пометка деградации: без talos_core агент видит, что проекция урезана
        return (
            _project_context_fallback(target, lease_generation=lease_gen)
            + "# projector_fallback: talos_core не установлен -- оконная проекция недоступна\n"
        )


# Источники маршрутизации, которым можно доверять при выборе борды по cwd.
# Глобальные догадки (active_task, fallback_default) сюда не входят: они
# подставили бы чужую карточку из другой доски.
_TRUSTED_ROUTING_SOURCES = frozenset(
    {
        "dot_talos_board",
        "dot_talos_task_md",
        "dot_chronos",
        "talos_yaml",
        "git_root",
        "git_remote",
        "env_var",
        "path_scan",
        "path_match",
        "active_board",
    }
)


class _ContextArgs(NamedTuple):
    """Разобранные аргументы chronos__get_context (без побочных эффектов)."""

    session: str | None
    agent: str | None
    task_id: str | None
    subtask_id: str | None
    cwd: str
    project: str | None
    explicit_claim: bool


def _project_from_cwd(store: ChronosTaskStore, cwd: str) -> str | None:
    """Доска по cwd — только из доверенных источников маршрутизации."""
    try:
        from chronos_mcp.dispatch import resolve_board_with_source

        board, source = resolve_board_with_source(store, cwd)
    except Exception:
        return None
    return board if source in _TRUSTED_ROUTING_SOURCES else None


def _parse_context_args(store: ChronosTaskStore, args: dict[str, Any]) -> _ContextArgs:
    session = str(args["session"]) if args.get("session") else None
    agent = str(args["agent"]) if args.get("agent") else None
    task_id = str(args["task_id"]) if args.get("task_id") else None
    subtask_id = str(args["subtask_id"]) if args.get("subtask_id") else None
    cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or os.getcwd())
    project = str(args["project"]) if args.get("project") else None
    if not project:
        project = _project_from_cwd(store, cwd)
    explicit_claim = bool(session or agent or task_id or subtask_id or args.get("claim"))
    return _ContextArgs(session, agent, task_id, subtask_id, cwd, project, explicit_claim)


def _make_lock_manager(store: ChronosTaskStore) -> Any:
    """LockManager из talos_core, иначе сам store (общий протокол локов)."""
    try:
        from talos_core.lock_manager import LockManager

        return LockManager(store=store)
    except ImportError:
        return store


def _run_context_reaper(store: ChronosTaskStore, cwd: str) -> None:
    """Reaper протухших задач: только на claim-пути, окно из talos.yaml."""
    if not hasattr(store, "reap_stale_tasks"):
        return
    try:
        stale_sec = 3600
        cfg = resolve_gate_config(cwd or ".")
        if cfg is not None:
            stale_sec = int(getattr(cfg.settings, "reaper_stale_seconds", 3600))
        store.reap_stale_tasks(max_stale_seconds=max(60, stale_sec))
    except Exception as exc:
        logger.warning("reaper run failed in get_context: %s", exc)


def _find_subtask(task: TaskCard, ref: str) -> Any:
    return next((s for s in task.subtasks if s.id == ref or s.title == ref), None)


def _claim_requested_task(
    store: ChronosTaskStore,
    lock_manager: Any,
    task_id: str | None,
    subtask_id: str | None,
    session: str,
    agent: str,
) -> tuple[TaskCard | None, str | None]:
    """Явно запрошенная карточка: lock и промоция в In Progress. (target, error)."""
    if not task_id:
        return None, None
    card = store.get_task(task_id)
    if card is None:
        return None, f"Error: task '{task_id}' not found"
    # ADR-0007: Ready-карточка без подзадач не берётся в работу
    if card.status in ("Ready", "Todo", "To Do") and not card.subtasks:
        return None, (
            f"Error: task '{card.id}' без подзадач не берётся в работу "
            "(ADR-0007); декомпозируйте карточку"
        )
    if not subtask_id:
        ok, reason = lock_manager.acquire_lock(
            card.id, session_id=session, agent_name=agent, task_meta=card.meta
        )
        if not ok:
            return None, f"Error: task '{card.id}' уже залочена: {reason}"
    if card.status in ("Ready", "Todo", "To Do"):
        store.set_task_status(card.id, "In Progress")
        card = store.get_task(card.id)
    return card, None


def _worker_throttle_error(
    store: ChronosTaskStore,
    project: str | None,
    session: str,
    cwd: str,
    *,
    skip: bool,
) -> str | None:
    """Лимит одновременно работающих воркеров (только на автозаборе из очереди)."""
    cfg = resolve_gate_config(cwd or ".")
    max_workers = (
        cfg.settings.max_parallel_workers
        if (cfg and hasattr(cfg.settings, "max_parallel_workers"))
        else 4
    )
    if skip:
        return None
    active_count = len(store.list_tasks(status="In Progress", project=project))
    if active_count >= max_workers:
        return (
            f"Достигнут лимит параллелизма ({active_count}/{max_workers} задач в работе). "
            f"Сессия '{session}' ожидает завершения воркеров."
        )
    return None


def _pick_in_progress_target(
    store: ChronosTaskStore,
    lock_manager: Any,
    project: str | None,
    session: str,
    subtask_id: str | None,
) -> TaskCard | None:
    """Свободная In Progress карточка (или занятая, но с нашей подзадачей)."""
    for cand in store.list_tasks(status="In Progress", project=project):
        if not lock_manager.is_locked(cand.id, session_id=session, task_meta=cand.meta):
            return cand
        if subtask_id and _find_subtask(cand, subtask_id) is not None:
            return cand
    return None


def _claim_ready_candidate(
    store: ChronosTaskStore,
    lock_manager: Any,
    project: str | None,
    session: str,
    agent: str,
) -> tuple[TaskCard | None, str | None]:
    """Захват первой доступной Ready-карточки с guard'ом ADR-0007."""
    for candidate in store.get_ready_candidates(project):
        if lock_manager.is_locked(candidate.id, session_id=session, task_meta=candidate.meta):
            continue
        ok, _ = lock_manager.acquire_lock(
            candidate.id, session_id=session, agent_name=agent, task_meta=candidate.meta
        )
        if not ok:
            continue
        if candidate.status in ("Ready", "Todo", "To Do"):
            if not candidate.subtasks:
                # ADR-0007: карточка без подзадач не входит в In Progress
                lock_manager.release_lock(candidate.id, session_id=session)
                continue
            store.set_task_status(candidate.id, "In Progress")
            return store.get_task(candidate.id), None
        return candidate, None
    return None, (
        f"Все доступные задачи залочены другими сессиями; сессия '{session}' ожидает освобождения."
    )


def _subtask_lease_response(
    store: ChronosTaskStore,
    target: TaskCard,
    subtask_id: str | None,
    session: str,
) -> str | None:
    """Ответ воркеру подзадачи: ветка + sub-lease; None, если подзадача не запрошена."""
    if not subtask_id:
        return None
    sub = _find_subtask(target, subtask_id)
    if sub is None:
        return f"Error: subtask '{subtask_id}' not found in task '{target.id}'"
    branch_name = f"feat/{target.id[:8]}-sub-{sub.id[:8]}"
    sub_lease = store.acquire_subtask_lease(
        target.id, sub.id, holder=session, ttl_seconds=300, branch=branch_name
    )
    return f"""task_id: '{target.id}'
subtask_id: '{sub.id}'
subtask_title: '{sub.title}'
subtask_status: 'in_progress'
branch: '{sub_lease.branch}'
lease_generation: {sub_lease.generation}
holder: '{session}'
parent_task_title: '{target.title}'
board: '{target.board}'
instructions: |
  Вы работаете в изолированной ветке: {sub_lease.branch}
  Реализуйте подзадачу '{sub.title}'.
  По окончании вызовите update_subtask(taskId='{target.id}', subtask='{sub.id}', done=true, lease_generation={sub_lease.generation}).
description: |
  {target.description}
"""


def _project_claimed_context(
    store: ChronosTaskStore, target: TaskCard, session: str, cwd: str
) -> str:
    """Lease в SSOT + оконная проекция контекста (fallback без talos_core)."""
    lease = store.acquire_lease(target.id, holder=session, ttl_seconds=300)
    lease_gen = lease.generation
    cfg = resolve_gate_config(cwd or ".")
    budget = cfg.settings.context_budget_tokens if cfg else None
    try:
        from talos_core.projector import WindowedContextProjector

        res_yaml = WindowedContextProjector.project_task(
            target, context_budget_tokens=budget
        ).to_yaml()
        if "lease_generation:" not in res_yaml:
            res_yaml += f"\nlease_generation: {lease_gen}\n"
        return res_yaml
    except ImportError:
        # Явная пометка деградации: агент видит, что проекция урезана
        return (
            _project_context_fallback(target, lease_generation=lease_gen)
            + "# projector_fallback: talos_core не установлен -- оконная проекция недоступна\n"
        )


def get_context_handler(store: ChronosTaskStore, args: dict[str, Any]) -> str:
    """Оконная проекция активной задачи с поддержкой Zero-Trust Task Leases (ADR-0013).

    Claim-семантика: мутации SSOT (лок, промоция In Progress, лиз, reaper)
    выполняются только при явном claim — наличии session/agent/task_id/subtask_id
    или claim=true. Чистый вызов без аргументов — read-only проекция без
    захвата лиза: чтение контекста не должно менять состояние задач.
    """
    ctx = _parse_context_args(store, args)
    if not ctx.explicit_claim:
        return _read_only_context(store, ctx.project, ctx.cwd or ".")

    session = ctx.session or f"anon-{uuid4().hex[:8]}"
    agent = ctx.agent or "agent"
    lock_manager = _make_lock_manager(store)
    _run_context_reaper(store, ctx.cwd)

    target, error = _claim_requested_task(
        store, lock_manager, ctx.task_id, ctx.subtask_id, session, agent
    )
    if error:
        return error
    error = _worker_throttle_error(
        store, ctx.project, session, ctx.cwd, skip=bool(ctx.task_id or ctx.subtask_id)
    )
    if error:
        return error
    if target is None:
        target = _pick_in_progress_target(
            store, lock_manager, ctx.project, session, ctx.subtask_id
        )
    if target is None:
        target, error = _claim_ready_candidate(
            store, lock_manager, ctx.project, session, agent
        )
        if error:
            return error
    if not target:
        return "Нет активной задачи в статусе 'In Progress'."

    response = _subtask_lease_response(store, target, ctx.subtask_id, session)
    if response is not None:
        return response
    return _project_claimed_context(store, target, session, ctx.cwd)

def format_commit_message_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Обработчик генерации Conventional Commit сообщения по карточке задачи."""
    from chronos_mcp.commit_formatter import format_commit_from_task

    task_id = str(args.get("id") or args.get("task_id") or "").strip()
    target = None

    if task_id:
        target = store.get_task(task_id)
        if target is None:
            raise ValueError(f"Задача '{task_id}' не найдена в Chronos SSOT")
    else:
        target = store.get_active_task()
        if target is None:
            candidates = (
                store.get_ready_candidates() if hasattr(store, "get_ready_candidates") else []
            )
            if candidates:
                target = candidates[0]

    if target is None:
        raise ValueError(
            "Задача не указана и нет активной задачи в работе ('In Progress' / 'Ready')"
        )

    res = format_commit_from_task(
        target,
        override_type=str(args["type"]) if args.get("type") else None,
        override_scope=str(args["scope"]) if args.get("scope") is not None else None,
        override_summary=str(args["summary"]) if args.get("summary") else None,
        action=str(args.get("action") or "closes"),
        include_subtasks=bool(args.get("include_subtasks", True)),
        include_invariants=bool(args.get("include_invariants", True)),
        include_gates=bool(args.get("include_gates", True)),
        breaking_change=str(args["breaking_change"]) if args.get("breaking_change") else None,
        extra_body=str(args["body"]) if args.get("body") else None,
    )
    return res.to_dict()
