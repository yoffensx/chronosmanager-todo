"""Chronos MCP Server — единый SSOT-контракт задач и гейтов качества.

Запуск: ``python -m chronos_mcp.server`` (stdout — только протокол).
Логирование — только в stderr или файл, чтобы не портить JSON-RPC поток.
"""

from __future__ import annotations

import configparser
import json
import os
import re
import sys
import uuid as _uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from chronos_store.chronos_sqlite import (
    CANONICAL_BOARDS,
    ChronosTaskStore,
    default_chronos_db_path,
    normalize_board_name,
)

from chronos_mcp.handlers import (
    format_commit_message_handler,
    get_context_handler,
    resolve_gate_config,
    run_all_gates_handler,
    run_gate_handler,
)
from chronos_mcp.piggybacking import format_focus_footer, wrap_auto_inject_banner
from chronos_mcp.schemas import TOOLS

try:
    from mcp.server import Server
    from mcp.server.stdio import stdio_server
except ImportError:  # pragma: no cover
    Server = None  # type: ignore[assignment, misc]

_DEFAULT_DB = default_chronos_db_path()
DB_PATH = os.environ.get("CHRONOS_DB_PATH") or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
_TOOL_NAMES = {tool["name"] for tool in TOOLS}
_TOOL_ALIASES = {f"chronos_{n}" for n in _TOOL_NAMES}
assert len(_TOOL_NAMES) == len(TOOLS), "Коллизия имён инструментов"
OUT_LIMIT = 20000

# Per-process flag для Auto-inject session context (ADR-0008)
_SESSION_CTX_SENT: bool = False


@dataclass
class ToolContext:
    """Контекст вызова на всех входах MCP (principal/perms/req-op ID/scope/timeout)."""

    principal: str = "local-agent"
    perms: frozenset[str] = field(default_factory=lambda: frozenset({"tasks:read", "tasks:write"}))
    req_id: str = ""
    op_id: str = ""
    scope: str = "chronos"
    timeout_sec: int = 30

    @classmethod
    def from_env(cls, args: dict[str, Any]) -> ToolContext:
        perms = os.environ.get("CHRONOS_PERMS", "tasks:read,tasks:write").split(",")
        return cls(
            principal=os.environ.get("CHRONOS_PRINCIPAL", "local-agent"),
            perms=frozenset(p.strip() for p in perms if p.strip()),
            req_id=str(args.pop("_req_id", "") or _uuid.uuid4()),
            op_id=str(args.pop("_op_id", "") or _uuid.uuid4()),
            scope=str(args.pop("_scope", "chronos")),
        )


_STORE_CACHE: ChronosTaskStore | None = None
_STORE_DB_PATH: str | None = None
_WARNED_DEFAULT_BOARD: bool = False


def get_store() -> ChronosTaskStore:
    """Фабрика стора: PG (CHRONOS_PG_DSN, схема chronos — ADR-0011) или SQLite."""
    global _STORE_CACHE, _STORE_DB_PATH, _WARNED_DEFAULT_BOARD

    dsn = os.environ.get("CHRONOS_PG_DSN")
    if dsn:
        from chronos_store.chronos_pg import ChronosPgTaskStore

        return ChronosPgTaskStore(dsn)  # type: ignore[return-value]
    db = os.environ.get("CHRONOS_DB_PATH") or DB_PATH or (str(_DEFAULT_DB) if _DEFAULT_DB else "")
    if not db:
        raise ValueError("CHRONOS_DB_PATH не задан (Chronos — единственный SSOT)")

    if _STORE_CACHE is not None and _STORE_DB_PATH == db:
        return _STORE_CACHE

    store_instance = ChronosTaskStore(db)
    _STORE_CACHE = store_instance
    _STORE_DB_PATH = db

    if not _WARNED_DEFAULT_BOARD:
        _WARNED_DEFAULT_BOARD = True
        env_def = os.environ.get("CHRONOS_DEFAULT_PROJECT")
        if env_def:
            try:
                _active = [b["name"] for b in store_instance.list_boards()]
                if _active and env_def not in _active:
                    import sys as _sys

                    print(
                        f"[talos-chronos] INFO: CHRONOS_DEFAULT_PROJECT={env_def!r} не входит в активные доски {_active}.",
                        file=_sys.stderr,
                    )
            except Exception:
                pass
    return store_instance


# Историческое имя (внутренние вызовы); публичный вход — get_store()
_store = get_store


def _truncate(text: str) -> str:
    return text if len(text) <= OUT_LIMIT else text[:OUT_LIMIT] + "\n…[truncated]"


def _normalize_tool_name(name: str) -> str:
    """chronos_create_task → create_task (legacy-алиас), create_task → create_task."""
    return name[len("chronos_") :] if name.startswith("chronos_") else name


def _talos_gates_unavailable() -> ValueError:
    """Деградация gate-инструментов вне talos-окружения (монорепо ADR-0008)."""
    return ValueError(
        "Инструменты гейтов/советника недоступны: пакеты talos-core/talos-gates не "
        "установлены в окружение chronos-mcp. Варианты: (1) установить их рядом "
        "(editable из checkout talos) — инструменты включатся автоматически; "
        "(2) вызывать гейты через talos MCP-гейтвей (runtime-gateway :8790)."
    )


def _focus_footer(store: ChronosTaskStore | None = None) -> str:
    try:
        s = store if store is not None else _store()
        return format_focus_footer(s)
    except Exception:  # noqa: BLE001
        return ""


# Алиасы функций для совместимости с тестами
_resolve_gate_config = resolve_gate_config
_run_gate = run_gate_handler
_run_all_gates = run_all_gates_handler
_get_context = get_context_handler


def _find_git_root(path: Path) -> Path | None:
    """Ищет ближайший корень git-репозитория (.git папка или .git файл)."""
    curr = path.resolve()
    for parent in [curr, *curr.parents]:
        git_entry = parent / ".git"
        if git_entry.exists():
            return parent
    return None


