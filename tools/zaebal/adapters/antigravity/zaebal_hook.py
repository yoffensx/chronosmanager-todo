#!/usr/bin/env python3
"""Google Antigravity Lifecycle Hook Adapter for Z.A.E.B.A.L.

Hooks contract:
  - PreInvocation:
      stdin: JSON containing conversationId, transcriptPath, workspacePaths, etc.
      stdout: JSON {"injectSteps": [{"ephemeralMessage": "..."}]} or {"injectSteps": []}
  - PreToolUse:
      stdin: JSON containing toolCall, conversationId, transcriptPath, stepIdx, etc.
      stdout: JSON {"decision": "allow"} or {"decision": "deny", "reason": "..."}

Fail-open: any crash, timeout or unhandled exception exits cleanly with empty/allow response.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

# Paths
ADAPTER_DIR = Path(__file__).resolve().parent
CORE_PY = ADAPTER_DIR.parent.parent / "core" / "zaebal.py"
try:
    _default_home = Path.home()
except Exception:
    _default_home = Path(os.environ.get("USERPROFILE") or os.environ.get("HOME") or ".")
STATE_DIR = Path(os.environ.get("ZAEBAL_STATE_DIR") or (_default_home / ".zaebal"))
STATE_FILE = STATE_DIR / "state.json"
AG_STATE_FILE = STATE_DIR / "antigravity_turns.json"

USER_REQUEST_RE = re.compile(r"<USER_REQUEST>(.*?)</USER_REQUEST>", re.DOTALL | re.IGNORECASE)
WINDOW_SECONDS = 30 * 60  # 30 minutes streak window


def fail_open_pre_invocation():
    sys.stdout.write(json.dumps({"injectSteps": []}) + "\n")
    sys.exit(0)


def fail_open_pre_tool_use():
    sys.stdout.write(json.dumps({"decision": "allow"}) + "\n")
    sys.exit(0)


def extract_user_request(raw_content: str) -> str:
    """Extract substantive prompt text from Antigravity raw message content."""
    if not raw_content:
        return ""
    match = USER_REQUEST_RE.search(raw_content)
    if match:
        return match.group(1).strip()
    return raw_content.strip()


def load_ag_turns() -> dict:
    try:
        if AG_STATE_FILE.exists():
            return json.loads(AG_STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def save_ag_turns(turns: dict) -> None:
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = AG_STATE_FILE.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(turns, fh, ensure_ascii=False)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, AG_STATE_FILE)
    except Exception:
        pass


def get_latest_user_input(transcript_path: str):
    """Find the latest USER_INPUT turn and its step_index in transcript.jsonl."""
    tpath = Path(transcript_path)
    if not tpath.exists() or not tpath.is_file():
        return None, None

    latest_step_idx = None
    latest_prompt = None

    try:
        with open(tpath, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    record = json.loads(line)
                    if record.get("type") == "USER_INPUT" or record.get("source") == "USER_EXPLICIT":
                        latest_step_idx = record.get("step_index")
                        content = record.get("content", "")
                        latest_prompt = extract_user_request(content)
                except Exception:
                    continue
    except Exception:
        return None, None

    return latest_step_idx, latest_prompt


def handle_pre_invocation(payload: dict) -> None:
    conversation_id = payload.get("conversationId", "default")
    transcript_path = payload.get("transcriptPath")

    if not transcript_path:
        fail_open_pre_invocation()

    step_idx, user_prompt = get_latest_user_input(transcript_path)
    if step_idx is None or not user_prompt:
        fail_open_pre_invocation()

    # Deduplication: check if this turn step_idx was already processed
    ag_turns = load_ag_turns()
    last_processed = ag_turns.get(conversation_id)
    if last_processed == step_idx:
        # Already evaluated for this turn; do not repeat on intermediate tool invocations
        fail_open_pre_invocation()

    # Execute core zaebal.py against the prompt
    core_payload = {
        "session_id": conversation_id,
        "prompt": user_prompt,
        "transcript_path": transcript_path,
    }

    try:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(CORE_PY), "--host", "antigravity"],
            input=json.dumps(core_payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        # Mark turn as processed regardless of trigger outcome
        ag_turns[conversation_id] = step_idx
        save_ag_turns(ag_turns)

        output = proc.stdout.strip()
        if output and ("<zaebal" in output or "<zaebal-control>" in output):
            response = {
                "injectSteps": [
                    {
                        "ephemeralMessage": output
                    }
                ]
            }
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            return
    except Exception:
        fail_open_pre_invocation()

    fail_open_pre_invocation()


def get_session_weight(session_id: str) -> float:
    """Calculate current sliding-window streak weight for session."""
    if not STATE_FILE.exists():
        return 0.0
    try:
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        entry = state.get(session_id, {})
        stamps = entry.get("stamps", [])
        now = time.time()
        weight = 0.0
        for s in stamps:
            if isinstance(s, (int, float)) and now - s < WINDOW_SECONDS:
                weight += 1.0
            elif isinstance(s, (list, tuple)) and len(s) >= 2:
                ts, w = s[0], s[1]
                if isinstance(ts, (int, float)) and isinstance(w, (int, float)) and now - ts < WINDOW_SECONDS:
                    weight += w
        return weight
    except Exception:
        return 0.0


def handle_pre_tool_use(payload: dict) -> None:
    conversation_id = payload.get("conversationId", "default")
    tool_call = payload.get("toolCall", {})
    tool_name = tool_call.get("name", "")

    # Level 3 mutation check
    weight = get_session_weight(conversation_id)
    if weight >= 4.0:
        # L3 active! Enforce Hard Mutation Lock
        mutating_tools = {"write_to_file", "replace_file_content", "run_command"}
        if tool_name in mutating_tools:
            response = {
                "decision": "deny",
                "reason": (
                    f"⛔ Z.A.E.B.A.L. LEVEL 3 MUTATION LOCK (вес стрика: {weight:.1f}): "
                    f"Инструмент '{tool_name}' заблокирован протоколом самоаудита. "
                    "Все мутации кода остановлены. Выполните аудит и дождитесь подтверждения "
                    "продолжения работы от пользователя («продолжай» / «по плану»)."
                ),
            }
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            return

    fail_open_pre_tool_use()


def main():
    # Force UTF-8 on all streams
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Antigravity hook adapter for Z.A.E.B.A.L.")
    parser.add_argument("--event", required=True, choices=["PreInvocation", "PreToolUse"],
                        help="Lifecycle event type")
    args = parser.parse_args()

    try:
        raw_input = sys.stdin.read()
        payload = json.loads(raw_input) if raw_input.strip() else {}
    except Exception:
        if args.event == "PreInvocation":
            fail_open_pre_invocation()
        else:
            fail_open_pre_tool_use()

    if args.event == "PreInvocation":
        handle_pre_invocation(payload)
    elif args.event == "PreToolUse":
        handle_pre_tool_use(payload)


if __name__ == "__main__":
    main()
