#!/usr/bin/env python3
"""vault.py — адаптер Plan Keeper: авто-обнаружение Obsidian Vault и чтение активной задачи.

Модуль инкапсулирует весь хостовый I/O домена Plan Keeper: резолвинг каталога
проектов vault (многоисточниковый), сканирование карточек задач
`<Project>/In Progress/*.md`, чтение и разбор файлов через чистое ядро
(`core/plan_detector.py`), а также кэширование успешно найденного пути в корне
данных платформы `$AEGIS_DATA` (инвариант единого корня данных).

Цепочка резолвинга каталога проектов (первый валидный источник побеждает):
    1. явный аргумент вызывающего (CLI `--vault`);
    2. env `AEGIS_VAULT_PROJECTS` — прямой путь к каталогу проектов;
    3. env `OBSIDIAN_VAULT_PATH` — корень vault (берётся `<vault>/Projects`, либо
       сам путь, если он уже является каталогом проектов);
    4. кэш-конфиг `<data_root>/plan-keeper/config.json` (путь, проверенный ранее);
    5. реестр vault самого Obsidian (`obsidian.json` в стандартных локациях
       APPDATA / ~/.config/obsidian / ~/Library/Application Support);
    6. ограниченный эвристический скан: каталоги-«соседи» предков пакета
       (workspace-репозитории лежат рядом с vault — обнаружение по маркерам).

Признак «каталог проектов» (`looks_like_projects_dir`): наличие служебных
маркеров платформы (`_kanban.md`, `_RULES.md`, `_template.md`) или хотя бы одного
подкаталога-проекта с папкой `In Progress`.

Все функции fail-soft: отсутствие vault/задач — это `None`/пустой список, а не
исключение; ошибки I/O не покидают модуль.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

# Корень тулзы tools/plan-keeper (adapters/common/vault.py → вверх на 2 уровня).
PACKAGE_ROOT = Path(__file__).resolve().parent.parent.parent

# Чистое ядро подключается по конвенции репозитория (как у tools/zaebal):
# каталог core добавляется в sys.path, модули импортируются по имени.
_CORE_DIR = PACKAGE_ROOT / "core"
if str(_CORE_DIR) not in sys.path:
    sys.path.insert(0, str(_CORE_DIR))

from plan_detector import parse_task_content, select_active_task

# Уникальный маркер workspace-корня aegis-platform (резервный, самый специфичный).
WORKSPACE_ADR_MARKER = Path("docs") / "adr" / "adr-0001-no-vanilla-playwright.md"

# Служебные файлы каталога проектов (создаются регламентом Obsidian Todo MCP).
PROJECTS_DIR_MARKERS = ("_kanban.md", "_RULES.md", "_template.md")

# Служебные каталоги vault, исключаемые из сканирования задач.
SKIPPED_DIR_PREFIXES = (".", "_", "0ARCHIVE")

# Ограничения эвристического скана (защита от долгих хуков).
_MAX_ANCESTORS = 6
_MAX_SIBLINGS = 200

# Имя кэш-конфига относительно data_root.
_CACHE_RELATIVE = Path("plan-keeper") / "config.json"


def _valid_projects_dir(candidate: Path) -> Path | None:
    """Возвращает нормализованный кандидат, если тот является каталогом проектов."""
    try:
        resolved = candidate.resolve()
    except OSError:
        return None
    return resolved if looks_like_projects_dir(resolved) else None


def looks_like_projects_dir(path: Path) -> bool:
    """Проверяет признак «каталог проектов Obsidian» (см. модульный docstring).

    Контракт:
        args:
            path: предполагаемый каталог проектов.
        returns:
            True, если в каталоге есть маркер-файл платформы или хотя бы один
            подкаталог-проект с папкой `In Progress`. Несуществующий путь → False.
    """
    if not path.is_dir():
        return False
    if any((path / marker).is_file() for marker in PROJECTS_DIR_MARKERS):
        return True
    try:
        for child in path.iterdir():
            if (
                child.is_dir()
                and not child.name.startswith((".", "_"))
                and (child / "In Progress").is_dir()
            ):
                return True
    except OSError:
        return False
    return False


def workspace_root() -> Path | None:
    """Находит корень workspace aegis-platform по комбинации маркеров (без хардкода путей).

    Правило распознавания каталога как workspace-корня (достаточно одного признака):
        1. `AGENTS.md` + каталог `docs/adr/` (инженерный workspace);
        2. каталог runtime-данных `.DATA-AEGIS/` (инвариант №6);
        3. уникальный ADR-файл платформы (резервный, самый специфичный признак).

    Контракт:
        returns:
            Корень workspace (родительский каталог репозиториев) или None, если
            скрипт запущен вне workspace. Поиск — подъёмом от корня пакета.
    """
    for ancestor in [PACKAGE_ROOT, *PACKAGE_ROOT.parents[:_MAX_ANCESTORS]]:
        has_agents = (ancestor / "AGENTS.md").is_file()
        has_adr_dir = (ancestor / "docs" / "adr").is_dir()
        has_data_root = (ancestor / ".DATA-AEGIS").is_dir()
        has_unique_adr = (ancestor / WORKSPACE_ADR_MARKER).is_file()
        if (has_agents and has_adr_dir) or has_data_root or has_unique_adr:
            return ancestor
    return None


def data_root() -> Path | None:
    """Резолвит корень runtime-данных платформы `$AEGIS_DATA` (инвариант №6).

    Контракт:
        returns:
            Каталог данных: env `AEGIS_DATA`, иначе `<workspace>/.DATA-AEGIS`
            (dev-фолбэк) — или None, если workspace не найден (кэш отключён,
            discovery продолжает работать на каждом запуске).
    """
    env_root = os.environ.get("AEGIS_DATA")
    if env_root:
        return Path(env_root)
    root = workspace_root()
    return root / ".DATA-AEGIS" if root else None


def load_cached_projects_dir() -> Path | None:
    """Читает закэшированный путь каталога проектов из кэш-конфига.

    Контракт:
        returns:
            Валидный каталог проектов из `<data_root>/plan-keeper/config.json`
            (ключ `projects_dir`) или None — включая случай, когда кэш указывает
            на удалённый/перемещённый путь (тогда вызывающий перезапускает discovery).
    """
    root = data_root()
    if not root:
        return None
    config_path = root / _CACHE_RELATIVE
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        cached = Path(raw["projects_dir"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return _valid_projects_dir(cached)


def save_cached_projects_dir(projects_dir: Path) -> bool:
    """Сохраняет проверенный путь каталога проектов в кэш-конфиг (fast path хуков).

    Контракт:
        args:
            projects_dir: каталог, прошедший проверку looks_like_projects_dir.
        returns:
            True при успешной записи; False — если data_root не определён или
            запись не удалась (кэш необязателен: discovery работает и без него).
        invariant:
            Runtime-данные пишутся только под $AEGIS_DATA (инвариант №6); в git
            каталог не попадает (.gitignore workspace покрывает .DATA-AEGIS).
    """
    root = data_root()
    if not root:
        return False
    config_path = root / _CACHE_RELATIVE
    try:
        config_path.parent.mkdir(parents=True, exist_ok=True)
        config_path.write_text(
            json.dumps(
                {"projects_dir": str(projects_dir)}, ensure_ascii=False, indent=2
            ),
            encoding="utf-8",
        )
        return True
    except OSError:
        return False


def _obsidian_registry_vaults() -> list[Path]:
    """Извлекает пути vault из реестра самого Obsidian (obsidian.json).

    Контракт:
        returns:
            Список корней vault из стандартных локаций реестра (Windows APPDATA /
            Linux ~/.config/obsidian / macOS Application Support). Ошибки чтения
            и парсинга подавляются — реестр лишь один из источников discovery.
    """
    candidates: list[Path] = []
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "obsidian" / "obsidian.json")
    home = Path.home()
    candidates += [
        home / ".config" / "obsidian" / "obsidian.json",
        home / "Library" / "Application Support" / "obsidian" / "obsidian.json",
    ]
    vaults: list[Path] = []
    for registry in candidates:
        try:
            data = json.loads(registry.read_text(encoding="utf-8"))
            for entry in data.get("vaults", {}).values():
                path = entry.get("path")
                if path:
                    vaults.append(Path(path))
        except (OSError, ValueError, AttributeError):
            continue
    return vaults


def _heuristic_scan_candidates() -> list[Path]:
    """Собирает кандидатов эвристического скана: `<предок|сосед предка>/Projects`.

    Контракт:
        returns:
            Ограниченный список кандидатов `<root>/Projects`, где root — предки
            пакета (репозитории workspace) и одноуровневые соседи их родителей
            (vault обычно лежит рядом с каталогом репозиториев). Скрытые каталоги
            и служебные префиксы пропускаются; суммарный объём ограничен.
    """
    candidates: list[Path] = []
    for ancestor in [PACKAGE_ROOT, *PACKAGE_ROOT.parents[:_MAX_ANCESTORS]]:
        candidates.append(ancestor / "Projects")
        try:
            siblings = sorted(ancestor.parent.iterdir())
        except OSError:
            continue
        for sibling in siblings[:_MAX_SIBLINGS]:
            if sibling.name.startswith((".", "$")):
                continue
            candidates.append(sibling / "Projects")
        if len(candidates) > _MAX_SIBLINGS * 2:
            break
    return candidates


def resolve_projects_dir(explicit: Path | None = None) -> Path | None:
    """Резолвит каталог проектов Obsidian по цепочке источников (см. docstring модуля).

    Контракт:
        args:
            explicit: путь, переданный явно (CLI `--vault`); проверяется первым.
        returns:
            Валидный каталог проектов или None. Успешный неявный результат
            (источники 3–6) кэшируется в $AEGIS_DATA как fast path для хуков.
    """
    if explicit is not None:
        found = _valid_projects_dir(explicit)
        if found:
            return found

    env_direct = os.environ.get("AEGIS_VAULT_PROJECTS")
    if env_direct:
        found = _valid_projects_dir(Path(env_direct))
        if found:
            save_cached_projects_dir(found)
            return found

    env_vault = os.environ.get("OBSIDIAN_VAULT_PATH")
    if env_vault:
        vault = Path(env_vault)
        for candidate in (vault, vault / "Projects"):
            found = _valid_projects_dir(candidate)
            if found:
                save_cached_projects_dir(found)
                return found

    cached = load_cached_projects_dir()
    if cached:
        return cached

    for vault in _obsidian_registry_vaults():
        found = _valid_projects_dir(vault / "Projects")
        if found:
            save_cached_projects_dir(found)
            return found

    for candidate in _heuristic_scan_candidates():
        found = _valid_projects_dir(candidate)
        if found:
            save_cached_projects_dir(found)
            return found

    return None


def load_project_routes(projects_dir: Path) -> dict[str, str]:
    """Читает внешние переопределения маршрутизации проектов из vault-конфига.

    Контракт:
        args:
            projects_dir: каталог проектов vault.
        returns:
            Словарь {фрагмент пути: проект Obsidian} из `<projects_dir>/_config.json`
            (ключ `planKeeper.routes`) — единая SSOT-точка вместе с алиасами
            obsidian-todo; пустой словарь при отсутствии файла/ключа/ошибке
            (fail-soft: действует встроенный PROJECT_ROUTES из ядра).
    """
    try:
        data = json.loads((projects_dir / "_config.json").read_text(encoding="utf-8"))
        routes = (data.get("planKeeper") or {}).get("routes") or {}
        if isinstance(routes, dict):
            return {str(k): str(v) for k, v in routes.items() if v}
    except (OSError, ValueError, AttributeError):
        pass
    return {}


def find_in_progress_tasks(
    projects_dir: Path, project_filter: str | None = None
) -> list[Path]:
    """Собирает карточки задач в состоянии In Progress, отсортированные по mtime.

    Контракт:
        args:
            projects_dir:   каталог проектов (результат resolve_projects_dir);
            project_filter: имя проекта Obsidian (регистронезависимо) или None
                для всех проектов.
        returns:
            Пути `*.md` из `<Project>/In Progress/`, наиболее свежие — первыми
            (правило «последняя тронутая карточка — активная»). Каталоги с
            префиксами `.`/`_`/`0ARCHIVE` пропускаются.
    """
    tasks: list[Path] = []
    try:
        project_dirs = sorted(projects_dir.iterdir())
    except OSError:
        return tasks
    for project_dir in project_dirs:
        if not project_dir.is_dir() or project_dir.name.startswith(
            SKIPPED_DIR_PREFIXES
        ):
            continue
        if project_filter and project_dir.name.lower() != project_filter.lower():
            continue
        in_progress = project_dir / "In Progress"
        if not in_progress.is_dir():
            continue
        try:
            tasks.extend(
                p for p in in_progress.glob("*.md") if not p.name.startswith((".", "_"))
            )
        except OSError:
            continue
    tasks.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return tasks


def parse_task_file(task_path: Path) -> dict[str, Any]:
    """Читает карточку задачи и разбирает её чистым ядром в TaskInfo.

    Контракт:
        args:
            task_path: путь к markdown-карточке в `<Project>/In Progress/`.
        returns:
            TaskInfo с дополнительным ключом `file` (путь карточки); для
            нечитаемого файла возвращается пустой словарь (fail-soft).
        invariant:
            Структура каталога vault — часть контракта платформы:
            `<projects_dir>/<Project>/In Progress/<Title>.md`, второй уровень —
            имя проекта Obsidian.
    """
    try:
        content = task_path.read_text(encoding="utf-8")
    except OSError:
        return {}
    task_info = parse_task_content(
        content, project=task_path.parent.parent.name, title=task_path.stem
    )
    task_info["file"] = str(task_path)
    return task_info


def load_active_task(
    projects_dir: Path, project: str | None = None
) -> dict[str, Any] | None:
    """Возвращает TaskInfo активной задачи (правило выбора — select_active_task).

    Контракт:
        args:
            projects_dir: каталог проектов;
            project:      приоритетный фильтр проекта; если в нём задач нет —
                fallback на все проекты (локальная сессия не должна скрывать
                общеплатформенную активную задачу).
        returns:
            TaskInfo наиболее свежей карточки In Progress или None.
    """
    candidates = [
        t
        for t in (
            parse_task_file(p) for p in find_in_progress_tasks(projects_dir, project)
        )
        if t
    ]
    if not candidates and project:
        candidates = [
            t
            for t in (
                parse_task_file(p) for p in find_in_progress_tasks(projects_dir, None)
            )
            if t
        ]
    return select_active_task(candidates)
