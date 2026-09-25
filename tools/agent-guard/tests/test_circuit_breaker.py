#!/usr/bin/env python3
"""Тесты для автомата состояний Circuit Breaker (circuit_breaker.py)."""

import sys
import unittest
from pathlib import Path

_AGENT_GUARD_DIR = Path(__file__).resolve().parent.parent
if str(_AGENT_GUARD_DIR) not in sys.path:
    sys.path.insert(0, str(_AGENT_GUARD_DIR))

from circuit_breaker import CircuitBreaker


class TestCircuitBreaker(unittest.TestCase):
    def test_initial_state(self):
        cb = CircuitBreaker(max_retries=3)
        self.assertEqual(cb.current_attempt, 0)
        self.assertEqual(cb.max_retries, 3)
        self.assertEqual(cb.failure_log, [])
        self.assertFalse(cb.is_tripped())

    def test_record_failure_increments_and_trips_at_threshold(self):
        cb = CircuitBreaker(max_retries=3)

        tripped1 = cb.record_failure("Ruff lint error")
        self.assertFalse(tripped1)
        self.assertEqual(cb.current_attempt, 1)
        self.assertFalse(cb.is_tripped())

        tripped2 = cb.record_failure("Mypy type mismatch")
        self.assertFalse(tripped2)
        self.assertEqual(cb.current_attempt, 2)
        self.assertFalse(cb.is_tripped())

        tripped3 = cb.record_failure("Pytest assertion error")
        self.assertTrue(tripped3)
        self.assertEqual(cb.current_attempt, 3)
        self.assertTrue(cb.is_tripped())

        # Дополнительный сбой удерживает цепь разомкнутой
        tripped4 = cb.record_failure("SyntaxError")
        self.assertTrue(tripped4)
        self.assertEqual(cb.current_attempt, 4)
        self.assertTrue(cb.is_tripped())

    def test_escalation_report_format(self):
        cb = CircuitBreaker(max_retries=3)
        cb.record_failure("ImportError: no module named X")
        cb.record_failure("IndexError: list index out of range")
        cb.record_failure("TimeoutError: gate timed out")

        report = cb.get_escalation_report()
        self.assertIn("CIRCUIT BREAKER ACTIVATED", report)
        self.assertIn("3/3", report)
        self.assertIn("Попытка #1: ImportError", report)
        self.assertIn("Попытка #2: IndexError", report)
        self.assertIn("Попытка #3: TimeoutError", report)
        self.assertIn("Требуется вмешательство пользователя", report)

    def test_record_success_resets_circuit(self):
        cb = CircuitBreaker(max_retries=3)
        cb.record_failure("First transient error")
        cb.record_failure("Second transient error")
        self.assertEqual(cb.current_attempt, 2)

        cb.record_success()
        self.assertEqual(cb.current_attempt, 0)
        self.assertEqual(cb.failure_log, [])
        self.assertFalse(cb.is_tripped())

    def test_run_guarded_success(self):
        cb = CircuitBreaker(max_retries=3)

        success, result, err = cb.run_guarded(lambda: 42 * 2, "Computation step")
        self.assertTrue(success)
        self.assertEqual(result, 84)
        self.assertIsNone(err)
        self.assertFalse(cb.is_tripped())

    def test_run_guarded_trips_and_blocks(self):
        cb = CircuitBreaker(max_retries=2)

        def failing():
            raise ValueError("bad parameter")

        # 1st fail
        s1, _r1, _err1 = cb.run_guarded(failing, "Step 1")
        self.assertFalse(s1)

        # 2nd fail -> trips
        s2, _r2, err2 = cb.run_guarded(failing, "Step 2")
        self.assertFalse(s2)
        self.assertTrue(cb.is_tripped())
        self.assertIn("CIRCUIT BREAKER ACTIVATED", err2)

        # 3rd call when already tripped is blocked without running
        s3, r3, err3 = cb.run_guarded(lambda: "never run", "Step 3")
        self.assertFalse(s3)
        self.assertIsNone(r3)
        self.assertIn("CIRCUIT BREAKER ACTIVATED", err3)


if __name__ == "__main__":
    unittest.main()
