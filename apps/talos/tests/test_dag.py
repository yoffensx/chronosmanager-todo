import unittest
from talos.core.config import StepDefinition, TalosPipelineConfig, PipelineSettings, GateDefinition
from talos.core.dag import DagResolver


class TestDagResolver(unittest.TestCase):
    def test_valid_dag(self):
        cfg = TalosPipelineConfig(
            version="1.0",
            name="test",
            description="",
            settings=PipelineSettings(),
            gates={},
            steps=[
                StepDefinition(id="step1", title="1"),
                StepDefinition(id="step2", title="2", depends_on=["step1"]),
            ],
        )
        dag = DagResolver(cfg)
        ready = dag.get_ready_steps(set())
        self.assertEqual(len(ready), 1)
        self.assertEqual(ready[0].id, "step1")

        ready2 = dag.get_ready_steps({"step1"})
        self.assertEqual(len(ready2), 1)
        self.assertEqual(ready2[0].id, "step2")

    def test_cycle_detection(self):
        cfg = TalosPipelineConfig(
            version="1.0",
            name="cycle",
            description="",
            settings=PipelineSettings(),
            gates={},
            steps=[
                StepDefinition(id="a", title="a", depends_on=["b"]),
                StepDefinition(id="b", title="b", depends_on=["a"]),
            ],
        )
        with self.assertRaises(ValueError):
            DagResolver(cfg)


if __name__ == "__main__":
    unittest.main()
