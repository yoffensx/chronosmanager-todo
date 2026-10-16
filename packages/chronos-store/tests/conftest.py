"""Интеграционные пропуски для тестов chronos-store.

Часть тестов этого каталога — интеграционные: они импортируют chronos_mcp
(dispatch/server/handlers) или talos_core напрямую. В headless-окружении
(`uv sync --package chronos-store` + dev-группа pytest) этих пакетов нет.
`pytest_ignore_collect` решает ДО импорта модуля: интеграционные файлы не
собираются (иначе — collection error на ModuleNotFoundError), самодостаточные
доменные тесты выполняются всегда.
"""

from __future__ import annotations

from pathlib import Path

# Модули, которым нужен установленный chronos-mcp (workspace-пакет).
CHRONOS_MCP_MODULES = frozenset(
    {
        "test_board_routing.py",
        "test_board_scoped_dispatch.py",
        "test_evolutions.py",
        "test_fan_in_and_auto_claim.py",
        "test_format_commit_message.py",
        "test_integrity_fixes.py",
        "test_strict_fencing.py",
        "test_subtask_leases_and_parallelism.py",
        "test_task_leases_and_fencing.py",
        "test_tool_registry_and_audit.py",
        "test_tools_snapshot_parity.py",
    }
)

# Модули с прямым import talos_core (помимо транзитивного через chronos_mcp).
TALOS_CORE_MODULES = frozenset({"test_evolutions.py"})


def _importable(name: str) -> bool:
    try:
        __import__(name)
    except ImportError:
        return False
    return True


def pytest_ignore_collect(collection_path: Path, config: object) -> bool | None:
    del config
    name = collection_path.name
    if name in CHRONOS_MCP_MODULES and not _importable("chronos_mcp"):
        return True
    if name in TALOS_CORE_MODULES and not _importable("talos_core"):
        return True
    return None
