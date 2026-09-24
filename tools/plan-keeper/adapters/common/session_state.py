#!/usr/bin/env python3
"""session_state.py — адаптер SessionState: детерминированный снимок состояния репозитория из git.

Анти-галлюцинационный фундамент Plan Keeper: факты «ветка / последний коммит /
незакоммиченные файлы» собираются напрямую из git (никак не из вывода модели) и
инъецируются в контекст сессии, чтобы модель не выдумывала состояние репозитория.

Контракт:
    * все функции fail-soft: вне git-репозитория или при ошибке git возвращается
      {"is_git": False} — рендерер тогда не печатает блок вовсе;
    * сборка данных — только read-only команды git (status/rev-parse/log);
    * cwd передаёт вызывающий (payload.cwd хука), не определяется здесь.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ограничения снимка (хук должен оставаться быстрым).
_MAX_DIRTY_FILES = 8
_GIT_TIMEOUT = 5

_CREATIONFLAGS = (
    subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
)


def _git(cwd: str, *args: str) -> Optional[str]:
    """Выполняет read-only git-команду; None при любой ошибке (fail-soft)."""
    try:
        result = subprocess.run(
            ["git", "-C", cwd, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="ignore",
            timeout=_GIT_TIMEOUT,
            creationflags=_CREATIONFLAGS,
            check=False,
        )
        if result.returncode != 0:
            return None
        return result.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def collect(cwd: str, max_files: int = _MAX_DIRTY_FILES) -> dict[str, Any]:
    """Собирает снимок состояния репозитория в cwd.

    Контракт:
        args:
            cwd:       рабочий каталог клиента (payload.cwd хука);
            max_files: сколько «грязных» путей включить в снимок.
        returns:
            {"is_git": bool, "branch": str, "last_commit": str,
             "dirty_count": int, "dirty_files": [str, ...]}.
            Для не-git-каталога — {"is_git": False} (остальные ключи пустые).
    """
    empty: dict[str, Any] = {
        "is_git": False,
        "branch": "",
        "last_commit": "",
        "dirty_count": 0,
        "dirty_files": [],
    }
    if not cwd or not Path(cwd).is_dir():
        return empty
    branch = _git(cwd, "rev-parse", "--abbrev-ref", "HEAD")
    if branch is None:
        return empty
    last_commit = _git(cwd, "log", "-1", "--pretty=%h %s") or ""
    status_raw = _git(cwd, "status", "--porcelain") or ""
    dirty_lines = [line for line in status_raw.splitlines() if line.strip()]
    dirty_files = [line[3:].strip() for line in dirty_lines[:max_files]]
    return {
        "is_git": True,
        "branch": branch,
        "last_commit": last_commit,
        "dirty_count": len(dirty_lines),
        "dirty_files": dirty_files,
    }


def recent_commits(cwd: str, since: str = "6 hours ago", limit: int = 10) -> list[str]:
    """Список свежих коммитов ветки в формате «- <hash> <subject>» (для журнала).

    Контракт:
        args:
            since: окно git-log (человеческий формат, напр. "6 hours ago");
            limit: максимум записей.
        returns:
            Список строк; пустой список вне git или без свежих коммитов.
    """
    raw = _git(
        cwd, "log", f"--since={since}", f"--max-count={limit}", "--pretty=- %h %s"
    )
    if not raw:
        return []
    return [line for line in raw.splitlines() if line.strip()]
