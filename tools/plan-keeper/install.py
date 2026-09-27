#!/usr/bin/env python3
"""install.py — универсальный кросс-платформенный установщик Plan Keeper для AI-клиентов.

Обнаруживает установленные на машине AI-агенты по их конфигурационным каталогам
(с приоритетом env-переопределений) и идемпотентно регистрирует в них хуки
Plan Keeper.

Архитектура регистраций (стабилизатор / shim):
    Клиентские конфиги указывают НЕ на раннер напрямую, а на стабильный shim
    `<$AEGIS_DATA>/plan-keeper/bin/plan-keeper-hook.(cmd|sh)` — путь вне
    репозитория и вне установки Python, который никогда не меняется. Shim имеет
    родовой контент (без единого абсолютного пути): он читает из соседних файлов
    `python.path` и `runner.path` актуальный интерпретатор и путь раннера,
    записываемые установщиком. Переезд репозитория, апгрейд Python или переименование
    раннера требуют только повторного запуска установщика — клиентские конфиги
    не изменяются. Если `$AEGIS_DATA` недоступен, установщик деградирует к прямым
    регистрациям с закреплённым интерпретатором (прежнее поведение).

Поддерживаемые клиенты (декларативный реестр `CLIENTS`, вид регистрации — поле kind):
    zcode       ~/.zcode/cli/config.json            hooks.events.*, type=process (cmd/sh → shim)
    claude      ~/.claude/settings.json             hooks.*, type=command (shell → shim)
    codex       ~/.codex/hooks.json                 hooks.*, type=command (shell → shim)
    antigravity ~/.gemini/config/hooks.json         группа "plan-keeper" → PreInvocation
    opencode    ~/.config/opencode/opencode.json    массив "plugin" → plan-keeper.js (без shim)
    kimi        ~/.kimi-code/config.toml            [[hooks]] блок с маркерами

Env-переопределения: ZCODE_CONFIG_DIR, CLAUDE_CONFIG_DIR, CODEX_HOME,
ANTIGRAVITY_CONFIG_DIR, OPENCODE_CONFIG, KIMI_HOME, AEGIS_DATA.

Режимы:
    install (по умолчанию) — регистрация во всех обнаруженных клиентах;
    --client <name>        — ограничить набор клиентов (можно повторять);
    --force                — регистрировать даже в необнаруженных клиентах;
    --remove               — снять регистрации Plan Keeper (чужие хуки не трогаются);
    --status               — показать состояние, ничего не меняя;
    --dry-run              — печатать действия без записи файлов;
    --vault <path>         — явно указать каталог проектов и закэшировать его.

Гарантии:
    * идемпотентность — повторный запуск не создаёт дубликатов: записи Plan Keeper
      узнаются по маркерам (shim и легаси-путь раннера) и заменяются, чем
      обеспечивается миграция старых регистраций;
    * чужие данные конфигов сохраняются (бэкап `<config>.plan-keeper.bak`,
      атомарная запись); хуки zaebal/choirboy и чужие плагины не затрагиваются;
    * добавление нового клиента — одна запись данных в `CLIENTS` (+ строитель
      для нового `kind`, если форма регистрации уникальна).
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
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass

_TOOL_ROOT = Path(__file__).resolve().parent
for _dir in (_TOOL_ROOT / "core", _TOOL_ROOT / "adapters" / "common"):
    if str(_dir) not in sys.path:
        sys.path.insert(0, str(_dir))

from vault import (
    data_root,
    resolve_projects_dir,
    save_cached_projects_dir,
)

# Маркеры наших регистраций: текущая (shim) и легаси (прямой путь раннера/адаптера).
# Легаси-маркеры нужны, чтобы переустановка находила и заменяла старые записи.
SHIM_MARKER = "plan-keeper-hook"
CLI_MARKER = "plan_keeper_cli.py"
HOOK_MARKER = "plan_keeper_hook.py"
PLUGIN_MARKER = "plan-keeper"
REGISTRATION_MARKERS = (SHIM_MARKER, CLI_MARKER, HOOK_MARKER)

# Имя группы в Antigravity hooks.json и блока в Kimi config.toml.
ANTIGRAVITY_GROUP = "plan-keeper"
KIMI_BLOCK_BEGIN = (
    "# >>> Plan Keeper hook (managed by install.py; remove block to uninstall) >>>"
)
KIMI_BLOCK_END = "# <<< Plan Keeper hook <<<"

# Маркеры инструкционного блока для клиентов без нативных хуков (Gemini CLI и др.).
INSTRUCTIONS_BEGIN = "<!-- >>> Plan Keeper instructions (managed by install.py; remove block to uninstall) >>>"
INSTRUCTIONS_END = "<!-- <<< Plan Keeper instructions <<< -->"

# События-спецификации: (событие, matcher-регулярка | None). PostToolUse —
# правки файлов (Edit/Write: drift-guard) и TodoWrite (персистентный todo-стейт).
HOOK_EVENT_SPECS = (
    ("SessionStart", None),
    ("UserPromptSubmit", None),
    ("PostToolUse", "Edit|Write|TodoWrite"),
    ("Stop", None),
)

# Файлы плагина OpenCode (зарегистрированный JS-артефакт) и делегат Antigravity.
OPENCODE_PLUGIN = _TOOL_ROOT / "adapters" / "opencode" / "plan-keeper.js"
OPENCODE_HOOK = _TOOL_ROOT / "adapters" / "antigravity" / "plan_keeper_hook.py"

# ---------------------------------------------------------------------------
# Shim-стабилизатор: родовой лаунчер в $AEGIS_DATA (без абсолютных путей в контенте)
# ---------------------------------------------------------------------------

WINDOWS_SHIM_CONTENT = """\
@echo off
rem Plan Keeper hook shim: generic launcher. Resolves interpreter and runner
rem from sibling .path files written by install.py (no absolute paths here).
setlocal
set "PK_DIR=%~dp0"
set "PK_PY=python"
if exist "%PK_DIR%python.path" set /p PK_PY=<"%PK_DIR%python.path"
if not defined PK_PY set "PK_PY=python"
call set "PK_PY=%PK_PY%"
set "PK_RUNNER="
if exist "%PK_DIR%runner.path" set /p PK_RUNNER=<"%PK_DIR%runner.path"
if not defined PK_RUNNER exit /b 0
call set "PK_RUNNER=%PK_RUNNER%"
"%PK_PY%" -X utf8 "%PK_RUNNER%" %*
exit /b %ERRORLEVEL%
"""

POSIX_SHIM_CONTENT = """\
#!/bin/sh
# Plan Keeper hook shim: generic launcher. Resolves interpreter and runner
# from sibling .path files written by install.py (no absolute paths here).
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PY=$(cat "$DIR/python.path" 2>/dev/null)
[ -n "$PY" ] || PY=python3
RUNNER=$(cat "$DIR/runner.path" 2>/dev/null)
[ -n "$RUNNER" ] || exit 0
exec "$PY" -X utf8 "$RUNNER" "$@"
"""


def _to_portable_path(path_str: str) -> str:
    """Нормализует путь, заменяя User Profile и LocalAppData на переменные окружения на Windows."""
    if platform.system() != "Windows":
        home = os.environ.get("HOME")
        if home and path_str.startswith(home):
            return "$HOME" + path_str[len(home) :]
        return path_str

    local_appdata = os.environ.get("LOCALAPPDATA")
    if local_appdata and path_str.lower().startswith(local_appdata.lower()):
        return "%LOCALAPPDATA%" + path_str[len(local_appdata) :]

    userprofile = os.environ.get("USERPROFILE")
    if userprofile and path_str.lower().startswith(userprofile.lower()):
        return "%USERPROFILE%" + path_str[len(userprofile) :]

    return path_str


def _python_executable() -> str:
    """Абсолютный путь интерпретатора, запустившего установщик (без хардкода)."""
    return sys.executable or "python"


def _shim_dir() -> Path | None:
    """Каталог стабилизатора `<$AEGIS_DATA>/plan-keeper/bin` или None (нет data_root)."""
    root = data_root()
    return root / "plan-keeper" / "bin" if root else None


def ensure_shim(cli_path: Path) -> Path | None:
    """Создаёт/обновляет shim-стабилизатор и файлы-указатели (python.path, runner.path).

    Контракт:
        args:
            cli_path: абсолютный путь универсального раннера (plan_keeper_cli.py).
        returns:
            Путь платформенного shim-файла или None, если $AEGIS_DATA недоступен
            (установщик тогда деградирует к прямым регистрациям).
        invariant:
            Контент shim родовой — все машинно-зависимые пути живут в .path-файлах,
            которые перезаписываются при каждом запуске установщика.
    """
    bin_dir = _shim_dir()
    if not bin_dir:
        return None
    try:
        bin_dir.mkdir(parents=True, exist_ok=True)
        (bin_dir / "python.path").write_text(
            _to_portable_path(_python_executable()) + "\n", encoding="utf-8"
        )
        (bin_dir / "runner.path").write_text(
            _to_portable_path(str(cli_path)) + "\n", encoding="utf-8"
        )
        windows_shim = bin_dir / "plan-keeper-hook.cmd"
        windows_shim.write_text(WINDOWS_SHIM_CONTENT, encoding="utf-8", newline="\r\n")
        posix_shim = bin_dir / "plan-keeper-hook.sh"
        posix_shim.write_text(POSIX_SHIM_CONTENT, encoding="utf-8", newline="\n")
        posix_shim.chmod(
            posix_shim.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH
        )
        return windows_shim if platform.system() == "Windows" else posix_shim
    except OSError:
        return None


def _comspec() -> str:
    """Исполнитель cmd.exe (COMSPEC) — универсальный исполнитель .cmd на Windows."""
    return "cmd.exe"


def _hook_invocation(
    client: str, event: str, shim: Path | None, cli: Path
) -> dict[str, object]:
    """Формирует команду запуска хука через shim (или напрямую — деградация).

    Контракт:
        returns:
            {"command": str, "args": [str, ...]} для process-типа (без shell) и
            {"command_line": str} для shell-типа. На Windows shim исполняется
            через `cmd.exe /d /s /c`, на POSIX — через `sh`. command_line
            содержит кавычки и пригоден только хостам, исполняющим строку
            как есть; спавнер Antigravity ре-экранирует кавычки (токен
            `"cmd.exe"` превращается в `\"cmd.exe\"` и не находится), поэтому
            для него command_line собирает `_antigravity_command_line`.
    """
    hook_args = ["--hook", "--client", client, "--event", event]
    if platform.system() == "Windows":
        if shim:
            portable_shim = _to_portable_path(str(shim))
            return {
                "command": _comspec(),
                "args": ["/d", "/s", "/c", portable_shim, *hook_args],
                "command_line": f'"{_comspec()}" /d /s /c "{portable_shim}" {" ".join(hook_args)}',
            }
        portable_cli = _to_portable_path(str(cli))
        portable_py = _to_portable_path(_python_executable())
        return {
            "command": portable_py,
            "args": ["-X", "utf8", portable_cli, *hook_args],
            "command_line": f'"{portable_py}" -X utf8 "{portable_cli}" {" ".join(hook_args)}',
        }
    if shim:
        return {
            "command": "sh",
            "args": [str(shim), *hook_args],
            "command_line": f'sh "{shim}" {" ".join(hook_args)}',
        }
    return {
        "command": "python3",
        "args": ["-X", "utf8", str(cli), *hook_args],
        "command_line": f'python3 -X utf8 "{cli}" {" ".join(hook_args)}',
    }


def _antigravity_command_line(invocation: dict[str, Any]) -> str | None:
    """Собирает command_line хука для спавнера Antigravity без кавычек.

    Контракт:
        Спавнер Antigravity ре-экранирует кавычки в строке хука, поэтому
        безопасная command_line не содержит ни одной кавычки, а токены —
        ни одного пробела. Возвращает строку `<program> <args...>` либо None,
        если безопасная сборка невозможна: вызывающий код обязан отказаться
        от регистрации (fail-safe — хук с кавычками блокирует каждый вызов
        инструмента).
    """
    tokens = [str(invocation["command"]), *[str(a) for a in invocation["args"]]]
    if any((" " in t) or ("\t" in t) or ('"' in t) for t in tokens):
        return None
    return " ".join(tokens)


def _plain_command_line(shim: Path | None, cli: Path) -> str:
    """Команда ручного вывода баннера (--format plain) через shim или напрямую."""
    if platform.system() == "Windows":
        if shim:
            return f'"{_comspec()}" /d /s /c "{_to_portable_path(str(shim))}" --format plain'
        return f'"{_to_portable_path(_python_executable())}" -X utf8 "{_to_portable_path(str(cli))}" --format plain'
    if shim:
        return f'sh "{shim}" --format plain'
    return f'python3 -X utf8 "{cli}" --format plain'


# ---------------------------------------------------------------------------
# Общие помощники конфигов
# ---------------------------------------------------------------------------


def _backup(path: Path) -> Path | None:
    """Создаёт роллинг-бэкап конфига перед первой записью за прогон."""
    if not path.is_file():
        return None
    backup = path.with_suffix(path.suffix + ".plan-keeper.bak")
    shutil.copy2(path, backup)
    return backup


def _write_text_atomic(path: Path, text: str) -> None:
    """Атомарно пишет текст: временный файл в том же каталоге + os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def _read_json(path: Path) -> dict:
    """Читает JSON-конфиг; отсутствующий/битый файл трактуется как пустой объект."""
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_json(path: Path, data: dict, dry: bool) -> str:
    """Сериализует конфиг (UTF-8, indent=2) с бэкапом и атомарной записью."""
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if dry:
        return f"dry-run: изменения для {path} не записаны"
    backup = _backup(path)
    _write_text_atomic(path, text)
    return f"записано: {path}" + (
        f" (бэкап: {backup.name})" if backup else " (создан новый)"
    )


