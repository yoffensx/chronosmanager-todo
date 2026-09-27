"""
TALOS Obsidian Vault Sync Connector.
Синхронизация прогресса шагов TALOS с задачами в Obsidian Todo MCP.
"""

from __future__ import annotations

from typing import Dict, List


def format_talos_checklist_for_obsidian(steps: List[Dict[str, str]], completed_ids: set[str]) -> str:
    """
    Формирует чеклист шагов для вставки в карточку задачи Obsidian.
    """
    lines = ["### Чеклист выполнения пайплайна TALOS\n"]
    for s in steps:
        s_id = s.get("id", "")
        title = s.get("title", s_id)
        role = s.get("role", "worker")
        checked = "x" if s_id in completed_ids else " "
        lines.append(f"- [{checked}] **[{role}]** `{s_id}`: {title}")
    return "\n".join(lines)
