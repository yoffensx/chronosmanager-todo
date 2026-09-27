"""
TALOS Session Hook for Antigravity.
Запускается в начале каждой сессии и перед каждой задачей.
Выводит баннер [TALOS ENFORCEMENT] с текущим шагом и блокирующими гейтами.
"""

from __future__ import annotations

import sys
from pathlib import Path
from talos.cli import TalosApp


def run_hook() -> None:
    try:
        app = TalosApp()
        act = app.task_store.get_active_task()
        if not act:
            completed = app.state_store.get_completed_step_ids()
            ready = app.dag.get_ready_steps(completed)
            if ready:
                nxt = ready[0]
                print(f"[TALOS ENFORCEMENT] Следующий шаг в очереди DAG: [{nxt.id}] {nxt.title}")
            return

        print("\n========================================================")
        print(f"📌 [TALOS ENFORCEMENT] АКТИВНЫЙ ШАГ: [{act.id}] {act.title}")
        print("========================================================")
        print("⚠️ ИНВАРИАНТ: Работай строго над текущей задачей.")
        print(f"Блокирующие гейты: {', '.join(act.gates or ['unit_tests', 'test_tamper_guard'])}")
        print("Подзадачи:")
        for st in act.subtasks:
            mark = "[x]" if st.done else "[ ]"
            print(f"  {mark} {st.title}")
        print("========================================================\n")
    except Exception:
        pass


if __name__ == "__main__":
    run_hook()
