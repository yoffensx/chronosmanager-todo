import unittest

from talos.core.projector import WindowedContextProjector
from talos.storage.base import Subtask, TaskCard


class TestProjector(unittest.TestCase):
    def test_project_task_slice(self):
        card = TaskCard(
            id="task-42",
            title="Complex Kernel Hook",
            status="In Progress",
            description="Long 20-page specification here...",
            invariants=["No CRT", "Hashed imports"],
            gates=["unit_tests", "test_tamper_guard"],
            subtasks=[
                Subtask(id="1", title="Resolve SSDT", done=True),
                Subtask(id="2", title="Install inline hook", done=False),
            ],
        )

        projection = WindowedContextProjector.project_task(card)
        self.assertEqual(projection.task_id, "task-42")
        self.assertEqual(len(projection.active_subtasks), 1)
        self.assertEqual(projection.active_subtasks[0], "Install inline hook")
        self.assertEqual(len(projection.completed_subtasks), 1)
        self.assertIn("Hashed imports", projection.invariants)

        yaml_output = projection.to_yaml()
        self.assertIn("Complex Kernel Hook", yaml_output)
        self.assertIn("Install inline hook", yaml_output)


if __name__ == "__main__":
    unittest.main()
