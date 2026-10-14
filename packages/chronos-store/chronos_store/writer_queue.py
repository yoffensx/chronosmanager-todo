"""Single-Writer Queue & Lock для SQLite (Single-Writer Pattern).

Гарантирует, что любые мутирующие транзакции выполняются строго сериализованно,
исключая 'database is locked' при конкурентных запросах из параллельных потоков.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any, TypeVar

T = TypeVar("T")


class SqliteWriteQueue:
    """Потокобезопасный сериализатор записи SQLite."""

    _lock = threading.RLock()

    @classmethod
    @contextmanager
    def serialized_write(cls, timeout: float = 30.0) -> Iterator[None]:
        """Контекстный менеджер для монопольного захвата права на запись."""
        acquired = cls._lock.acquire(timeout=timeout)
        if not acquired:
            raise TimeoutError(
                f"SqliteWriteQueue: не удалось захватить блокировку записи за {timeout}с"
            )
        try:
            yield
        finally:
            cls._lock.release()

    @classmethod
    def execute_write(cls, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        """Синхронное выполнение функции записи в сериализованном контуре."""
        with cls.serialized_write():
            return fn(*args, **kwargs)
