"""T1+T4 (Zero-Trust, ADR-0008 aegis-harness): tool registry metadata и audit receipts.

T1: byte-stable registry (schema hashes, model_visible=False, risk), fail-closed
на неизвестной версии. T4: audit receipts пишутся без raw-секретов, rejection
логируется, файл вращается при переполнении.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from chronos_mcp.audit import (
    args_fingerprint,
    audit_tool_call,
    session_fingerprint,
)
from chronos_mcp.schemas import (
    TOOL_REGISTRY_VERSION,
    TOOLS,
    assert_registry_version,
    tool_registry,
    tool_registry_hash,
    tool_registry_metadata,
)


def test_registry_byte_stable_and_hash_stable() -> None:
    first = tool_registry()
    second = tool_registry()
    assert first == second
    assert tool_registry_hash() == tool_registry_hash()
    assert len(first) == len(TOOLS)
    assert [m["tool_id"] for m in first] == sorted(m["tool_id"] for m in first)


def test_every_tool_metadata_fields() -> None:
    for meta in tool_registry():
        assert meta["plane"] == "coordinator"
        assert meta["model_visible"] is False
        assert meta["registry_version"] == TOOL_REGISTRY_VERSION
        assert len(str(meta["schema_hash"])) == 64
        assert meta["risk"] in ("low", "medium", "high")


def test_schema_hash_invariant_under_key_permutation() -> None:
    tool = next(t for t in TOOLS if t["name"] == "get_task")
    shuffled = {
        "name": tool["name"],
        "inputSchema": dict(reversed(list(tool["inputSchema"].items()))),
        "description": tool["description"],
    }
    assert tool_registry_metadata(shuffled)["schema_hash"] == (
        tool_registry_metadata(tool)["schema_hash"]
    )


def test_finalize_and_gates_are_high_risk() -> None:
    by_id = {m["tool_id"]: m for m in tool_registry()}
    assert by_id["finalize_task"]["risk"] == "high"
    assert by_id["run_all_gates"]["risk"] == "high"
    assert by_id["get_context"]["risk"] == "low"


def test_unknown_registry_version_fails_closed() -> None:
    with pytest.raises(ValueError, match="unsupported tool registry version"):
        assert_registry_version("chronos-tool-registry-v0")
    assert_registry_version(TOOL_REGISTRY_VERSION)


def test_audit_receipt_written_without_secrets(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    log = tmp_path / "audit.jsonl"
    monkeypatch.setenv("CHRONOS_MCP_AUDIT_LOG", str(log))

    audit_tool_call(
        "finalize_task",
        accepted=True,
        session="sess-secret-123",
        arguments={
            "id": "t-1",
            "api_key": "sk-super-secret",
            "summary": "secret-summary-text",
        },
    )
    receipts = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
    assert len(receipts) == 1
    receipt = receipts[0]
    assert receipt["tool"] == "finalize_task"
    assert receipt["accepted"] is True
    assert receipt["registry_version"] == TOOL_REGISTRY_VERSION
    serialized = json.dumps(receipt)
    assert "sk-super-secret" not in serialized
    assert "secret-summary-text" not in serialized
    assert "sess-secret-123" not in serialized
    assert receipt["args_sha256"] == args_fingerprint(
        {
            "id": "t-1",
            "api_key": "sk-super-secret",
            "summary": "secret-summary-text",
        }
    )
    assert receipt["session_sha256"] == session_fingerprint("sess-secret-123")


def test_audit_rejection_logged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    log = tmp_path / "audit.jsonl"
    monkeypatch.setenv("CHRONOS_MCP_AUDIT_LOG", str(log))
    audit_tool_call(
        "unknown_tool", accepted=False, rejection_class="unknown_tool"
    )
    receipt = json.loads(log.read_text(encoding="utf-8").splitlines()[0])
    assert receipt["accepted"] is False
    assert receipt["rejection_class"] == "unknown_tool"


def test_audit_log_rotates_when_full(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import chronos_mcp.audit as audit_module

    log = tmp_path / "audit.jsonl"
    monkeypatch.setenv("CHRONOS_MCP_AUDIT_LOG", str(log))
    monkeypatch.setattr(audit_module, "_AUDIT_MAX_BYTES", 400)
    for index in range(5):
        audit_tool_call(f"tool_{index}", accepted=True)
    assert log.exists() and log.stat().st_size <= 400 * 2
    assert Path(str(log) + ".1").exists(), "старый лог уехал в .1"
