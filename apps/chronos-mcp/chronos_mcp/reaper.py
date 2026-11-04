"""Фоновый reaper Chronos MCP: периодический сброс stale In Progress → Ready.

Store-рeper (`store.reap_stale_tasks`) дёргается сейчас только при старте
(`_init_db`) и на claim-пути `get_context` — протухшие лизы висят, пока
агент не позовёт контекст. Фоновый цикл закрывает дыру: каждые
CHRONOS_REAP_INTERVAL_SEC секунд (дефолт 300; 0 — выкл) выполняет тот же
детерминированный `reap_stale_tasks` и пишет итог в stderr-лог
(logger="chronos.reaper", виден при CHRONOS_LOG_LEVEL=INFO); события
`task_reaped` lifecycle-слой кладёт в outbox сам.

Инварианты:
  • тот же код сброса, что и ручной путь (SqliteLifecycle) — без новой
    семантики stale;
  • fail-open: сбой прогона логируется, цикл продолжается;
  • отмена таски (shutdown) — штатный выход.
"""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Callable

logger = logging.getLogger("chronos.reaper")

_DEFAULT_INTERVAL_SEC = 300


def reap_interval_sec() -> int:
    """Интервал фонового reaper из CHRONOS_REAP_INTERVAL_SEC; 0 — выкл."""
    raw = os.environ.get("CHRONOS_REAP_INTERVAL_SEC", "").strip()
    try:
        value = int(raw)
    except ValueError:
        return _DEFAULT_INTERVAL_SEC
    return max(0, value)


async def run_reaper_loop(
    store_factory: Callable[[], object],
    interval_sec: int | None = None,
    max_stale_seconds: int = 3600,
) -> None:
    """Цикл reaper: сон → reap_stale_tasks → лог; отмена — штатный выход.

    Контракт:
        store_factory — провайдер стора (get_store); interval_sec — явный
        интервал тестов (None — env); max_stale_seconds — окно staleness
        (как у claim-пути get_context).

    Invariants:
        • interval <= 0 — цикл не работает (выключено явно или по env).
        • Любой сбой прогона глотается с логом — фоновая задача не умирает.
    """
    interval = interval_sec if interval_sec is not None else reap_interval_sec()
    if interval <= 0:
        logger.info("reaper: выключен (CHRONOS_REAP_INTERVAL_SEC=0)")
        return
    logger.info("reaper: запущен, интервал %ss (stale window %ss)", interval, max_stale_seconds)
    while True:
        await asyncio.sleep(interval)
        try:
            reaped = store_factory().reap_stale_tasks(max_stale_seconds=max_stale_seconds)  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001 — fail-open фоновой задачи
            logger.warning("reaper: сбой прогона", exc_info=True)
            continue
        if reaped:
            ids = [str(r.get("id", "?")) for r in reaped]
            logger.info("reaper: вернул %d stale-карточек в Ready: %s", len(reaped), ids)
