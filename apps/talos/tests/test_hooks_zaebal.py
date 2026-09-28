"""Тесты hooks/zaebal/loop_breaker.py — pure-функции без I/O."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from talos.hooks.zaebal.loop_breaker import (
    LoopBreaker,
    LoopDetectionResult,
    SessionState,
    detect_loop_in_state,
    hash_action,
    increment_failure_in_state,
    record_action_in_state,
    reset_state,
    should_trigger_reset,
)


class TestHashAction(unittest.TestCase):
    def test_same_text_same_hash(self) -> None:
        self.assertEqual(hash_action("foo bar"), hash_action("foo bar"))

    def test_normalizes_whitespace(self) -> None:
        self.assertEqual(hash_action("foo  bar"), hash_action("foo bar"))

    def test_normalizes_case(self) -> None:
        self.assertEqual(hash_action("FOO"), hash_action("foo"))

    def test_hash_length_16(self) -> None:
        self.assertEqual(len(hash_action("test")), 16)


class TestDetectLoop(unittest.TestCase):
    def test_no_loop_initially(self) -> None:
        state = SessionState()
        result = detect_loop_in_state(state, "abc123")
        self.assertFalse(result.is_loop)
        self.assertEqual(result.repetition_count, 0)

    def test_detects_loop_after_threshold(self) -> None:
        state = SessionState()
        h = hash_action("repeated action")
        for _ in range(3):
            state = record_action_in_state(state, h)
        result = detect_loop_in_state(state, h, window=5, threshold=2)
        self.assertTrue(result.is_loop)
        self.assertGreaterEqual(result.repetition_count, 2)

    def test_different_actions_no_loop(self) -> None:
        state = SessionState()
        for i in range(5):
            state = record_action_in_state(state, hash_action(f"action {i}"))
        result = detect_loop_in_state(state, hash_action("unique new action"))
        self.assertFalse(result.is_loop)

    def test_returns_loop_detection_result(self) -> None:
        state = SessionState()
        result = detect_loop_in_state(state, "x")
        self.assertIsInstance(result, LoopDetectionResult)


class TestIncrementFailure(unittest.TestCase):
    def test_increments_counter(self) -> None:
        state = SessionState()
        new_state = increment_failure_in_state(state, "error")
        self.assertEqual(new_state.consecutive_failures, 1)
        self.assertEqual(new_state.last_error, "error")

    def test_does_not_mutate_original(self) -> None:
        state = SessionState(consecutive_failures=0)
        _ = increment_failure_in_state(state, "err")
        self.assertEqual(state.consecutive_failures, 0)

    def test_locks_at_max_failures(self) -> None:
        state = SessionState()
        for _ in range(3):
            state = increment_failure_in_state(state, "err", max_failures=3)
        self.assertTrue(state.locked)

    def test_no_lock_below_threshold(self) -> None:
        state = SessionState()
        state = increment_failure_in_state(state, "err", max_failures=3)
        self.assertFalse(state.locked)


class TestResetState(unittest.TestCase):
    def test_resets_failures(self) -> None:
        state = SessionState(consecutive_failures=5, locked=True, last_error="e")
        new_state = reset_state(state)
        self.assertEqual(new_state.consecutive_failures, 0)
        self.assertFalse(new_state.locked)
        self.assertIsNone(new_state.last_error)

    def test_preserves_action_history(self) -> None:
        state = SessionState(action_hashes=["a", "b", "c"])
        new_state = reset_state(state)
        self.assertEqual(new_state.action_hashes, ["a", "b", "c"])


class TestShouldTriggerReset(unittest.TestCase):
    def test_true_when_locked(self) -> None:
        state = SessionState(locked=True)
        self.assertTrue(should_trigger_reset(state))

    def test_true_at_max_failures(self) -> None:
        state = SessionState(consecutive_failures=3)
        self.assertTrue(should_trigger_reset(state, max_failures=3))

    def test_false_below_threshold(self) -> None:
        state = SessionState(consecutive_failures=2)
        self.assertFalse(should_trigger_reset(state, max_failures=3))


class TestLoopBreakerAdapter(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.mkdtemp()
        self.state_path = Path(self.tmpdir) / "loop_breaker.json"

    def test_record_failure_and_is_locked(self) -> None:
        breaker = LoopBreaker(state_file=self.state_path, max_failures=2)
        breaker.record_failure("err1")
        self.assertFalse(breaker.is_locked())
        breaker.record_failure("err2")
        self.assertTrue(breaker.is_locked())

    def test_record_success_resets_lock(self) -> None:
        breaker = LoopBreaker(state_file=self.state_path, max_failures=2)
        breaker.record_failure("e1")
        breaker.record_failure("e2")
        self.assertTrue(breaker.is_locked())
        breaker.record_success()
        self.assertFalse(breaker.is_locked())

    def test_persists_state(self) -> None:
        b1 = LoopBreaker(state_file=self.state_path, max_failures=3)
        b1.record_failure("persisted error")
        b2 = LoopBreaker(state_file=self.state_path, max_failures=3)
        self.assertEqual(b2.state.consecutive_failures, 1)

    def test_check_action_detects_loop(self) -> None:
        breaker = LoopBreaker(state_file=self.state_path, max_failures=10)
        for _ in range(4):
            result = breaker.check_action("repeated thing")
        self.assertTrue(result.is_loop)


if __name__ == "__main__":
    unittest.main()