def _write_text_to(config: Path, text: str, dry: bool) -> str:
    """Пишет текст в конфиг с бэкапом и атомарной заменой (обёртка отчёта)."""
    if dry:
        return f"dry-run: изменения для {config} не записаны"
    backup = _backup(config)
    _write_text_atomic(config, text)
    return f"записано: {config}" + (
        f" (бэкап: {backup.name})" if backup else " (создан новый)"
    )


def _entry_mentions(entry: object, *markers: str) -> bool:
    """Проверяет, содержит ли произвольная JSON-структура хоть один из маркеров."""
    try:
        text = json.dumps(entry, ensure_ascii=False)
    except (TypeError, ValueError):
        return False
    return any(marker in text for marker in markers)


# ---------------------------------------------------------------------------
# Строители регистраций (по kind), параметризованные спецификацией клиента
# ---------------------------------------------------------------------------


def _install_zcode_events(
    config: Path, events_spec, shim: Path | None, cli: Path, dry: bool
) -> str:
    """Регистрирует хуки в конфиге ZCode: hooks.events.*, type=process (без shell).

    Контракт:
        invariant:
            `hooks.enabled: true` обязателен (хуки конфига отключены по умолчанию);
            чужие события и записи сохраняются, наши — заменяются (идемпотентность
            и миграция легаси-регистраций по маркерам).
    """
    data = _read_json(config)
    hooks = data.setdefault("hooks", {})
    hooks["enabled"] = True
    events = hooks.setdefault("events", {})
    for event, matcher in events_spec:
        invocation = _hook_invocation("zcode", event, shim, cli)
        entries = [
            e
            for e in events.get(event, [])
            if not _entry_mentions(e, *REGISTRATION_MARKERS)
        ]
        outer: dict[str, Any] = {
            "hooks": [
                {
                    "type": "process",
                    "command": invocation["command"],
                    "args": invocation["args"],
                    "timeoutMs": 5000,
                    "statusMessage": "Plan Keeper: sticky plan",
                }
            ]
        }
        if matcher:
            outer["matcher"] = matcher
        entries.append(outer)
        events[event] = entries
    return _write_json(config, data, dry)


