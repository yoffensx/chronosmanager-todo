"""TALOS Loop Breaker — детектор зацикливания и счётчик сбоев.

Миграция core-логики ZAEBAL в talos.hooks.zaebal.

Архитектура (Hexagonal):
  Чистый слой (pure-функции): detect_loop_in_state, increment_failure_in_state,
    should_trigger_reset — без I/O, 100% unit-тестируемы.
  Адаптер (I/O): LoopBreaker — читает/пишет JSON state-файл.

Контракт с хостом (UserPromptSubmit / PreToolUse):
  exit 0 → ничего не блокируем (fail-open)
  exit 2 → блокировка (только при явной конфигурации hard-stop)

Инвариант fail-open: любая ошибка — silent exit 0, хук не мешает работе.
"""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Чистые доменные типы (без I/O)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class LoopDetectionResult:
    is_loop: bool
    repetition_count: int
    action_hash: str


@dataclass
class SessionState:
    """Внутреннее состояние сессии — чистая структура данных."""
    consecutive_failures: int = 0
    last_error: str | None = None
    locked: bool = False
    action_hashes: list[str] = field(default_factory=list)
    max_history: int = field(default=20, compare=False, repr=False)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SessionState:
        return cls(
            consecutive_failures=int(data.get("consecutive_failures", 0)),
            last_error=data.get("last_error"),
            locked=bool(data.get("locked", False)),
            action_hashes=list(data.get("action_hashes", [])),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "consecutive_failures": self.consecutive_failures,
            "last_error": self.last_error,
            "locked": self.locked,
            "action_hashes": self.action_hashes[-self.max_history :],
        }


# ---------------------------------------------------------------------------
# Чистые функции ядра (pure — без I/O)
# ---------------------------------------------------------------------------

def hash_action(action: str) -> str:
    """Вычисляет стабильный хэш действия агента (для детектирования повторов)."""
    normalized = " ".join(action.lower().split())
    return hashlib.sha256(normalized.encode()).hexdigest()[:16]


def detect_loop_in_state(
    state: SessionState,
    action_hash: str,
    *,
    window: int = 5,
    threshold: int = 2,
) -> LoopDetectionResult:
    """Детектирует зацикливание в истории действий сессии (чистая функция).

    Контракт:
        args:
            state:       текущее состояние сессии.
            action_hash: хэш нового действия агента.
            window:      размер окна истории для поиска повторов.
            threshold:   минимальное количество повторов для срабатывания.
        returns:
            LoopDetectionResult с флагом is_loop и счётчиком повторений.
        invariant:
            Не читает диск, не пишет диск — только операции над state.
    """
    recent = state.action_hashes[-window:]
    count = recent.count(action_hash)
    return LoopDetectionResult(
        is_loop=count >= threshold,
        repetition_count=count,
        action_hash=action_hash,
    )


def increment_failure_in_state(
    state: SessionState,
    error: str,
    *,
    max_failures: int = 3,
) -> SessionState:
    """Инкрементирует счётчик последовательных сбоев (чистая функция).

    Возвращает новый SessionState с обновлёнными полями.
    Не мутирует переданный state.
    """
    new_failures = state.consecutive_failures + 1
    return SessionState(
        consecutive_failures=new_failures,
        last_error=error,
        locked=new_failures >= max_failures,
        action_hashes=state.action_hashes,
        max_history=state.max_history,
    )


def record_action_in_state(state: SessionState, action_hash: str) -> SessionState:
    """Добавляет хэш действия в историю сессии (чистая функция)."""
    new_hashes = (state.action_hashes + [action_hash])[-state.max_history :]
    return SessionState(
        consecutive_failures=state.consecutive_failures,
        last_error=state.last_error,
        locked=state.locked,
        action_hashes=new_hashes,
        max_history=state.max_history,
    )


def reset_state(state: SessionState) -> SessionState:
    """Сбрасывает счётчики сбоев (чистая функция). Историю действий сохраняет."""
    return SessionState(
        consecutive_failures=0,
        last_error=None,
        locked=False,
        action_hashes=state.action_hashes,
        max_history=state.max_history,
    )


def should_trigger_reset(state: SessionState, *, max_failures: int = 3) -> bool:
    """Проверяет, нужен ли жёсткий стоп (чистая функция)."""
    return state.locked or state.consecutive_failures >= max_failures


# ---------------------------------------------------------------------------
# Адаптер I/O (файловое состояние сессии)
# ---------------------------------------------------------------------------

class LoopBreaker:
    """Адаптер: персистирует SessionState в JSON-файл и предоставляет
    высокоуровневый API для хуков.

    I/O изолирован в этом классе. Вся логика — в pure-функциях выше.
    """

    DEFAULT_STATE_PATH = ".talos/loop_breaker.json"

    def __init__(
        self,
        state_file: str | Path | None = None,
        max_failures: int = 3,
    ) -> None:
        path_str = state_file or os.environ.get(
            "TALOS_LOOP_BREAKER_STATE", self.DEFAULT_STATE_PATH
        )
        self.path = Path(path_str)
        self.max_failures = max_failures
        self._state = self._load()

    # -- persistence ---------------------------------------------------------

    def _load(self) -> SessionState:
        if not self.path.exists():
            return SessionState()
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return SessionState.from_dict(data)
        except Exception:  # noqa: BLE001 — fail-open
            return SessionState()

    def _save(self) -> bool:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(
                json.dumps(self._state.to_dict(), indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
            tmp.replace(self.path)
            return True
        except Exception:  # noqa: BLE001 — fail-open
            return False

    # -- public API ----------------------------------------------------------

    def check_action(self, action: str) -> LoopDetectionResult:
        """Проверяет действие на зацикливание и обновляет историю."""
        h = hash_action(action)
        result = detect_loop_in_state(self._state, h)
        self._state = record_action_in_state(self._state, h)
        self._save()
        return result

    def record_failure(self, error: str) -> bool:
        """Регистрирует сбой. Возвращает True, если сработал жёсткий стоп."""
        self._state = increment_failure_in_state(
            self._state, error, max_failures=self.max_failures
        )
        triggered = should_trigger_reset(self._state, max_failures=self.max_failures)
        self._save()
        if triggered:
            print(
                f"\n\U0001f6a8 [TALOS LOOP BREAKER] ЖЁСТКИЙ СТОП: "
                f"{self._state.consecutive_failures} ошибок подряд. "
                f"Последняя: {error}"
            )
        return triggered

    def record_success(self) -> None:
        """Сбрасывает счётчик сбоев после успешного гейта."""
        self._state = reset_state(self._state)
        self._save()

    def is_locked(self) -> bool:
        """Возвращает True, если достигнут лимит сбоев."""
        return should_trigger_reset(self._state, max_failures=self.max_failures)

    @property
    def state(self) -> SessionState:
        return self._state


if __name__ == "__main__":
    breaker = LoopBreaker()
    if breaker.is_locked():
        import sys
        print("[TALOS LOOP BREAKER] Сессия заблокирована. Требуется вмешательство.", file=sys.stderr)
        sys.exit(2)
