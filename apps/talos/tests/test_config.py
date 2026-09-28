"""
Тесты парсинга конфигурации TALOS.
"""

import unittest
from pathlib import Path

from talos.core.config import TalosPipelineConfig


class TestTalosConfig(unittest.TestCase):
    def test_load_default_config(self):
        config_path = Path(__file__).resolve().parents[3] / "talos.yaml"
        self.assertTrue(config_path.exists(), "talos.yaml должен существовать")

        config = TalosPipelineConfig.load_from_file(config_path)
        self.assertEqual(config.name, "talos-zero-trust-pipeline")
        self.assertGreater(len(config.steps), 0)
        self.assertIn("unit_tests", config.gates)


if __name__ == "__main__":
    unittest.main()
