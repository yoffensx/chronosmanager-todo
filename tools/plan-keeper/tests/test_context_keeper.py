#!/usr/bin/env python3
"""test_context_keeper.py — тесты SessionState, Memory Keeper (журнал/nudge), drift-guard.

Запуск (standalone):
    python -X utf8 tools/plan-keeper/tests/test_context_keeper.py

Изоляция: tmp-каталоги + git-репо с локальным конфигом пользователя; env
восстанавливается в tearDown. Реальный vault и реальный $AEGIS_DATA не трогаются.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

_TOOL_ROOT = Path(__file__).resolve().parent.parent
for _dir in (_TOOL_ROOT / "core", _TOOL_ROOT / "adapters" / "common", _TOOL_ROOT):
    if str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

import formats
import journal
import session_state
from plan_keeper_cli import run_hook

from test_plan_keeper import make_fake_vault, override_env


def init_git_repo(repo: Path, commit_message: str) -> None:
    """Создаёт минимальный git-репозиторий с одним коммитом (локальный конфиг)."""
    repo.mkdir(parents=True, exist_ok=True)
    run = lambda *a: subprocess.run(
        ["git", "-C", str(repo), *a], capture_output=True, text=True, check=False
    )
    run("init", "-q")
    run("config", "user.email", "t@t")
    run("config", "user.name", "t")
    (repo / "f.txt").write_text("hello", encoding="utf-8")
    run("add", ".")
    run("commit", "-q", "-m", commit_message)


class TestSessionState(unittest.TestCase):
    """SessionState: git-факты как ground truth (анти-галлюцинация)."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_collect_on_git_repo(self) -> None:
        repo = self.root / "repo"
        init_git_repo(repo, "init commit")
        state = session_state.collect(str(repo))
        self.assertTrue(state["is_git"])
        self.assertIn(state["branch"], ("master", "main"))
        self.assertIn("init commit", state["last_commit"])
        self.assertEqual(state["dirty_count"], 0)

    def test_collect_detects_dirty_files(self) -> None:
        repo = self.root / "repo"
        init_git_repo(repo, "init commit")
        (repo / "g.txt").write_text("x", encoding="utf-8")
        state = session_state.collect(str(repo))
        self.assertEqual(state["dirty_count"], 1)
        self.assertIn("g.txt", state["dirty_files"])

    def test_collect_non_git_is_fail_soft(self) -> None:
        state = session_state.collect(str(self.root))
        self.assertFalse(state["is_git"])
        self.assertEqual(formats.session_state_block(state), "")

    def test_render_block_full_and_compact(self) -> None:
        state = {
            "is_git": True,
            "branch": "main",
            "last_commit": "abc123 fix",
            "dirty_count": 2,
            "dirty_files": ["a", "b"],
        }
        full = formats.session_state_block(state)
        compact = formats.session_state_block(state, compact=True)
        self.assertIn("main", full)
        self.assertIn("abc123", full)
        self.assertIn("a, b", full)
        self.assertIn("main", compact)
        self.assertIn("2", compact)


