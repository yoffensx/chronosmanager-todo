"""Chronos Store — единственный SSOT-доступ к Chronos SQLite (todo.db приложения chronosmanager).

Доменные типы (entities), адаптер ChronosTaskStore и вшитая копия миграций
(байт-паритет с chronosmanager — tests/test_schema_parity.py в приложении).
"""

from chronos_store.entities import BaseTaskStore, Subtask, TaskCard

__all__ = ["BaseTaskStore", "Subtask", "TaskCard"]
