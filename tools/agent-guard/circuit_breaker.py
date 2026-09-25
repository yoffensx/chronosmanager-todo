#!/usr/bin/env python3
"""circuit_breaker.py — Автомат состояний Circuit Breaker / Watchdog на циклы правок кода.

Ограничивает количество итераций «правка → линтер/тест упал → правка» до максимум max_retries (по умолчанию 3).
При достижении порога размыкает цепь (is_tripped() == True), останавливает цикл агента
и формирует исчерпывающий отчет для человека (Human-in-the-Loop escalation).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TypeVar

T = TypeVar("T")


@dataclass
class CircuitBreaker:
    """Watchdog на циклы правок и автоматического исправления ошибок."""

    max_retries: int = 3
    current_attempt: int = 0
    failure_log: list[str] = field(default_factory=list)

    def record_failure(self, error_message: str) -> bool:
        """Регистрирует неудачную попытку исправления.

        Контракт:
            args:
                error_message: описание или трейс ошибки гейта/линтера.
            returns:
                True, если лимит исчерпан и цепь разомкнута (Trip).
        """
        self.current_attempt += 1
        self.failure_log.append(f"Попытка #{self.current_attempt}: {error_message}")
        return self.is_tripped()

    def record_success(self) -> None:
        """Сбрасывает счетчик попыток при успешном прохождении проверок."""
        self.current_attempt = 0
        self.failure_log.clear()

    def reset(self) -> None:
        """Полный сброс автомата состояний."""
        self.current_attempt = 0
        self.failure_log.clear()

    def is_tripped(self) -> bool:
        """Проверяет, разомкнута ли цепь (достигнут ли лимит попыток)."""
        return self.current_attempt >= self.max_retries

    def get_escalation_report(self) -> str:
        """Формирует отчет для человека при размыкании цепи.

        Контракт:
            returns:
                Форматированная строка отчета с историей сбоев и рекомендацией
                вмешательства разработчика.
        """
        history = "\n".join(self.failure_log) if self.failure_log else "Нет записей"
        return (
            f"🚨 [CIRCUIT BREAKER ACTIVATED] Превышен лимит попыток исправления ({self.current_attempt}/{self.max_retries}).\n"
            "Во избежание галлюцинаций и зацикливания работа остановлена.\n"
            f"История сбоев:\n{history}\n"
            "Требуется вмешательство пользователя или пересмотр архитектурного контракта."
        )

    def run_guarded(self, step_fn: Callable[[], T], on_failure_msg: str) -> tuple[bool, T | None, str | None]:
        """Исполняет шаг с автоматической регистрацией в Circuit Breaker.

        Контракт:
            args:
                step_fn: вызываемый объект (функция шага).
                on_failure_msg: контекстное сообщение об ошибке.
            returns:
                Кортеж (success: bool, result: T | None, error_or_report: str | None).
        """
        if self.is_tripped():
            return False, None, self.get_escalation_report()

        try:
            res = step_fn()
            self.record_success()
            return True, res, None
        except Exception as exc:  # noqa: BLE001
            msg = f"{on_failure_msg}: {exc}"
            tripped = self.record_failure(msg)
            report = self.get_escalation_report() if tripped else msg
            return False, None, report
