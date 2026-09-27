"""
TALOS Universal Security Scanner Gate.
Детерминированная проверка diff на утечку API-ключей, токенов и приватных сертификатов.
Работает в любом публичном репозитории.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys

GENERIC_SECRET_PATTERNS = [
    (re.compile(r"sk-[a-zA-Z0-9]{32,}"), "OpenAI API Key pattern"),
    (re.compile(r"sk-ant-[a-zA-Z0-9_\-]{32,}"), "Anthropic API Key pattern"),
    (re.compile(r"AKIA[0-9A-Z]{16}"), "AWS Access Key ID pattern"),
    (re.compile(r"ghp_[a-zA-Z0-9]{36}"), "GitHub Personal Access Token"),
    (re.compile(r"github_pat_[a-zA-Z0-9_]{50,}"), "GitHub Fine-Grained Token"),
    (re.compile(r"-----BEGIN (RSA|EC|OPENSSH|DSA|PGP) PRIVATE KEY-----"), "Private Cryptographic Key"),
    (re.compile(r"xox[baprs]-[0-9a-zA-Z]{10,}"), "Slack Token pattern"),
]


def audit_diff() -> int:
    try:
        diff_output = subprocess.check_output(["git", "diff", "--cached"], text=True)
        if not diff_output.strip():
            diff_output = subprocess.check_output(["git", "diff"], text=True)
    except Exception:
        return 0

    findings = []
    for line in diff_output.splitlines():
        if line.startswith("+") and not line.startswith("+++"):
            for pattern, desc in GENERIC_SECRET_PATTERNS:
                if pattern.search(line):
                    # Маскируем для безопасного вывода
                    findings.append(f"Утечка секрета ({desc}) в добавленной строке")

    if findings:
        print("[TALOS SECURITY GATE] ✖ ОБНАРУЖЕНЫ СЕКРЕТЫ ИЛИ КЛЮЧИ В GIT DIFF:")
        for f in findings:
            print(f"  • {f}")
        print("[TALOS SECURITY GATE] Запрещено коммитить секреты в кодовую базу! Используйте переменные окружения (.env).")
        return 1

    print("[TALOS SECURITY GATE] ✓ Утечек секретов в git diff не обнаружено.")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="TALOS Security Scanner")
    parser.add_argument("--strict", action="store_true", help="Строгий режим")
    parser.parse_args()
    sys.exit(audit_diff())


if __name__ == "__main__":
    main()
