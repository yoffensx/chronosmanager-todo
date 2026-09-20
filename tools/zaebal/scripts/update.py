#!/usr/bin/env python3
"""Z.A.E.B.A.L. One-Command Updater.

Updates the core Z.A.E.B.A.L. engine, multilingual wordlists and protocols from upstream
(https://github.com/howdeploy/Z.A.E.B.A.L), while preserving custom adapters and configurations.

Usage:
  python tools/zaebal/scripts/update.py
  pnpm run update:zaebal
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ZAEBAL_DIR = SCRIPT_DIR.parent
UPSTREAM_URL = "https://github.com/howdeploy/Z.A.E.B.A.L.git"
TEST_SCRIPT = ZAEBAL_DIR / "tests" / "test_antigravity_adapter.py"


def run_cmd(cmd, cwd=None):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8")


def update_via_git():
    print(f"[*] Checking git status in {ZAEBAL_DIR}...")
    git_dir = ZAEBAL_DIR / ".git"
    if git_dir.exists():
        print("[*] Updating via local git repository...")
        # Check current remote
        res = run_cmd(["git", "remote", "-v"], cwd=ZAEBAL_DIR)
        if "upstream" not in res.stdout and "howdeploy/Z.A.E.B.A.L" not in res.stdout:
            run_cmd(["git", "remote", "add", "upstream", UPSTREAM_URL], cwd=ZAEBAL_DIR)

        pull = run_cmd(["git", "pull", "--rebase", "origin", "main"], cwd=ZAEBAL_DIR)
        if pull.returncode == 0:
            print("[+] Git pull succeeded:")
            print(pull.stdout.strip())
            return True
        else:
            print("[!] Git pull encountered issues, falling back to clean upstream sync:")
            print(pull.stderr.strip())

    return False


def update_via_upstream_clone():
    print(f"[*] Syncing directly from upstream ({UPSTREAM_URL})...")
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_repo = Path(tmp_dir) / "upstream_repo"
        print("[*] Cloning latest upstream main branch...")
        clone = run_cmd(["git", "clone", "--depth=1", UPSTREAM_URL, str(tmp_repo)])
        if clone.returncode != 0:
            print(f"[-] Failed to clone upstream: {clone.stderr.strip()}")
            return False

        # Target directories to sync from upstream
        sync_items = [
            ("core/zaebal.py", "core/zaebal.py"),
            ("core/config.json", "core/config.json"),
            ("core/platform_runtime.py", "core/platform_runtime.py"),
            ("core/protocol", "core/protocol"),
            ("core/wordlists", "core/wordlists"),
            ("README.md", "README.md"),
            ("README.ru.md", "README.ru.md"),
        ]

        for src_rel, dst_rel in sync_items:
            src = tmp_repo / src_rel
            dst = ZAEBAL_DIR / dst_rel
            if src.is_dir():
                shutil.copytree(src, dst, dirs_exist_ok=True)
            elif src.is_file():
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
            print(f"  -> Updated {dst_rel}")

        print("[+] Upstream files synchronized successfully.")
        return True


def run_verification():
    print("[*] Running verification tests...")
    if TEST_SCRIPT.exists():
        test_run = run_cmd([sys.executable, "-X", "utf8", str(TEST_SCRIPT)])
        if test_run.returncode == 0:
            print("[+] Verification tests PASSED!")
            for line in test_run.stdout.splitlines():
                if "PASS" in line or "ALL" in line:
                    print(f"    {line}")
            return True
        else:
            print("[-] Verification tests FAILED:")
            print(test_run.stdout)
            print(test_run.stderr)
            return False
    else:
        print("[!] Warning: test script not found at", TEST_SCRIPT)
        return True


def main():
    print("=" * 60)
    print("  Z.A.E.B.A.L. One-Command Auto-Updater")
    print("=" * 60)

    success = False
    if (ZAEBAL_DIR / ".git").exists():
        try:
            success = update_via_git()
        except Exception as e:
            print(f"[!] Git update error: {e}")

    if not success:
        success = update_via_upstream_clone()

    if not success:
        print("[-] Update failed. Please check network connectivity.")
        sys.exit(1)

    if not run_verification():
        print("[-] Update completed but verification failed.")
        sys.exit(1)

    print("=" * 60)
    print("  Z.A.E.B.A.L. is up-to-date and ready to protect sessions! ")
    print("=" * 60)


if __name__ == "__main__":
    main()
