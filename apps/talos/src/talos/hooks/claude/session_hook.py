"""
TALOS Session Hook for Claude Code.
Хук PreCompact и Stop для Claude Code: проверяет статус шагов DAG перед завершением сессии.

Контракт:
- exit 0 — незавершённых шагов нет, сессию можно закрывать;
- exit 1 — есть шаг в статусе `running`: агент обязан провалидировать гейты шага.

Запуск: `python -m talos.hooks.claude.session_hook` из корня проекта с `talos.yaml`.
Инвариант: fail-open — отсутствие `talos.yaml` не блокирует сессию.
"""

from __future__ import annotations

import sys
from pathlib import Path

from talos.core.state_store import StateStore


def verify_claude_session() -> int:
    """Возвращает 1, если хотя бы один шаг DAG остался в статусе `running`."""
    config_path = Path("talos.yaml").resolve()
    if not config_path.exists():
        return 0

    state_store = StateStore(config_path.parent / ".talos" / "state.json")
    for s_id, s_state in state_store.states.items():
        if s_state.status == "running":
            print(f"[TALOS CLAUDE HOOK] Внимание: Шаг '{s_id}' помечен как незавершенный (running)!")
            print(f"Запустите 'talos step {s_id}' для валидации гейтов.")
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(verify_claude_session())
