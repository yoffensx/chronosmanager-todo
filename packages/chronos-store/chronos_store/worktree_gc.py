"""Git Worktree Garbage Collector & Lifecycle Pruner (ADR-0013 / ADR-0014).

Очищает изолированные рабочие деревья (.talos/worktrees/) после финализации
задач, предотвращая дескрипторные утечки и исчерпание дискового пространства.
"""

from __future__ import annotations

import logging
import subprocess
import time
from pathlib import Path

logger = logging.getLogger("chronos.worktree_gc")


class WorktreeGC:
    """Управление жизненным циклом и сборка мусора для git-worktrees."""

    @staticmethod
    def list_worktrees(repo_dir: Path | str) -> list[dict[str, str]]:
        """Возвращает список зарегистрированных git worktrees."""
        cwd = Path(repo_dir).resolve()
        try:
            res = subprocess.run(
                ["git", "worktree", "list", "--porcelain"],
                cwd=str(cwd),
                capture_output=True,
                text=True,
                check=False,
                timeout=5.0,
            )
            if res.returncode != 0:
                return []
        except Exception as exc:
            logger.warning("git worktree list failed in %s: %s", cwd, exc)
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
    def cleanup_task_worktrees(cls, repo_dir: Path | str, task_id: str) -> list[str]:
        """Удаляет все worktrees, ассоциированные с задачей или её подзадачами."""
        cwd = Path(repo_dir).resolve()
        cleaned: list[str] = []
        short_id = task_id[:8]

        all_wt = cls.list_worktrees(cwd)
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

            try:
                subprocess.run(
                    ["git", "worktree", "remove", "--force", wt_path_str],
                    cwd=str(cwd),
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=5.0,
                )
                cleaned.append(wt_path_str)
            except Exception as exc:
                logger.warning("worktree remove failed for %s: %s", wt_path_str, exc)

        try:
            subprocess.run(
                ["git", "worktree", "prune"],
                cwd=str(cwd),
                capture_output=True,
                text=True,
                check=False,
                timeout=5.0,
            )
        except Exception as exc:
            logger.warning("git worktree prune failed: %s", exc)

        return cleaned

    @classmethod
    def prune_stale_worktrees(cls, repo_dir: Path | str, max_age_seconds: int = 86400) -> list[str]:
        """Очищает осиротевшие worktrees старше max_age_seconds (дефолт 24ч)."""
        cwd = Path(repo_dir).resolve()
        talos_wt_dir = cwd / ".talos" / "worktrees"
        if not talos_wt_dir.is_dir():
            return []

        now = time.time()
        pruned: list[str] = []
        for child in talos_wt_dir.iterdir():
            if not child.is_dir():
                continue
            try:
                mtime = child.stat().st_mtime
                if (now - mtime) > max_age_seconds:
                    subprocess.run(
                        ["git", "worktree", "remove", "--force", str(child)],
                        cwd=str(cwd),
                        capture_output=True,
                        text=True,
                        check=False,
                    )
                    pruned.append(str(child))
            except Exception as exc:
                logger.warning("stale worktree prune failed for %s: %s", child, exc)

        try:
            subprocess.run(
                ["git", "worktree", "prune"],
                cwd=str(cwd),
                capture_output=True,
                text=True,
                check=False,
            )
        except Exception as exc:
            logger.warning("git worktree prune failed: %s", exc)

        return pruned