def _remove_zcode_events(config: Path, dry: bool) -> str:
    """Снимает регистрации Plan Keeper из конфига ZCode (чужие хуки сохраняются)."""
    data = _read_json(config)
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return f"нет регистраций в {config}"
    events = hooks.get("events")
    if isinstance(events, dict):
        for event in list(events):
            kept = [
                e
                for e in events[event]
                if not _entry_mentions(e, *REGISTRATION_MARKERS)
            ]
            if kept:
                events[event] = kept
            else:
                del events[event]
        if not events:
            del hooks["events"]
            if set(hooks) <= {"enabled"}:
                del data["hooks"]
    return _write_json(config, data, dry)


def _install_claude_style(
    config: Path, client: str, events_spec, shim: Path | None, cli: Path, dry: bool
) -> str:
    """Регистрирует хуки в JSON-схеме hooks Claude Code/Codex (type=command, shell-строка)."""
    data = _read_json(config)
    hooks = data.setdefault("hooks", {})
    for event, matcher in events_spec:
        invocation = _hook_invocation(client, event, shim, cli)
        entries = [
            e
            for e in hooks.get(event, [])
            if not _entry_mentions(e, *REGISTRATION_MARKERS)
        ]
        outer: dict[str, Any] = {
            "hooks": [
                {
                    "type": "command",
                    "command": invocation["command_line"],
                    "timeout": 10,
                }
            ]
        }
        if matcher:
            outer["matcher"] = matcher
        entries.append(outer)
        hooks[event] = entries
    return _write_json(config, data, dry)


