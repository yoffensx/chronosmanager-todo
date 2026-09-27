#!/usr/bin/env python3
"""test_flare_daemon.py — тесты flare_daemon (env-параметры, парсеры, health-probe, статус).

Запуск (гейт репозитория, standalone):
    python -X utf8 tools/flare/tests/test_flare_daemon.py

Все внешние эффекты изолированы: subprocess/urllib мокаются, окружение
восстанавливается в tearDown — живой Flare и сеть не затрагиваются.
"""

from __future__ import annotations

import importlib
import io
import json
import os
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

_FLARE_DIR = Path(__file__).resolve().parent.parent
if str(_FLARE_DIR) not in sys.path:
    sys.path.insert(0, str(_FLARE_DIR))

import flare_daemon


class EnvRestoreMixin:
    """Гарантированно восстанавливает переменные окружения после теста."""

    def setUp(self) -> None:
        self._saved_env = dict(os.environ)

    def tearDown(self) -> None:
        os.environ.clear()
        os.environ.update(self._saved_env)


class TestEnvParameters(unittest.TestCase, EnvRestoreMixin):
    """FLARE_PORT / FLARE_HOST переопределяют дефолты без хардкода."""

    def _reload(self) -> None:
        importlib.reload(flare_daemon)

    def test_defaults_without_env(self) -> None:
        os.environ.pop("FLARE_PORT", None)
        os.environ.pop("FLARE_HOST", None)
        self._reload()
        self.assertEqual(flare_daemon.DEFAULT_PORT, 7345)
        self.assertEqual(flare_daemon.DEFAULT_HOST, "127.0.0.1")

    def test_env_overrides(self) -> None:
        os.environ["FLARE_PORT"] = "8123"
        os.environ["FLARE_HOST"] = "0.0.0.0"
        self._reload()
        self.assertEqual(flare_daemon.DEFAULT_PORT, 8123)
        self.assertEqual(flare_daemon.DEFAULT_HOST, "0.0.0.0")
        self.assertEqual(flare_daemon.DEFAULT_PORT, int(os.environ["FLARE_PORT"]))


class TestStateDir(unittest.TestCase, EnvRestoreMixin):
    """Runtime-состояние: $AEGIS_DATA → ~/.aegis/data (никогда не внутри исходников)."""

    def test_prefers_aegis_data(self) -> None:
        base = (
            Path(os.environ["TEMP"] or os.environ.get("TMP", "/tmp"))
            / "flare-test-state"
        )
        base.mkdir(
            parents=True, exist_ok=True
        )  # get_state_dir требует существующий корень
        os.environ["AEGIS_DATA"] = str(base)
        self.assertEqual(flare_daemon.get_state_dir(), base / "flare")
        self.assertTrue((base / "flare").is_dir())

    def test_fallback_outside_sources(self) -> None:
        os.environ.pop("AEGIS_DATA", None)
        expected = Path.home() / ".aegis" / "data" / "flare"
        self.assertEqual(flare_daemon.get_state_dir(), expected)


class TestFlarePids(unittest.TestCase):
    """Парсер списка PID процессов Flare (Windows tasklist CSV / POSIX pgrep)."""

    def test_parses_tasklist_csv(self) -> None:
        csv_output = (
            '"Flare.exe","36936","Console","1","180 172 K"\n'
            '"Flare.exe","7252","Console","1","64 676 K"\n'
            "INFO: No tasks are running which match the specified criteria.\n"
        )
        with mock.patch(
            "subprocess.check_output", return_value=csv_output.encode("utf-8")
        ):
            self.assertEqual(flare_daemon.flare_pids(), [36936, 7252])

    def test_empty_on_subprocess_error(self) -> None:
        import subprocess

        with mock.patch(
            "subprocess.check_output", side_effect=subprocess.SubprocessError("boom")
        ):
            self.assertEqual(flare_daemon.flare_pids(), [])


class _FakeResponse(io.BytesIO):
    """Минимальный заглушка-ответ urlopen (контекстный менеджер + headers)."""

    def __init__(self, payload: bytes, content_type: str):
        super().__init__(payload)
        self.headers = {"Content-Type": content_type}

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestProbeHealth(unittest.TestCase):
    """probe_mcp_health: JSON-ответ, SSE-ответ, сетевая ошибка (fail-soft)."""

    def test_json_response(self) -> None:
        body = json.dumps(
            {"jsonrpc": "2.0", "id": "x", "result": {"tools": [{"name": "a"}]}}
        ).encode()
        with mock.patch(
            "urllib.request.urlopen",
            return_value=_FakeResponse(body, "application/json"),
        ):
            ok, payload = flare_daemon.probe_mcp_health("127.0.0.1", 7345, "slug")
        self.assertTrue(ok)
        assert payload is not None
        self.assertEqual(len(payload["result"]["tools"]), 1)

    def test_sse_response(self) -> None:
        body = b'data: {"jsonrpc": "2.0", "id": "x", "result": {"tools": []}}\n\n'
        with mock.patch(
            "urllib.request.urlopen",
            return_value=_FakeResponse(body, "text/event-stream"),
        ):
            ok, payload = flare_daemon.probe_mcp_health("127.0.0.1", 7345, "slug")
        self.assertTrue(ok)
        assert payload is not None
        self.assertIn("result", payload)

    def test_network_error_is_soft_failure(self) -> None:
        with mock.patch(
            "urllib.request.urlopen",
            side_effect=urllib.error.URLError("connection refused"),
        ):
            ok, payload = flare_daemon.probe_mcp_health("127.0.0.1", 7345, "slug")
        self.assertFalse(ok)
        self.assertIsNone(payload)


class TestStatusShape(unittest.TestCase, EnvRestoreMixin):
    """get_status: агрегирует состояние и всегда содержит счётчик visible_windows."""

    def test_status_fields_with_mocked_runtime(self) -> None:
        os.environ.pop("AEGIS_DATA", None)
        with (
            mock.patch.object(flare_daemon, "read_pid", return_value=4242),
            mock.patch.object(flare_daemon, "is_process_alive", return_value=True),
            mock.patch.object(
                flare_daemon,
                "probe_mcp_health",
                return_value=(
                    True,
                    {"result": {"tools": [{"name": "graph_overview"}]}},
                ),
            ),
            mock.patch.object(
                flare_daemon, "count_visible_flare_windows", return_value=0
            ),
            mock.patch.object(flare_daemon, "find_flare_binary", return_value=None),
        ):
            status = flare_daemon.get_status(
                Path("D:/nonexistent-project"), 7345, "127.0.0.1"
            )
        self.assertTrue(status["running"])
        self.assertEqual(status["pid"], 4242)
        self.assertTrue(status["healthy"])
        self.assertEqual(status["tools_count"], 1)
        self.assertIn("visible_windows", status)
        self.assertEqual(status["visible_windows"], 0)
        self.assertIn("/mcp/", status["endpoint"])

    def test_status_when_not_running(self) -> None:
        with mock.patch.object(flare_daemon, "read_pid", return_value=None):
            status = flare_daemon.get_status(
                Path("D:/nonexistent-project"), 7345, "127.0.0.1"
            )
        self.assertFalse(status["running"])
        self.assertIsNone(status["pid"])
        self.assertFalse(status["healthy"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
