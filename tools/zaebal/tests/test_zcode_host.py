#!/usr/bin/env python3
"""test_zcode_host.py — тест ZCode-хоста zaebal (JSON-вывод hookSpecificOutput).

ZCode парсит stdout хука строго как JSON: zaebal --host zcode обязан оборачивать
plain-текст обработчика в {"hookSpecificOutput": {...}}. Запуск standalone:

    python -X utf8 tools/zaebal/tests/test_zcode_host.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

_TOOL_ROOT = Path(__file__).resolve().parent.parent
ZCODE_CORE = _TOOL_ROOT / "core" / "zaebal.py"


class TestZcodeHost(unittest.TestCase):
    """--host zcode: strict-JSON обёртка вывода + обратная совместимость."""

    def _run(self, host: str, prompt: str) -> subprocess.CompletedProcess:
        state_dir = Path(self._tmp.name) / "zaebal-state"
        env = dict(os.environ)
        env["ZAEBAL_STATE_DIR"] = str(state_dir)
        env["PYTHONIOENCODING"] = "utf-8"
        return subprocess.run(
            [sys.executable, "-X", "utf8", str(ZCODE_CORE), "--host", host],
            input=json.dumps(
                {"prompt": prompt, "cwd": str(self.root), "session_id": "t1"}
            ),
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=60,
            check=False,
        )

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_zcode_host_wraps_output_into_strict_json(self) -> None:
        # "zaebal audit" детерминированно даёт kind=manual → непустой вывод.
        result = self._run("zcode", "zaebal audit")
        self.assertEqual(result.returncode, 0, result.stderr)
        payload = json.loads(result.stdout)
        self.assertEqual(
            payload["hookSpecificOutput"]["hookEventName"], "UserPromptSubmit"
        )
        context = payload["hookSpecificOutput"]["additionalContext"]
        self.assertIn("<zaebal-manual>", context)
        self.assertIn('zaebal level="', context)

    def test_claude_host_stays_plain_text(self) -> None:
        result = self._run("claude", "zaebal audit")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("hookSpecificOutput", result.stdout)
        self.assertIn("<zaebal-manual>", result.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
