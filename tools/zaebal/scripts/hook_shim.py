#!/usr/bin/env python3
"""hook_shim.py — перевод Antigravity-регистраций hephaestus-тулз на shim-лаунчеры.

Заменяет в группах hooks.json Antigravity команды вида
`python -X utf8 <абсолютный путь к hook-скрипту> <аргументы>`
на shim-лаунчер `<$AEGIS_DATA>/<tool>/bin/<tool>-hook.cmd`, резолвящий
интерпретатор и скрипт из соседних python.path/runner.path (переписываются
этим скриптом при каждом запуске). После миграции конфиги не содержат
абсолютных путей репозитория и не зависят от «python» из PATH; переезд
репозитория или апгрейд Python лечится повторным запуском этой утилиты.

Применение (по умолчанию dry-run; фактическая запись — флаг --apply):
    python -X utf8 tools/zaebal/scripts/hook_shim.py --apply \
        --tool zaebal --hook-script tools/zaebal/adapters/antigravity/zaebal_hook.py \
        --config ~/.gemini/config/hooks.json --groups zaebal

    python -X utf8 tools/zaebal/scripts/hook_shim.py --apply \
        --tool choirboy --hook-script tools/choirboy/adapters/antigravity/choirboy_hook.py \
        --config ~/.gemini/config/hooks.json --groups choirboy-filter-guard

Гарантии: мигрируются только команды, ссылающиеся на --hook-script; чужие
группы и записи не затрагиваются; перед записью создаётся бэкап конфига.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import stat
import sys
from pathlib import Path
from typing import Any

WINDOWS_SHIM = """\
@echo off
rem Hook shim: generic launcher. Resolves interpreter and runner from sibling
rem .path files (no absolute paths here).
setlocal
set "HK_DIR=%~dp0"
set "HK_PY=python"
if exist "%HK_DIR%python.path" set /p HK_PY=<"%HK_DIR%python.path"
if not defined HK_PY set "HK_PY=python"
set "HK_RUNNER="
if exist "%HK_DIR%runner.path" set /p HK_RUNNER=<"%HK_DIR%runner.path"
if not defined HK_RUNNER exit /b 0
"%HK_PY%" -X utf8 "%HK_RUNNER%" %*
exit /b %ERRORLEVEL%
"""

POSIX_SHIM = """\
#!/bin/sh
# Hook shim: generic launcher. Resolves interpreter and runner from sibling
# .path files (no absolute paths here).
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PY=$(cat "$DIR/python.path" 2>/dev/null)
[ -n "$PY" ] || PY=python3
RUNNER=$(cat "$DIR/runner.path" 2>/dev/null)
[ -n "$RUNNER" ] || exit 0
exec "$PY" -X utf8 "$RUNNER" "$@"
"""

# python [-X utf8] <script> <rest> — формат команд zaebal/choirboy installers.
COMMAND_PATTERN = re.compile(
    r'^"?python3?"?\s+(?:-X\s+utf8\s+)?"?([^"\s]+hook\.py)"?\s*(.*)$',
    re.IGNORECASE,
)


def _comspec() -> str:
    """Абсолютный путь cmd.exe (COMSPEC)."""
    return os.environ.get("COMSPEC") or "C:\\Windows\\System32\\cmd.exe"


def _data_root() -> Path:
    """Корень данных: env AEGIS_DATA → ~/.aegis/data (вне исходников)."""
    root = os.environ.get("AEGIS_DATA")
    return (
        Path(root) if root and Path(root).is_dir() else Path.home() / ".aegis" / "data"
    )


def ensure_tool_shim(tool: str, runner: Path) -> Path:
    """Создаёт/обновляет shim и .path-файлы для тулзы; возвращает путь shim.

    Контракт:
        invariant:
            Контент shim родовой; машинно-зависимые пути живут в .path-файлах.
    """
    bin_dir = _data_root() / tool / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    (bin_dir / "python.path").write_text(sys.executable + "\n", encoding="utf-8")
    (bin_dir / "runner.path").write_text(str(runner) + "\n", encoding="utf-8")
    (bin_dir / f"{tool}-hook.cmd").write_text(
        WINDOWS_SHIM, encoding="utf-8", newline="\r\n"
    )
    posix_shim = bin_dir / f"{tool}-hook.sh"
    posix_shim.write_text(POSIX_SHIM, encoding="utf-8", newline="\n")
    posix_shim.chmod(
        posix_shim.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH
    )
    return (
        bin_dir / f"{tool}-hook.cmd" if platform.system() == "Windows" else posix_shim
    )


def transform_command(command: str, shim: Path, hook_script: Path) -> str | None:
    """`python [-X utf8] <hook.py> <rest>` → `<comspec> /d /s /c <shim> <rest>`.

    Контракт:
        returns:
            Новая команда, если команда ссылается на hook_script (по совпадению
            нормализованного пути или имени файла); иначе None — чужие команды
            не трогаются.
    """
    match = COMMAND_PATTERN.match(command.strip())
    if not match:
        return None
    script_raw, rest = match.group(1), match.group(2)
    same_file = Path(script_raw).name == hook_script.name
    try:
        same_path = Path(script_raw).resolve() == hook_script.resolve()
    except OSError:
        same_path = False
    if not (same_file or same_path):
        return None
    if platform.system() == "Windows":
        return f'"{_comspec()}" /d /s /c "{shim}" {rest}'.strip()
    return f'sh "{shim}" {rest}'.strip()


def migrate_group(node: Any, shim: Path, hook_script: Path) -> int:
    """Рекурсивно заменяет команды хука внутри группы; возвращает число замен."""
    replaced = 0
    if isinstance(node, list):
        for item in node:
            replaced += migrate_group(item, shim, hook_script)
    elif isinstance(node, dict):
        for key, value in node.items():
            if key == "command" and isinstance(value, str):
                new_command = transform_command(value, shim, hook_script)
                if new_command:
                    node[key] = new_command
                    replaced += 1
            else:
                replaced += migrate_group(value, shim, hook_script)
    return replaced


def main() -> int:
    """CLI миграции: dry-run по умолчанию, --apply для записи (с бэкапом)."""
    parser = argparse.ArgumentParser(
        description="Migrate Antigravity hook groups to generic shim launchers"
    )
    parser.add_argument(
        "--tool", required=True, help="имя тулзы (каталог shim: $AEGIS_DATA/<tool>/bin)"
    )
    parser.add_argument(
        "--hook-script", required=True, type=Path, help="путь hook-скрипта тулзы"
    )
    parser.add_argument(
        "--config", required=True, type=Path, help="путь hooks.json (Antigravity)"
    )
    parser.add_argument("--groups", required=True, help="имена групп через запятую")
    parser.add_argument(
        "--apply", action="store_true", help="фактическая запись (по умолчанию dry-run)"
    )
    args = parser.parse_args()

    hook_script = args.hook_script.resolve()
    if not hook_script.is_file():
        print(f"ОШИБКА: hook-скрипт не найден: {hook_script}")
        return 1

    config = args.config
    try:
        data = json.loads(config.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        print(f"ОШИБКА: конфиг недоступен: {error}")
        return 1

    shim = ensure_tool_shim(args.tool, hook_script)
    print(f"Shim ({args.tool}): {shim}")

    replaced_total = 0
    for group in [g.strip() for g in args.groups.split(",") if g.strip()]:
        if group not in data:
            print(f"  [{group}] группа отсутствует — пропущена")
            continue
        replaced = migrate_group(data[group], shim, hook_script)
        replaced_total += replaced
        print(f"  [{group}] заменено команд: {replaced}")

    if not replaced_total:
        print("Менять нечего (все команды уже через shim или чужие).")
        return 0

    if not args.apply:
        print("Dry-run: изменения не записаны (повторите с --apply).")
        return 0

    backup = config.with_suffix(config.suffix + f".{args.tool}-shim.bak")
    shutil.copy2(config, backup)
    tmp = config.with_suffix(config.suffix + ".tmp")
    tmp.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    os.replace(tmp, config)
    print(f"Записано: {config} (бэкап: {backup.name})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
