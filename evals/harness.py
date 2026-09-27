#!/usr/bin/env python3
"""harness.py — Тестовый фреймворк (AI Eval Harness) для запуска агентных сценариев в песочнице.

Жизненный цикл:
  1. Загрузка сценариев из cases/eval_cases.yaml.
  2. Подготовка изолированной среды / ветки `eval/<case_id>`.
  3. Передача промпта агенту (или моку в тестах) и сбор артефактов / диффа.
  4. Прогон assertions через eval_runner (Code Quality + Invariants).
  5. Расчет метрик качества: Pass@1, процент прохождения, список регрессий.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from .eval_runner import CaseResult, evaluate_case_detailed


@dataclass
class EvalSummary:
    """Сводный отчет по результатам запуска AI Eval Suite."""

    total_cases: int
    passed_cases: int
    failed_cases: int
    pass_at_1: float
    results: list[CaseResult] = field(default_factory=list)

    def format_report(self) -> str:
        """Формирует текстовый отчет по результатам оценки."""
        lines = [
            "==================================================",
            "        Aegis Platform :: AI Eval Suite           ",
            "==================================================",
            f"Всего сценариев: {self.total_cases}",
            f"Успешно:         {self.passed_cases}",
            f"Провалено:       {self.failed_cases}",
            f"Метрика Pass@1:  {self.pass_at_1 * 100:.1f}%",
            "--------------------------------------------------",
        ]
        for res in self.results:
            status = "✅ PASS" if res.passed else "❌ FAIL"
            lines.append(f"{status} [{res.case_id}] {res.name}")
            if not res.passed and res.failure_reason:
                lines.append(f"     Причина: {res.failure_reason}")
        lines.append("==================================================")
        return "\n".join(lines)


class EvalHarness:
    """Harness для изолированного запуска сценариев и валидации инвариантов."""

    def __init__(
        self, cases_file: str | Path, repo_path: str | Path | None = None
    ) -> None:
        self.cases_file = Path(cases_file)
        self.repo_path = Path(repo_path) if repo_path else None

    def load_cases(self) -> list[dict[str, Any]]:
        """Загружает список сценариев из YAML-файла."""
        with open(self.cases_file, "r", encoding="utf-8") as f:
            data = yaml.safe_load(f)
        return data.get("evaluations", [])

    def run_evaluations(
        self,
        agent_fn: Callable[[str, dict[str, Any]], tuple[str, dict[str, Any] | None]],
        filter_id: str | None = None,
    ) -> EvalSummary:
        """Запускает набор сценариев через функцию агента.

        Контракт:
            args:
                agent_fn: вызываемый объект `(prompt, case_meta) -> (diff_text, context_dict)`.
                filter_id: опциональный идентификатор конкретного сценария.
            returns:
                EvalSummary с результатами всех проверок и метрикой Pass@1.
        """
        cases = self.load_cases()
        if filter_id:
            cases = [c for c in cases if c.get("id") == filter_id]

        results: list[CaseResult] = []
        for case in cases:
            prompt = case.get("prompt", "")
            # Исполняем сценарий агентом
            diff_text, context = agent_fn(prompt, case)
            # Валидируем сгенерированный результат против expected_assertions
            res = evaluate_case_detailed(case, diff_text, context)
            results.append(res)

        total = len(results)
        passed = sum(1 for r in results if r.passed)
        failed = total - passed
        pass_at_1 = (passed / total) if total > 0 else 0.0

        return EvalSummary(
            total_cases=total,
            passed_cases=passed,
            failed_cases=failed,
            pass_at_1=pass_at_1,
            results=results,
        )


if __name__ == "__main__":
    cases_path = Path(__file__).parent / "cases" / "eval_cases.yaml"
    harness = EvalHarness(cases_path)
    print(f"Loaded {len(harness.load_cases())} evaluation cases.")
