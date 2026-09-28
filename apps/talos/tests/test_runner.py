"""
Тесты инициализации и исполнения шагов TalosApp.
"""

import tempfile
import unittest
from pathlib import Path

from talos.cli import TalosApp


class TestTalosRunner(unittest.TestCase):
    def test_runner_initialization(self):
        config_path = Path(__file__).resolve().parents[3] / "talos.yaml"
        with tempfile.TemporaryDirectory() as tmpdir:
            state_file = Path(tmpdir) / "state.json"
            app = TalosApp(config_path=str(config_path), state_path=str(state_file))
            self.assertEqual(app.config.name, "talos-zero-trust-pipeline")
            self.assertEqual(len(app.state_store.get_completed_step_ids()), 0)


if __name__ == "__main__":
    unittest.main()
