"""
TALOS Gate Runner & Deterministic Quality Checker.
Запускает независимые скрипты гейтов в отдельных процессах ОС и валидирует exit codes.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from dataclasses import dataclass
from typing import Dict, List, Optional

from ..core.config import GateDefinition, TalosPipelineConfig


@dataclass
class GateResult:
    gate_name: str
    command: str
    passed: bool
    exit_code: int
    duration_sec: float
    output: str
    error: Optional[str] = None


class GateRunner:
    def __init__(self, gates: Dict[str, GateDefinition], cwd: str = "."):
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

    def run_all(self) -> List[GateResult]:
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
