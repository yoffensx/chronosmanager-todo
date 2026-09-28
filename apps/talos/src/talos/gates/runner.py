"""TALOS Gate Runner & Deterministic Quality Checker.

Запускает независимые скрипты гейтов в отдельных процессах ОС и валидирует exit codes.

Компоненты:
    QualityGate (Protocol)   — контракт адаптера качества кода.
    RuffAdapter              — python -m ruff check <path> (интеграция choirboy).
    MypyAdapter              — python -m mypy <path>.
    ChoirboyGateRunner       — оркестратор нативных QualityGate-адаптеров.
    GateResult (dataclass)   — результат одного DAG-гейта.
    GateRunner               — исполнитель DAG-гейтов из talos.yaml (существующий).

Архитектура (Hexagonal):
    Subprocess I/O инкапсулирован в адаптерах (RuffAdapter, MypyAdapter).
    ChoirboyGateRunner и GateRunner — оркестраторы без прямого I/O.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, runtime_checkable

from ..core.config import GateDefinition, TalosPipelineConfig

# ---------------------------------------------------------------------------
# Choirboy-адаптеры качества кода (Фаза 3 консолидации)
# ---------------------------------------------------------------------------

@dataclass
class QualityGateResult:
    """Результат одного нативного гейта качества кода."""
    gate: str
    ok: bool
    stdout: str
    stderr: str
    returncode: int
    duration_sec: float = 0.0

    @property
    def output(self) -> str:
        return (self.stdout + "\n" + self.stderr).strip()


@runtime_checkable
class QualityGate(Protocol):
    """Контракт адаптера гейта качества кода."""
    name: str

    def run(self, path: Path) -> QualityGateResult:
        ...


def _run_quality_subprocess(
    cmd: list[str],
    gate_name: str,
    path: Path,
    *,
    timeout: int = 120,
) -> QualityGateResult:
    """Запускает subprocess и возвращает QualityGateResult."""
    start = time.monotonic()
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=str(path) if path.is_dir() else str(path.parent),
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        return QualityGateResult(
            gate=gate_name,
            ok=res.returncode == 0,
            stdout=res.stdout,
            stderr=res.stderr,
            returncode=res.returncode,
            duration_sec=time.monotonic() - start,
        )
    except subprocess.TimeoutExpired:
        return QualityGateResult(
            gate=gate_name, ok=False, stdout="",
            stderr=f"Timeout after {timeout}s", returncode=-2,
            duration_sec=time.monotonic() - start,
        )
    except Exception as exc:
        return QualityGateResult(
            gate=gate_name, ok=False, stdout="",
            stderr=str(exc), returncode=-3,
            duration_sec=time.monotonic() - start,
        )


class RuffAdapter:
    """Адаптер Ruff: python -m ruff check <path> (интеграция choirboy)."""
    name = "ruff"

    def __init__(self, python: str = sys.executable, extra_args: list[str] | None = None) -> None:
        self.python = python
        self.extra_args = extra_args or []

    def run(self, path: Path) -> QualityGateResult:
        cmd = [self.python, "-m", "ruff", "check", str(path), *self.extra_args]
        return _run_quality_subprocess(cmd, self.name, path)


class MypyAdapter:
    """Адаптер mypy: python -m mypy <path> (интеграция choirboy)."""
    name = "mypy"

    def __init__(
        self,
        python: str = sys.executable,
        extra_args: list[str] | None = None,
    ) -> None:
        self.python = python
        self.extra_args = extra_args or ["--ignore-missing-imports"]

    def run(self, path: Path) -> QualityGateResult:
        cmd = [self.python, "-m", "mypy", str(path), *self.extra_args]
        return _run_quality_subprocess(cmd, self.name, path)


class ChoirboyGateRunner:
    """Оркестратор нативных QualityGate-адаптеров.

    Пример:
        runner = ChoirboyGateRunner([RuffAdapter(), MypyAdapter()])
        results = runner.run_all(Path("apps/talos/src"))
        if not runner.all_ok(results):
            sys.exit(1)
    """

    def __init__(self, gates: list[QualityGate] | None = None) -> None:
        self.gates: list[QualityGate] = gates if gates is not None else [
            RuffAdapter(), MypyAdapter(),
        ]

    def run_all(self, path: Path) -> list[QualityGateResult]:
        return [gate.run(path) for gate in self.gates]

    @staticmethod
    def all_ok(results: list[QualityGateResult]) -> bool:
        return all(r.ok for r in results)

    def run_all_ok(self, path: Path) -> bool:
        return self.all_ok(self.run_all(path))


# ---------------------------------------------------------------------------
# Существующий DAG-гейт раннер (из talos.yaml)
# ---------------------------------------------------------------------------

@dataclass
class GateResult:
    gate_name: str
    command: str
    passed: bool
    exit_code: int
    duration_sec: float
    output: str
    error: str | None = None


class GateRunner:
    def __init__(self, gates: dict[str, GateDefinition], cwd: str = "."):
        self.gates = gates
        self.cwd = os.path.abspath(cwd)

    def run_gate(self, name: str) -> GateResult:
        defn = self.gates.get(name)
        if not defn:
            return GateResult(
                gate_name=name,
                command="",
                passed=False,
                exit_code=-1,
                duration_sec=0.0,
                output="",
                error=f"Гейт '{name}' не определён в конфигурации",
            )

        start_time = time.time()
        try:
            res = subprocess.run(
                defn.command,
                shell=True,
                cwd=self.cwd,
                capture_output=True,
                text=True,
                timeout=defn.timeout_sec,
            )
            duration = time.time() - start_time
            passed = (res.returncode == 0)
            combined_output = (res.stdout + "\n" + res.stderr).strip()
            return GateResult(
                gate_name=name,
                command=defn.command,
                passed=passed,
                exit_code=res.returncode,
                duration_sec=duration,
                output=combined_output,
                error=None if passed else f"Exit code {res.returncode}",
            )
        except subprocess.TimeoutExpired:
            duration = time.time() - start_time
            return GateResult(
                gate_name=name,
                command=defn.command,
                passed=False,
                exit_code=-2,
                duration_sec=duration,
                output="",
                error=f"Превышен таймаут ({defn.timeout_sec}s)",
            )
        except Exception as e:
            duration = time.time() - start_time
            return GateResult(
                gate_name=name,
                command=defn.command,
                passed=False,
                exit_code=-3,
                duration_sec=duration,
                output="",
                error=str(e),
            )

    def run_all(self) -> list[GateResult]:
        results = []
        for name in self.gates:
            res = self.run_gate(name)
            results.append(res)
            if not res.passed and self.gates[name].fail_fast:
                break
        return results


def main() -> None:
    parser = argparse.ArgumentParser(description="TALOS Deterministic Gate Runner")
    parser.add_argument("--config", default="talos.yaml", help="Путь к talos.yaml")
    parser.add_argument("--all", action="store_true", help="Запустить все гейты")
    parser.add_argument("--gate", default=None, help="Имя конкретного гейта")
    args = parser.parse_args()

    cfg = TalosPipelineConfig.load_from_file(args.config)
    runner = GateRunner(cfg.gates, cwd=cfg.settings.workspace_root)

    if args.gate:
        res = runner.run_gate(args.gate)
        print(f"[{'PASS' if res.passed else 'FAIL'}] {res.gate_name} ({res.duration_sec:.2f}s)")
        if not res.passed:
            print(f"Error: {res.error}\nOutput:\n{res.output}")
            sys.exit(1)
        sys.exit(0)

    results = runner.run_all()
    all_passed = True
    for r in results:
        status_str = "✓ [PASS]" if r.passed else "✖ [FAIL]"
        print(f"{status_str:<10} {r.gate_name:<25} ({r.duration_sec:.2f}s)")
        if not r.passed:
            all_passed = False
            print(f"   Лог ошибки:\n{r.output}\n")

    sys.exit(0 if all_passed else 1)


if __name__ == "__main__":
    main()
