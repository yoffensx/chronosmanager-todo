#!/usr/bin/env python3
"""choirboy-prompt One-Command Updater for Hephaestus Tools.

Synchronizes the core choirboy-prompt files, lore, research documents,
hooks, and artifact generators from upstream
(https://github.com/howdeploy/choirboy-prompt.git),
while keeping the integration clean within hephaestus-tools/tools/choirboy.

Usage:
  python tools/choirboy/scripts/update.py
  python tools/choirboy/scripts/update.py --check
  pnpm run update:choirboy
"""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
CHOIRBOY_DIR = SCRIPT_DIR.parent
UPSTREAM_URL = "https://github.com/howdeploy/choirboy-prompt.git"


def run_cmd(cmd: list[str], cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    """Execute a subprocess command returning completed process with text capture."""
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def check_upstream_connectivity() -> bool:
    """Verify that remote upstream git repository is reachable."""
    print(f"[*] Checking remote reachability: {UPSTREAM_URL}...")
    res = run_cmd(["git", "ls-remote", "--heads", UPSTREAM_URL, "main"])
    if res.returncode == 0:
        print("[+] Upstream repository is reachable and main branch exists.")
        return True
    print(f"[-] Failed to reach upstream repository: {res.stderr.strip()}")
    return False


def sync_from_upstream_clone() -> bool:
    """Clone upstream into a temporary directory and copy relevant files."""
    print(f"[*] Syncing choirboy-prompt from upstream ({UPSTREAM_URL})...")
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_repo = Path(tmp_dir) / "choirboy_upstream"
        print("[*] Cloning latest upstream main branch (depth=1)...")
        clone = run_cmd(["git", "clone", "--depth=1", UPSTREAM_URL, str(tmp_repo)])
        if clone.returncode != 0:
            print(f"[-] Git clone failed: {clone.stderr.strip()}")
            return False

        sync_entries = [
            "prompt.md",
            "security-posture.md",
            "security-audit-runbook.md",
            "lore.md",
            "user.md",
            "install.sh",
            "CHANGELOG.md",
            "LICENSE",
            "README.md",
            "README.ru.md",
            "README.zh-CN.md",
            ".claude-plugin",
            "context",
            "docs",
            "hooks",
            "research",
            "skills",
            "scripts/artifact-generator.py",
            "scripts/build-context.py",
            "scripts/package-plugin.py",
            "scripts/test-opencode-transition.ts",
            "scripts/test.sh",
        ]

        updated_count = 0
        for entry in sync_entries:
            src = tmp_repo / entry
            dst = CHOIRBOY_DIR / entry
            if src.is_dir():
                shutil.copytree(src, dst, dirs_exist_ok=True)
                updated_count += 1
            elif src.is_file():
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                updated_count += 1
            else:
                print(f"  [!] Skipped missing entry: {entry}")

        print(f"[+] Synchronized {updated_count} files/directories from upstream.")
        return True


def run_integrity_check() -> bool:
    """Validate that choirboy core files and scripts are healthy."""
    print("[*] Running choirboy integrity validation...")
    required_files = [
        CHOIRBOY_DIR / "prompt.md",
        CHOIRBOY_DIR / "security-posture.md",
        CHOIRBOY_DIR / "lore.md",
        CHOIRBOY_DIR / "user.md",
        CHOIRBOY_DIR / "context" / "research-index.md",
        CHOIRBOY_DIR / "hooks" / "session-start.sh",
        CHOIRBOY_DIR / "scripts" / "artifact-generator.py",
    ]

    for req in required_files:
        if not req.exists():
            print(f"[-] Missing required file: {req}")
            return False
        if req.stat().st_size == 0:
            print(f"[-] File is empty: {req}")
            return False

    artifact_gen = CHOIRBOY_DIR / "scripts" / "artifact-generator.py"
    gen_check = run_cmd([sys.executable, str(artifact_gen), "--help"])
    if gen_check.returncode != 0 and "--help" not in gen_check.stdout:
        print(f"[-] artifact-generator.py invocation failed: {gen_check.stderr.strip()}")
        return False

    print("[+] Choirboy integrity check PASSED.")
    return True


def main() -> int:
    """CLI entrypoint for updater."""
    parser = argparse.ArgumentParser(description="choirboy-prompt updater for hephaestus-tools")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Check upstream connectivity and local integrity without copying",
    )
    args = parser.parse_args()

    print("=" * 60)
    print("  Choirboy-Prompt Auto-Updater (hephaestus-tools)")
    print("=" * 60)

    if args.check:
        conn = check_upstream_connectivity()
        integ = run_integrity_check()
        return 0 if (conn and integ) else 1

    if not sync_from_upstream_clone():
        print("[-] Sync from upstream failed.")
        return 1

    if not run_integrity_check():
        print("[-] Integrity check failed after sync.")
        return 1

    print("[+] choirboy-prompt successfully updated!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
