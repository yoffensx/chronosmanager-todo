"""Тесты hooks/antigravity/talos_hook.py — чистые pure-функции."""

from __future__ import annotations

import unittest

from talos.hooks.antigravity.talos_hook import (
    ActivePlan,
    EnforcementResult,
    build_active_plan,
    enforce_focus,
    format_banner,
)


class TestBuildActivePlan(unittest.TestCase):
    def test_builds_from_full_task_info(self) -> None:
        task_info = {
            "id": "abc-123",
            "title": "Реализовать фичу X",
            "current_step": "Написать тесты",
            "project": "talos-orchestrator",
            "priority": "high",
            "total": 5,
            "completed": 3,
        }
        plan = build_active_plan(task_info)
        self.assertEqual(plan.task_id, "abc-123")
        self.assertEqual(plan.title, "Реализовать фичу X")
        self.assertEqual(plan.current_step, "Написать тесты")
        self.assertEqual(plan.project, "talos-orchestrator")
        self.assertEqual(plan.priority, "high")
        self.assertEqual(plan.total, 5)
        self.assertEqual(plan.completed, 3)

    def test_defaults_for_missing_fields(self) -> None:
        plan = build_active_plan({})
        self.assertEqual(plan.task_id, "")
        self.assertEqual(plan.priority, "medium")
        self.assertEqual(plan.total, 0)
        self.assertEqual(plan.completed, 0)

    def test_frozen_dataclass(self) -> None:
        import dataclasses
        plan = build_active_plan({"id": "x"})
        with self.assertRaises(dataclasses.FrozenInstanceError):
            plan.task_id = "y"  # type: ignore[misc]


class TestEnforceFocus(unittest.TestCase):
    def _plan(self, step: str = "Написать тесты") -> ActivePlan:
        return ActivePlan(
            task_id="t1",
            title="Тест",
            current_step=step,
            project="talos-orchestrator",
            priority="high",
            total=3,
            completed=1,
        )

    def test_empty_action_always_ok(self) -> None:
        result = enforce_focus(self._plan(), agent_action="")
        self.assertTrue(result.ok)

    def test_matching_step_ok(self) -> None:
        result = enforce_focus(self._plan("Написать тесты"), agent_action="Написать тесты")
        self.assertTrue(result.ok)

    def test_returns_enforcement_result(self) -> None:
        result = enforce_focus(self._plan())
        self.assertIsInstance(result, EnforcementResult)


class TestFormatBanner(unittest.TestCase):
    def test_banner_contains_enforcement_marker(self) -> None:
        plan = ActivePlan(
            task_id="t1",
            title="Фича X",
            current_step="Шаг 1",
            project="talos-orchestrator",
            priority="high",
            total=4,
            completed=2,
        )
        banner = format_banner(plan)
        self.assertIn("[TALOS ENFORCEMENT]", banner)
        self.assertIn("Шаг 1", banner)
        self.assertIn("talos-orchestrator", banner)
        self.assertIn("2/4", banner)

    def test_banner_is_string(self) -> None:
        plan = ActivePlan(
            task_id="", title="T", current_step="S",
            project="p", priority="medium", total=0, completed=0,
        )
        self.assertIsInstance(format_banner(plan), str)


if __name__ == "__main__":
    unittest.main()
