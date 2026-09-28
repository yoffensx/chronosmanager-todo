"""Git-адаптер метаданных завершения задач (traceability).

При финализации задачи фиксирует коммит, ветку и признак «грязного» рабочего
дерева той директории, где работал агент.

Инварианты:
- fail-soft: отсутствие git или не-репозиторий возвращают None, не исключение;
- ограничение по времени: каждая команда не дольше 2 секунд.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class GitMetadata:
    """Метаданные git-состояния рабочего каталога.

    Attributes:
        commit: короткий хеш HEAD (если репозиторий найден).
        branch: имя текущей ветки.
        dirty: есть ли незакоммиченные изменения.
    """

    commit: Optional[str] = None
    branch: Optional[str] = None
    dirty: bool = False


def _run_git(args: str, cwd: str) -> str:
    result = subprocess.run(
        args,
        shell=True,
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=2,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return result.stdout.strip()


def get_git_metadata(cwd: Optional[str] = None) -> Optional[GitMetadata]:
    """Собирает метаданные git для каталога агента.

    Args:
        cwd: рабочий каталог (по умолчанию — текущий процесс).

    Returns:
        GitMetadata, либо None если ни коммит, ни ветка не определены.
    """
    directory = cwd or os.getcwd()
    try:
        commit = _run_git("git rev-parse --short HEAD", directory)
        branch = _run_git("git rev-parse --abbrev-ref HEAD", directory)
        status = _run_git("git status --porcelain", directory)
    except Exception:
        return None

    if not commit and not branch:
        return None
    return GitMetadata(commit=commit or None, branch=branch or None, dirty=bool(status))