def _remove_claude_style(config: Path, dry: bool) -> str:
    """Снимает регистрации Plan Keeper из JSON-схемы hooks Claude Code/Codex."""
    data = _read_json(config)
    hooks = data.get("hooks")
    if not isinstance(hooks, dict):
        return f"нет регистраций в {config}"
    for event in list(hooks):
        if not isinstance(hooks[event], list):
            continue
        kept = [
            e for e in hooks[event] if not _entry_mentions(e, *REGISTRATION_MARKERS)
        ]
        if kept:
            hooks[event] = kept
        else:
            del hooks[event]
    if not hooks:
        del data["hooks"]
    return _write_json(config, data, dry)


def _install_antigravity(config: Path, shim: Path | None, cli: Path, dry: bool) -> str:
    """Обновляет/создаёт группу `plan-keeper` в hooks.json Antigravity.

    Контракт:
        invariant:
            Группы других тулов (zaebal, choirboy) не затрагиваются; наша группа
            заменяется целиком (идемпотентность и миграция с легаси-пути).
            command_line собирается без кавычек (`_antigravity_command_line`);
            при невозможности безопасной сборки конфиг не изменяется.
    """
    data = _read_json(config)
    invocation = _hook_invocation("antigravity", "PreInvocation", shim, cli)
    command_line = _antigravity_command_line(invocation)
    if command_line is None:
        return (
            "ОШИБКА: путь shim/интерпретатора содержит пробел — безопасная "
            "command_line для Antigravity невозможна, конфиг не изменён"
        )
    data[ANTIGRAVITY_GROUP] = {
        "PreInvocation": [
            {
                "type": "command",
                "command": command_line,
                "timeout": 15,
            }
        ]
    }
    return _write_json(config, data, dry)


