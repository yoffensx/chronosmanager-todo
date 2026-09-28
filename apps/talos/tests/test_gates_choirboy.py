"""Тесты gates/runner.py — QualityGate-адаптеры (RuffAdapter, MypyAdapter, ChoirboyGateRunner)."""

from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from talos.gates.runner import (
    ChoirboyGateRunner,
    MypyAdapter,
    QualityGate,
    QualityGateResult,
    RuffAdapter,
    _run_quality_subprocess,
)


def _make_result(ok: bool, gate: str = "test") -> QualityGateResult:
    return QualityGateResult(
        gate=gate, ok=ok, stdout="", stderr="", returncode=0 if ok else 1
    )


class TestQualityGateResult(unittest.TestCase):
    def test_output_combines_stdout_stderr(self) -> None:
        r = QualityGateResult(gate="ruff", ok=True, stdout="out", stderr="err", returncode=0)
        self.assertIn("out", r.output)
        self.assertIn("err", r.output)

    def test_ok_flag(self) -> None:
        r = QualityGateResult(gate="ruff", ok=False, stdout="", stderr="error", returncode=1)
        self.assertFalse(r.ok)


class TestRunQualitySubprocess(unittest.TestCase):
    def test_success(self) -> None:
        with patch("subprocess.run") as mock_run:
            mock_run.return_value = MagicMock(
                returncode=0, stdout="All good", stderr=""
            )
            result = _run_quality_subprocess(
                ["python", "--version"], "test_gate", Path(".")
            )
        self.assertTrue(result.ok)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.gate, "test_gate")

    def test_failure(self) -> None:
        with patch("subprocess.run") as mock_run:
            mock_run.return_value = MagicMock(returncode=1, stdout="", stderr="E001 error")
            result = _run_quality_subprocess(["ruff", "check", "."], "ruff", Path("."))
        self.assertFalse(result.ok)
        self.assertEqual(result.returncode, 1)

    def test_timeout(self) -> None:
        import subprocess
        with patch("subprocess.run", side_effect=subprocess.TimeoutExpired(cmd=[], timeout=1)):
            result = _run_quality_subprocess(["slow"], "slow_gate", Path("."), timeout=1)
        self.assertFalse(result.ok)
        self.assertEqual(result.returncode, -2)

    def test_exception(self) -> None:
        with patch("subprocess.run", side_effect=OSError("not found")):
            result = _run_quality_subprocess(["missing"], "x", Path("."))
        self.assertFalse(result.ok)
        self.assertEqual(result.returncode, -3)


class TestRuffAdapter(unittest.TestCase):
    def test_protocol_compliance(self) -> None:
        adapter = RuffAdapter()
        self.assertTrue(isinstance(adapter, QualityGate))

    def test_name(self) -> None:
        self.assertEqual(RuffAdapter.name, "ruff")

    def test_run_calls_subprocess(self) -> None:
        with patch("talos.gates.runner._run_quality_subprocess") as mock_sub:
            mock_sub.return_value = _make_result(True, "ruff")
            adapter = RuffAdapter()
            result = adapter.run(Path("src"))
        self.assertTrue(result.ok)
        call_cmd = mock_sub.call_args[0][0]
        self.assertIn("ruff", call_cmd)
        self.assertIn("check", call_cmd)


class TestMypyAdapter(unittest.TestCase):
    def test_protocol_compliance(self) -> None:
        adapter = MypyAdapter()
        self.assertTrue(isinstance(adapter, QualityGate))

    def test_name(self) -> None:
        self.assertEqual(MypyAdapter.name, "mypy")

    def test_run_calls_subprocess(self) -> None:
        with patch("talos.gates.runner._run_quality_subprocess") as mock_sub:
            mock_sub.return_value = _make_result(True, "mypy")
            adapter = MypyAdapter()
            result = adapter.run(Path("src"))
        self.assertTrue(result.ok)
        call_cmd = mock_sub.call_args[0][0]
        self.assertIn("mypy", call_cmd)


class TestChoirboyGateRunner(unittest.TestCase):
    def _mock_gate(self, name: str, ok: bool) -> MagicMock:
        gate = MagicMock()
        gate.name = name
        gate.run.return_value = _make_result(ok, name)
        return gate

    def test_run_all_returns_all_results(self) -> None:
        runner = ChoirboyGateRunner([
            self._mock_gate("ruff", True),
            self._mock_gate("mypy", True),
        ])
        results = runner.run_all(Path("."))
        self.assertEqual(len(results), 2)

    def test_all_ok_true_when_all_pass(self) -> None:
        results = [_make_result(True), _make_result(True)]
        self.assertTrue(ChoirboyGateRunner.all_ok(results))

    def test_all_ok_false_when_any_fails(self) -> None:
        results = [_make_result(True), _make_result(False)]
        self.assertFalse(ChoirboyGateRunner.all_ok(results))

    def test_default_gates_are_ruff_and_mypy(self) -> None:
        runner = ChoirboyGateRunner()
        names = [g.name for g in runner.gates]
        self.assertIn("ruff", names)
        self.assertIn("mypy", names)

    def test_run_all_ok(self) -> None:
        runner = ChoirboyGateRunner([
            self._mock_gate("ruff", True),
            self._mock_gate("mypy", True),
        ])
        self.assertTrue(runner.run_all_ok(Path(".")))


if __name__ == "__main__":
    unittest.main()