def _get_git_remote_repo_name(git_root: Path) -> str | None:
    """Извлекает каноническое имя репозитория из .git/config (origin remote url)."""
    try:
        git_dir = git_root / ".git"
        config_file: Path | None = None
        if git_dir.is_dir():
            config_file = git_dir / "config"
        elif git_dir.is_file():
            content = git_dir.read_text(encoding="utf-8").strip()
            if content.startswith("gitdir:"):
                target = Path(content[len("gitdir:") :].strip())
                if not target.is_absolute():
                    target = (git_root / target).resolve()
                config_file = target / "config"

        if config_file and config_file.is_file():
            parser = configparser.ConfigParser()
            parser.read(str(config_file), encoding="utf-8")
            for section in parser.sections():
                if section == 'remote "origin"' or section.startswith("remote "):
                    url = parser.get(section, "url", fallback="")
                    if url:
                        cleaned = url.rstrip("/").removesuffix(".git")
                        repo_name = re.split(r"[/:]", cleaned)[-1].lower()
                        return normalize_board_name(repo_name)
    except Exception:
        pass
    return None


def _find_dot_chronos(start_path: Path, git_root: Path | None) -> tuple[str, str] | None:
    """Ищет файл .chronos / .chronos.json / .chronos.yaml от start_path до git_root."""
    curr = start_path.resolve()
    boundary = git_root.resolve() if git_root else None
    check_paths: list[Path] = []

    p = curr
    while True:
        check_paths.append(p)
        if boundary and p == boundary:
            break
        if p.parent == p:
            break
        p = p.parent

    for folder in check_paths:
        for candidate in (".chronos", ".chronos.json", ".chronos.yaml", ".chronos.yml"):
            target_file = folder / candidate
            if target_file.is_file():
                try:
                    content = target_file.read_text(encoding="utf-8").strip()
                    if not content:
                        continue
                    if candidate.endswith(".json") or content.startswith("{"):
                        data = json.loads(content)
                        if isinstance(data, dict):
                            b = data.get("board") or data.get("project")
                            if b and isinstance(b, str):
                                return normalize_board_name(b.strip()), str(target_file)
                    else:
                        import yaml

                        data = yaml.safe_load(content)
                        if isinstance(data, dict):
                            b = data.get("board") or data.get("project")
                            if b and isinstance(b, str):
                                return normalize_board_name(b.strip()), str(target_file)
                        elif isinstance(data, str) and data.strip():
                            return normalize_board_name(data.strip()), str(target_file)
                except Exception:
                    pass
    return None


def _detect_board_from_path(target_path: Path) -> str | None:
    """Сопоставляет путь рабочей директории с каноническими досками платформы."""
    try:
        resolved = target_path.resolve()
        parts = [p.lower() for p in resolved.parts]
        for part in reversed(parts):
            normalized = normalize_board_name(part)
            if normalized in CANONICAL_BOARDS:
                return normalized
            dir_mapping = {
                "chronosmanager": "chronosmanager-todo",
                "athena": "athena-brain",
                "metis": "metis-notes-keeper",
                "mirage": "mirage-spoofing-system",
                "argus": "argus-bot",
                "behemoth": "behemoth-pentest",
                "sybil": "sybil-recon",
                "platform": "ops-meta",
            }
            if part in dir_mapping:
                return dir_mapping[part]
    except Exception:
        pass
    return None


@dataclass
class _RoutingCacheEntry:
    board: str
    source: str
    talos_mtime: float | None
    dot_chronos_mtime: float | None
    git_config_mtime: float | None
    active_board_name: str | None


_ROUTING_CACHE: dict[str, _RoutingCacheEntry] = {}


def _get_file_mtime(p: Path | None) -> float | None:
    try:
        return p.stat().st_mtime if p and p.is_file() else None
    except Exception:
        return None


def _invalidate_routing_cache() -> None:
    _ROUTING_CACHE.clear()


def _resolve_fallback_sources(
    store: ChronosTaskStore, eff_cwd: Path, git_root: Path | None
) -> tuple[str, str]:
    """Вспомогательный каскад: env_var -> git remote -> git root -> path scan -> active task -> default."""
    # 4. CHRONOS_DEFAULT_PROJECT env var
    env_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT")
    if env_proj and env_proj.strip():
        return normalize_board_name(env_proj.strip()), "env_var"

    # 5. git remote origin
    if git_root:
        remote_board = _get_git_remote_repo_name(git_root)
        if remote_board and (
            remote_board in CANONICAL_BOARDS
            or (
                hasattr(store, "list_boards")
                and any(b["name"] == remote_board for b in store.list_boards())
            )
        ):
            return remote_board, "git_remote"

    # 6. git root folder name
    if git_root:
        norm_root = normalize_board_name(git_root.name.lower())
        if norm_root in CANONICAL_BOARDS:
            return norm_root, "git_root"
        dir_map = {
            "chronosmanager": "chronosmanager-todo",
            "athena": "athena-brain",
            "metis": "metis-notes-keeper",
            "mirage": "mirage-spoofing-system",
            "argus": "argus-bot",
            "behemoth": "behemoth-pentest",
            "sybil": "sybil-recon",
            "platform": "ops-meta",
        }
        if git_root.name.lower() in dir_map:
            return dir_map[git_root.name.lower()], "git_root"

    # 7. Path segments fallback
    detected = _detect_board_from_path(eff_cwd)
    if detected:
        return detected, "path_scan"

    # 8. Active task board
    try:
        active = store.get_active_task()
        if active and getattr(active, "board", None) and active.board:
            return normalize_board_name(active.board), "active_task"
    except Exception:
        pass

    return "talos", "fallback_default"


