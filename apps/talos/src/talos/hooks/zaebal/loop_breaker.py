"""
TALOS Loop Breaker (миграция логики ZAEBAL).
Предотвращает бесконечные циклы галлюцинаций, повторные ошибки и сжигание токенов.
При 3 последовательных падениях гейтов блокирует дальнейшие попытки до вмешательства человека.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Optional


class LoopBreaker:
    def __init__(self, state_file: str | Path = ".talos/loop_breaker.json", max_failures: int = 3):
        self.path = Path(state_file)
        self.max_failures = max_failures
        self.data = self._load()

    def _load(self) -> dict:
        if not self.path.exists():
            return {"consecutive_failures": 0, "last_error": None, "locked": False}
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except Exception:
            return {"consecutive_failures": 0, "last_error": None, "locked": False}

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), encoding="utf-8")

    def record_failure(self, error: str) -> bool:
        """Возвращает True если сработал жесткий стоп (превышен лимит)."""
        self.data["consecutive_failures"] += 1
        self.data["last_error"] = error
        if self.data["consecutive_failures"] >= self.max_failures:
            self.data["locked"] = True
            self._save()
            print("\n🚨 [TALOS LOOP BREAKER] СРАБОТАЛ ЖЕСТКИЙ СТОП!")
            print(f"ИИ допустил {self.data['consecutive_failures']} ошибок подряд.")
            print("Прекращение бесконечного цикла. Требуется вмешательство инженера.")
            return True
        self._save()
        return False

    def record_success(self) -> None:
        self.data["consecutive_failures"] = 0
        self.data["locked"] = False
        self._save()

    def is_locked(self) -> bool:
        return self.data.get("locked", False)
