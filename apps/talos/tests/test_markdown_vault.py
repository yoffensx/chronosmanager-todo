import tempfile
import unittest
from pathlib import Path

from talos.storage.markdown_vault import MarkdownVaultTaskStore


class TestMarkdownVault(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.vault_dir = Path(self.tmp_dir.name)
        self.store = MarkdownVaultTaskStore(self.vault_dir)

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_create_and_read_card(self):
        task_file = self.vault_dir / "In Progress" / "TASK-001.md"
        content = """---
id: TASK-001
title: Build crypto core
status: In Progress
priority: high
gates:
  - unit_tests
invariants:
  - Zero allocation
---
# Detailed Specification
Here is the core logic.

## Checklist
- [ ] Implement hashing
- [ ] Implement signature
"""
        task_file.write_text(content, encoding="utf-8")

        card = self.store.get_task("TASK-001")
        self.assertIsNotNone(card)
        self.assertEqual(card.title, "Build crypto core")
        self.assertEqual(len(card.subtasks), 2)
        self.assertFalse(card.subtasks[0].done)

        # Update subtask without touching FS directly
        ok = self.store.update_subtask("TASK-001", "Implement hashing", done=True)
        self.assertTrue(ok)

        reloaded = self.store.get_task("TASK-001")
        self.assertTrue(reloaded.subtasks[0].done)
        self.assertFalse(reloaded.subtasks[1].done)

    def test_seven_kanban_columns_and_moves(self):
        # Проверяем, что созданы все 7 папок
        for col in ["Triage", "Todo", "Ready", "In Progress", "Blocked", "Review", "Done"]:
            self.assertTrue((self.vault_dir / col).is_dir(), f"Папка {col} должна существовать")

        # Создаем задачу в Triage
        triage_file = self.vault_dir / "Triage" / "IDEA-1.md"
        triage_file.write_text("---\nid: IDEA-1\ntitle: New Feature\nstatus: Triage\n---\nSpec", encoding="utf-8")

        card = self.store.get_task("IDEA-1")
        self.assertIsNotNone(card)
        self.assertEqual(card.status, "Triage")

        # Перемещаем Triage -> Ready -> In Progress -> Blocked -> Done
        self.assertTrue(self.store.set_task_status("IDEA-1", "Ready"))
        self.assertTrue((self.vault_dir / "Ready" / "IDEA-1.md").exists())
        self.assertFalse((self.vault_dir / "Triage" / "IDEA-1.md").exists())

        self.assertTrue(self.store.set_task_status("IDEA-1", "Blocked"))
        self.assertTrue((self.vault_dir / "Blocked" / "IDEA-1.md").exists())

        summary = self.store.get_kanban_summary()
        self.assertEqual(summary["Blocked"], 1)
        self.assertEqual(summary["Triage"], 0)


if __name__ == "__main__":
    unittest.main()
