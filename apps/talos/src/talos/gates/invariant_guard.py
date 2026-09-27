"""
TALOS Architectural Invariant Guard Gate.
Инспекция git diff на соответствие ключевым инвариантам Aegis:
1. Запрет хардкода секретов (API-ключей, токенов).
2. Запрет сквозных импортов ../../<соседнее_репо>.
3. Запрет прямого запуска непатченного браузера (только через mirage/netfp).
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys

FORBIDDEN_PATTERNS = [
    (re.compile(r"(['\"])(sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,})\1"), "Обнаружен хардкод API-ключа/токена!"),
    (re.compile(r"(\.\./\.\./(athena-brain|argus-bot|sybil-recon|behemoth-pentest|netfp|ops-meta))"), "Запрещен сквозной относительный импорт соседнего репозитория!"),
    (re.compile(r"(chromium\.launch|sync_playwright)"), "Запрещен прямой запуск Playwright в обход mirage/netfp!"),
]


def audit_git_diff() -> int:
    try:
        diff_output = subprocess.check_output(["git", "diff", "--cached"], text=True)
        if not diff_output.strip():
            diff_output = subprocess.check_output(["git", "diff"], text=True)
    except Exception:
        # Если гит не инициализирован, пропускаем
        return 0

    violations = []
    for line in diff_output.splitlines():
        if line.startswith("+") and not line.startswith("+++"):
            for pattern, reason in FORBIDDEN_PATTERNS:
                if pattern.search(line):
                    violations.append(f"Строка: {line.strip()}\n  Причина: {reason}")

    if violations:
        print("[TALOS INVARIANT GUARD] ✖ ОБНАРУЖЕНЫ НАРУШЕНИЯ АРХИТЕКТУРНЫХ ИНВАРИАНТОВ:")
        for v in violations:
            print(f"  • {v}")
        return 1

    print("[TALOS INVARIANT GUARD] ✓ Нарушений архитектурных инвариантов не обнаружено.")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="TALOS Invariant Guard")
    parser.add_argument("--strict", action="store_true", help="Строгий режим")
    parser.parse_args()
    sys.exit(audit_git_diff())


if __name__ == "__main__":
    main()
