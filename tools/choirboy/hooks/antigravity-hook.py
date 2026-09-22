#!/usr/bin/env python3
"""Proxy launcher for Choirboy Antigravity hook adapter."""

import sys
from pathlib import Path

ADAPTER_TARGET = (
    Path(__file__).resolve().parent.parent
    / "adapters"
    / "antigravity"
    / "choirboy_hook.py"
)

if __name__ == "__main__":
    import subprocess

    cmd = [sys.executable, "-X", "utf8", str(ADAPTER_TARGET)] + sys.argv[1:]
    proc = subprocess.run(cmd, check=False)
    sys.exit(proc.returncode)
