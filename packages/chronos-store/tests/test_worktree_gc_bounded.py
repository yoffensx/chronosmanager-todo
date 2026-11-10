"""Бюджетный запуск git-команд worktree-GC (карточка talos 88973803).

Регресс: на Windows ``subprocess.run(timeout=)`` убивает только прямой
``git.exe``. Внук, унаследовавший stdout-pipe, выживает, и ``communicate()``
ждёт EOF бесконечно — ``finalize_task`` уходил в серверный таймаут, хотя
карточка уже была в Done. ``_run_bounded`` обязан уложиться в бюджет и убить
всё дерево процессов.
"""

from __future__ import annotations

import ctypes
import os
import sys
import time
from pathlib import Path

import pytest

pytest.importorskip("chronos_store")

from chronos_store import worktree_gc  # noqa: E402

STILL_ACTIVE = 259
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def _pid_alive(pid: int) -> bool:
    """Проверка жизни процесса без внешних зависимостей."""
    if sys.platform != "win32":
        try:
            os.kill(pid, 0)
        except OSError:
            return False
        return True
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return False
    try:
        code = ctypes.c_ulong()
        kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        return code.value == STILL_ACTIVE
    finally:
        kernel32.CloseHandle(handle)


def test_bounded_run_kills_grandchild_holding_stdout(tmp_path: Path) -> None:
    """Висящий внук с унаследованным stdout не держит _run_bounded дольше бюджета."""
    pid_file = tmp_path / "grandchild.pid"
    script = tmp_path / "spawner.py"
    script.write_text(
        "import subprocess, sys, time\n"
        "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\n"
        "open(sys.argv[1], 'w', encoding='utf-8').write(str(child.pid))\n"
        "time.sleep(120)\n",
        encoding="utf-8",
    )

    started = time.monotonic()
    result = worktree_gc._run_bounded(
        [sys.executable, str(script), str(pid_file)], tmp_path, timeout=2.0
    )
    elapsed = time.monotonic() - started

    assert result is None, "таймаут должен возвращать None, а не зависший результат"
    assert elapsed < 15.0, f"_run_bounded завис на {elapsed:.1f}s (бюджет 2s + reap)"

    grandchild_pid = 0
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline and grandchild_pid == 0:
        if pid_file.exists():
            raw = pid_file.read_text(encoding="utf-8").strip()
            if raw:
                grandchild_pid = int(raw)
                break
        time.sleep(0.05)
    assert grandchild_pid > 0, "внук не успел записать свой pid"
    assert not _pid_alive(grandchild_pid), "внук с унаследованным pipe пережил бюджет"


def test_bounded_run_with_nonpositive_budget_does_not_spawn(tmp_path: Path) -> None:
    """Исчерпанный бюджет — no-op без запуска процесса (fail-safe)."""
    marker = tmp_path / "should-not-exist"
    script = tmp_path / "spawner.py"
    script.write_text(
        "import sys\nopen(sys.argv[1], 'w', encoding='utf-8').write('spawned')\n",
        encoding="utf-8",
    )

    result = worktree_gc._run_bounded(
        [sys.executable, str(script), str(marker)], tmp_path, timeout=0.0
    )

    assert result is None
    assert not marker.exists()