class TestMemoryKeeper(unittest.TestCase):
    """Memory Keeper: журнал Stop-хука и инъекция SessionStart."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.data = self.root / "aegis-data"
        self.projects = make_fake_vault(self.root / "vault")
        self.repo = self.root / "repo"
        init_git_repo(self.repo, "feat: делать хорошо")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _env(self) -> dict[str, str]:
        return {
            "AEGIS_DATA": str(self.data),
            "AEGIS_VAULT_PROJECTS": str(self.projects),
        }

    def test_write_stop_entry_and_load_recent(self) -> None:
        with override_env(self._env()):
            path = journal.write_stop_entry(
                str(self.repo), {"title": "Демо задача", "id": "test-123"}
            )
            self.assertIsNotNone(path)
            assert path is not None
            content = path.read_text(encoding="utf-8")
            self.assertIn("Демо задача", content)
            self.assertIn("test-123", content)
            self.assertIn("feat: делать хорошо", content)
            recent = journal.load_recent(self.projects, str(self.repo))
            self.assertIn("Что делали раньше", recent)
            self.assertIn("Демо задача", recent)

    def test_nudge_flow(self) -> None:
        session_id = "sess-1"
        task_file = self.root / "card.md"
        task_file.write_text("x", encoding="utf-8")
        with override_env({"AEGIS_DATA": str(self.data)}):
            for _ in range(6):
                journal.bump_edit_counter(session_id, str(task_file))
            journal.mark_nudge_if_stale(session_id, threshold=6)
            nudge = journal.consume_nudge(session_id)
            self.assertIn("карточка задачи", nudge)
            # Напоминание одноразовое: счётчик сброшен, nudge потреблён.
            self.assertEqual(journal.consume_nudge(session_id), "")


class TestDriftAndStop(unittest.TestCase):
    """Drift-guard (PostToolUse) и Stop-хук через run_hook."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.projects = make_fake_vault(self.root / "vault")
        self.data = self.root / "aegis-data"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_post_tool_use_drift_warning(self) -> None:
        with override_env(
            {
                "AEGIS_VAULT_PROJECTS": str(self.projects),
                "AEGIS_DATA": str(self.data),
            }
        ):
            output = run_hook(
                client="claude",
                event="PostToolUse",
                stdin_payload={
                    "session_id": "s-drift",
                    "cwd": str(self.root),
                    "tool_input": {"file_path": "D:/x/argus-bot/a.py"},
                },
            )
        payload = json.loads(output)
        self.assertIn(
            "DRIFT WARNING", payload["hookSpecificOutput"]["additionalContext"]
        )

    def test_post_tool_use_unknown_project_is_silent(self) -> None:
        with override_env(
            {
                "AEGIS_VAULT_PROJECTS": str(self.projects),
                "AEGIS_DATA": str(self.data),
            }
        ):
            output = run_hook(
                client="claude",
                event="PostToolUse",
                stdin_payload={
                    "session_id": "s-ok",
                    "cwd": str(self.root),
                    "tool_input": {"file_path": "D:/x/somewhere-unknown/a.py"},
                },
            )
        self.assertEqual(output, "")

    def test_stop_writes_journal_and_next_prompt_gets_nudge(self) -> None:
        env = {"AEGIS_VAULT_PROJECTS": str(self.projects), "AEGIS_DATA": str(self.data)}
        with override_env(env):
            for _ in range(6):
                run_hook(
                    client="claude",
                    event="PostToolUse",
                    stdin_payload={
                        "session_id": "s-stop",
                        "cwd": str(self.root),
                        "tool_input": {"file_path": str(self.root / "x.py")},
                    },
                )
            stop_output = run_hook(
                client="claude",
                event="Stop",
                stdin_payload={"session_id": "s-stop", "cwd": str(self.root)},
            )
            self.assertEqual(stop_output, "")  # Stop не внедряет контекст
            journal_files = list((self.data / "plan-keeper" / "journal").rglob("*.md"))
            self.assertTrue(journal_files)
            # Следующий промпт получает отложенное напоминание.
            prompt_output = run_hook(
                client="claude",
                event="UserPromptSubmit",
                stdin_payload={"session_id": "s-stop", "cwd": str(self.root)},
            )
        payload = json.loads(prompt_output)
        self.assertIn(
            "карточка задачи", payload["hookSpecificOutput"]["additionalContext"]
        )


class TestTodoPersistence(unittest.TestCase):
    """Персистентный todo-лист: сохранение из TodoWrite, восстановление, журнал."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.data = self.root / "aegis-data"
        self.projects = make_fake_vault(self.root / "vault")
        self.todos = [
            {"content": "Шаг один", "status": "completed"},
            {"content": "Шаг два", "status": "in_progress"},
        ]

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _env(self) -> dict[str, str]:
        return {
            "AEGIS_VAULT_PROJECTS": str(self.projects),
            "AEGIS_DATA": str(self.data),
        }

    def test_todo_write_persists_and_session_start_restores(self) -> None:
        with override_env(self._env()):
            output = run_hook(
                client="claude",
                event="PostToolUse",
                stdin_payload={
                    "session_id": "s-todo",
                    "cwd": str(self.root),
                    "tool_name": "TodoWrite",
                    "tool_input": {"todos": self.todos},
                },
            )
            self.assertEqual(output, "")  # сохранение не внедряет контекст
            output = run_hook(
                client="claude",
                event="SessionStart",
                stdin_payload={"session_id": "s-new", "cwd": str(self.root)},
            )
        ctx = json.loads(output)["hookSpecificOutput"]["additionalContext"]
        self.assertIn("восстанови его через инструмент todowrite", ctx)
        self.assertIn("Шаг два", ctx)

    def test_stop_journal_includes_final_todos(self) -> None:
        with override_env(self._env()):
            run_hook(
                client="claude",
                event="PostToolUse",
                stdin_payload={
                    "session_id": "s-j",
                    "cwd": str(self.root),
                    "tool_name": "TodoWrite",
                    "tool_input": {"todos": self.todos},
                },
            )
            run_hook(
                client="claude",
                event="Stop",
                stdin_payload={"session_id": "s-j", "cwd": str(self.root)},
            )
            journal_files = list((self.data / "plan-keeper" / "journal").rglob("*.md"))
            content = journal_files[0].read_text(encoding="utf-8")
        self.assertIn("todo-лист на конец сессии", content)
        self.assertIn("[/]", content)  # in_progress шаг сохранён со своим статусом

    def test_project_filter(self) -> None:
        with override_env({"AEGIS_DATA": str(self.data)}):
            journal.save_last_todos("s1", "argus-bot", self.todos)
            self.assertEqual(journal.load_last_todos("ops-meta"), [])
            self.assertEqual(len(journal.load_last_todos("argus-bot")), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
