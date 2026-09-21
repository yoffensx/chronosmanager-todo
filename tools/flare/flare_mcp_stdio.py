#!/usr/bin/env python3
"""flare_mcp_stdio.py — Stdio MCP Bridge to Flare Headless MCP Server.

Provides a standard stdio JSON-RPC MCP interface for AI environments (Antigravity, Cursor,
Claude Code, Zed) by forwarding requests to the running Flare Headless daemon over HTTP.

If the daemon is not currently running, it attempts to auto-launch it via flare_daemon.py.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

FLARE_DEFAULT_URL = "http://127.0.0.1:7345/mcp/aegis-platform"


def ensure_daemon() -> None:
    """Attempt to start flare daemon if not running."""
    daemon_script = Path(__file__).parent / "flare_daemon.py"
    if daemon_script.is_file():
        try:
            subprocess.run(
                [sys.executable, "-X", "utf8", str(daemon_script), "start"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
        except OSError:
            pass


def post_rpc(
    url: str, payload: dict[str, Any], timeout: int = 30
) -> dict[str, Any] | None:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            if not body:
                return None
            return json.loads(body)
    except urllib.error.HTTPError as e:
        err_text = e.read().decode("utf-8", errors="replace")
        try:
            return json.loads(err_text)
        except json.JSONDecodeError:
            req_id = payload.get("id")
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {
                    "code": -32603,
                    "message": f"HTTP {e.code}: {e.reason}",
                    "data": err_text,
                },
            }
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        req_id = payload.get("id")
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32000, "message": f"Flare connection error: {e}"},
        }


def main() -> int:
    # Ensure stdout/stdin use UTF-8
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    flare_url = os.environ.get("FLARE_MCP_URL", FLARE_DEFAULT_URL)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            print(f"[!] Invalid JSON-RPC input: {line[:100]}", file=sys.stderr)
            continue

        is_notification = "id" not in msg

        # Try RPC call to Flare
        res = post_rpc(flare_url, msg)

        # If connection failed, try starting daemon once and retry
        if res and "error" in res and res["error"].get("code") == -32000:
            ensure_daemon()
            res = post_rpc(flare_url, msg)

        if not is_notification and res is not None:
            sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n")
            sys.stdout.flush()

    return 0


if __name__ == "__main__":
    sys.exit(main())
