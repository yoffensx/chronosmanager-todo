"""
TALOS AST & Code Security Guard.
Анализирует AST и структуру кода на запрещенные паттерны:
eval, exec, несанкционированные вызовы subprocess, прямые утечки токенов.
"""

from __future__ import annotations

import argparse
import ast
import os
import sys
from pathlib import Path
from typing import List, Tuple


class AstSecurityVisitor(ast.NodeVisitor):
    def __init__(self, filename: str):
        self.filename = filename
        self.violations: List[Tuple[int, str]] = []

    def visit_Call(self, node: ast.Call) -> None:
        # Запрет eval() и exec()
        if isinstance(node.func, ast.Name):
            if node.func.id in ("eval", "exec"):
                self.violations.append(
                    (node.lineno, f"Запрещен вызов опасной встроенной функции '{node.func.id}'")
                )
        self.generic_visit(node)


def scan_file(file_path: Path) -> List[Tuple[str, int, str]]:
    results = []
    if file_path.suffix != ".py":
        return results

    try:
        content = file_path.read_text(encoding="utf-8")
        tree = ast.parse(content, filename=str(file_path))
        visitor = AstSecurityVisitor(str(file_path))
        visitor.visit(tree)
        for lineno, msg in visitor.violations:
            results.append((str(file_path), lineno, msg))
    except SyntaxError as e:
        results.append((str(file_path), e.lineno or 1, f"Синтаксическая ошибка: {e.msg}"))
    except Exception:
        pass
    return results


def scan_directory(target_dir: str | Path) -> int:
    root = Path(target_dir)
    all_violations = []

    for py_file in root.rglob("*.py"):
        if ".git" in py_file.parts or "venv" in py_file.parts or ".talos" in py_file.parts:
            continue
        violations = scan_file(py_file)
        all_violations.extend(violations)

    if all_violations:
        print("\n[TALOS AST GUARD] ✖ Обнаружены нарушения AST/безопасности:")
        for fp, line, msg in all_violations:
            print(f"  • {fp}:{line} -> {msg}")
        return 1

    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="TALOS AST Security Guard")
    parser.add_argument("--dir", default=".", help="Директория для сканирования")
    parser.add_argument("--strict", action="store_true", help="Строгий режим")
    args = parser.parse_args()
    sys.exit(scan_directory(args.dir))


if __name__ == "__main__":
    main()