def resolve_board_with_source(store: ChronosTaskStore, cwd: str | None = None) -> tuple[str, str]:
    """Разрешает целевую доску канбана и возвращает кортеж (имя_доски, источник).

    Поддерживает in-memory кэширование с автоматической инвалидацией по mtime
    конфигурационных файлов (.chronos, talos.yaml, .git/config) и состоянию is_active в БД.
    """
    eff_cwd = Path(cwd or os.environ.get("TALOS_CWD") or ".").resolve()
    git_root = _find_git_root(eff_cwd)

    # Проверка mtime для быстрого кэша
    dot_chr_res = _find_dot_chronos(eff_cwd, git_root)
    dot_chr_file = Path(dot_chr_res[1]) if dot_chr_res else None
    dot_chr_mtime = _get_file_mtime(dot_chr_file)

    cfg_path = os.environ.get("TALOS_CONFIG") or os.path.join(str(eff_cwd), "talos.yaml")
    talos_file = Path(cfg_path)
    talos_mtime = _get_file_mtime(talos_file)

    git_cfg_file = (git_root / ".git" / "config") if git_root else None
    git_cfg_mtime = _get_file_mtime(git_cfg_file)

    active_b: str | None = None
    try:
        if hasattr(store, "get_active_board"):
            active_b_dict = store.get_active_board()
            if active_b_dict and active_b_dict.get("name"):
                active_b = str(active_b_dict["name"])
    except Exception:
        pass

    cache_key = str(eff_cwd)
    cached = _ROUTING_CACHE.get(cache_key)
    if (
        cached is not None
        and cached.talos_mtime == talos_mtime
        and cached.dot_chronos_mtime == dot_chr_mtime
        and cached.git_config_mtime == git_cfg_mtime
        and cached.active_board_name == active_b
    ):
        return cached.board, cached.source

    # 1. .chronos marker
    if dot_chr_res:
        board, src = dot_chr_res[0], "dot_chronos"
    elif talos_file.is_file():
        talos_b = None
        try:
            import yaml

            with open(talos_file, encoding="utf-8") as f:
                raw_yaml = yaml.safe_load(f) or {}
                if isinstance(raw_yaml, dict):
                    b = raw_yaml.get("board") or raw_yaml.get("settings", {}).get("board")
                    if b and isinstance(b, str) and b.strip():
                        talos_b = normalize_board_name(b.strip())
        except Exception:
            pass
        if talos_b:
            board, src = talos_b, "talos_yaml"
        elif active_b:
            board, src = normalize_board_name(active_b), "is_active_db"
        else:
            board, src = _resolve_fallback_sources(store, eff_cwd, git_root)
    elif active_b:
        board, src = normalize_board_name(active_b), "is_active_db"
    else:
        board, src = _resolve_fallback_sources(store, eff_cwd, git_root)

    _ROUTING_CACHE[cache_key] = _RoutingCacheEntry(
        board=board,
        source=src,
        talos_mtime=talos_mtime,
        dot_chronos_mtime=dot_chr_mtime,
        git_config_mtime=git_cfg_mtime,
        active_board_name=active_b,
    )
    return board, src


