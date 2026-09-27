#!/usr/bin/env python3
"""circuit_breaker.py — Автомат состояний Circuit Breaker / Watchdog на циклы правок кода.

Ограничивает количество итераций «правка → линтер/тест упал → правка» до максимум max_retries (по умолчанию 3).
При достижении порога размыкает цепь (is_tripped() == True), останавливает цикл агента
и формирует исчерпывающий отчет для человека (Human-in-the-Loop escalation).
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TypeVar

T = TypeVar("T")


def normalize_error_signature(error_message: str) -> str:
    """Нормализует текст ошибки для выявления идентичных повторяющихся сбоев.

    Удаляет шумящие параметры:
    - 16-ричные адреса памяти (0x...)
    - Таймстемпы и даты (ISO 8601, HH:MM:SS)
    - Номера строк и колонок (:123:45)
    - Полные абсолютные пути, оставляя базовые имена файлов
    - Лишние пробелы и регистр
    """
    if not error_message:
        return ""

    text = error_message.strip()

    # Hex-адреса памяти (0x7fff5fbff820)
    text = re.sub(r"0x[0-9a-fA-F]+", "<HEX>", text)

    # Даты и таймстемпы
    text = re.sub(
        r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?",
        "<TIMESTAMP>",
        text,
    )
    text = re.sub(r"\b\d{2}:\d{2}:\d{2}\b", "<TIME>", text)

    # Номера строк и колонок в путях: file.py:42:10 -> file.py:<POS>
    text = re.sub(r":\d+:\d+", ":<POS>", text)
    text = re.sub(r":\d+", ":<LINE>", text)

    # Нормализация путей Windows и POSIX (оставляем только базовые имена файлов)
    text = re.sub(r"[a-zA-Z]:\\[^:\s\n]+\\([a-zA-Z0-9_.-]+)", r"\1", text)
    text = re.sub(r"/(?:[^/\s\n]+/)+([a-zA-Z0-9_.-]+)", r"\1", text)

    # Сжатие пробелов и приведение к нижнему регистру
    text = re.sub(r"\s+", " ", text).strip().lower()
    return text


@dataclass
class CircuitBreaker:
    """Watchdog на циклы правок и автоматического исправления ошибок."""

    max_retries: int = 3
    max_consecutive_identical_errors: int = 2
    current_attempt: int = 0
    failure_log: list[str] = field(default_factory=list)
    last_normalized_error: str | None = None
    consecutive_identical_errors: int = 0
    tripped_by_repetition: bool = False

    def record_failure(self, error_message: str) -> bool:
        """Регистрирует неудачную попытку исправления.

        Контракт:
            args:
                error_message: описание или трейс ошибки гейта/линтера.
            returns:
                True, если лимит исчерпан или обнаружено повторение одной ошибки 2 раза подряд.
        """
        norm = normalize_error_signature(error_message)
        if norm and norm == self.last_normalized_error:
            self.consecutive_identical_errors += 1
        else:
            self.last_normalized_error = norm
            self.consecutive_identical_errors = 1

        if self.consecutive_identical_errors >= self.max_consecutive_identical_errors:
            self.tripped_by_repetition = True

        self.current_attempt += 1
        self.failure_log.append(f"Попытка #{self.current_attempt}: {error_message}")
        return self.is_tripped()

    def record_success(self) -> None:
        """Сбрасывает счетчик попыток и флаги повторений при успешном прохождении проверок."""
        self.current_attempt = 0
        self.failure_log.clear()
        self.last_normalized_error = None
        self.consecutive_identical_errors = 0
        self.tripped_by_repetition = False

    def reset(self) -> None:
        """Полный сброс автомата состояний."""
        self.record_success()

    def is_tripped(self) -> bool:
        """Проверяет, разомкнута ли цепь (по числу попыток или повторяемости ошибки)."""
        return self.tripped_by_repetition or (self.current_attempt >= self.max_retries)

    def get_escalation_report(self) -> str:
        """Формирует отчет для человека при размыкании цепи.

        Контракт:
            returns:
                Форматированная строка отчета с историей сбоев и рекомендацией
                вмешательства разработчика.
        """
        history = "\n".join(self.failure_log) if self.failure_log else "Нет записей"
        if self.tripped_by_repetition:
            return (
                f"🚨 [CIRCUIT BREAKER: REPEATED ERROR DETECTED] Одинаковая ошибка повторилась "
                f"{self.consecutive_identical_errors} раза подряд без изменений.\n"
                "Запрещено предпринимать повторную попытку тем же способом.\n"
                "Принудительно требуется шаг назад, рефлексия и смена архитектурной стратегии.\n"
                f"История сбоев:\n{history}\n"
                "Требуется вмешательство пользователя или пересмотр контракта."
            )
        return (
            f"🚨 [CIRCUIT BREAKER ACTIVATED] Превышен лимит попыток исправления ({self.current_attempt}/{self.max_retries}).\n"
            "Во избежание галлюцинаций и зацикливания работа остановлена.\n"
            f"История сбоев:\n{history}\n"
            "Требуется вмешательство пользователя или пересмотр архитектурного контракта."
        )

    def run_guarded(
        self, step_fn: Callable[[], T], on_failure_msg: str
    ) -> tuple[bool, T | None, str | None]:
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
