"""Chronos Store — единственный SSOT-доступ к Chronos SQLite (todo.db приложения chronosmanager).

Доменные типы (entities), адаптер ChronosTaskStore и вшитая копия миграций
(байт-паритет с chronosmanager — tests/test_schema_parity.py в приложении).
"""

from chronos_store.chronos_sqlite import (
    BOARD_ALIASES,
    ChronosTaskStore,
    normalize_board_name,
)
from chronos_store.conditional_finalize import (
    FinalizeRequest,
    get_receipt_by_key,
    run_conditional_finalize,
)
from chronos_store.entities import BaseTaskStore, Subtask, TaskCard
from chronos_store.sqlite_schema import (
    CANONICAL_BOARDS,
    DISSOLVED_BOARDS,
    DOMAIN_BOARDS_HINT,
)

__all__ = [
    "BOARD_ALIASES",
    "BaseTaskStore",
    "CANONICAL_BOARDS",
    "ChronosTaskStore",
    "DISSOLVED_BOARDS",
    "DOMAIN_BOARDS_HINT",
    "FinalizeRequest",
    "Subtask",
    "TaskCard",
    "get_receipt_by_key",
    "normalize_board_name",
    "run_conditional_finalize",
]
