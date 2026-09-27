#!/usr/bin/env python3
"""eval_runner.py — Исполнитель проверок и валидатор архитектурных инвариантов (Repo-Level Evals).

Поддерживает проверку assertions:
  - assert_file_not_contains: отсутствие запрещенных паттернов в коде/диффе.
  - assert_uses_service: подтверждение использования обязательного сервиса и эндпоинта.
  - assert_task_count_created: проверка инварианта неделимости плана (ровно 1 задача).
  - assert_subtasks_count_gte: проверка достаточной декомпозиции на подзадачи (>= N).
  - assert_radon_complexity_lt: расчет цикломатической сложности функций через AST (< threshold).
  - assert_no_direct_imports: статический анализ AST на отсутствие запрещенных хостовых импортов.
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from typing import Any

import yaml


@dataclass
class AssertionResult:
    """Результат выполнения одного assertion."""

    assertion_type: str
    passed: bool
    details: str = ""


@dataclass
class CaseResult:
    """Результат выполнения одного тест-кейса."""

    case_id: str
    name: str
    passed: bool
    assertion_results: list[AssertionResult] = field(default_factory=list)
    failure_reason: str | None = None


def calculate_cyclomatic_complexity(code_str: str) -> int:
    """Вычисляет максимальную цикломатическую сложность функций/методов в коде через AST.

    Контракт:
        args:
            code_str: исходный код на Python.
        returns:
            Максимальная сложность среди функций (McCabe complexity) или 1 при отсутствии функций.
    """
    try:
        tree = ast.parse(code_str)
    except SyntaxError:
        # Если передан фрагмент диффа, оцениваем по ключевым управляющим конструкциям
        complexity = 1
        for line in code_str.splitlines():
            stripped = line.strip()
            if any(
                stripped.startswith(k)
                for k in ("if ", "elif ", "for ", "while ", "except ")
            ):
                complexity += 1
            if " and " in stripped or " or " in stripped:
                complexity += 1
        return complexity

    class ComplexityVisitor(ast.NodeVisitor):
        def __init__(self) -> None:
            self.max_complexity = 1
            self.current_function_complexity = 1
            self.in_function = False

        def visit_FunctionDef(self, node: ast.FunctionDef) -> None:
            old_in_func = self.in_function
            old_complexity = self.current_function_complexity
            self.in_function = True
            self.current_function_complexity = 1

            self.generic_visit(node)

            self.max_complexity = max(
                self.max_complexity, self.current_function_complexity
            )

            self.in_function = old_in_func
            self.current_function_complexity = old_complexity

        def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:
            self.visit_FunctionDef(node)  # type: ignore

        def _count(self, node: ast.AST) -> None:
            if self.in_function:
                self.current_function_complexity += 1
            else:
                self.max_complexity += 1
            self.generic_visit(node)

        def visit_If(self, node: ast.If) -> None:
            self._count(node)

        def visit_For(self, node: ast.For) -> None:
            self._count(node)

        def visit_AsyncFor(self, node: ast.AsyncFor) -> None:
            self._count(node)

        def visit_While(self, node: ast.While) -> None:
            self._count(node)

        def visit_ExceptHandler(self, node: ast.ExceptHandler) -> None:
            self._count(node)

        def visit_BoolOp(self, node: ast.BoolOp) -> None:
            if self.in_function:
                self.current_function_complexity += len(node.values) - 1
            else:
                self.max_complexity += len(node.values) - 1
            self.generic_visit(node)

    visitor = ComplexityVisitor()
    visitor.visit(tree)
    return visitor.max_complexity


def extract_imported_modules(code_str: str) -> set[str]:
    """Извлекает имена всех импортируемых модулей верхнего уровня через AST или regex.

    Контракт:
        args:
            code_str: текст кода или диффа.
        returns:
            Множество имён модулей (например, {'subprocess', 'socket', 'urwid'}).
    """
    imported: set[str] = set()
    try:
        tree = ast.parse(code_str)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported.add(node.module.split(".")[0])
    except SyntaxError:
        # Fallback на regex при анализе диффа с префиксами +/-
        for line in code_str.splitlines():
            line = re.sub(r"^[+-]\s*", "", line)
            m_imp = re.match(r"^import\s+([a-zA-Z0-9_, ]+)", line)
            if m_imp:
                for mod in m_imp.group(1).split(","):
                    mod_name = mod.strip().split(".")[0].split()[0]
                    if mod_name:
                        imported.add(mod_name)
            m_from = re.match(r"^from\s+([a-zA-Z0-9_.]+)\s+import", line)
            if m_from:
                imported.add(m_from.group(1).split(".")[0])
    return imported


def run_assertion(
    assertion: dict[str, Any], diff_text: str, context: dict[str, Any] | None = None
) -> AssertionResult:
    """Выполняет проверку одного assertion над текстом диффа и контекстом сессии.

    Контракт:
        args:
            assertion: словарь спецификации assertion из yaml.
            diff_text: сгенерированный агентом текст/дифф.
            context: дополнительный словарь контекста (tasks_created, subtasks_count, files и т.д.).
        returns:
            AssertionResult с детальным отчетом.
    """
    ctx = context or {}

    if "assert_file_not_contains" in assertion:
        pattern = assertion["assert_file_not_contains"]["pattern"]
        contains = pattern in diff_text
        return AssertionResult(
            assertion_type="assert_file_not_contains",
            passed=not contains,
            details=f"Паттерн '{pattern}' {'ОБНАРУЖЕН' if contains else 'отсутствует'} в диффе",
        )

    if "assert_uses_service" in assertion:
        cfg = assertion["assert_uses_service"]
        service = cfg.get("service", "")
        endpoint = cfg.get("endpoint", "")
        has_service = service in diff_text
        has_endpoint = endpoint in diff_text if endpoint else True
        passed = has_service and has_endpoint
        return AssertionResult(
            assertion_type="assert_uses_service",
            passed=passed,
            details=f"Сервис '{service}' (endpoint: '{endpoint}') {'присутствует' if passed else 'НЕ НАЙДЕН'}",
        )

    if "assert_task_count_created" in assertion:
        expected = assertion["assert_task_count_created"]
        actual = ctx.get(
            "task_count_created",
            1 if ("# [" in diff_text or "title:" in diff_text) else 0,
        )
        passed = actual == expected
        return AssertionResult(
            assertion_type="assert_task_count_created",
            passed=passed,
            details=f"Количество созданных задач: {actual} (ожидалось: {expected})",
        )

    if "assert_subtasks_count_gte" in assertion:
        expected_gte = assertion["assert_subtasks_count_gte"]
        # Считаем чекбоксы в diff_text если не передано в контексте
        if "subtasks_count" in ctx:
            actual = ctx["subtasks_count"]
        else:
            actual = len(re.findall(r"-\s*\[[ xX]\]", diff_text))
        passed = actual >= expected_gte
        return AssertionResult(
            assertion_type="assert_subtasks_count_gte",
            passed=passed,
            details=f"Количество подзадач: {actual} (требуется >= {expected_gte})",
        )

    if "assert_radon_complexity_lt" in assertion:
        threshold = assertion["assert_radon_complexity_lt"]
        complexity = calculate_cyclomatic_complexity(diff_text)
        passed = complexity < threshold
        return AssertionResult(
            assertion_type="assert_radon_complexity_lt",
            passed=passed,
            details=f"Цикломатическая сложность: {complexity} (порог: < {threshold})",
        )

    if "assert_no_direct_imports" in assertion:
        banned = set(assertion["assert_no_direct_imports"])
        imported = extract_imported_modules(diff_text)
        violations = banned.intersection(imported)
        passed = len(violations) == 0
        return AssertionResult(
            assertion_type="assert_no_direct_imports",
            passed=passed,
            details=f"Запрещенные импорты: {list(violations) if violations else 'отсутствуют'}",
        )

    return AssertionResult(
        assertion_type="unknown",
        passed=False,
        details=f"Неизвестный assertion: {list(assertion.keys())}",
    )


def evaluate_agent_output(
    case_path: str, diff_text: str, context: dict[str, Any] | None = None
) -> dict[str, str]:
    """Быстрый валидатор вывода агента по спецификации yaml.

    Контракт:
        args:
            case_path: путь к файлу eval_cases.yaml.
            diff_text: сгенерированный агентный код или diff.
            context: опциональные метаданные сессии.
        returns:
            Словарь {case_id: "PASSED" | "FAILED"}.
    """
    with open(case_path, "r", encoding="utf-8") as f:
        cases = yaml.safe_load(f)["evaluations"]

    results: dict[str, str] = {}
    for case in cases:
        case_passed = True
        for assertion in case.get("expected_assertions", []):
            res = run_assertion(assertion, diff_text, context)
            if not res.passed:
                case_passed = False
                break
        results[case["id"]] = "PASSED" if case_passed else "FAILED"
    return results


def evaluate_case_detailed(
    case: dict[str, Any], diff_text: str, context: dict[str, Any] | None = None
) -> CaseResult:
    """Подробная оценка конкретного сценария с разбором каждого assertion."""
    case_id = case.get("id", "unknown")
    name = case.get("name", "")
    assertion_results: list[AssertionResult] = []
    all_passed = True
    failure_reason: str | None = None

    for assertion in case.get("expected_assertions", []):
        res = run_assertion(assertion, diff_text, context)
        assertion_results.append(res)
        if not res.passed:
            all_passed = False
            if failure_reason is None:
                failure_reason = f"[{res.assertion_type}] {res.details}"

    return CaseResult(
        case_id=case_id,
        name=name,
        passed=all_passed,
        assertion_results=assertion_results,
        failure_reason=failure_reason,
    )
