"""Auto-Merge Conflict Arbiter: разрешение конфликтов слияния параллельных веток агентов (ADR-0014).

Парсит маркеры git merge конфликтов (<<<<<<< HEAD, =======, >>>>>>>),
классифицирует тип конфликта (импорты, независимые функции, перезапись тела)
и производит детерминированное синтаксическое объединение.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass
class ConflictChunk:
    ours: list[str]
    theirs: list[str]
    start_line: int


@dataclass
class MergeResolutionResult:
    resolved: bool
    content: str
    conflicts_count: int
    resolved_count: int
    unresolved_chunks: list[str]


class AutoMergeConflictArbiter:
    """Детерминированный арбитр разрешения merge-конфликтов параллельных веток воркеров."""

    CONFLICT_START = re.compile(r"^<{7}\s*(.*)$")
    CONFLICT_SEP = re.compile(r"^={7}$")
    CONFLICT_END = re.compile(r"^>{7}\s*(.*)$")

    @classmethod
    def resolve_file_conflicts(
        cls, conflicted_text: str, file_path: str = ""
    ) -> MergeResolutionResult:
        lines = conflicted_text.splitlines(keepends=True)
        out_lines: list[str] = []
        in_conflict = False
        in_theirs = False
        ours_buffer: list[str] = []
        theirs_buffer: list[str] = []
        conflicts_count = 0
        resolved_count = 0
        unresolved: list[str] = []

        for line in lines:
            if cls.CONFLICT_START.match(line):
                in_conflict = True
                in_theirs = False
                ours_buffer = []
                theirs_buffer = []
                conflicts_count += 1
                continue

            if in_conflict and cls.CONFLICT_SEP.match(line):
                in_theirs = True
                continue

            if in_conflict and cls.CONFLICT_END.match(line):
                # Попытка разрешить блок конфликта
                res_lines = cls._arbitrate_chunk(ours_buffer, theirs_buffer, file_path)
                if res_lines is not None:
                    out_lines.extend(res_lines)
                    resolved_count += 1
                else:
                    # Не разрешено: оставляем маркеры для ручного аудита
                    out_lines.append("<<<<<<< HEAD\n")
                    out_lines.extend(ours_buffer)
                    out_lines.append("=======\n")
                    out_lines.extend(theirs_buffer)
                    out_lines.append(">>>>>>> THEIRS\n")
                    unresolved.append("".join(ours_buffer + theirs_buffer))
                in_conflict = False
                in_theirs = False
                ours_buffer = []
                theirs_buffer = []
                continue

            if in_conflict:
                if in_theirs:
                    theirs_buffer.append(line)
                else:
                    ours_buffer.append(line)
            else:
                out_lines.append(line)

        is_fully_resolved = conflicts_count == resolved_count
        return MergeResolutionResult(
            resolved=is_fully_resolved,
            content="".join(out_lines),
            conflicts_count=conflicts_count,
            resolved_count=resolved_count,
            unresolved_chunks=unresolved,
        )

    @classmethod
    def _arbitrate_chunk(
        cls, ours: list[str], theirs: list[str], file_path: str
    ) -> list[str] | None:
        """Синтаксический арбитраж чанка:

        1. Непересекающиеся импорты -> дедупликация и объединение.
        2. Независимые функции / классы -> конкатенация обеих реализаций.
        3. Одинаковые строки -> дедупликация.
        """
        # Сценарий 1: Конфликт в секции импортов (Python/TS)
        ours_imports = [line for line in ours if cls._is_import(line)]
        theirs_imports = [line for line in theirs if cls._is_import(line)]
        if len(ours_imports) == len([line for line in ours if line.strip()]) and len(
            theirs_imports
        ) == len([line for line in theirs if line.strip()]):
            combined = []
            seen = set()
            for line in ours + theirs:
                stripped = line.strip()
                if stripped and stripped not in seen:
                    seen.add(stripped)
                    combined.append(line)
                elif not stripped:
                    combined.append(line)
            return combined

        # Сценарий 2: Непересекающиеся объявления функций/классов (один агент добавил func_a, другой func_b)
        ours_defs = [line for line in ours if cls._is_def(line)]
        theirs_defs = [line for line in theirs if cls._is_def(line)]
        if ours_defs and theirs_defs and set(ours_defs).isdisjoint(set(theirs_defs)):
            # Оба добавили разные функции в конец файла или общий блок
            return ours + ["\n"] + theirs

        # Сценарий 3: Один добавил пустые строки/комментарии, другой код
        if not "".join(ours).strip() and "".join(theirs).strip():
            return theirs
        if not "".join(theirs).strip() and "".join(ours).strip():
            return ours

        # Если конфликт в одной и той же функции или пересекается логика — fail-closed для AST / LLM сабагента
        return None

    @staticmethod
    def _is_import(line: str) -> bool:
        s = line.strip()
        return (
            s.startswith("import ")
            or s.startswith("from ")
            or s.startswith("export * from")
            or s.startswith("import {")
        )

    @staticmethod
    def _is_def(line: str) -> bool:
        s = line.strip()
        return (
            s.startswith("def ")
            or s.startswith("async def ")
            or s.startswith("class ")
            or s.startswith("function ")
            or s.startswith("export function ")
            or s.startswith("export const ")
        )
