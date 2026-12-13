"""Unit-тесты REST-проекции карточки (`_card_out`): поле board для потребителей.

Запуск: uv run --package chronos-api python -m unittest tests.test_rest_card_out
"""

from __future__ import annotations

import unittest
from types import SimpleNamespace

from chronos_api.rest import _card_out


def _card(**overrides: object) -> SimpleNamespace:
    base: dict[str, object] = {
        "id": "t1",
        "title": "Задача",
        "status": "In Progress",
        "priority": "high",
        "description": "desc",
        "board": "ops-meta",
        "subtasks": [SimpleNamespace(id="s1", title="Шаг", done=True)],
    }
    base.update(overrides)
    return SimpleNamespace(**base)


class CardOutTest(unittest.TestCase):
    def test_includes_board(self) -> None:
        out = _card_out(_card())
        self.assertEqual(out["board"], "ops-meta")
        self.assertEqual(out["subtasks"], [{"id": "s1", "title": "Шаг", "done": True}])

    def test_board_defaults_empty_without_attr(self) -> None:
        card = _card()
        del card.board
        self.assertEqual(_card_out(card)["board"], "")


if __name__ == "__main__":
    unittest.main()
