import tempfile
import time
import unittest
from pathlib import Path

from talos.core.lock_manager import LockManager


class TestLockManager(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lock_file = Path(self.tmp.name) / "locks.json"
        self.lm = LockManager(lock_file=self.lock_file, default_ttl_sec=3600)

    def tearDown(self):
        self.tmp.cleanup()

    def test_acquire_and_release(self):
        ok, err = self.lm.acquire_lock("TASK-1", session_id="antigravity-1", agent_name="antigravity")
        self.assertTrue(ok)
        self.assertIsNone(err)

        # Другая сессия пытается взять ту же задачу
        ok2, err2 = self.lm.acquire_lock("TASK-1", session_id="opencode-1", agent_name="opencode")
        self.assertFalse(ok2)
        self.assertIn("уже залочена", err2)

        # Та же сессия продлевает
        ok3, err3 = self.lm.acquire_lock("TASK-1", session_id="antigravity-1", agent_name="antigravity")
        self.assertTrue(ok3)

        # Релиз
        self.lm.release_lock("TASK-1", session_id="antigravity-1")

        # Теперь opencode может взять задачу
        ok4, err4 = self.lm.acquire_lock("TASK-1", session_id="opencode-1", agent_name="opencode")
        self.assertTrue(ok4)
        self.assertIsNone(err4)

    def test_expired_lease(self):
        # Лок на 0.1 секунды
        self.lm.acquire_lock("TASK-EXPIRED", session_id="dead-session", agent_name="dead", ttl_sec=1)
        # Имитируем истечение
        self.lm.locks["TASK-EXPIRED"].expires_at = time.time() - 10
        self.lm._save()

        # Новый агент должен успешно перехватить протухший лок
        ok, err = self.lm.acquire_lock("TASK-EXPIRED", session_id="new-session", agent_name="alive")
        self.assertTrue(ok)
        self.assertIsNone(err)


if __name__ == "__main__":
    unittest.main()
