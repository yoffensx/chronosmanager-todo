"""
TALOS Main CLI Interface.
Единая консольная точка входа оркестратора:
talos status, talos next, talos task, talos gate, talos validate.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path
from typing import Optional

from .core.config import TalosPipelineConfig
from .core.dag import DagResolver
from .core.lock_manager import LockManager
from .core.projector import WindowedContextProjector
from .core.state_store import StateStore
from .gates.runner import GateRunner
from .storage.markdown_vault import MarkdownVaultTaskStore


class TalosApp:
    def __init__(self, config_path: str = "talos.yaml", state_path: Optional[str] = None):
        self.config_path = Path(config_path).resolve()
        self.config = TalosPipelineConfig.load_from_file(self.config_path)
        self.dag = DagResolver(self.config)

        default_state = self.config_path.parent / ".talos" / "state.json"
        self.state_store = StateStore(state_path or default_state)
        self.lock_manager = LockManager(self.config_path.parent / ".talos" / "locks.json")

        tasks_dir = self.config_path.parent / self.config.settings.tasks_dir
        self.task_store = MarkdownVaultTaskStore(tasks_dir)
        self.gate_runner = GateRunner(
            self.config.gates,
            cwd=str(self.config_path.parent / self.config.settings.workspace_root),
        )

    def print_status(self) -> None:
        completed = self.state_store.get_completed_step_ids()
        ready = self.dag.get_ready_steps(completed)

        print(f"\n========================================================")
        print(f"  🛡️ TALOS Supervisor: {self.config.name}")
        print(f"========================================================")
        print(f"Всего шагов в DAG: {len(self.config.steps)}")
        print(f"Завершено:         {len(completed)} / {len(self.config.steps)}")
        print(f"Готово к работе:   {len(ready)}")
        print("--------------------------------------------------------")

        for step in self.config.steps:
            state = self.state_store.states.get(step.id)
            if state and state.status == "completed":
                sym = "✓ [OK]"
            elif state and state.status == "running":
                sym = "▶ [RUN]"
            elif state and state.status == "failed":
                sym = "✖ [FAIL]"
            elif step in ready:
                sym = "● [READY]"
            else:
                sym = "⏳ [WAIT]"

            print(f"  {sym:<10} {step.id:<25} {step.title}")

        # Сводка по 7-колоночному канбану
        kanban_counts = self.task_store.get_kanban_summary()
        print("--------------------------------------------------------")
        print("📊 КАНБАН ЗАДАЧ (7-STAGE LIFECYCLE):")
        cols_line = " | ".join(f"{col}: {kanban_counts.get(col, 0)}" for col in [
            "Triage", "Todo", "Ready", "In Progress", "Blocked", "Review", "Done"
        ])
        print(f"   {cols_line}")

        # Проверка активной задачи из хранилища
        active_task = self.task_store.get_active_task()
        if active_task:
            print("--------------------------------------------------------")
            print(f"📌 Активная задача в работе: [{active_task.id}] {active_task.title}")
            for st in active_task.subtasks:
                mark = "[x]" if st.done else "[ ]"
                print(f"     {mark} {st.title}")

        print("========================================================\n")

    def show_task_context(self, session_id: Optional[str] = None, agent_name: Optional[str] = "agent") -> None:
        target_task = None
        if session_id:
            existing_lock = self.lock_manager.get_session_task(session_id)
            if existing_lock:
                target_task = self.task_store.get_task(existing_lock.task_id)

            if not target_task:
                # Ищем свободную задачу среди кандидатов (Ready -> In Progress -> Todo)
                candidates = self.task_store.get_ready_candidates()

                for c in candidates:
                    if not self.lock_manager.is_locked(c.id, session_id=session_id):
                        ok, _ = self.lock_manager.acquire_lock(c.id, session_id=session_id, agent_name=agent_name or "agent")
                        if ok:
                            target_task = c
                            if c.status in ("Ready", "Todo", "To Do"):
                                self.task_store.set_task_status(c.id, "In Progress")
                            print(f"🔒 [TALOS LOCK] Задача [{c.id}] закреплена за сессией '{session_id}' (агент: {agent_name}).\n")
                            break

                if not target_task:
                    print(f"⚠️ [TALOS] Все доступные задачи сейчас залочены другими сессиями агентов!\nСессия '{session_id}' ожидает освобождения задач.")
                    return
        else:
            target_task = self.task_store.get_active_task()
            if not target_task:
                # Берем первую из Ready
                ready_tasks = self.task_store.list_tasks(status="Ready")
                if ready_tasks:
                    target_task = ready_tasks[0]

        if not target_task:
            print("⚠️ Нет активной задачи со статусом 'In Progress'.")
            return
        projection = WindowedContextProjector.project_task(target_task)
        print(projection.to_yaml())

    def execute_next(self) -> int:
        completed = self.state_store.get_completed_step_ids()
        ready = self.dag.get_ready_steps(completed)
        if not ready:
            if len(completed) == len(self.config.steps):
                print("🎉 Все шаги пайплайна TALOS успешно завершены!")
                return 0
            print("⚠️ Нет доступных шагов для запуска.")
            return 1
        return self.execute_step(ready[0].id)

    def execute_step(self, step_id: str) -> int:
        step = self.dag.steps_by_id.get(step_id)
        if not step:
            print(f"Ошибка: шаг '{step_id}' не найден в DAG!")
            return 1

        print(f"\n🚀 [TALOS] Исполнение шага: {step.id} ('{step.title}')")
        print(f"   Роль: {step.role} | Исполнитель: {step.runner} (driver={step.agent_driver})")

        self.state_store.mark_running(step.id)

        # 1. Запуск привязанной команды, если есть
        if step.command:
            print(f"   Выполнение команды: {step.command}")
            res = subprocess.run(
                step.command,
                shell=True,
                cwd=str(self.config_path.parent / self.config.settings.workspace_root),
                text=True,
            )
            if res.returncode != 0:
                print(f"✖ Команда шага завершилась с ошибкой (код {res.returncode})")
                self.state_store.mark_failed(step.id, f"Exit code {res.returncode}")
                return res.returncode

        # 2. Детерминированная проверка гейтов
        if step.gates:
            print(f"   Прогон гейтов качества: {', '.join(step.gates)}...")
            for g_name in step.gates:
                gr = self.gate_runner.run_gate(g_name)
                if not gr.passed:
                    print(f"   ✖ ГЕЙТ НЕ ПРОЙДЕН: '{g_name}'!")
                    print(f"     {gr.output}")
                    self.state_store.mark_failed(step.id, gr.error or "Gate failed")
                    return 1
                print(f"   ✓ Гейт '{g_name}' пройден ({gr.duration_sec:.2f}s)")

        # 3. Атомарный коммит
        commit_hash = None
        if self.config.settings.atomic_git_commit:
            try:
                commit_msg = f"[talos] step({step.id}): {step.title}"
                subprocess.run(["git", "add", "."], check=False)
                c_res = subprocess.run(["git", "commit", "-m", commit_msg], capture_output=True, text=True, check=False)
                if c_res.returncode == 0:
                    commit_hash = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True).strip()
                    print(f"   🔒 Атомарный коммит: {commit_hash}")
            except Exception:
                pass

        self.state_store.mark_completed(step.id, git_commit=commit_hash)
        self.lock_manager.release_lock(step.id)
        print(f"✓ Шаг '{step.id}' успешно подтверждён и завершён.\n")
        return 0


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="TALOS Deterministic Task Orchestrator & Supervisor")
    parser.add_argument("--config", default="talos.yaml", help="Путь к talos.yaml")
    parser.add_argument("--state", default=None, help="Путь к state.json")

    subparsers = parser.add_subparsers(dest="command", help="Команды")
    subparsers.add_parser("init", help="Инициализировать TALOS в текущем репозитории")
    subparsers.add_parser("validate", help="Проверить манифест и DAG")
    subparsers.add_parser("status", help="Вывести статус выполнения DAG")
    subparsers.add_parser("next", help="Запустить следующий шаг")
    
    ctx_p = subparsers.add_parser("context", help="Показать оконную проекцию активной задачи")
    ctx_p.add_argument("--session", default=None, help="ID сессии агента")
    ctx_p.add_argument("--agent", default="agent", help="Имя агента")

    step_p = subparsers.add_parser("step", help="Выполнить шаг")
    step_p.add_argument("step_id", nargs="?", default=None, help="ID шага")

    gate_p = subparsers.add_parser("gate", help="Управление гейтами качества")
    gate_sub = gate_p.add_subparsers(dest="gate_command")
    gate_run_p = gate_sub.add_parser("run", help="Запустить гейты качества")
    gate_run_p.add_argument("--all", action="store_true", default=True, help="Запустить все гейты")
    gate_run_p.add_argument("--gate", default=None, help="Имя конкретного гейта")

    # Управление задачами без FS
    task_p = subparsers.add_parser("task", help="Управление задачами")
    task_sub = task_p.add_subparsers(dest="task_command")
    
    task_curr_p = task_sub.add_parser("current", help="Показать активную задачу")
    task_curr_p.add_argument("--session", default=None, help="ID сессии агента")
    task_curr_p.add_argument("--agent", default="agent", help="Имя агента")

    tick_p = task_sub.add_parser("tick", help="Отметить подзадачу выполненной")
    tick_p.add_argument("subtask", help="Имя или ID подзадачи")

    acq_p = task_sub.add_parser("acquire", help="Захватить задачу (блокировка/аренда)")
    acq_p.add_argument("task_id", help="ID задачи")
    acq_p.add_argument("--session", required=True, help="ID сессии")
    acq_p.add_argument("--agent", default="agent", help="Имя агента")

    rel_p = task_sub.add_parser("release", help="Освободить задачу")
    rel_p.add_argument("task_id", help="ID задачи")
    rel_p.add_argument("--session", default=None, help="ID сессии")

    move_p = task_sub.add_parser("move", help="Переместить задачу в другую колонку канбана")
    move_p.add_argument("task_id", help="ID задачи")
    move_p.add_argument("status", choices=["Triage", "Todo", "Ready", "In Progress", "Blocked", "Review", "Done"], help="Целевая колонка")

    task_sub.add_parser("locks", help="Показать активные блокировки сессий")

    args = parser.parse_args()

    if args.command == "init":
        from .core.init_cmd import init_repository
        init_repository()
        sys.exit(0)

    try:
        app = TalosApp(config_path=args.config, state_path=args.state)
    except Exception as e:
        print(f"Ошибка TALOS: {e}")
        sys.exit(1)

    if args.command == "validate":
        print(f"✓ Манифест '{args.config}' валиден. Ошибок в DAG нет.")
        sys.exit(0)
    elif args.command == "status":
        app.print_status()
    elif args.command == "next":
        sys.exit(app.execute_next())
    elif args.command == "step":
        if args.step_id:
            sys.exit(app.execute_step(args.step_id))
        else:
            sys.exit(app.execute_next())
    elif args.command == "context":
        app.show_task_context(session_id=getattr(args, "session", None), agent_name=getattr(args, "agent", "agent"))
    elif args.command == "gate":
        if hasattr(args, "gate") and args.gate:
            res = app.gate_runner.run_gate(args.gate)
            print(f"[{'PASS' if res.passed else 'FAIL'}] {res.gate_name} ({res.duration_sec:.2f}s)")
            if not res.passed:
                print(f"Error: {res.error}\n{res.output}")
                sys.exit(1)
            sys.exit(0)
        else:
            results = app.gate_runner.run_all()
            all_ok = True
            for r in results:
                status_str = "✓ [PASS]" if r.passed else "✖ [FAIL]"
                print(f"{status_str:<10} {r.gate_name:<25} ({r.duration_sec:.2f}s)")
                if not r.passed:
                    all_ok = False
                    print(f"   Лог ошибки:\n{r.output}\n")
            sys.exit(0 if all_ok else 1)
    elif args.command == "task":
        if args.task_command == "current":
            app.show_task_context(session_id=getattr(args, "session", None), agent_name=getattr(args, "agent", "agent"))
        elif args.task_command == "acquire":
            ok, err = app.lock_manager.acquire_lock(args.task_id, session_id=args.session, agent_name=args.agent)
            if ok:
                print(f"✓ Задача '{args.task_id}' заблокирована за сессией '{args.session}'.")
            else:
                print(f"✖ Ошибка блокировки: {err}")
                sys.exit(1)
        elif args.task_command == "release":
            app.lock_manager.release_lock(args.task_id, session_id=getattr(args, "session", None))
            print(f"✓ Блокировка задачи '{args.task_id}' снята.")
        elif args.task_command == "locks":
            locks = app.lock_manager.locks
            if not locks:
                print("Активных блокировок задач нет.")
            else:
                print("\n========================================================")
                print("  🔒 АКТИВНЫЕ БЛОКИРОВКИ ЗАДАЧ (SESSION LEASES)")
                print("========================================================")
                for tid, lk in locks.items():
                    mins = int(lk.remaining_sec / 60)
                    print(f"  • Задача:  [{tid}]")
                    print(f"    Агент:   {lk.agent_name} | Сессия: {lk.session_id}")
                    print(f"    Осталось: {mins} мин.")
                print("========================================================\n")
        elif args.task_command == "move":
            ok = app.task_store.set_task_status(args.task_id, args.status)
            if ok:
                if args.status in ("Done", "Blocked", "Triage"):
                    app.lock_manager.release_lock(args.task_id)
                print(f"✓ Задача '{args.task_id}' перемещена в колонку '{args.status}'.")
            else:
                print(f"✖ Ошибка перемещения задачи '{args.task_id}'.")
                sys.exit(1)
        elif args.task_command == "tick" and hasattr(args, "subtask"):
            act = app.task_store.get_active_task()
            if act:
                ok = app.task_store.update_subtask(act.id, args.subtask, done=True)
                print("✓ Подзадача обновлена" if ok else "✖ Подзадача не найдена")
            else:
                print("✖ Нет активной задачи")
        else:
            app.show_task_context()
    else:
        app.print_status()


if __name__ == "__main__":
    main()
