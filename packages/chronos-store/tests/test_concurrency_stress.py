"""Concurrency Chaos Stress Suite — тестирование надежности SQLite под жесткой параллельной нагрузкой.

Эмулирует 10 параллельных воркеров, одновременно выполняющих сотни мутаций
(create_task, create_subtask, update_subtask, acquire_lease, renew_lease, reaper, finalize_task).
Гарантирует отсутствие 'database is locked' и согласованность хранилища.
"""

from __future__ import annotations

import concurrent.futures
from pathlib import Path

import pytest

from chronos_store.chronos_sqlite import ChronosTaskStore


@pytest.fixture
def store(tmp_path: Path) -> ChronosTaskStore:
    db_file = tmp_path / "stress_concurrency.db"
    return ChronosTaskStore(db_file)


def test_concurrency_chaos_parallel_workers(store: ChronosTaskStore) -> None:
    """10 параллельных потоков непрерывно бомбят хранилище транзакциями записи и чтения."""
    num_workers = 10
    tasks_per_worker = 15
    errors: list[Exception] = []

    def worker_job(worker_id: int) -> None:
        try:
            for i in range(tasks_per_worker):
                title = f"[worker-{worker_id}] Task {i}: Concurrent step execution"
                # 1. Создание задачи
                card = store.create_task(
                    project="talos",
                    title=title,
                    description="## 🎯 Цель и контекст\nПроверка параллелизма без дедлоков\n\n## 📂 Скоуп (файлы и модули)\n- tests/\n\n## ✅ Критерии сдачи (DoD)\n- pass\n\n## 🛡️ Ограничения и инварианты\n- no deadlock",
                    priority="high",
                    column="Ready",
                )
                tid = card.id

                # 2. Создание подзадач
                s1 = store.create_subtask(
                    tid, f"[core] Subtask 1 for worker {worker_id} iteration {i}: tests passed"
                )
                s2 = store.create_subtask(
                    tid, f"[test] Subtask 2 for worker {worker_id} iteration {i}: tests passed"
                )

                # 3. Захват аренды
                lease = store.acquire_lease(tid, holder=f"worker-{worker_id}")
                gen = lease.generation

                # 4. Обновление подзадачи с токеном поколения
                store.update_subtask(tid, s1.id, True, status="done", fencing_token=gen)

                # 5. Продление аренды
                store.renew_lease(tid, holder=f"worker-{worker_id}", generation=gen)

                # 6. Обновление второй подзадачи
                store.update_subtask(tid, s2.id, True, status="done", fencing_token=gen)

                # 7. Финализация задачи
                store.finalize_task(
                    tid,
                    summary=f"Worker {worker_id} completed iteration {i}",
                    force=False,
                    lease_generation=gen,
                )

                # 8. Параллельное чтение списка задач
                store.list_tasks(status="Done", project="talos")

        except Exception as exc:
            errors.append(exc)

    with concurrent.futures.ThreadPoolExecutor(max_workers=num_workers) as executor:
        futures = [executor.submit(worker_job, w) for w in range(num_workers)]
        concurrent.futures.wait(futures)

    # 0 ошибок блокировок и исключений
    assert len(errors) == 0, f"Ошибки при параллельной нагрузке: {errors}"

    # Проверка общего числа успешно созданных и закрытых задач
    with store._conn() as con:
        total_created = con.execute(
            "SELECT count(*) FROM tasks WHERE deleted_at IS NULL"
        ).fetchone()[0]
    expected_total = num_workers * tasks_per_worker
    assert total_created == expected_total

    # Проверка окна видимости DONE_KEEP_VISIBLE
    visible_done_tasks = store.list_tasks(status="Done", project="talos")
    from chronos_store.sqlite_schema import DONE_KEEP_VISIBLE

    assert len(visible_done_tasks) == DONE_KEEP_VISIBLE


def test_concurrent_read_write_with_reaper(store: ChronosTaskStore) -> None:
    """Параллельное выполнение reaper_stale_tasks на фоне активных мутаций."""
    num_threads = 6
    stop_flag = False
    errors: list[Exception] = []

    def reaper_loop() -> None:
        while not stop_flag:
            try:
                store.reap_stale_tasks(max_stale_seconds=3600)
            except Exception as e:
                errors.append(e)

    def writer_job(thread_id: int) -> None:
        try:
            for i in range(10):
                card = store.create_task(
                    "talos",
                    f"Reaper vs Writer {thread_id}-{i}",
                    column="In Progress",
                )
                store.create_subtask(
                    card.id,
                    f"[core] Step {thread_id}-{i}: src/core.py, DoD: tests green",
                )
                store.acquire_lease(card.id, holder=f"writer-{thread_id}")
        except Exception as e:
            errors.append(e)

    import threading

    reaper_thread = threading.Thread(target=reaper_loop)
    reaper_thread.start()

    with concurrent.futures.ThreadPoolExecutor(max_workers=num_threads) as executor:
        futures = [executor.submit(writer_job, t) for t in range(num_threads)]
        concurrent.futures.wait(futures)

    stop_flag = True
    reaper_thread.join(timeout=5.0)

    assert len(errors) == 0, f"Ошибки при параллельной работе reaper и writer: {errors}"
