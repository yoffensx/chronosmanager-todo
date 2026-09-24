#!/usr/bin/env python3
"""formats.py — чистое формирование вывода Plan Keeper для протоколов разных клиентов.

Модуль превращает TaskInfo ядра (`plan_detector.parse_task_content`) в полезную
нагрузку конкретного протокола внедрения контекста. Все функции чистые: на вход —
структуры данных, на выход — строки/словари; никаких обращений к диску, окружению
и stdin/stdout (печать выполняет CLI-раннер).

Поддерживаемые протоколы:
    * sticky_banner       — человекочитаемый markdown-баннер (общий для всех клиентов);
    * claude_hook_payload — JSON-ответ хука в конвенции Claude Code / ZCode / Codex
      (hookSpecificOutput.additionalContext — строго распознаваемые ключи, лишние
      ключи валидатором хук-раннера отбраковываются);
    * antigravity_payload — JSON-ответ Antigravity PreInvocation (injectSteps /
      ephemeralMessage);
    * kimi_payload        — plain-текст для TOML-хуков Kimi CLI (stdout внедряется).

Инвариант fail-open: на пустой баннер протокольные формировщики возвращают пустой
словарь/пустую строку — раннер в этом случае не печатает ничего и завершается
с кодом 0, что трактуется клиентом как «хук без внедрения».
"""

from __future__ import annotations

from typing import Any

# События, в которые имеет смысл внедрять план (остальные — pass-through).
INJECTION_EVENTS = ("SessionStart", "UserPromptSubmit")

# Сигнатурная строка баннера: клиенты (например OpenCode-плагин) ищут её,
# чтобы не дублировать блок при повторном внедрении.
BANNER_SIGNATURE = "[STICKY PLAN ENFORCEMENT"


def sticky_banner(task_info: dict[str, Any]) -> str:
    """Формирует markdown-баннер активной задачи для внедрения в контекст модели.

    Контракт:
        args:
            task_info: TaskInfo (см. plan_detector); допустим пустой словарь.
        returns:
            Непустой markdown-баннер для валидной задачи, иначе пустая строка.
            Баннер всегда содержит BANNER_SIGNATURE, текущий фокусный шаг,
            прогресс чеклиста и инвариант фокуса.
    """
    if not task_info or not task_info.get("title"):
        return ""

    title = task_info["title"]
    project = task_info.get("project", "")
    task_id = task_info.get("id", "")
    current_step = task_info.get("current_step", "")

    header = "📌 [STICKY PLAN ENFORCEMENT — PLAN KEEPER]"
    task_line = f"Активная задача: {title}"
    if project:
        task_line += f" (Проект: {project})"
    if task_id:
        task_line += f" [ID: {task_id}]"

    lines: list[str] = [
        header,
        task_line,
        f"🎯 ТЕКУЩИЙ ШАГ В РАБОТЕ: {current_step}",
    ]

    todos = task_info.get("todos", [])
    if todos:
        lines.append("📋 Прогресс по чеклисту:")
        for todo in todos:
            status = todo["status"]
            icon = (
                "✓ [completed]  "
                if status == "completed"
                else (
                    "⟳ [in_progress]" if status == "in_progress" else "○ [pending]    "
                )
            )
            mark = " <-- ТЕКУЩИЙ ФОКУС" if status == "in_progress" else ""
            lines.append(f"  {icon} {todo['content']}{mark}")

    lines.append(
        "⚠️ ИНВАРИАНТ ФОКУСА: Ты обязан работать СТРОГО над текущим шагом. "
        "Запрещено переходить к другим задачам, пока текущий шаг не завершен "
        "и не подтвержден тестом/артефактом!"
    )
    return "\n".join(lines)


def claude_hook_payload(event: str, banner: str) -> dict[str, Any]:
    """Формирует JSON-ответ хука в конвенции Claude Code / ZCode / Codex.

    Контракт:
        args:
            event:  имя события (SessionStart | UserPromptSubmit);
            banner: баннер из sticky_banner (пустая строка допустима).
        returns:
            {"hookSpecificOutput": {"hookEventName": event, "additionalContext": banner}}
            для непустого баннера; пустой словарь — «нечего внедрять» (раннер не
            печатает ничего). Ключи строго ограничены: лишние ключи отвергаются
            строгой схемой хук-раннеров.
        invariant:
            Для событий вне INJECTION_EVENTS возвращается пустой словарь —
            план внедряется только в начале сессии и перед каждым промптом.
    """
    if not banner or event not in INJECTION_EVENTS:
        return {}
    return {
        "hookSpecificOutput": {
            "hookEventName": event,
            "additionalContext": banner,
        }
    }


def antigravity_payload(banner: str) -> dict[str, Any]:
    """Формирует JSON-ответ хука Antigravity (PreInvocation).

    Контракт:
        args:
            banner: баннер из sticky_banner (пустая строка допустима).
        returns:
            {"injectSteps": [{"ephemeralMessage": banner}]} — протокол Antigravity
            ожидает форму всегда (в том числе пустой injectSteps для «нет задачи»),
            поэтому, в отличие от claude_hook_payload, пустой баннер даёт пустой
            список шагов, а не пустой словарь.
    """
    if not banner:
        return {"injectSteps": []}
    return {"injectSteps": [{"ephemeralMessage": banner}]}


def kimi_payload(banner: str) -> str:
    """Формирует вывод для TOML-хуков Kimi CLI (plain-текст на stdout).

    Контракт:
        args:
            banner: баннер из sticky_banner.
        returns:
            Баннер как есть (протокол Kimi внедряет stdout хука в контекст) или
            пустая строка — «нечего внедрять».
    """
    return banner
