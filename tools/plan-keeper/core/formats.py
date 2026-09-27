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

# События, в которые имеет смысл внедрять контекст (остальные — pass-through).
# PostToolUse — warnings drift-guard'а; Stop не внедряет (напоминание уходит
# в следующем UserPromptSubmit — гарантированно поддерживаемое событие).
INJECTION_EVENTS = ("SessionStart", "UserPromptSubmit", "PostToolUse")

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
    lines.append(
        "📋 Dual-Tracking: дублируй чеклист в инструменте todowrite (сайдбар); "
        "после компакции или сброса сессии восстанови todo-лист первым делом."
    )
    return "\n".join(lines)


def todos_restore_block(todos: list[dict[str, Any]]) -> str:
    """Рендер сохранённого todo-листа для восстановления через todowrite.

    Контракт:
        args:
            todos: массив записей todowrite ({"content", "status", ...});
                допустимы также {"title", "done"} — разбираются оба формата.
        returns:
            Markdown-блок с инструкцией восстановления и чекбоксами статусов
            или пустую строку для пустого/битого списка.
        invariant:
            Блок выводится только вместе с явной командой восстановить список
            через todowrite — иначе модель не знает, что виджет пуст.
    """
    if not todos:
        return ""
    lines = [
        "🗒 Todo-лист прошлой сессии — восстанови его через инструмент todowrite перед началом работы:",
    ]
    for todo in todos:
        if not isinstance(todo, dict):
            continue
        content = str(todo.get("content") or todo.get("title") or "").strip()
        if not content:
            continue
        if "status" in todo:
            status = str(todo.get("status") or "pending")
        else:
            status = "completed" if todo.get("done") else "pending"
        mark = {"completed": "x", "in_progress": "/"}.get(status, " ")
        lines.append(f"- [{mark}] {content}")
    return "\n".join(lines) if len(lines) > 1 else ""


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


def session_state_block(state: dict[str, Any], compact: bool = False) -> str:
    """Рендер детерминированного снимка репозитория (ground truth из git).

    Контракт:
        args:
            state:   снимок из session_state.collect ({"is_git", "branch",
                     "last_commit", "dirty_count", "dirty_files"});
            compact: True — однострочник для каждого витка (UserPromptSubmit),
                     False — полный блок для старта сессии.
        returns:
            Markdown-блок или пустую строку для не-git-каталога.
        invariant:
            Все факты собраны из git адаптером; блок прямо запрещает модели
            выдумывать состояние репозитория.
    """
    if not state or not state.get("is_git"):
        return ""
    if compact:
        return (
            f"🧭 Репо: ветка {state['branch']} · последний коммит: "
            f"{state['last_commit'] or '-'} · незакоммиченных файлов: {state['dirty_count']} "
            "(состояние репо бери из этой строки и git, а не из памяти)."
        )
    lines = [
        "🧭 СОСТОЯНИЕ РЕПО (ground truth, собрано из git — не выдумывай его):",
        f"  ветка: {state['branch']}; последний коммит: {state['last_commit'] or '-'}",
        f"  незакоммиченных файлов: {state['dirty_count']}",
    ]
    if state.get("dirty_files"):
        lines.append("  " + ", ".join(state["dirty_files"]))
    return "\n".join(lines)


def drift_warning_block(
    task_title: str, task_project: str, file_project: str, file_path: str
) -> str:
    """Рендер предупреждения об уходе от плана (правка вне проекта активной задачи).

    Контракт:
        returns:
            Пустая строка, если файл принадлежит проекту задачи (дрейфа нет) или
            проект файла не определён; иначе — мягкое предупреждение (не блок).
    """
    if not file_project or not task_project or file_project == task_project:
        return ""
    return (
        f"🎯 DRIFT WARNING: правится `{file_path}` — это проект «{file_project}», а активная задача "
        f"«{task_title}» относится к «{task_project}». Если это осознанный отход от плана — продолжай; "
        "иначе вернись к текущему шагу."
    )
