#!/usr/bin/env python3
"""Тесты для модуля agent_guard (GitSafetyGuard & RepoSnapshot)."""

import subprocess
import sys
import unittest
from pathlib import Path

# Добавляем родительский каталог agent-guard в sys.path
_AGENT_GUARD_DIR = Path(__file__).resolve().parent.parent
if str(_AGENT_GUARD_DIR) not in sys.path:
    sys.path.insert(0, str(_AGENT_GUARD_DIR))

from agent_guard import GitSafetyGuard, RepoSnapshot


class MockGitRunner:
    """Mock-адаптер для 100% in-memory тестирования GitSafetyGuard."""

    def __init__(
        self, head: str = "abc1234", status: str = "", stash_create_res: str = ""
    ):
        self.head = head
        self.status = status
        self.stash_create_res = stash_create_res
        self.calls: list[tuple[str, list[str], str]] = []

    def check_output(self, args: list[str], cwd: str) -> str:
        self.calls.append(("check_output", args, cwd))
        if args == ["rev-parse", "HEAD"]:
            return self.head
        elif args == ["status", "--porcelain"]:
            return self.status
        elif args == ["stash", "create"]:
            return self.stash_create_res
        return ""

    def run(
        self, args: list[str], cwd: str, check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        self.calls.append(("run", args, cwd))
        return subprocess.CompletedProcess(
            args=["git", *args], returncode=0, stdout="", stderr=""
        )


class TestGitSafetyGuard(unittest.TestCase):
    def test_checkpoint_clean_repo(self):
        mock_runner = MockGitRunner(head="commit_aaa", status="")
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)

        snapshot = guard.create_checkpoint()

        self.assertEqual(snapshot.repo_path, "/fake/repo")
        self.assertEqual(snapshot.base_commit, "commit_aaa")
        self.assertIsNone(snapshot.stash_ref)
        self.assertEqual(
            mock_runner.calls,
            [
                ("check_output", ["rev-parse", "HEAD"], "/fake/repo"),
                ("check_output", ["status", "--porcelain"], "/fake/repo"),
            ],
        )

    def test_checkpoint_dirty_repo(self):
        mock_runner = MockGitRunner(
            head="commit_bbb", status=" M dirty_file.py", stash_create_res="stash@{0}"
        )
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)

        snapshot = guard.create_checkpoint()

        self.assertEqual(snapshot.repo_path, "/fake/repo")
        self.assertEqual(snapshot.base_commit, "commit_bbb")
        self.assertEqual(snapshot.stash_ref, "stash@{0}")
        self.assertEqual(
            mock_runner.calls,
            [
                ("check_output", ["rev-parse", "HEAD"], "/fake/repo"),
                ("check_output", ["status", "--porcelain"], "/fake/repo"),
                ("check_output", ["stash", "create"], "/fake/repo"),
            ],
        )

    def test_rollback_clean_snapshot(self):
        mock_runner = MockGitRunner(head="commit_ccc")
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)
        snapshot = RepoSnapshot(
            repo_path="/fake/repo", base_commit="commit_ccc", stash_ref=None
        )

        guard.rollback(snapshot, reason="Linter failed")

        # Должен сбросить base_commit и очистить untracked, без stash apply
        run_commands = [c[1] for c in mock_runner.calls if c[0] == "run"]
        self.assertEqual(
            run_commands, [["reset", "--hard", "commit_ccc"], ["clean", "-fd"]]
        )

    def test_rollback_dirty_snapshot_restores_stash(self):
        mock_runner = MockGitRunner(head="commit_ddd")
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)
        snapshot = RepoSnapshot(
            repo_path="/fake/repo", base_commit="commit_ddd", stash_ref="stash@{1}"
        )

        guard.rollback(snapshot, reason="Test suite failed")

        run_commands = [c[1] for c in mock_runner.calls if c[0] == "run"]
        self.assertEqual(
            run_commands,
            [
                ["reset", "--hard", "commit_ddd"],
                ["clean", "-fd"],
                ["stash", "apply", "stash@{1}"],
            ],
        )

    def test_guarded_session_success(self):
        mock_runner = MockGitRunner(head="commit_eee")
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)

        with guard.guarded_session("Check gates") as snap:
            self.assertEqual(snap.base_commit, "commit_eee")

        # При успехе rollback НЕ вызывается
        run_commands = [c[0] for c in mock_runner.calls if c[0] == "run"]
        self.assertEqual(run_commands, [])

    def test_guarded_session_failure_triggers_rollback(self):
        mock_runner = MockGitRunner(
            head="commit_fff", status=" M broken.py", stash_create_res="stash_ref_1"
        )
        guard = GitSafetyGuard("/fake/repo", runner=mock_runner)

        with (
            self.assertRaises(RuntimeError),
            guard.guarded_session("Gate failure reason"),
        ):
            raise RuntimeError("Tests crashed!")

        # Rollback был вызван и применил stash
        run_commands = [c[1] for c in mock_runner.calls if c[0] == "run"]
        self.assertEqual(
            run_commands,
            [
                ["reset", "--hard", "commit_fff"],
                ["clean", "-fd"],
                ["stash", "apply", "stash_ref_1"],
            ],
        )


if __name__ == "__main__":
    unittest.main()
