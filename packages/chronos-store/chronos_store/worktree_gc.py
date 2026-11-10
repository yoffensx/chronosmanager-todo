"""Git Worktree Garbage Collector & Lifecycle Pruner (ADR-0013 / ADR-0014).

Очищает изолированные рабочие деревья (.talos/worktrees/) после финализации
задач, предотвращая дескрипторные утечки и исчерпание дискового пространства.

Windows-инвариант: ``subprocess.run(timeout=)`` убивает только прямой
``git.exe``; внук (``git.exe worktree list --porcelain`` / ``prune``) выживает,
держит унаследованный stdout-pipe, и ``communicate()`` ждёт EOF бесконечно
(карточка talos 88973803). Поэтому git-команды запускаются через
``_run_bounded``: по таймауту убивается всё дерево процессов, pipe
закрывается принудительно, а весь цикл GC ограничен общим бюджетом.
"""

from __future__ import annotations

import contextlib
import logging
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

logger = logging.getLogger("chronos.worktree_gc")

DEFAULT_BUDGET_SEC = 10.0
LIST_TIMEOUT_SEC = 5.0
REMOVE_TIMEOUT_SEC = 5.0
PRUNE_TIMEOUT_SEC = 5.0
TASKKILL_TIMEOUT_SEC = 5.0
REAP_TIMEOUT_SEC = 2.0


def worktree_gc_budget_sec() -> float:
    """Общий бюджет GC: env CHRONOS_WORKTREE_GC_BUDGET (дефолт 10 с)."""
    raw = os.environ.get("CHRONOS_WORKTREE_GC_BUDGET")
    try:
        value = float(raw) if raw else DEFAULT_BUDGET_SEC
    except ValueError:
        return DEFAULT_BUDGET_SEC
    return value if value > 0 else DEFAULT_BUDGET_SEC


def _git_env() -> dict[str, str]:
    """Не даём git ни интерактивных запросов, ни optional-локов."""
    env = dict(os.environ)
    env["GIT_OPTIONAL_LOCKS"] = "0"
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def _remaining(deadline: float, default: float) -> float:
    """Сколько осталось от бюджета (0.0 — бюджет исчерпан)."""
    left = deadline - time.monotonic()
    return min(default, left) if left > 0 else 0.0


def _terminate_tree(proc: subprocess.Popen[str]) -> None:
    """Убивает процесс и всех его потомков (Windows: taskkill /T /F)."""
    if sys.platform == "win32":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                check=False,
                timeout=TASKKILL_TIMEOUT_SEC,
                text=True,
            )
            return
        except Exception as exc:  # noqa: BLE001 — kill best-effort
            logger.warning("taskkill failed for pid %s: %s", proc.pid, exc)
    else:
        import signal

        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            return
        except Exception as exc:  # noqa: BLE001 — kill best-effort
            logger.warning("killpg failed for pid %s: %s", proc.pid, exc)
    with contextlib.suppress(Exception):
        proc.kill()


def _reap_after_timeout(proc: subprocess.Popen[str]) -> None:
    """Дочитывает pipe после kill дерева, не дожидаясь выживших внуков."""
    try:
        proc.communicate(timeout=REAP_TIMEOUT_SEC)
        return
    except subprocess.TimeoutExpired:
        pass
    except Exception as exc:  # noqa: BLE001 — reap best-effort
        logger.warning("reap failed for pid %s: %s", proc.pid, exc)
        return
    # Наследники всё ещё держат pipe: закрываем дескрипторы принудительно,
    # иначе worker-поток finalize будет ждать EOF бесконечно.
    for stream in (proc.stdout, proc.stderr):
        with contextlib.suppress(Exception):
            if stream is not None:
                stream.close()
    with contextlib.suppress(Exception):
        proc.kill()
    with contextlib.suppress(Exception):
        proc.wait(timeout=REAP_TIMEOUT_SEC)


def _run_bounded(
    cmd: list[str],
    cwd: Path,
    timeout: float,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str] | None:
    """Запускает команду с жёстким бюджетом и убийством дерева процессов.

    Возвращает CompletedProcess или None (таймаут/сбой запуска). Никогда не
    блокируется дольше ``timeout + REAP_TIMEOUT_SEC`` даже если внук
    унаследовал stdout-pipe.
    """
    if timeout <= 0:
        logger.warning("skip '%s' in %s: GC budget exhausted", " ".join(cmd), cwd)
        return None
    popen_kwargs: dict[str, Any] = {
        "cwd": str(cwd),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "text": True,
        "env": env,
    }
    if sys.platform == "win32":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    else:
        # Своя process group: killpg снимет и внуков.
        popen_kwargs["start_new_session"] = True
    try:
        proc = subprocess.Popen(cmd, **popen_kwargs)
    except Exception as exc:  # noqa: BLE001 — сбой запуска не роняет GC
        logger.warning("failed to start '%s' in %s: %s", " ".join(cmd), cwd, exc)
        return None
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        return subprocess.CompletedProcess(cmd, proc.returncode, stdout, stderr)
    except subprocess.TimeoutExpired:
        logger.warning(
            "'%s' exceeded %.1fs in %s; killing process tree (pid=%s)",
            " ".join(cmd),
            timeout,
            cwd,
            proc.pid,
        )
        _terminate_tree(proc)
        _reap_after_timeout(proc)
        return None
    except Exception as exc:  # noqa: BLE001 — сбой команды не роняет GC
        logger.warning("'%s' failed in %s: %s", " ".join(cmd), cwd, exc)
        return None


