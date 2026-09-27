#!/usr/bin/env python3
"""agent_guard.py — Модуль атомарного отката и снапшотов состояния кодовой базы перед сессиями агентов.

Поддерживает Hexagonal Architecture:
  - Чистое ядро управления снапшотами (RepoSnapshot, Guard logic).
  - Порт абстракции команд Git (GitRunnerPort).
  - Адаптер реальных вызовов subprocess (SubprocessGitRunner).
  - Контекстный менеджер guarded_session для безопасного выполнения блоков с автооткатом.
"""

from __future__ import annotations

import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass


def _safe_log(msg: str) -> None:
    """Безопасный вывод сообщений с поддержкой любых терминалов и кодировок."""
    try:
        print(msg)
    except (UnicodeEncodeError, OSError):
        try:
            print(msg.encode("ascii", errors="replace").decode("ascii"))
        except (UnicodeEncodeError, OSError):
            pass


@dataclass(frozen=True)
class RepoSnapshot:
    """Неизменяемый снимок состояния репозитория."""

    repo_path: str
    base_commit: str
    stash_ref: str | None = None


@runtime_checkable
class GitRunnerPort(Protocol):
    """Порт абстракции выполнения команд Git."""

    def check_output(self, args: list[str], cwd: str) -> str:
        """Выполняет команду Git и возвращает stdout (strip)."""
        ...

    def run(
        self, args: list[str], cwd: str, check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        """Выполняет команду Git с проверкой кода возврата."""
        ...


class SubprocessGitRunner:
    """Адаптер реальных системных вызовов Git через subprocess."""

    def check_output(self, args: list[str], cwd: str) -> str:
        return subprocess.check_output(
            ["git", *args], cwd=cwd, text=True, encoding="utf-8", errors="replace"
        ).strip()

    def run(
        self, args: list[str], cwd: str, check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["git", *args],
            cwd=cwd,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=check,
            capture_output=True,
        )


class GitSafetyGuard:
    """Обеспечивает создание чекпоинта и атомарный откат при провале гейтов."""

    def __init__(self, repo_path: str, runner: GitRunnerPort | None = None) -> None:
        self.repo_path = repo_path
        self.runner = runner or SubprocessGitRunner()

    def create_checkpoint(self) -> RepoSnapshot:
        """Фиксирует текущий HEAD и незакоммиченные изменения перед началом работы."""
        head = self.runner.check_output(["rev-parse", "HEAD"], cwd=self.repo_path)

        # Если есть грязные файлы, создаем скрытый git stash без перетирания рабочего каталога
        status = self.runner.check_output(["status", "--porcelain"], cwd=self.repo_path)
        stash_ref: str | None = None
        if status:
            raw_stash = self.runner.check_output(
                ["stash", "create"], cwd=self.repo_path
            )
            stash_ref = raw_stash if raw_stash else None

        return RepoSnapshot(
            repo_path=self.repo_path, base_commit=head, stash_ref=stash_ref
        )

    def rollback(self, snapshot: RepoSnapshot, reason: str) -> None:
        """Откатывает репозиторий к исходному чекпоинту, очищая сломанные агентом правки."""
        _safe_log(f"[GitSafetyGuard] ⚠️ Инициирован откат изменений: {reason}")
        # Жесткий сброс рабочего дерева и индекса к base_commit
        self.runner.run(
            ["reset", "--hard", snapshot.base_commit], cwd=self.repo_path, check=True
        )
        self.runner.run(["clean", "-fd"], cwd=self.repo_path, check=True)

        # Если были незакоммиченные пользовательские файлы до сессии — восстанавливаем
        if snapshot.stash_ref:
            self.runner.run(
                ["stash", "apply", snapshot.stash_ref], cwd=self.repo_path, check=True
            )

        _safe_log(
            "[GitSafetyGuard] ✅ Репозиторий успешно возвращен в исходное состояние."
        )

    @contextmanager
    def guarded_session(
        self, reason_on_failure: str = "Gates failed"
    ) -> Iterator[RepoSnapshot]:
        """Контекстный менеджер безопасной агентной сессии с автооткатом при ошибках."""
        snapshot = self.create_checkpoint()
        try:
            yield snapshot
        except Exception as exc:
            self.rollback(snapshot, f"{reason_on_failure}: {exc}")
            raise
