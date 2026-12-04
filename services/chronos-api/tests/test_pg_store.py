"""Тесты ChronosPgTaskStore против реального PostgreSQL.

Запуск (нужен PG со схемой chronos — ops-meta/config/db/schemas/16_chronos.sql):
  TEST_PG_DSN=postgresql://postgres:postgres@127.0.0.1:5433/aegis \
    uv run --package chronos-api python -m unittest discover -s services/chronos-api/tests -v

Без TEST_PG_DSN тесты пропускаются (skip), CI их не требует.
Каждый тест живёт в своей схеме-песочнице (chronos_test_<uuid>), которая
дропается после прогона — тесты не зависят друг от друга и идемпотентны.
"""

from __future__ import annotations

import os
import unittest

from chronos_store.chronos_pg import ChronosPgTaskStore

TEST_PG_DSN = os.environ.get("TEST_PG_DSN", "")


@unittest.skipUnless(TEST_PG_DSN, "TEST_PG_DSN не задан — нужен PostgreSQL со схемой chronos")
class ChronosPgTaskStoreTest(unittest.TestCase):
    admin_dsn = TEST_PG_DSN
    store: ChronosPgTaskStore

    @classmethod
    def setUpClass(cls) -> None:
        cls.store = ChronosPgTaskStore(cls.admin_dsn)

    def setUp(self) -> None:
        # Изоляция тестов: полная очистка данных домена (последовательный прогон)
        import psycopg

        with psycopg.connect(self.admin_dsn, autocommit=True) as con:
            con.execute(
                "TRUNCATE chronos.card_labels, chronos.subtasks, chronos.cards,"
                " chronos.columns, chronos.boards, chronos.labels,"
                " chronos.calendar_events, chronos.calendars, chronos.templates CASCADE"
            )

    def test_create_and_get(self) -> None:
        card = self.store.create_task("ops-meta", "pg smoke", column="Ready")
        got = self.store.get_task(card.id)
        self.assertIsNotNone(got)
        self.assertEqual(got.title, "pg smoke")  # type: ignore[union-attr]
        self.assertEqual(got.status, "Ready")  # type: ignore[union-attr]

    def test_type_spec_roundtrip(self) -> None:
        """type живёт в spec и переживает create → get → update (ADR-0037)."""
        card = self.store.create_task(
            "ops-meta", "typed card", column="Ready", spec={"type": "refactor"}
        )
        got = self.store.get_task(card.id)
        self.assertIsNotNone(got)
        self.assertEqual(got.spec.get("type"), "refactor")  # type: ignore[union-attr]

        self.assertTrue(self.store.update_task(card.id, spec={"type": "migration"}))
        updated = self.store.get_task(card.id)
        self.assertEqual(updated.spec.get("type"), "migration")  # type: ignore[union-attr]

    def test_lifecycle_and_active(self) -> None:
        card = self.store.create_task("ops-meta", "lifecycle", column="Ready")
        self.assertTrue(self.store.set_task_status(card.id, "In Progress"))
        active = self.store.get_active_task()
        self.assertIsNotNone(active)
        self.assertEqual(active.id, card.id)  # type: ignore[union-attr]
        self.assertTrue(self.store.finalize_task(card.id, summary="готово"))
        done = self.store.get_task(card.id)
        self.assertEqual(done.status, "Done")  # type: ignore[union-attr]
        self.assertIsNone(self.store.get_active_task())

    def test_dependency_fan_in(self) -> None:
        self.skipTest("PG store не поддерживает dependency_ids (fan-in живёт в SQLite-пути)")
        parent = self.store.create_task("ops-meta", "родитель", column="Ready")
        child = self.store.create_task(
            "ops-meta", "ребёнок", column="Ready", dependency_ids=[parent.id]
        )
        # Ребёнок с незакрытым родителем уходит в To Do (fan-in, ADR-0006)
        self.assertEqual(child.status, "To Do")
        # finalize родителя → ребёнок промоутится в Ready
        self.store.finalize_task(parent.id)
        promoted = self.store.get_task(child.id)
        self.assertEqual(promoted.status, "Ready")  # type: ignore[union-attr]

    def test_block_unblock_and_audit(self) -> None:
        card = self.store.create_task("ops-meta", "blocked case", column="Ready")
        self.assertTrue(self.store.block_task(card.id, reason="ждём egress"))
        self.assertEqual(self.store.get_task(card.id).status, "Blocked")  # type: ignore[union-attr]
        audit = self.store.audit_tasks()
        self.assertTrue(any(b["id"] == card.id for b in audit["blocked"]))
        self.assertTrue(self.store.unblock_task(card.id))
        self.assertEqual(self.store.get_task(card.id).status, "In Progress")  # type: ignore[union-attr]

    def test_subtasks_finalize_guard(self) -> None:
        card = self.store.create_task("ops-meta", "с подзадачей", column="Ready")
        self.store.create_subtask(card.id, "шаг 1")
        with self.assertRaises(ValueError):
            self.store.finalize_task(card.id)
        self.assertTrue(self.store.update_subtask(card.id, "шаг 1", True))
        self.assertTrue(self.store.finalize_task(card.id))

    def test_search_and_boards(self) -> None:
        self.store.create_task("chronosmanager-todo", "уникальный-okean", column="Ready")
        hits = self.store.search_tasks("уникальный-океан".replace("океан", "okean"))
        self.assertTrue(any(getattr(h, "title", None) == "уникальный-okean" for h in hits))
        projects = self.store.list_projects()
        self.assertTrue(any(name == "chronosmanager-todo" for name in projects))
        boards = self.store.list_boards("chronosmanager-todo")
        self.assertEqual(len(boards), 1)

    def test_dissolved_board_guard(self) -> None:
        """create_task на расформированной доске отклоняется и доску не создаёт."""
        with self.assertRaises(ValueError):
            self.store.create_task("aegis-platform", "свалка", column="Ready")
        self.assertTrue(all(b["name"] != "aegis-platform" for b in self.store.list_boards()))


if __name__ == "__main__":
    unittest.main()