class WorktreeGC:
    """Управление жизненным циклом и сборка мусора для git-worktrees."""

    @staticmethod
    def list_worktrees(
        repo_dir: Path | str, timeout_sec: float | None = None
    ) -> list[dict[str, str]]:
        """Возвращает список зарегистрированных git worktrees."""
        cwd = Path(repo_dir).resolve()
        timeout = timeout_sec if timeout_sec is not None else LIST_TIMEOUT_SEC
        res = _run_bounded(
            ["git", "worktree", "list", "--porcelain"], cwd, timeout, env=_git_env()
        )
        if res is None or res.returncode != 0:
            return []

        worktrees: list[dict[str, str]] = []
        current: dict[str, str] = {}
        for line in res.stdout.splitlines():
            line = line.strip()
            if not line:
                if current and "worktree" in current:
                    worktrees.append(current)
                current = {}
                continue
            if line.startswith("worktree "):
                current["worktree"] = line.removeprefix("worktree ").strip()
            elif line.startswith("HEAD "):
                current["head"] = line.removeprefix("HEAD ").strip()
            elif line.startswith("branch "):
                current["branch"] = line.removeprefix("branch ").strip()
        if current and "worktree" in current:
            worktrees.append(current)
        return worktrees

    @classmethod
    def cleanup_task_worktrees(
        cls,
        repo_dir: Path | str,
        task_id: str,
        budget_sec: float | None = None,
    ) -> list[str]:
        """Удаляет все worktrees, ассоциированные с задачей или её подзадачами.

        Суммарное время list/remove/prune ограничено ``budget_sec`` (по
        умолчанию env CHRONOS_WORKTREE_GC_BUDGET, 10 с): хвост финализации
        не может заблокировать ответ MCP-сервера.
        """
        cwd = Path(repo_dir).resolve()
        deadline = time.monotonic() + (
            budget_sec if budget_sec and budget_sec > 0 else worktree_gc_budget_sec()
        )
        env = _git_env()
        cleaned: list[str] = []
        short_id = task_id[:8]

        all_wt = cls.list_worktrees(cwd, timeout_sec=_remaining(deadline, LIST_TIMEOUT_SEC))
        for wt in all_wt:
            wt_path_str = wt.get("worktree", "")
            wt_branch = wt.get("branch", "")
            # Ищем совпадение по short_id в пути worktree или имени ветки
            is_match = (
                (short_id in wt_path_str and ".talos" in wt_path_str)
                or f"feat/{short_id}" in wt_branch
                or f"-{short_id}" in wt_path_str
            )
            if not is_match:
                continue

            # Нельзя удалять основной корень репозитория
            if Path(wt_path_str).resolve() == cwd:
                continue

            res = _run_bounded(
                ["git", "worktree", "remove", "--force", wt_path_str],
                cwd,
                _remaining(deadline, REMOVE_TIMEOUT_SEC),
                env=env,
            )
            if res is None:
                continue
            if res.returncode == 0:
                cleaned.append(wt_path_str)
            else:
                logger.warning(
                    "worktree remove failed for %s: %s", wt_path_str, res.stderr.strip()
                )

        _run_bounded(
            ["git", "worktree", "prune"],
            cwd,
            _remaining(deadline, PRUNE_TIMEOUT_SEC),
            env=env,
        )
        return cleaned

    @classmethod
    def prune_stale_worktrees(
        cls,
        repo_dir: Path | str,
        max_age_seconds: int = 86400,
        budget_sec: float | None = None,
    ) -> list[str]:
        """Очищает осиротевшие worktrees старше max_age_seconds (дефолт 24ч)."""
        cwd = Path(repo_dir).resolve()
        talos_wt_dir = cwd / ".talos" / "worktrees"
        if not talos_wt_dir.is_dir():
            return []

        deadline = time.monotonic() + (
            budget_sec if budget_sec and budget_sec > 0 else worktree_gc_budget_sec()
        )
        env = _git_env()
        now = time.time()
        pruned: list[str] = []
        for child in talos_wt_dir.iterdir():
            if not child.is_dir():
                continue
            try:
                mtime = child.stat().st_mtime
                if (now - mtime) > max_age_seconds:
                    res = _run_bounded(
                        ["git", "worktree", "remove", "--force", str(child)],
                        cwd,
                        _remaining(deadline, REMOVE_TIMEOUT_SEC),
                        env=env,
                    )
                    if res is not None and res.returncode == 0:
                        pruned.append(str(child))
            except Exception as exc:  # noqa: BLE001 — один worktree не роняет GC
                logger.warning("stale worktree prune failed for %s: %s", child, exc)

        _run_bounded(
            ["git", "worktree", "prune"],
            cwd,
            _remaining(deadline, PRUNE_TIMEOUT_SEC),
            env=env,
        )
        return pruned
