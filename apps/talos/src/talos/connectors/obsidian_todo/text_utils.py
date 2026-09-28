"""Чистые текстовые утилиты подсистемы obsidian-todo.

Назначение: нечёткое сравнение заголовков (дедупликация задач) и двусторонняя
синхронизация чекбоксов между markdown-телом карточки и списком подзадач во
frontmatter. Агенты и пользователи правят чекбоксы прямо в Obsidian, поэтому
тело карточки является приоритетным источником состояния.

Инварианты:
- 100% in-memory, нулевой хостовый I/O;
- все операции детерминированы и не зависят от локали.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


def _clean(text: str) -> str:
    """Нормализует строку: нижний регистр, без [тегов] и небуквенно-цифровых символов."""
    cleaned = text.lower()
    cleaned = re.sub(r"\[[^\]]+\]", " ", cleaned)
    # \w в Unicode-режиме покрывает буквы и цифры; подчёркивание исключаем явно.
    cleaned = re.sub(r"[^\w\s]|_", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def calculate_similarity(left: str, right: str) -> float:
    """Гибридная метрика схожести строк в диапазоне [0.0, 1.0].

    Состав: 60% — Жаккар по токенам (слова длиннее 1 символа), 40% — Dice по
    символьным биграммам. Используется дедупликацией задач против порога
    (по умолчанию 0.75).

    Args:
        left: первая строка (заголовок новой задачи).
        right: вторая строка (заголовок существующей задачи).

    Returns:
        Оценка схожести; 1.0 для совпадающих после нормализации строк.
    """
    s1, s2 = _clean(left), _clean(right)
    if s1 == s2:
        return 1.0
    if not s1 or not s2:
        return 0.0

    tokens1 = {w for w in s1.split(" ") if len(w) > 1}
    tokens2 = {w for w in s2.split(" ") if len(w) > 1}
    token_score = 0.0
    if tokens1 and tokens2:
        union = len(tokens1 | tokens2)
        token_score = len(tokens1 & tokens2) / union if union else 0.0

    def bigrams(value: str) -> dict[str, int]:
        counts: dict[str, int] = {}
        for i in range(len(value) - 1):
            bg = value[i : i + 2]
            counts[bg] = counts.get(bg, 0) + 1
        return counts

    bg1, bg2 = bigrams(s1), bigrams(s2)
    bg_intersection = sum(min(cnt, bg2.get(bg, 0)) for bg, cnt in bg1.items())
    total = max(1, (len(s1) - 1) + (len(s2) - 1))
    dice_score = 2.0 * bg_intersection / total

    return token_score * 0.6 + dice_score * 0.4


@dataclass
class ParsedCheckbox:
    """Пункт markdown-чеклиста, извлечённый из тела карточки.

    Attributes:
        title: текст пункта.
        done: отмечен ли чекбокс (``[x]``/``[X]``).
        position: порядковый номер среди чекбоксов документа.
    """

    title: str
    done: bool
    position: int


_CHECKBOX_RE = re.compile(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$")


def parse_markdown_checkboxes(markdown: str) -> list[ParsedCheckbox]:
    """Извлекает пункты чеклиста (``- [ ]`` / ``- [x]``) из markdown-текста.

    Args:
        markdown: тело карточки.

    Returns:
        Список пунктов в порядке следования; пустой список для пустого ввода.
    """
    if not markdown:
        return []
    result: list[ParsedCheckbox] = []
    for line in markdown.splitlines():
        match = _CHECKBOX_RE.match(line)
        if match:
            result.append(
                ParsedCheckbox(
                    title=match.group(2).strip(),
                    done=match.group(1).lower() == "x",
                    position=len(result),
                )
            )
    return result


_CHECKBOX_REPLACE_RE = re.compile(r"^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$")


def sync_markdown_checkboxes(
    markdown: str, subtasks: list[tuple[str, bool]]
) -> str:
    """Синхронизирует чекбоксы в markdown-теле с состоянием подзадач.

    Сопоставление — по нормализованному (trim + lower) заголовку пункта; строки
    тела, не имеющие пары среди подзадач, остаются нетронутыми.

    Args:
        markdown: тело карточки.
        subtasks: пары (заголовок подзадачи, признак выполнения).

    Returns:
        Обновлённый markdown (исходная строка для пустого ввода).
    """
    if not markdown:
        return markdown

    state: dict[str, bool] = {
        title.strip().lower(): done for title, done in subtasks
    }

    updated: list[str] = []
    for line in markdown.splitlines():
        match = _CHECKBOX_REPLACE_RE.match(line)
        if match:
            title = match.group(4).strip()
            key = title.lower()
            if key in state:
                mark = "x" if state[key] else " "
                updated.append(f"{match.group(1)}{mark}{match.group(3)}{title}")
                continue
        updated.append(line)
    return "\n".join(updated)


def remove_checkbox_line(markdown: str, title: str) -> str:
    """Удаляет строку чеклиста с указанным заголовком из markdown-тела.

    При переименовании/удалении подзадачи её строка в теле «воскресила» бы
    старую подзадачу при следующем чтении (двусторонняя синхронизация), поэтому
    строка вычищается явно.

    Args:
        markdown: тело карточки.
        title: заголовок подзадачи, строку которой нужно удалить.

    Returns:
        Markdown без строки чеклиста с этим заголовком.
    """
    if not markdown:
        return markdown
    target = title.strip().lower()
    kept = [
        line
        for line in markdown.splitlines()
        if not (
            (match := _CHECKBOX_REPLACE_RE.match(line))
            and match.group(4).strip().lower() == target
        )
    ]
    return "\n".join(kept)
