#!/usr/bin/env python3
"""plan_keeper_hook.py — Antigravity-адаптер Plan Keeper (событие PreInvocation).

Точка регистрации хука в `~/.gemini/config/hooks.json` (группа `plan-keeper`):
Antigravity вызывает файл непосредственно, поэтому путь файла стабилен, а вся
доменная логика — резолвинг vault, выбор активной задачи, рендер и fail-open
семантика — делегируется универсальному раннеру
`adapters/common/plan_keeper_cli.py` (единая точка входа для всех клиентов).

Протокол Antigravity: на stdout печатается JSON
`{"injectSteps": [{"ephemeralMessage": "..."}]}`; при отсутствии активной задачи
— `{"injectSteps": []}` (форма сохраняется всегда).
"""

from __future__ import annotations

import argparse
from pathlib import Path

_TOOL_ROOT = Path(__file__).resolve().parent.parent.parent


def _ensure_import_paths() -> None:
    """Добавляет каталоги core/ и adapters/common/ в sys.path (конвенция репозитория)."""
    import sys

    for directory in (_TOOL_ROOT / "core", _TOOL_ROOT / "adapters" / "common"):
        if str(directory) not in sys.path:
            sys.path.insert(0, str(directory))


_ensure_import_paths()

from plan_keeper_cli import run_hook


def main() -> None:
    """Маршрутизирует событие Antigravity в универсальный раннер (см. docstring модуля)."""
    parser = argparse.ArgumentParser(description="Antigravity Plan Keeper Hook")
    parser.add_argument(
        "--event",
        choices=["PreInvocation", "PostInvocation", "Stop"],
        default="PreInvocation",
    )
    args = parser.parse_args()
    print(run_hook(client="antigravity", event=args.event))


if __name__ == "__main__":
    main()