def _remove_antigravity(config: Path, dry: bool) -> str:
    """Удаляет группу `plan-keeper` (и записи с нашими маркерами) из Antigravity."""
    data = _read_json(config)
    data.pop(ANTIGRAVITY_GROUP, None)
    for group in list(data):
        entries = data[group]
        if isinstance(entries, dict):
            cleaned = {
                event: [e for e in lst if not _entry_mentions(e, *REGISTRATION_MARKERS)]
                for event, lst in entries.items()
                if isinstance(lst, list)
            }
            cleaned = {event: lst for event, lst in cleaned.items() if lst}
            if cleaned:
                data[group] = cleaned
            else:
                del data[group]
    return _write_json(config, data, dry)


def _install_opencode(config: Path, dry: bool) -> str:
    """Регистрирует plan-keeper.js в массиве "plugin" конфига OpenCode.

    Контракт:
        invariant:
            Чужие плагины массива сохраняются; старые регистрации Plan Keeper
            заменяются актуальным путём; битый (например JSONC) конфиг НЕ
            перезаписывается.
    """
    try:
        data = json.loads(config.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise TypeError
    except (OSError, ValueError, TypeError):
        return f"ОШИБКА: {config} отсутствует или не является чистым JSON — пропущено"
    plugins = data.get("plugin")
    if not isinstance(plugins, list):
        plugins = []
    plugins = [p for p in plugins if not (isinstance(p, str) and PLUGIN_MARKER in p)]
    plugins.append(str(OPENCODE_PLUGIN))
    data["plugin"] = plugins
    return _write_json(config, data, dry)


def _remove_opencode(config: Path, dry: bool) -> str:
    """Удаляет регистрации Plan Keeper из массива "plugin" OpenCode."""
    try:
        data = json.loads(config.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise TypeError
    except (OSError, ValueError, TypeError):
        return f"ОШИБКА: {config} отсутствует или не является чистым JSON — пропущено"
    plugins = data.get("plugin")
    if isinstance(plugins, list):
        data["plugin"] = [
            p for p in plugins if not (isinstance(p, str) and PLUGIN_MARKER in p)
        ]
    return _write_json(config, data, dry)


def _kimi_block(command_line: str) -> str:
    """Формирует TOML-блок хука Kimi (конвенция tools/zaebal: [[hooks]])."""
    return (
        f"{KIMI_BLOCK_BEGIN}\n"
        f"[[hooks]]\n"
        f'event = "UserPromptSubmit"\n'
        f"command = '{command_line}'\n"
        f"timeout = 10\n"
        f"{KIMI_BLOCK_END}"
    )


def _install_kimi(config: Path, shim: Path | None, cli: Path, dry: bool) -> str:
    """Вставляет/обновляет TOML-блок Plan Keeper в config.toml Kimi CLI."""
    try:
        text = config.read_text(encoding="utf-8")
    except OSError:
        text = ""
    invocation = _hook_invocation("kimi", "UserPromptSubmit", shim, cli)
    pattern = re.compile(
        re.escape(KIMI_BLOCK_BEGIN) + r".*?" + re.escape(KIMI_BLOCK_END), re.DOTALL
    )
    block = _kimi_block(invocation["command_line"])
    # Замена через функцию: command_line содержит пути Windows, которые re.sub
    # иначе интерпретировал бы как escape-последовательности шаблона.
    new_text = (
        pattern.sub(lambda _: block, text)
        if pattern.search(text)
        else ((text.rstrip() + "\n\n" if text.strip() else "") + block + "\n")
    )
    return _write_text_to(config, new_text, dry)


def _remove_kimi(config: Path, dry: bool) -> str:
    """Удаляет TOML-блок Plan Keeper из config.toml Kimi CLI."""
    try:
        text = config.read_text(encoding="utf-8")
    except OSError:
        return f"нет регистраций в {config}"
    pattern = re.compile(
        r"\n*"
        + re.escape(KIMI_BLOCK_BEGIN)
        + r".*?"
        + re.escape(KIMI_BLOCK_END)
        + r"\n*",
        re.DOTALL,
    )
    if not pattern.search(text):
        return f"нет регистраций в {config}"
    return _write_text_to(config, pattern.sub("\n", text), dry)


def _instructions_block(command_line: str) -> str:
    """Формирует инструкционный блок для глобального instructions-файла клиента."""
    lines = [
        INSTRUCTIONS_BEGIN,
        "## Sticky Plan (Plan Keeper)",
        "В начале каждой сессии и перед каждой новой задачей выполни в shell команду:",
        f"`{command_line}`",
        "Её вывод (баннер [STICKY PLAN ENFORCEMENT]) — SSOT активной задачи в Obsidian Vault:",
        "работай строго над указанным текущим шагом; пустой вывод — активных задач нет.",
        INSTRUCTIONS_END,
    ]
    return "\n".join(lines)


def _install_instructions(config: Path, shim: Path | None, cli: Path, dry: bool) -> str:
    """Вставляет/обновляет инструкционный блок в instructions-файле клиента без хуков.

    Контракт:
        invariant:
            Существующий блок (по маркерам) заменяется целиком — идемпотентность;
            остальной контент файла пользователя сохраняется.
    """
    try:
        text = config.read_text(encoding="utf-8")
    except OSError:
        text = ""
    pattern = re.compile(
        re.escape(INSTRUCTIONS_BEGIN) + r".*?" + re.escape(INSTRUCTIONS_END), re.DOTALL
    )
    block = _instructions_block(_plain_command_line(shim, cli))
    new_text = (
        pattern.sub(lambda _: block, text)
        if pattern.search(text)
        else ((text.rstrip() + "\n\n" if text.strip() else "") + block + "\n")
    )
    return _write_text_to(config, new_text, dry)


def _remove_instructions(config: Path, dry: bool) -> str:
    """Удаляет инструкционный блок Plan Keeper из instructions-файла клиента."""
    try:
        text = config.read_text(encoding="utf-8")
    except OSError:
        return f"нет регистраций в {config}"
    pattern = re.compile(
        r"\n*"
        + re.escape(INSTRUCTIONS_BEGIN)
        + r".*?"
        + re.escape(INSTRUCTIONS_END)
        + r"\n*",
        re.DOTALL,
    )
    if not pattern.search(text):
        return f"нет регистраций в {config}"
    return _write_text_to(config, pattern.sub("\n", text), dry)


# ---------------------------------------------------------------------------
# Декларативный реестр клиентов: добавление нового агента — одна запись
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ClientSpec:
    """Декларация AI-клиента в реестре установщика.

    Атрибуты:
        name:       идентификатор клиента (значение --client и имя в payload хука);
        root:       вычислятор корневого каталога конфигурации (env-переопределения внутри);
        config_rel: относительный путь файла конфига от корня;
        kind:       вид регистрации ("zcode" | "claude" | "codex" | "antigravity" |
                    "opencode" | "kimi") — выбирает строитель;
        marker:     подстрока-признак нашей регистрации для --status.
    """

    name: str
    root: Callable[[], Path]
    config_rel: str
    kind: str
    marker: str

    def config_path(self) -> Path:
        """Абсолютный путь файла конфига клиента."""
        return self.root() / self.config_rel

    def is_detected(self) -> bool:
        """Клиент установлен, если его конфигурационный каталог существует."""
        return self.root().is_dir()

    def is_registered(self) -> bool:
        """Есть ли уже регистрация Plan Keeper в конфиге клиента (по маркеру)."""
        try:
            content = self.config_path().read_text(encoding="utf-8", errors="ignore")
        except OSError:
            return False
        if self.kind in ("zcode", "claude", "codex", "antigravity"):
            return any(
                marker in content
                for marker in (SHIM_MARKER, CLI_MARKER, HOOK_MARKER, self.marker)
            )
        return self.marker in content


def _zcode_root() -> Path:
    """Корневой каталог конфигурации ZCode (env `ZCODE_CONFIG_DIR` → ~/.zcode)."""
    return Path(os.environ.get("ZCODE_CONFIG_DIR") or Path.home() / ".zcode")


def _claude_root() -> Path:
    """Корневой каталог конфигурации Claude Code (env `CLAUDE_CONFIG_DIR` → ~/.claude)."""
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def _codex_root() -> Path:
    """Корневой каталог конфигурации Codex (env `CODEX_HOME` → ~/.codex)."""
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")


def _antigravity_root() -> Path:
    """Корневой каталог конфигурации Antigravity (env `ANTIGRAVITY_CONFIG_DIR` → ~/.gemini)."""
    return Path(os.environ.get("ANTIGRAVITY_CONFIG_DIR") or Path.home() / ".gemini")


def _opencode_root() -> Path:
    """Корневой каталог конфигурации OpenCode (env `OPENCODE_CONFIG` → файл)."""
    explicit = os.environ.get("OPENCODE_CONFIG")
    if explicit:
        return Path(explicit).parent
    xdg = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(xdg) / "opencode"


def _opencode_config_path() -> Path:
    """Путь файла opencode.json (env `OPENCODE_CONFIG` / XDG / ~/.config)."""
    explicit = os.environ.get("OPENCODE_CONFIG")
    if explicit:
        return Path(explicit)
    return _opencode_root() / "opencode.json"


def _kimi_root() -> Path:
    """Корневой каталог конфигурации Kimi CLI (env `KIMI_HOME` → ~/.kimi-code)."""
    return Path(os.environ.get("KIMI_HOME") or Path.home() / ".kimi-code")


CLIENTS: list[ClientSpec] = [
    ClientSpec("zcode", _zcode_root, "cli/config.json", "zcode", SHIM_MARKER),
    ClientSpec("claude", _claude_root, "settings.json", "claude", SHIM_MARKER),
    ClientSpec("codex", _codex_root, "hooks.json", "codex", SHIM_MARKER),
    ClientSpec(
        "antigravity",
        _antigravity_root,
        "config/hooks.json",
        "antigravity",
        HOOK_MARKER,
    ),
    ClientSpec("opencode", _opencode_root, "opencode.json", "opencode", PLUGIN_MARKER),
    ClientSpec(
        "gemini-cli",
        _antigravity_root,
        "GEMINI.md",
        "instructions",
        "Plan Keeper instructions",
    ),
    ClientSpec("kimi", _kimi_root, "config.toml", "kimi", KIMI_BLOCK_BEGIN),
]

_CLIENT_BY_NAME: dict[str, ClientSpec] = {spec.name: spec for spec in CLIENTS}


def install_client(name: str, cli: Path, dry: bool, shim: Path | None = None) -> str:
    """Регистрирует Plan Keeper в клиенте по его спецификации (диспетчер по kind).

    Контракт:
        args:
            name: имя клиента из CLIENTS;
            cli:  путь универсального раннера (используется при деградации без shim);
            shim: путь стабилизатора; None → попытаться создать, при неудаче —
                  прямая регистрация с закреплённым интерпретатором.
        returns:
            Строка отчёта об операции.
    """
    spec = _CLIENT_BY_NAME[name]
    config = spec.config_path()
    if spec.kind == "opencode":
        config = _opencode_config_path()
        return _install_opencode(config, dry)
    if shim is None:
        shim = ensure_shim(cli)
    if spec.kind == "instructions":
        return _install_instructions(config, shim, cli, dry)
    if spec.kind == "zcode":
        return _install_zcode_events(config, HOOK_EVENT_SPECS, shim, cli, dry)
    if spec.kind in ("claude", "codex"):
        return _install_claude_style(
            config, spec.kind, HOOK_EVENT_SPECS, shim, cli, dry
        )
    if spec.kind == "antigravity":
        return _install_antigravity(config, shim, cli, dry)
    if spec.kind == "kimi":
        return _install_kimi(config, shim, cli, dry)
    return f"ОШИБКА: неизвестный kind '{spec.kind}'"


def remove_client(name: str, dry: bool) -> str:
    """Снимает регистрации Plan Keeper из конфига клиента (диспетчер по kind)."""
    spec = _CLIENT_BY_NAME[name]
    config = spec.config_path()
    if spec.kind == "opencode":
        return _remove_opencode(_opencode_config_path(), dry)
    if spec.kind == "instructions":
        return _remove_instructions(config, dry)
    if spec.kind == "zcode":
        return _remove_zcode_events(config, dry)
    if spec.kind in ("claude", "codex"):
        return _remove_claude_style(config, dry)
    if spec.kind == "antigravity":
        return _remove_antigravity(config, dry)
    if spec.kind == "kimi":
        return _remove_kimi(config, dry)
    return f"ОШИБКА: неизвестный kind '{spec.kind}'"


def _resolve_cli_path() -> Path:
    """Абсолютный путь универсального раннера от расположения install.py."""
    return _TOOL_ROOT / "adapters" / "common" / "plan_keeper_cli.py"


def main() -> int:
    """CLI установщика: авто-детект клиентов и идемпотентная регистрация хуков.

    Контракт:
        returns:
            0 — успех (включая «нечего менять»); 1 — ошибка исполнения.
    """
    parser = argparse.ArgumentParser(
        description="Plan Keeper installer — register sticky-plan hooks in detected AI clients"
    )
    parser.add_argument(
        "--client",
        action="append",
        choices=[spec.name for spec in CLIENTS],
        help="ограничить действие клиентом (можно повторять; по умолчанию — все обнаруженные)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="регистрировать даже в необнаруженных клиентах",
    )
    parser.add_argument(
        "--remove", action="store_true", help="снять регистрации Plan Keeper"
    )
    parser.add_argument(
        "--status", action="store_true", help="показать состояние и выйти"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="печатать действия без записи файлов"
    )
    parser.add_argument(
        "--vault",
        type=Path,
        default=None,
        help="явный каталог проектов vault (кэшируется)",
    )
    args = parser.parse_args()

    cli_path = _resolve_cli_path()
    if not cli_path.is_file():
        print(f"ОШИБКА: раннер не найден: {cli_path}")
        return 1

    # Vault: резолвим и кэшируем, чтобы хуки клиентов стартовали по fast path.
    vault_dir = resolve_projects_dir(args.vault)
    if vault_dir:
        if not args.dry_run:
            save_cached_projects_dir(vault_dir)
        print(f"Vault проектов: {vault_dir}")
    else:
        print(
            "ПРЕДУПРЕЖДЕНИЕ: vault проектов не найден — хуки будут работать в режиме no-op"
        )

    shim = ensure_shim(cli_path)
    if shim:
        print(f"Shim-стабилизатор: {shim}")
    else:
        print(
            "ПРЕДУПРЕЖДЕНИЕ: $AEGIS_DATA недоступен — регистрации будут прямыми (путь раннера в конфигах)"
        )

    selected = [spec for spec in CLIENTS if not args.client or spec.name in args.client]
    exit_code = 0
    verb = "Снятие" if args.remove else "Установка"
    print(
        f"\n{verb} хуков Plan Keeper ({'dry-run' if args.dry_run else 'реальный режим'}):"
    )
    for spec in selected:
        if not spec.is_detected() and not args.force:
            print(f"  [{spec.name:<12}] пропущен — клиент не обнаружен ({spec.root()})")
            continue
        try:
            if args.remove:
                report = remove_client(spec.name, args.dry_run)
            else:
                report = install_client(spec.name, cli_path, args.dry_run, shim)
            print(f"  [{spec.name:<12}] {report}")
        except Exception as error:  # noqa: BLE001 — установщик не должен падать целиком
            print(f"  [{spec.name:<12}] ОШИБКА: {error}")
            exit_code = 1

    print("\nГотово. Хуки активируются при следующем запуске соответствующих клиентов.")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
