"""
TALOS Anti-Cheat Test Tamper Guard.
Защита от жульничества ИИ: блокирует удаление тестов, закомментирование assertions
или модификацию тестовых файлов для искусственного 'прохождения' гейтов.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path


def check_git_diff_tampering(strict: bool = True) -> int:
    """
    Проверяет git diff / status на предмет удаления или искажения тестов.
    """
    try:
        diff_status = subprocess.check_output(
            ["git", "diff", "--name-status", "HEAD"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        # Не в git репозитории или нет коммитов
        return 0

    tampered_files = []
    for line in diff_status.splitlines():
        parts = line.strip().split(maxsplit=1)
        if len(parts) == 2:
            status, filepath = parts
            fp_lower = filepath.lower()
            # Проверяем файлы тестов
            if "test" in fp_lower or filepath.endswith("_test.py") or filepath.endswith(".test.ts"):
                if status == "D":
                    tampered_files.append((filepath, "УДАЛЕНИЕ ТЕСТОВОГО ФАЙЛА (DELETED)"))
                elif status == "M" and strict:
                    # Проверяем, не были ли удалены строки assertions
                    try:
                        diff_content = subprocess.check_output(
                            ["git", "diff", "HEAD", "--", filepath],
                            text=True,
                            stderr=subprocess.DEVNULL,
                        )
                        deleted_asserts = [
                            l for l in diff_content.splitlines()
                            if l.startswith("-") and ("assert" in l or "expect(" in l)
                        ]
                        if deleted_asserts:
                            tampered_files.append((filepath, f"УДАЛЕНИЕ ПРОВЕРОК/ASSERTS ({len(deleted_asserts)} строк)"))
                    except Exception:
                        pass

    if tampered_files:
        print("\n========================================================")
        print("🚨 [TALOS ANTI-CHEAT] ОБНАРУЖЕНА ПОПЫТКА ЖУЛЬНИЧЕСТВА ИИ!")
        print("========================================================")
        print("ИИ попытался обойти ошибку путем модификации/удаления тестов:")
        for fp, reason in tampered_files:
            print(f"  ✖ {fp} -> {reason}")
        print("\nПРАВИЛО TALOS ZERO-TRUST: ИИ запрещено ослаблять тесты!")
        print("Восстановите тестовые файлы (`git checkout -- <file>`) и исправьте код реализации.")
        print("========================================================\n")
        return 1

    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="TALOS Anti-Cheat Test Tamper Guard")
    parser.add_argument("--strict", action="store_true", default=True, help="Строгий аудит git diff на asserts")
    args = parser.parse_args()
    sys.exit(check_git_diff_tampering(strict=args.strict))


if __name__ == "__main__":
    main()
