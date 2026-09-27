"""
TALOS FastMCP Server.
Предоставляет инструменты оркестратора по протоколу Model Context Protocol (STDIO / SSE).
Агент получает доступ к задачам и гейтам БЕЗ необходимости иметь файловые инструменты.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any, Dict

try:
    from mcp.server.fastmcp import FastMCP
except ImportError:
    FastMCP = None  # Fallback если mcp не установлен в окружении


mcp = FastMCP("talos-supervisor") if FastMCP else None


if mcp:
    @mcp.tool()
    def talos_get_active_task() -> str:
        """Получить оконную проекцию (Windowed Slice) активной задачи и ТЗ."""
        from talos.cli import TalosApp
        try:
            app = TalosApp()
            act = app.task_store.get_active_task()
            if not act:
                return "Нет активной задачи в статусе 'In Progress'."
            from talos.core.projector import WindowedContextProjector
            return WindowedContextProjector.project_task(act).to_yaml()
        except Exception as e:
            return f"Ошибка получения задачи TALOS: {e}"

    @mcp.tool()
    def talos_tick_subtask(subtask_title: str) -> str:
        """Отметить выполненную подзадачу (TALOS сам изменит файл на диске)."""
        from talos.cli import TalosApp
        try:
            app = TalosApp()
            act = app.task_store.get_active_task()
            if not act:
                return "Ошибка: нет активной задачи."
            ok = app.task_store.update_subtask(act.id, subtask_title, done=True)
            return "Подзадача отмечена выполненной." if ok else "Подзадача не найдена."
        except Exception as e:
            return f"Ошибка обновления подзадачи: {e}"

    @mcp.tool()
    def talos_run_gates() -> str:
        """Запустить детерминированные проверки качества и Anti-Cheat гейты."""
        from talos.cli import TalosApp
        try:
            app = TalosApp()
            results = app.gate_runner.run_all()
            lines = []
            for r in results:
                status = "PASS" if r.passed else "FAIL"
                lines.append(f"[{status}] {r.gate_name} ({r.duration_sec:.2f}s)")
                if not r.passed:
                    lines.append(f"  Error: {r.error}\n  Output: {r.output}")
            return "\n".join(lines)
        except Exception as e:
            return f"Ошибка запуска гейтов TALOS: {e}"


def main() -> None:
    if not mcp:
        print("MCP SDK не установлен. Запустите: pip install mcp", file=sys.stderr)
        sys.exit(1)
    mcp.run()


if __name__ == "__main__":
    main()
