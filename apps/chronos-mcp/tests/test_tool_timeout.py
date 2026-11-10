"""Per-tool timeout в Chronos MCP (карточка talos 88973803).

Гейты и финализация не должны обрываться общим 120-секундным лимитом:
cold unit_tests и хвост worktree-GC живут дольше, а worker-поток после
таймаута не убивается. Длинные инструменты получают отдельный
CHRONOS_LONG_TOOL_TIMEOUT (дефолт 600 с).
"""

from __future__ import annotations

import pytest

pytest.importorskip("chronos_mcp")

from chronos_mcp import server  # noqa: E402

LONG_TOOLS = ("finalize_task", "run_gate", "run_all_gates")


@pytest.fixture(autouse=True)
def _clean_timeout_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CHRONOS_TOOL_TIMEOUT", raising=False)
    monkeypatch.delenv("CHRONOS_LONG_TOOL_TIMEOUT", raising=False)


def test_short_tool_uses_base_default() -> None:
    assert server._tool_timeout_sec("get_task") == server.DEFAULT_TOOL_TIMEOUT_SEC


def test_long_tools_use_long_default() -> None:
    for name in LONG_TOOLS:
        assert server._tool_timeout_sec(name) == server.DEFAULT_LONG_TOOL_TIMEOUT_SEC


def test_long_tool_reads_its_own_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHRONOS_LONG_TOOL_TIMEOUT", "45")
    for name in LONG_TOOLS:
        assert server._tool_timeout_sec(name) == 45.0


def test_long_env_does_not_affect_short_tools(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHRONOS_LONG_TOOL_TIMEOUT", "45")
    assert server._tool_timeout_sec("get_task") == server.DEFAULT_TOOL_TIMEOUT_SEC


def test_short_tool_reads_base_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHRONOS_TOOL_TIMEOUT", "30")
    assert server._tool_timeout_sec("get_task") == 30.0
    assert server._tool_timeout_sec("finalize_task") == server.DEFAULT_LONG_TOOL_TIMEOUT_SEC


def test_invalid_or_nonpositive_env_falls_back(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHRONOS_TOOL_TIMEOUT", "abc")
    monkeypatch.setenv("CHRONOS_LONG_TOOL_TIMEOUT", "0")
    assert server._tool_timeout_sec("get_task") == server.DEFAULT_TOOL_TIMEOUT_SEC
    assert server._tool_timeout_sec("finalize_task") == server.DEFAULT_LONG_TOOL_TIMEOUT_SEC
