#!/usr/bin/env python3
"""Automated verification tests for Antigravity Z.A.E.B.A.L. adapter."""

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ADAPTER = Path(__file__).resolve().parent.parent / "adapters" / "antigravity" / "zaebal_hook.py"


def test_pre_invocation_complaint():
    """Verify that a complaint in transcript.jsonl triggers ephemeralMessage injection."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        state_dir = tmp_path / "state"
        transcript = tmp_path / "transcript.jsonl"

        with open(transcript, "w", encoding="utf-8") as f:
            f.write(json.dumps({
                "step_index": 0,
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "content": "<USER_REQUEST>\nты меня заебал, опять всё сломал\n</USER_REQUEST>"
            }) + "\n")

        payload = {
            "conversationId": "test-conv-1",
            "transcriptPath": str(transcript),
            "workspacePaths": [str(tmp_path)],
        }

        env = {**os.environ, "ZAEBAL_STATE_DIR": str(state_dir)}
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreInvocation"],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )

        if proc.returncode != 0:
            print("STDOUT:", proc.stdout)
            print("STDERR:", proc.stderr)
        assert proc.returncode == 0, f"Adapter returned non-zero code: {proc.returncode}"
        res = json.loads(proc.stdout)
        assert "injectSteps" in res, "Missing injectSteps"
        assert len(res["injectSteps"]) > 0, "Expected non-empty injectSteps for complaint"
        ephemeral = res["injectSteps"][0]["ephemeralMessage"]
        assert "<zaebal level=" in ephemeral, f"Expected zaebal protocol in ephemeral message, got: {ephemeral}"
        print("PASS: test_pre_invocation_complaint")


def test_pre_invocation_deduplication():
    """Verify that the same turn is not processed twice on subsequent invocations."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        state_dir = tmp_path / "state"
        transcript = tmp_path / "transcript.jsonl"

        with open(transcript, "w", encoding="utf-8") as f:
            f.write(json.dumps({
                "step_index": 5,
                "type": "USER_INPUT",
                "content": "<USER_REQUEST>ты меня заебал</USER_REQUEST>"
            }) + "\n")

        payload = {
            "conversationId": "test-dedup",
            "transcriptPath": str(transcript),
        }

        env = {**os.environ, "ZAEBAL_STATE_DIR": str(state_dir)}

        # First run -> triggers
        proc1 = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreInvocation"],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        res1 = json.loads(proc1.stdout)
        assert len(res1["injectSteps"]) > 0

        # Second run with same step_index -> deduplicated (empty)
        proc2 = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreInvocation"],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        res2 = json.loads(proc2.stdout)
        assert len(res2["injectSteps"]) == 0, "Expected deduplication to return empty injectSteps"
        print("PASS: test_pre_invocation_deduplication")


def test_pre_invocation_praise():
    """Verify that praise results in empty injectSteps and does not increment streak."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        state_dir = tmp_path / "state"
        transcript = tmp_path / "transcript.jsonl"

        with open(transcript, "w", encoding="utf-8") as f:
            f.write(json.dumps({
                "step_index": 0,
                "type": "USER_INPUT",
                "content": "<USER_REQUEST>заебись, всё отлично работает, спасибо!</USER_REQUEST>"
            }) + "\n")

        payload = {
            "conversationId": "test-praise",
            "transcriptPath": str(transcript),
        }

        env = {**os.environ, "ZAEBAL_STATE_DIR": str(state_dir)}
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreInvocation"],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        assert proc.returncode == 0
        res = json.loads(proc.stdout)
        assert res["injectSteps"] == []
        print("PASS: test_pre_invocation_praise")


def test_pre_tool_use_l3_lock():
    """Verify that Level 3 streak triggers mutation lock on write_to_file and run_command."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        state_dir = tmp_path / "state"
        state_dir.mkdir(parents=True, exist_ok=True)
        now = time.time()

        # Simulate L3 state (weight >= 4.0)
        state_data = {
            "test-l3": {
                "stamps": [
                    [now - 100, 1.0],
                    [now - 80, 1.0],
                    [now - 60, 1.0],
                    [now - 40, 1.0],
                ]
            }
        }
        (state_dir / "state.json").write_text(json.dumps(state_data), encoding="utf-8")

        env = {**os.environ, "ZAEBAL_STATE_DIR": str(state_dir)}

        # Mutating tool -> deny
        payload_mutate = {
            "conversationId": "test-l3",
            "toolCall": {"name": "write_to_file", "args": {"TargetFile": "foo.py"}},
        }
        proc1 = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreToolUse"],
            input=json.dumps(payload_mutate, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        res1 = json.loads(proc1.stdout)
        assert res1["decision"] == "deny", f"Expected deny for write_to_file at L3, got {res1}"
        assert "MUTATION LOCK" in res1["reason"]

        # Non-mutating tool -> allow
        payload_read = {
            "conversationId": "test-l3",
            "toolCall": {"name": "view_file", "args": {"AbsolutePath": "foo.py"}},
        }
        proc2 = subprocess.run(
            [sys.executable, "-X", "utf8", str(ADAPTER), "--event", "PreToolUse"],
            input=json.dumps(payload_read, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
        )
        res2 = json.loads(proc2.stdout)
        assert res2["decision"] == "allow", f"Expected allow for view_file at L3, got {res2}"
        print("PASS: test_pre_tool_use_l3_lock")


if __name__ == "__main__":
    test_pre_invocation_complaint()
    test_pre_invocation_deduplication()
    test_pre_invocation_praise()
    test_pre_tool_use_l3_lock()
    print("ALL TESTS PASSED SUCCESSFULLY!")
