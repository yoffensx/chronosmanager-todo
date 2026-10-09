"""Волна 0: паритет tools.snapshot.json с SSOT TOOLS (schemas.py).

Контракт chronos__* проверяется механически: число инструментов руками
в доках не писать, источник — apps/chronos-mcp/tools.snapshot.json.
Регенерация: python ops/tools/generate-tools-snapshot.py
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from chronos_mcp.schemas import TOOLS

SNAP = Path(__file__).resolve().parents[3] / "apps" / "chronos-mcp" / "tools.snapshot.json"


def test_snapshot_exists_and_matches_tools() -> None:
    assert SNAP.is_file(), f"snapshot отсутствует: {SNAP}"
    snap = json.loads(SNAP.read_text(encoding="utf-8"))
    assert snap["count"] == len(TOOLS), f"snapshot={snap['count']}, TOOLS={len(TOOLS)}"
    assert snap["tools"] == [str(t["name"]) for t in TOOLS]
    blob = json.dumps(TOOLS, ensure_ascii=False, sort_keys=True, indent=2)
    assert snap["sha256"] == hashlib.sha256(blob.encode("utf-8")).hexdigest()


def test_no_duplicate_tool_names() -> None:
    names = [str(t["name"]) for t in TOOLS]
    assert len(names) == len(set(names))
