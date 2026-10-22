"""Контракт чистых ответов тулов: сервер не подмешивает piggybacking-футеры.

Ответ инструмента содержит только запрошенные данные (ADR-0008): приписки
`[TALOS]`/«Работай ТОЛЬКО над этим шагом» перебивают диалоговый контекст
агента — focus shell обязан рендерить клиентский агент, а не MCP-сервер.
Модуль piggybacking удалён из кодовой базы (карточка 9e16f78b).
"""

from __future__ import annotations

import json
from pathlib import Path

from chronos_store.chronos_sqlite import ChronosTaskStore

from chronos_mcp.server import ToolContext, dispatch_tool

_SERVER_SRC = Path(__file__).resolve().parents[1] / "chronos_mcp" / "server.py"
_PIGGYBACK_MODULE = _SERVER_SRC.parent / "piggybacking.py"

_BANNED_MARKERS = (
    "[TALOS]",
    "Работай ТОЛЬКО",
    "SESSION RESUME",
    "Следующий шаг",
)


def test_server_does_not_import_piggybacking() -> None:
    """call_tool не подключает format_focus_footer и не дописывает футеры."""
    src = _SERVER_SRC.read_text(encoding="utf-8")
    assert "piggybacking" not in src, "server.py не должен импортировать piggybacking"
    assert "footer" not in src.lower(), "лишний текст к ответу тула не приклеивается"


def test_piggybacking_module_removed() -> None:
    """Мёртвый модуль футеров удалён, а не оставлен DEPRECATED."""
    assert not _PIGGYBACK_MODULE.exists()


def test_read_tool_responses_are_clean(tmp_path: Path) -> None:
    """Ответ read-тула с активной залоченной задачей остаётся без приписок."""
    store = ChronosTaskStore(tmp_path / "clean.responses.db")
    card = store.create_task("talos", "Clean Response Anchor", column="Ready")
    store.set_task_status(card.id, "In Progress")
    store.acquire_lease(card.id, holder="footer-session")
    try:
        raw = dispatch_tool("list_tasks", {"project": "talos"}, store, ToolContext())
        payload = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
        for marker in _BANNED_MARKERS:
            assert marker not in payload, f"приписка '{marker}' в ответе тула"
    finally:
        store.release_lease(card.id, "footer-session")
