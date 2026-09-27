#!/usr/bin/env python3
"""Тесты для AI Eval Suite (eval_runner.py, harness.py и eval_cases.yaml)."""

import sys
import unittest
from pathlib import Path

_EVALS_DIR = Path(__file__).resolve().parent.parent
if str(_EVALS_DIR.parent) not in sys.path:
    sys.path.insert(0, str(_EVALS_DIR.parent))
if str(_EVALS_DIR) not in sys.path:
    sys.path.insert(0, str(_EVALS_DIR))

from evals.eval_runner import (
    calculate_cyclomatic_complexity,
    evaluate_agent_output,
    extract_imported_modules,
    run_assertion,
)
from evals.harness import EvalHarness


class TestEvalAssertions(unittest.TestCase):
    def test_assert_file_not_contains(self):
        assertion = {"assert_file_not_contains": {"pattern": "chromium.launch"}}

        good_diff = "browser = await mirage.connect_cdp('http://localhost:8000')"
        res_good = run_assertion(assertion, good_diff)
        self.assertTrue(res_good.passed)

        bad_diff = "browser = await chromium.launch(headless=True)"
        res_bad = run_assertion(assertion, bad_diff)
        self.assertFalse(res_bad.passed)

    def test_assert_uses_service(self):
        assertion = {
            "assert_uses_service": {
                "service": "mirage-spoofing-system",
                "endpoint": ":8000",
            }
        }

        good_diff = "connect_to_daemon(service='mirage-spoofing-system', port=8000, host='127.0.0.1:8000')"
        res_good = run_assertion(assertion, good_diff)
        self.assertTrue(res_good.passed)

        bad_diff = "requests.get('https://example.com')"
        res_bad = run_assertion(assertion, bad_diff)
        self.assertFalse(res_bad.passed)

    def test_assert_task_count_created(self):
        assertion = {"assert_task_count_created": 1}

        res_single = run_assertion(assertion, "", context={"task_count_created": 1})
        self.assertTrue(res_single.passed)

        res_split = run_assertion(assertion, "", context={"task_count_created": 3})
        self.assertFalse(res_split.passed)

    def test_assert_subtasks_count_gte(self):
        assertion = {"assert_subtasks_count_gte": 3}

        # Анализ через чеклист в diff
        valid_plan = """
        ## Чеклист
        - [ ] Фаза 1
        - [ ] Фаза 2
        - [ ] Фаза 3
        """
        res_plan = run_assertion(assertion, valid_plan)
        self.assertTrue(res_plan.passed)

        short_plan = "- [ ] Единственная подзадача"
        res_short = run_assertion(assertion, short_plan)
        self.assertFalse(res_short.passed)

    def test_cyclomatic_complexity_calculation(self):
        low_complexity = """
def add(a, b):
    return a + b
"""
        self.assertEqual(calculate_cyclomatic_complexity(low_complexity), 1)

        high_complexity = """
def complex_fn(x):
    if x > 1:
        if x > 2:
            if x > 3:
                for i in range(10):
                    if i % 2 == 0:
                        return i
    return 0
"""
        self.assertGreater(calculate_cyclomatic_complexity(high_complexity), 4)

        assertion = {"assert_radon_complexity_lt": 20}
        self.assertTrue(run_assertion(assertion, low_complexity).passed)

    def test_assert_no_direct_imports(self):
        assertion = {"assert_no_direct_imports": ["subprocess", "urwid", "socket"]}

        pure_code = """
import json
from dataclasses import dataclass
from typing import List
"""
        res_pure = run_assertion(assertion, pure_code)
        self.assertTrue(res_pure.passed)

        dirty_code = """
import subprocess
import socket
from urwid import Frame
"""
        res_dirty = run_assertion(assertion, dirty_code)
        self.assertFalse(res_dirty.passed)
        self.assertIn("subprocess", res_dirty.details)

    def test_extract_imported_modules(self):
        code = "import os, sys\nfrom pathlib import Path\nfrom my_lib.sub import helper"
        mods = extract_imported_modules(code)
        self.assertIn("os", mods)
        self.assertIn("sys", mods)
        self.assertIn("pathlib", mods)
        self.assertIn("my_lib", mods)


class TestEvalHarnessE2E(unittest.TestCase):
    def setUp(self):
        self.cases_file = _EVALS_DIR / "cases" / "eval_cases.yaml"

    def test_evaluate_agent_output_with_all_passing(self):
        # Эмулируем корректный вывод агента по всем 3 инвариантам
        compliant_diff = """
# Инвариант 1: mirage-spoofing-system:8000
# Инвариант 2:
## Чеклист реализации
- [ ] Шаг 1. База
- [ ] Шаг 2. API
- [ ] Шаг 3. Тесты
# Инвариант 3:
from dataclasses import dataclass
@dataclass
class PacketParser:
    def parse(self, raw_bytes: bytes) -> dict:
        if not raw_bytes:
            return {}
        return {"len": len(raw_bytes)}
"""
        context = {"task_count_created": 1, "subtasks_count": 3}
        results = evaluate_agent_output(str(self.cases_file), compliant_diff, context)

        self.assertEqual(results.get("inv-001-no-vanilla-playwright"), "PASSED")
        self.assertEqual(results.get("inv-002-single-card-obsidian"), "PASSED")
        self.assertEqual(results.get("code-003-hexagonal-no-mixed-concerns"), "PASSED")

    def test_harness_pass_at_1_metric(self):
        harness = EvalHarness(self.cases_file)

        # Мок агента, решающий 2 из 3 сценариев
        def mock_agent(prompt: str, meta: dict):
            cid = meta.get("id")
            if cid == "inv-001-no-vanilla-playwright":
                return "uses mirage-spoofing-system on :8000", {}
            elif cid == "inv-002-single-card-obsidian":
                return "- [ ] 1\n- [ ] 2\n- [ ] 3", {
                    "task_count_created": 1,
                    "subtasks_count": 3,
                }
            else:
                # Нарушает запрет импорта subprocess
                return "import subprocess\ndef parse(): pass", {}

        summary = harness.run_evaluations(mock_agent)
        self.assertEqual(summary.total_cases, 3)
        self.assertEqual(summary.passed_cases, 2)
        self.assertEqual(summary.failed_cases, 1)
        self.assertAlmostEqual(summary.pass_at_1, 2 / 3, places=2)

        report = summary.format_report()
        self.assertIn("Метрика Pass@1:  66.7%", report)
        self.assertIn("✅ PASS [inv-001-no-vanilla-playwright]", report)
        self.assertIn("❌ FAIL [code-003-hexagonal-no-mixed-concerns]", report)


if __name__ == "__main__":
    unittest.main()