def init_repo_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Инициализирует маркерный файл .chronos в корне проекта с привязкой к указанной доске."""
    board_raw = str(args.get("board") or args.get("project") or "").strip()
    if not board_raw:
        raise ValueError("Missing required argument: board (или project)")

    board = normalize_board_name(board_raw)
    try:
        existing = [b["name"] for b in store.list_boards()]
        if existing and board not in existing and board not in CANONICAL_BOARDS:
            raise ValueError(
                f"Доска '{board}' не найдена в Chronos. Доступные активные доски: {', '.join(existing)}"
            )
    except Exception:
        pass

    eff_cwd = Path(str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")).resolve()
    git_root = _find_git_root(eff_cwd)
    target_dir = git_root or eff_cwd

    target_file = target_dir / ".chronos"
    target_file.write_text(f"board: {board}\n", encoding="utf-8")

    _invalidate_routing_cache()

    return {
        "success": True,
        "board": board,
        "file": str(target_file),
        "message": f"Маркерный файл .chronos успешно создан ({target_file}). Новые задачи этого проекта автоматически направляются в доску '{board}'.",
    }


def normalize_task_description(raw_text: str) -> str:
    """Нормализует описание задачи в каноническую Markdown-структуру (4 секции):
    - ## 🎯 Цель и контекст
    - ## 📂 Скоуп (файлы и модули)
    - ## ✅ Критерии сдачи (DoD)
    - ## 🛡️ Ограничения и инварианты
    """
    text = (raw_text or "").strip()
    if not text:
        return text

    # Если уже содержит канонические заголовки Markdown, оставляем как есть
    if (
        "## 🎯" in text
        or "## 📂" in text
        or "## ✅" in text
        or "## 🛡️" in text
        or ("## Цель" in text and "## DoD" in text)
    ):
        return text

    goal_parts: list[str] = []
    scope_parts: list[str] = []
    dod_parts: list[str] = []
    const_parts: list[str] = []

    current_section = "goal"

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        lower = line.lower()
        if re.match(r"^(?:1[\).:]|\bцель\b|\bсуть\b|\bgoal\b)", lower):
            current_section = "goal"
            content = re.sub(
                r"^(?:1[\).:]|\bцель\b|\bсуть\b|\bgoal\b)[\s:]*", "", line, flags=re.IGNORECASE
            ).strip()
            if content:
                goal_parts.append(content)
        elif re.match(r"^(?:2[\).:]|\bфайлы\b|\bскоуп\b|\bмодули\b|\bscope\b)", lower):
            current_section = "scope"
            content = re.sub(
                r"^(?:2[\).:]|\bфайлы\b|\bскоуп\b|\bмодули\b|\bscope\b)[\s:]*",
                "",
                line,
                flags=re.IGNORECASE,
            ).strip()
            if content:
                scope_parts.append(content)
        elif re.match(r"^(?:3[\).:]|\bdod\b|\bкритерии\b)", lower):
            current_section = "dod"
            content = re.sub(
                r"^(?:3[\).:]|\bdod\b|\bкритерии(?: готовности| сдачи)?\b)[\s:]*",
                "",
                line,
                flags=re.IGNORECASE,
            ).strip()
            if content:
                dod_parts.append(content)
        elif re.match(r"^(?:4[\).:]|\bограничения\b|\bинварианты\b|\bconstraints\b)", lower):
            current_section = "const"
            content = re.sub(
                r"^(?:4[\).:]|\bограничения\b|\bинварианты\b|\bconstraints\b)[\s:]*",
                "",
                line,
                flags=re.IGNORECASE,
            ).strip()
            if content:
                const_parts.append(content)
        else:
            # Проверяем inline-маркеры в одной строке
            if (
                "2." in line
                or "3." in line
                or "файлы:" in lower
                or "dod:" in lower
                or "критерии:" in lower
            ):
                segments = re.split(
                    r"(?=(?:[1-4][\).:]|\b(?:цель|файлы|скоуп|модули|dod|критерии|ограничения|инварианты)[\s:]))",
                    line,
                    flags=re.IGNORECASE,
                )
                for seg in segments:
                    s_clean = seg.strip()
                    if not s_clean:
                        continue
                    s_low = s_clean.lower()
                    if re.match(r"^(?:1[\).:]|\bцель\b|\bсуть\b|\bgoal\b)", s_low):
                        c = re.sub(
                            r"^(?:1[\).:]|\bцель\b|\bсуть\b|\bgoal\b)[\s:]*",
                            "",
                            s_clean,
                            flags=re.IGNORECASE,
                        ).strip()
                        if c:
                            goal_parts.append(c)
                    elif re.match(r"^(?:2[\).:]|\bфайлы\b|\bскоуп\b|\bмодули\b|\bscope\b)", s_low):
                        c = re.sub(
                            r"^(?:2[\).:]|\bфайлы\b|\bскоуп\b|\bмодули\b|\bscope\b)[\s:]*",
                            "",
                            s_clean,
                            flags=re.IGNORECASE,
                        ).strip()
                        if c:
                            scope_parts.append(c)
                    elif re.match(r"^(?:3[\).:]|\bdod\b|\bкритерии\b)", s_low):
                        c = re.sub(
                            r"^(?:3[\).:]|\bdod\b|\bкритерии(?: готовности| сдачи)?\b)[\s:]*",
                            "",
                            s_clean,
                            flags=re.IGNORECASE,
                        ).strip()
                        if c:
                            dod_parts.append(c)
                    elif re.match(
                        r"^(?:4[\).:]|\bограничения\b|\bинварианты\b|\bconstraints\b)", s_low
                    ):
                        c = re.sub(
                            r"^(?:4[\).:]|\bограничения\b|\bинварианты\b|\bconstraints\b)[\s:]*",
                            "",
                            s_clean,
                            flags=re.IGNORECASE,
                        ).strip()
                        if c:
                            const_parts.append(c)
                    else:
                        goal_parts.append(s_clean)
            else:
                if current_section == "goal":
                    goal_parts.append(line)
                elif current_section == "scope":
                    scope_parts.append(line)
                elif current_section == "dod":
                    dod_parts.append(line)
                else:
                    const_parts.append(line)

    goal_text = "\n".join(goal_parts).strip()
    scope_text = "\n".join(scope_parts).strip()
    dod_text = "\n".join(dod_parts).strip()
    const_text = "\n".join(const_parts).strip()

    if not (goal_text or scope_text or dod_text or const_text):
        goal_text = text
        scope_text = "Определяется в рамках скоупа подзадач"
        dod_text = "Все unit-тесты и zero-trust гейты пройдены (100% pass)"
        const_text = "diff_budget <= 250 SLOC, god_file_guard, строгая типизация"
    else:
        if not goal_text:
            goal_text = text
        if not scope_text:
            scope_text = "Определяется в рамках скоупа подзадач"
        if not dod_text:
            dod_text = "Реализованный функционал протестирован и покрыт тестами"
        if not const_text:
            const_text = "diff_budget <= 250 SLOC, zero-trust гейты"

    sections = [
        f"## 🎯 Цель и контекст\n{goal_text}",
        f"## 📂 Скоуп (файлы и модули)\n{scope_text}",
        f"## ✅ Критерии сдачи (DoD)\n{dod_text}",
        f"## 🛡️ Ограничения и инварианты\n{const_text}",
    ]
    return "\n\n".join(sections)


def _generate_auto_steps(title: str, desc: str) -> list[str]:
    """Генерирует базовые пошаговые этапы реализации на основе описания карточки."""
    steps: list[str] = []
    lines = desc.splitlines()
    for line in lines:
        cleaned = line.strip()
        if (
            cleaned.startswith("- [ ]")
            or cleaned.startswith("- ")
            or cleaned.startswith("* ")
            or re.match(r"^\d+[\).]", cleaned)
        ):
            item = re.sub(r"^(?:-\s*\[\s*\]\s*|[-*]\s*|\d+[\).]\s*)", "", cleaned).strip()
            if (
                len(item) >= 10
                and not item.startswith("#")
                and not item.lower().startswith("цель")
                and not item.lower().startswith("ограничения")
            ):
                steps.append(item)

    if len(steps) >= 2:
        return steps[:7]

    return [
        f"[design] Анализ требований и подготовка интерфейсов для: {title}",
        f"[impl] Реализация основной логики и обработчиков для: {title}",
        f"[tests] Unit-тестирование, интеграционная проверка и прогон гейтов для: {title}",
    ]


def decompose_task_handler(store: ChronosTaskStore, args: dict[str, Any]) -> dict[str, Any]:
    """Декомпозирует задачу на пошаговый чеклист подзадач."""
    task_id = str(args.get("taskId") or args.get("id") or "").strip()
    if not task_id:
        raise ValueError("Missing required argument: taskId")

    card = store.get_task(task_id)
    if not card:
        raise ValueError(f"Задача {task_id} не найдена")

    steps_arg = args.get("steps")
    created_subtasks = []

    if steps_arg and isinstance(steps_arg, list) and len(steps_arg) > 0:
        steps = [str(s).strip() for s in steps_arg if str(s).strip()]
    else:
        desc = card.description or ""
        steps = _generate_auto_steps(card.title, desc)

    for step in steps:
        if len(step) < 10:
            step = f"[step] {step} (верификация)"
        sub = store.create_subtask(task_id, step)
        created_subtasks.append({"id": sub.id, "title": sub.title})

    return {
        "taskId": task_id,
        "task_title": card.title,
        "created_count": len(created_subtasks),
        "subtasks": created_subtasks,
        "message": f"Успешно создано {len(created_subtasks)} подзадач для задачи '{card.title}'.",
    }


def resolve_default_board(store: ChronosTaskStore, cwd: str | None = None) -> str:
    board, _ = resolve_board_with_source(store, cwd)
    return board


def explain_board_routing(store: ChronosTaskStore, cwd_str: str | None = None) -> dict[str, Any]:
    """Детальная диагностика цепочки разрешения доски канбана (Routing Explain Plan)."""
    eff_cwd = Path(cwd_str or os.environ.get("TALOS_CWD") or ".").resolve()
    git_root = _find_git_root(eff_cwd)
    eval_chain: list[dict[str, Any]] = []

    # 1. .chronos marker
    dot_chr = _find_dot_chronos(eff_cwd, git_root)
    if dot_chr:
        eval_chain.append(
            {
                "source": "dot_chronos",
                "status": "matched",
                "board": dot_chr[0],
                "detail": f"Файл маркера: {dot_chr[1]}",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "dot_chronos",
                "status": "not_found",
                "detail": "Файл .chronos / .chronos.json / .chronos.yaml не найден",
            }
        )

    # 2. talos.yaml
    cfg_path = os.environ.get("TALOS_CONFIG") or os.path.join(str(eff_cwd), "talos.yaml")
    talos_board: str | None = None
    if os.path.isfile(cfg_path):
        try:
            import yaml

            with open(cfg_path, encoding="utf-8") as f:
                raw_yaml = yaml.safe_load(f) or {}
                if isinstance(raw_yaml, dict):
                    b = raw_yaml.get("board") or raw_yaml.get("settings", {}).get("board")
                    if b and isinstance(b, str) and b.strip():
                        talos_board = normalize_board_name(b.strip())
        except Exception:
            pass
    if talos_board:
        eval_chain.append(
            {
                "source": "talos_yaml",
                "status": "matched" if not dot_chr else "shadowed",
                "board": talos_board,
                "detail": f"talos.yaml board = '{talos_board}' ({cfg_path})",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "talos_yaml",
                "status": "not_found",
                "detail": f"Поле board не задано в talos.yaml ({cfg_path})",
            }
        )

    # 3. is_active in DB
    active_b = None
    try:
        active_b = store.get_active_board() if hasattr(store, "get_active_board") else None
        if active_b and active_b.get("name"):
            eval_chain.append(
                {
                    "source": "is_active_db",
                    "status": ("matched" if (not dot_chr and not talos_board) else "shadowed"),
                    "board": normalize_board_name(str(active_b["name"])),
                    "detail": f"В БД выставлен флаг is_active = 1 ({active_b['name']})",
                }
            )
        else:
            eval_chain.append(
                {
                    "source": "is_active_db",
                    "status": "not_set",
                    "detail": "В БД нет доски с флагом is_active = 1",
                }
            )
    except Exception:
        pass

    # 4. CHRONOS_DEFAULT_PROJECT env var
    env_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT")
    if env_proj and env_proj.strip():
        eval_chain.append(
            {
                "source": "env_var",
                "status": (
                    "matched" if (not dot_chr and not talos_board and not active_b) else "shadowed"
                ),
                "board": normalize_board_name(env_proj.strip()),
                "detail": f"CHRONOS_DEFAULT_PROJECT = {env_proj}",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "env_var",
                "status": "not_set",
                "detail": "CHRONOS_DEFAULT_PROJECT не задана",
            }
        )

    # 5. git remote url
    git_remote_board = _get_git_remote_repo_name(git_root) if git_root else None
    if git_remote_board and (
        git_remote_board in CANONICAL_BOARDS
        or (
            hasattr(store, "list_boards")
            and any(b["name"] == git_remote_board for b in store.list_boards())
        )
    ):
        eval_chain.append(
            {
                "source": "git_remote",
                "status": (
                    "matched"
                    if (not dot_chr and not talos_board and not active_b and not env_proj)
                    else "shadowed"
                ),
                "board": git_remote_board,
                "detail": f"Git remote origin репозитория: {git_root}",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "git_remote",
                "status": "not_found" if not git_root else "unrecognized",
                "detail": f"Remote URL {git_remote_board or 'не найден'}",
            }
        )

    # 4. git root folder name
    git_root_board: str | None = None
    if git_root:
        norm_root = normalize_board_name(git_root.name.lower())
        if norm_root in CANONICAL_BOARDS:
            git_root_board = norm_root
        else:
            dir_map = {
                "chronosmanager": "chronosmanager-todo",
                "athena": "athena-brain",
                "metis": "metis-notes-keeper",
                "mirage": "mirage-spoofing-system",
                "argus": "argus-bot",
                "behemoth": "behemoth-pentest",
                "sybil": "sybil-recon",
                "platform": "ops-meta",
            }
            if git_root.name.lower() in dir_map:
                git_root_board = dir_map[git_root.name.lower()]

    if git_root_board:
        eval_chain.append(
            {
                "source": "git_root",
                "status": (
                    "matched"
                    if (not dot_chr and not talos_board and not git_remote_board)
                    else "shadowed"
                ),
                "board": git_root_board,
                "detail": f"Корневой каталог git: {git_root.name if git_root else ''} -> {git_root_board}",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "git_root",
                "status": "not_found",
                "detail": f"Git root: {git_root}",
            }
        )

    # 5. CHRONOS_DEFAULT_PROJECT env var
    env_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT")
    if env_proj and env_proj.strip():
        eval_chain.append(
            {
                "source": "env_var",
                "status": (
                    "matched"
                    if not any(c["status"] == "matched" for c in eval_chain)
                    else "shadowed"
                ),
                "board": normalize_board_name(env_proj.strip()),
                "detail": f"CHRONOS_DEFAULT_PROJECT = {env_proj}",
            }
        )
    else:
        eval_chain.append(
            {
                "source": "env_var",
                "status": "not_set",
                "detail": "CHRONOS_DEFAULT_PROJECT не задана",
            }
        )

    # 6. is_active in DB
    try:
        active_b = store.get_active_board() if hasattr(store, "get_active_board") else None
        if active_b and active_b.get("name"):
            eval_chain.append(
                {
                    "source": "is_active_db",
                    "status": (
                        "matched"
                        if not any(c["status"] == "matched" for c in eval_chain)
                        else "shadowed"
                    ),
                    "board": normalize_board_name(str(active_b["name"])),
                    "detail": f"В БД выставлен флаг is_active = 1 ({active_b['name']})",
                }
            )
    except Exception:
        pass

    # 7. path match fallback
    path_detected = _detect_board_from_path(eff_cwd)
    if path_detected:
        eval_chain.append(
            {
                "source": "path_scan",
                "status": (
                    "matched"
                    if not any(c["status"] == "matched" for c in eval_chain)
                    else "shadowed"
                ),
                "board": path_detected,
                "detail": f"Сегменты пути: {eff_cwd}",
            }
        )

    # 8. active task in progress
    try:
        active_task = store.get_active_task()
        if active_task and getattr(active_task, "board", None) and active_task.board:
            eval_chain.append(
                {
                    "source": "active_task",
                    "status": (
                        "matched"
                        if not any(c["status"] == "matched" for c in eval_chain)
                        else "shadowed"
                    ),
                    "board": normalize_board_name(active_task.board),
                    "detail": f"Текущая задача #{active_task.id} на доске '{active_task.board}'",
                }
            )
    except Exception:
        pass

    # Итоговый выбор
    selected_board, selected_source = resolve_board_with_source(store, str(eff_cwd))

    return {
        "selected_board": selected_board,
        "selected_source": selected_source,
        "cwd": str(eff_cwd),
        "git_root": str(git_root) if git_root else None,
        "evaluation_chain": eval_chain,
    }


def dispatch_tool(name: str, args: dict[str, Any]) -> Any:
    name = _normalize_tool_name(name)
    args = dict(args or {})
    ctx = ToolContext.from_env(args)
    store = _store()

    if name == "list_projects":
        return store.list_projects()
    if name == "list_boards":
        return store.list_boards(str(args["project"]) if args.get("project") else None)
    if name == "get_active_board":
        b = store.get_active_board()
        return (
            b
            if b
            else {
                "message": "Активная доска не выбрана явно (используется авто-определение)",
                "resolved_default": resolve_default_board(
                    store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
                ),
            }
        )
    if name == "set_active_board":
        target = str(args.get("project") or args.get("board") or "")
        if not target:
            raise ValueError("Missing required argument: project")
        res = store.set_active_board(target)
        _invalidate_routing_cache()
        return res
    if name == "init_repo":
        return init_repo_handler(store, args)
    if name == "explain_board_routing":
        return explain_board_routing(
            store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
        )
    if name == "list_tasks":
        status = str(args["status"]) if args.get("status") else None
        project = str(args["project"]) if args.get("project") else None
        return [
            {
                "id": c.id,
                "title": c.title,
                "status": c.status,
                "priority": c.priority,
                "board": c.board,
                "subtasks_done": sum(1 for s in c.subtasks if s.done),
                "subtasks_total": len(c.subtasks),
            }
            for c in store.list_tasks(status=status, project=project)
        ]
    if name == "get_task":
        card = store.get_task(str(args["id"]))
        if card is None:
            raise ValueError("Задача не найдена")
        return {
            "id": card.id,
            "title": card.title,
            "status": card.status,
            "board": card.board,
            "description": card.description,
            "priority": card.priority,
            "phase": card.phase,
            "invariants": card.invariants,
            "gates": card.gates,
            "subtasks": [{"id": s.id, "title": s.title, "done": s.done} for s in card.subtasks],
            "meta": card.meta,
        }
    if name == "create_task":
        if not args.get("title"):
            raise ValueError("Missing required argument: title")
        title = str(args["title"]).strip()
        if not title:
            raise ValueError("title не может быть пустым")

        description = str(args.get("description") or "").strip()
        if len(description) < 50:
            raise ValueError(
                "Описание задачи (description) слишком короткое (< 50 символов) или отсутствует. "
                "Опишите задачу подробно: (1) цель и суть, (2) затронутые файлы/модули (пути), "
                "(3) критерии готовности (DoD), (4) ограничения и инварианты."
            )

        description = normalize_task_description(description)

        project_arg = str(args.get("project") or "").strip()
        if project_arg:
            project = normalize_board_name(project_arg)
            board_source = "explicit_arg"
        else:
            project, board_source = resolve_board_with_source(
                store, str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
            )

        card = store.create_task(
            project=project,
            title=title,
            column=str(args.get("column") or "Ready"),
            description=description,
            priority=str(args.get("priority") or "medium"),
            dependency_ids=list(args["depends_on"]) if args.get("depends_on") else None,
        )
        return {
            "id": card.id,
            "status": card.status,
            "title": card.title,
            "board": getattr(card, "board", project),
            "board_source": board_source,
        }
    if name == "update_task":
        patch = {
            k: args[k] for k in ("title", "description", "priority") if args.get(k) is not None
        }
        if "description" in patch and patch["description"]:
            patch["description"] = normalize_task_description(str(patch["description"]))
        return store.update_task_fields(str(args["id"]), patch)
    if name == "decompose_task":
        return decompose_task_handler(store, args)
    if name == "move_task":
        if str(args.get("column")) == "Done":
            raise ValueError("Прямой move в Done запрещён — используйте finalize_task")
        if args.get("project"):
            # Перенос на другую доску: column опционален — по умолчанию сохраняется
            # kind-роль текущей колонки на целевой доске (ADR-0006).
            return store.move_task_to_board(
                str(args["id"]),
                str(args["project"]),
                str(args["column"]) if args.get("column") else None,
            )
        if not args.get("column"):
            raise ValueError("column обязателен (или укажите project для переноса на другую доску)")
        ok = store.set_task_status(str(args["id"]), str(args["column"]))
        if not ok:
            raise ValueError("Задача не найдена")
        return {"id": args["id"], "column": args["column"]}
    if name == "create_subtask":
        if not args.get("taskId"):
            raise ValueError("Missing required argument: taskId")
        if not args.get("title"):
            raise ValueError("Missing required argument: title")
        title = str(args["title"]).strip()
        if len(title) < 10:
            raise ValueError(
                "Название подзадачи (title) слишком короткое (< 10 символов). "
                "Сформулируйте конкретный шаг реализации (например: '[core] Реализация парсера: src/parser.py, DoD: unit-тесты passed')."
            )
        sub = store.create_subtask(str(args["taskId"]), title)
        return {"id": sub.id, "title": sub.title}
    if name == "update_subtask":
        ok = store.update_subtask(
            str(args["taskId"]),
            str(args.get("subtask") or args.get("title") or ""),
            bool(args.get("done", True)),
        )
        if not ok:
            raise ValueError("Подзадача не найдена")
        return {"success": True}
    if name == "get_context":
        return get_context_handler(store, args)
    if name == "search_tasks":
        q = str(args.get("query") or "")
        if not q:
            raise ValueError("Missing required argument: query")
        return store.search_tasks(q, int(args.get("limit") or 10))
    if name == "finalize_task":
        if "tasks:write" not in ctx.perms:
            raise ValueError("Нет полномочия tasks:write для finalize")
        if args.get("force") and not args.get("reason"):
            raise ValueError("force требует reason (полномочие+причина+аудит)")
        task_id = str(args["id"])
        cwd = str(args.get("cwd") or os.environ.get("TALOS_CWD") or ".")
        skip_gates = bool(args.get("skip_gates")) and bool(args.get("force"))
        gate_result: dict[str, Any] = {}
        if not skip_gates:
            finalize_session_raw = str(args.get("session") or "")
            gate_result = _run_all_gates(
                store, {"task_id": task_id, "cwd": cwd, "session": finalize_session_raw}
            )
            if not gate_result["all_passed"]:
                failed_names = [g["gate"] for g in gate_result["gates"] if not g["passed"]]
                raise ValueError(
                    f"finalize_task отклонён: гейты не прошли — {', '.join(failed_names)}. "
                    f"Задача переведена в Blocked. Исправьте код и вызовите run_all_gates."
                )
            store_path = getattr(store, "path", None)
            if isinstance(store_path, (str, Path)):
                from talos_gates.verifier import VerificationStore, get_snapshot_hash

                vstore = VerificationStore(str(store_path))
                # optional-гейты (advisory) не участвуют в верификации финализации
                gate_names = [
                    g["gate"] for g in gate_result.get("gates", []) if not g.get("skipped")
                ]
                # lease-механика снимка: PASS другой сессии не засчитывается
                finalize_session = finalize_session_raw or None
                all_current, stale = vstore.all_gates_current_pass(
                    task_id=task_id, gate_names=gate_names, cwd=cwd, session_id=finalize_session
                )
                if not all_current:
                    now_hash = get_snapshot_hash(cwd)
                    raise ValueError(
                        f"finalize_task отклонён Verifier: кодовая база изменилась после "
                        f"прогона гейтов, либо PASS принадлежит другой сессии. "
                        f"Гейты без актуального PASS для снимка '{now_hash}': {', '.join(stale)}. "
                        f"Повторите run_all_gates (с тем же session, если использовали)."
                    )
        # T3 (ADR-0008): TOCTOU guard — снапшот перепроверяется непосредственно
        # перед коммитом Done; мутация между гейтами и finalize отменяет сдачу.
        if not skip_gates and cwd:
            from talos_gates.verifier import get_snapshot_hash

            fresh = get_snapshot_hash(cwd)
            if fresh != gate_result.get("snapshot_hash"):
                raise ValueError(
                    "finalize_task отклонён (TOCTOU): снапшот изменился между "
                    "гейтами и коммитом — повторите run_all_gates и finalize"
                )
        out = store.finalize_task(
            task_id,
            str(args.get("summary")) if args.get("summary") else None,
            bool(args.get("force")),
        )
        out["op_id"] = ctx.op_id
        if not skip_gates and gate_result.get("snapshot_hash"):
            out["snapshot_hash"] = gate_result["snapshot_hash"]
            out["verified"] = True
        return out

    if name == "audit_tasks":
        return store.audit_tasks(
            stale_days=int(args.get("stale_days") or 7),
            project=str(args["project"]) if args.get("project") else None,
        )
    if name == "run_gate":
        try:
            return _run_gate(store, args)
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc
    if name == "run_all_gates":
        try:
            return _run_all_gates(store, args)
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc
    if name == "suggest_improvements":
        try:
            from talos_core.advisor import analyze_codebase_health, format_markdown_report
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc

        path_arg = args.get("path") or "."
        cat_arg = args.get("category")
        report = analyze_codebase_health(root_dir=path_arg, category_filter=cat_arg)
        return format_markdown_report(report)
    if name == "enhance_prompt":
        try:
            from talos_core.prompt_enhancer import enhance_prompt, format_markdown_spec
        except ImportError as exc:
            raise _talos_gates_unavailable() from exc

        raw_p = str(args.get("prompt", ""))
        intent_p = args.get("intent")
        spec = enhance_prompt(raw_p, override_intent=intent_p)
        return format_markdown_spec(spec)
    if name == "format_commit_message":
        return format_commit_message_handler(store, args)
    raise ValueError(f"Unknown tool: {name}")


def get_phase_tools(store: ChronosTaskStore | None = None) -> list[dict]:
    """Возвращает динамический список инструментов в зависимости от фазы активной задачи.

    Инвариант: finalize_task и run_all_gates скрыты до 100% выполнения подзадач.
    """
    if os.environ.get("TALOS_PHASE_AWARE", "1") == "0":
        return TOOLS

    try:
        s = store or _store()
        task = s.get_active_task()
        if not task:
            # Фаза Planning/Triage: задачи нет в работе
            allowed_names = {
                "get_context",
                "list_projects",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "init_repo",
                "explain_board_routing",
                "list_tasks",
                "get_task",
                "create_task",
                "create_subtask",
                "decompose_task",
                "move_task",
                "update_task",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
                "format_commit_message",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        subs = s.list_subtasks(task.id) if hasattr(s, "list_subtasks") else []
        total = len(subs)
        pending = [sub for sub in subs if not getattr(sub, "done", False)]

        if total == 0:
            # Фаза Design/Decomposition: задача взята, но подзадач нет -> нужно декомпозировать
            allowed_names = {
                "get_context",
                "get_task",
                "list_tasks",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "init_repo",
                "explain_board_routing",
                "create_subtask",
                "decompose_task",
                "update_task",
                "move_task",
                "update_subtask",
                "run_gate",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
                "format_commit_message",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        if pending:
            # Фаза Implementation: есть незавершённые подзадачи
            # finalize_task и run_all_gates скрыты от ИИ, чтобы предотвратить преждевременную сдачу
            allowed_names = {
                "get_context",
                "get_task",
                "list_tasks",
                "list_boards",
                "get_active_board",
                "set_active_board",
                "init_repo",
                "explain_board_routing",
                "create_subtask",
                "decompose_task",
                "update_subtask",
                "update_task",
                "move_task",
                "run_gate",
                "audit_tasks",
                "suggest_improvements",
                "enhance_prompt",
                "format_commit_message",
            }
            return [t for t in TOOLS if t["name"] in allowed_names]

        # Фаза Acceptance: 100% подзадач выполнено -> открываются run_all_gates и finalize_task
        return TOOLS
    except Exception:
        return TOOLS


if Server is not None:
    server = Server("talos-chronos")

    @server.list_tools()
    async def _list_tools() -> list:
        import mcp.types as types

        from chronos_mcp.schemas import tool_registry_metadata

        tools_to_expose = get_phase_tools()
        exposed: list[types.Tool] = []
        for t in tools_to_expose:
            meta = tool_registry_metadata(t)
            annotations = types.ToolAnnotations(
                readOnlyHint=meta["risk"] == "low",
                destructiveHint=meta["risk"] == "high",
            )
            exposed.append(
                types.Tool(
                    name=t["name"],
                    description=t["description"],
                    inputSchema=t["inputSchema"],
                    annotations=annotations,
                    meta={  # type: ignore[call-arg]
                        "schema_hash": meta["schema_hash"],
                        "registry_version": meta["registry_version"],
                        "model_visible": meta["model_visible"],
                        "risk": meta["risk"],
                    },
                )
            )
        return exposed

    @server.call_tool()
    async def _call_tool(name: str, arguments: dict[str, Any] | None) -> list:
        global _SESSION_CTX_SENT
        import mcp.types as types

        norm = _normalize_tool_name(name)
        if name not in (_TOOL_NAMES | _TOOL_ALIASES):
            from chronos_mcp.audit import audit_tool_call

            audit_tool_call(
                name,
                accepted=False,
                rejection_class="unknown_tool",
                session=(arguments or {}).get("session"),
                arguments=arguments,
            )
            raise ValueError(f"Unknown tool: {name}")
        try:
            result = dispatch_tool(name, arguments or {})
        except Exception as exc:
            from chronos_mcp.audit import audit_tool_call

            audit_tool_call(
                norm,
                accepted=False,
                rejection_class=type(exc).__name__,
                session=(arguments or {}).get("session"),
                arguments=arguments,
            )
            raise ValueError(f"Error: {exc}") from exc
        from chronos_mcp.audit import audit_tool_call

        audit_tool_call(
            norm, accepted=True, session=(arguments or {}).get("session"), arguments=arguments
        )
        text = (
            result
            if isinstance(result, str)
            else json.dumps(result, ensure_ascii=False, indent=2, default=str)
        )

        prefix = ""
        if norm == "get_context":
            _SESSION_CTX_SENT = True
        elif not _SESSION_CTX_SENT:
            try:
                ctx_text = _get_context(_store(), {})
                prefix = wrap_auto_inject_banner(ctx_text)
                _SESSION_CTX_SENT = True
            except Exception:  # noqa: BLE001
                pass

        text = prefix + _truncate(text) + _focus_footer()
        return [types.TextContent(type="text", text=text)]


def main() -> None:
    if Server is None:
        print("MCP SDK не установлен. Запустите: pip install mcp", file=sys.stderr)
        sys.exit(1)
    import asyncio

    async def _run() -> None:
        async with stdio_server() as (read_stream, write_stream):
            await server.run(read_stream, write_stream, server.create_initialization_options())

    print("[talos-chronos] MCP via stdio. SSOT: Chronos", file=sys.stderr)
    asyncio.run(_run())


if __name__ == "__main__":
    main()
