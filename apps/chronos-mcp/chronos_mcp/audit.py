"""Audit receipts (T4, ADR-0008 aegis-harness): bounded JSONL-лог MCP-вызовов.

Логируются accepted/rejected calls, rejection class, fingerprint аргументов
(sha256, БЕЗ raw-значений и секретов), session fingerprint, registry version
и registry hash. Fail-open по записи (аудит не ломает инструмент), файл
вращается при превышении лимита. Путь: env CHRONOS_MCP_AUDIT_LOG, по
умолчанию ~/.chronos/audit.jsonl (runtime-данные, не в git).
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path

_AUDIT_MAX_BYTES = 4_000_000


def audit_log_path() -> Path:
    raw = os.environ.get("CHRONOS_MCP_AUDIT_LOG")
    if raw:
        return Path(raw)
    return Path.home() / ".chronos" / "audit.jsonl"


def args_fingerprint(arguments: dict[str, object] | None) -> str:
    """Fingerprint аргументов: только sha256, никогда не raw-значения."""
    return hashlib.sha256(
        json.dumps(arguments or {}, sort_keys=True, ensure_ascii=False, default=str).encode(
            "utf-8"
        )
    ).hexdigest()


def session_fingerprint(session: object) -> str | None:
    if not session:
        return None
    return hashlib.sha256(str(session).encode("utf-8")).hexdigest()[:12]


def _rotate_if_needed(path: Path) -> None:
    from chronos_mcp import audit as _mod

    max_bytes = getattr(_mod, "_AUDIT_MAX_BYTES", _AUDIT_MAX_BYTES)
    if path.exists() and path.stat().st_size > max_bytes:
        target = Path(str(path) + ".1")
        for _ in range(5):
            try:
                if target.exists():
                    target.unlink(missing_ok=True)
                path.replace(target)
                break
            except Exception:
                time.sleep(0.02)


def audit_tool_call(
    name: str,
    *,
    accepted: bool,
    rejection_class: str | None = None,
    session: object = None,
    arguments: dict[str, object] | None = None,
) -> None:
    """Один receipt на вызов; любые ошибки записи — fail-open."""
    try:
        from chronos_mcp.schemas import TOOL_REGISTRY_VERSION, tool_registry_hash

        path = audit_log_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        _rotate_if_needed(path)
        receipt = {
            "ts": time.time(),
            "tool": name,
            "accepted": accepted,
            "rejection_class": rejection_class,
            "args_sha256": args_fingerprint(arguments),
            "session_sha256": session_fingerprint(session),
            "registry_version": TOOL_REGISTRY_VERSION,
            "registry_sha256": tool_registry_hash(),
        }
        with path.open("a", encoding="utf-8") as out:
            out.write(json.dumps(receipt, sort_keys=True, ensure_ascii=False) + "\n")
    except Exception:  # noqa: BLE001 — аудит никогда не ломает инструмент
        return
