"""
TALOS Bridge for NousResearch/hermes-agent.
Запускает агентный цикл hermes-agent с инъекцией оконной проекции активной задачи.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any


class HermesTalosBridge:
    def __init__(self, workspace_dir: str = "."):
        self.workspace = Path(workspace_dir).resolve()

    def run_hermes_step(self, prompt: str, timeout_sec: int = 300) -> dict[str, Any]:
        """
        Запускает hermes-agent CLI для решения переданной задачи.
        """
        cmd = [
            "hermes",
            "chat",
            "--prompt", prompt,
            "-y",  # Авто-подтверждение тулов в детерминированном режиме
        ]

        try:
            res = subprocess.run(
                cmd,
                cwd=str(self.workspace),
                capture_output=True,
                text=True,
                timeout=timeout_sec,
            )
            return {
                "success": res.returncode == 0,
                "exit_code": res.returncode,
                "stdout": res.stdout,
                "stderr": res.stderr,
            }
        except Exception as e:
            return {
                "success": False,
                "exit_code": -1,
                "error": str(e),
            }
