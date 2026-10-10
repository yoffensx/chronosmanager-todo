#!/usr/bin/env python3
"""generate-tools-snapshot.py — генерация tools.snapshot.json из SSOT TOOLS.

SSOT: apps/chronos-mcp/chronos_mcp/schemas.py::TOOLS (Волна 0).
Число инструментов руками в доках не писать — читать снапшот.
Usage: python ops/tools/generate-tools-snapshot.py [--check]
  --check: только сверить снапшот с TOOLS, exit 1 при расхождении.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MCP_SRC = ROOT / "apps" / "chronos-mcp"
SNAP = MCP_SRC / "tools.snapshot.json"


def _load_tools() -> list[dict]:
    sys.path.insert(0, str(MCP_SRC))
    from chronos_mcp.schemas import TOOLS

    return list(TOOLS)


def build_snapshot(tools: list[dict]) -> dict:
    blob = json.dumps(tools, ensure_ascii=False, sort_keys=True, indent=2)
    return {
        "count": len(tools),
        "tools": [str(t["name"]) for t in tools],
        "sha256": hashlib.sha256(blob.encode("utf-8")).hexdigest(),
    }


def main(argv: list[str]) -> int:
    tools = _load_tools()
    snap = build_snapshot(tools)
    if "--check" in argv:
        if not SNAP.is_file():
            print(f"snapshot отсутствует: {SNAP}", file=sys.stderr)
            return 1
        current = json.loads(SNAP.read_text(encoding="utf-8"))
        if current != snap:
            print(
                "tools.snapshot.json расходится с TOOLS "
                f"(snapshot={current.get('count')}, TOOLS={snap['count']}). "
                "Запустите без --check для регенерации.",
                file=sys.stderr,
            )
            return 1
        print(f"OK: {snap['count']} tools, sha256={snap['sha256']}")
        return 0
    SNAP.write_text(
        json.dumps(snap, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Wrote {SNAP}: {snap['count']} tools, sha256={snap['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
