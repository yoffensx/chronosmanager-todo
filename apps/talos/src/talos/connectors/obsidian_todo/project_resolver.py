"""Резолвер проектов и сабмодулей Obsidian Vault (чистая доменная логика).

Отображает имена репозиториев, сабмодулей и алиасы в канонические каталоги
проектов внутри ``<vault>/Projects``; умеет определять проект по рабочему
каталогу агента (cwd). Молча подставлять произвольный проект запрещено:
если разрешить проект не удалось, резолвер возвращает None и вызывающий код
отдаёт ошибку с списком доступных проектов.

Инварианты:
- 100% in-memory, нулевой хостовый I/O;
- пользовательские алиасы из ``_config.json`` перекрывают встроенную карту.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class SubmoduleMapping:
    """Правило отображения ключа (репо/сабмодуль/алиас) в проект Vault.

    Attributes:
        project: каноническое имя каталога проекта в ``Projects/``.
        prefix: тег-префикс заголовков задач (например ``"[hermes]"``).
    """

    project: str
    prefix: Optional[str] = None


#: SSOT-карта репозиториев, сабмодулей и алиасов → проекты Vault.
SUBMODULE_MAP: dict[str, SubmoduleMapping] = {
    # Домен athena-brain
    "athena-brain": SubmoduleMapping("athena-brain"),
    "athena": SubmoduleMapping("athena-brain"),
    "hermes": SubmoduleMapping("athena-brain", "[hermes]"),
    "llm-gateway": SubmoduleMapping("athena-brain", "[llm-gateway]"),
    "bitwarden": SubmoduleMapping("athena-brain", "[bitwarden]"),
    "vault-sync": SubmoduleMapping("athena-brain", "[bitwarden]"),
    "telegram-bot": SubmoduleMapping("athena-brain", "[telegram-bot]"),
    "control-api": SubmoduleMapping("athena-brain", "[control-api]"),
    # Домен argus-bot
    "argus-bot": SubmoduleMapping("argus-bot"),
    "argus": SubmoduleMapping("argus-bot"),
    "android-farm": SubmoduleMapping("argus-bot", "[android-farm]"),
    "android-bot": SubmoduleMapping("argus-bot", "[android-farm]"),
    "identity": SubmoduleMapping("argus-bot", "[identity]"),
    "ocr-captcha": SubmoduleMapping("argus-bot", "[ocr]"),
    "ocr": SubmoduleMapping("argus-bot", "[ocr]"),
    # Домен sybil-recon
    "sybil-recon": SubmoduleMapping("sybil-recon"),
    "sybil": SubmoduleMapping("sybil-recon"),
    "surface-recon": SubmoduleMapping("sybil-recon", "[surface-recon]"),
    "totalen": SubmoduleMapping("sybil-recon", "[totalen]"),
    "totalen-seeker": SubmoduleMapping("sybil-recon", "[totalen]"),
    "zeroday": SubmoduleMapping("sybil-recon", "[zeroday-seeker]"),
    "zeroday-seeker": SubmoduleMapping("sybil-recon", "[zeroday-seeker]"),
    # Домен behemoth-pentest
    "behemoth-pentest": SubmoduleMapping("behemoth-pentest"),
    "behemoth": SubmoduleMapping("behemoth-pentest"),
    "killchain": SubmoduleMapping("behemoth-pentest", "[killchain]"),
    # Домен mirage-spoofing-system
    "mirage-spoofing-system": SubmoduleMapping("mirage-spoofing-system"),
    "mirage": SubmoduleMapping("mirage-spoofing-system"),
    "proteus": SubmoduleMapping("mirage-spoofing-system", "[proteus]"),
    # Домен netfp
    "netfp": SubmoduleMapping("netfp"),
    "netstack": SubmoduleMapping("netfp", "[netstack]"),
    # ops-meta и инструменты (консолидированы в aegis-platform)
    "ops-meta": SubmoduleMapping("aegis-platform", "[ops-meta]"),
    "ops": SubmoduleMapping("aegis-platform", "[ops]"),
    "hephaestus-tools": SubmoduleMapping("aegis-platform", "[hephaestus]"),
    "hephaestus": SubmoduleMapping("aegis-platform", "[hephaestus]"),
    "talos": SubmoduleMapping("aegis-platform", "[talos]"),
    "mcp-gateway": SubmoduleMapping("aegis-platform", "[gateway]"),
    "deploy": SubmoduleMapping("aegis-platform", "[deploy]"),
    "compose": SubmoduleMapping("aegis-platform", "[compose]"),
    "fleet": SubmoduleMapping("aegis-platform", "[fleet]"),
    "backup": SubmoduleMapping("aegis-platform", "[backup]"),
    # Автономные проекты
    "metis-notes-keeper": SubmoduleMapping("metis-notes-keeper"),
    "metis": SubmoduleMapping("metis-notes-keeper"),
    "patched-chromium": SubmoduleMapping("patched-chromium"),
    "parkio": SubmoduleMapping("parkio"),
    "talos-orchestrator": SubmoduleMapping("talos-orchestrator"),
    # Корень зонтика
    "aegis-platform": SubmoduleMapping("aegis-platform"),
    "aegis": SubmoduleMapping("aegis-platform"),
}


@dataclass(frozen=True)
class ResolvedProject:
    """Результат разрешения проекта.

    Attributes:
        project_folder: имя каталога проекта в ``Projects/``.
        prefix: тег-префикс заголовков (если разрешение шло через сабмодуль).
    """

    project_folder: str
    prefix: Optional[str] = None


def resolve_project(
    query: Optional[str] = None,
    cwd: Optional[str] = None,
    available_project_folders: Optional[list[str]] = None,
    custom_aliases: Optional[dict[str, dict]] = None,
) -> Optional[ResolvedProject]:
    """Разрешает имя проекта/сабмодуля или определяет проект по cwd.

    Порядок разрешения:
    1. Явный запрос: точное совпадение по карте (алиасы перекрывают встроенные),
       затем точное совпадение по каталогам Vault, затем частичное вхождение.
    2. cwd: сегменты пути справа налево против карты и каталогов, затем поиск
       ключей карты как слов внутри пути (от самых длинных ключей), затем
       зонтичный фолбэк ``aegis-platform``.

    Args:
        query: явное имя проекта или сабмодуля от агента/пользователя.
        cwd: рабочий каталог для автоопределения.
        available_project_folders: известные каталоги проектов Vault.
        custom_aliases: пользовательские алиасы из ``_config.json``.

    Returns:
        ResolvedProject либо None, если проект разрешить не удалось.
    """
    folders = available_project_folders or []
    folders_lower = {f.lower(): f for f in folders}
    full_map: dict[str, SubmoduleMapping] = dict(SUBMODULE_MAP)
    if custom_aliases:
        for key, value in custom_aliases.items():
            full_map[key.lower()] = SubmoduleMapping(
                project=str(value.get("project", key)),
                prefix=value.get("prefix"),
            )

    if query and query.strip():
        clean_query = query.strip().lower()
        mapping = full_map.get(clean_query)
        if mapping:
            folder = folders_lower.get(mapping.project.lower(), mapping.project)
            return ResolvedProject(folder, mapping.prefix)
        if clean_query in folders_lower:
            return ResolvedProject(folders_lower[clean_query])
        for folder_lower, original in folders_lower.items():
            if clean_query in folder_lower or folder_lower in clean_query:
                return ResolvedProject(original)

    if cwd and cwd.strip():
        normalized_cwd = cwd.replace("\\", "/").lower()
        segments = [seg for seg in normalized_cwd.split("/") if seg]
        for seg in reversed(segments):
            mapping = full_map.get(seg)
            if mapping:
                folder = folders_lower.get(mapping.project.lower(), mapping.project)
                return ResolvedProject(folder, mapping.prefix)
            if seg in folders_lower:
                return ResolvedProject(folders_lower[seg])

        for key in sorted(full_map, key=len, reverse=True):
            if key in ("aegis", "aegis-platform"):
                continue
            pattern = re.compile(r"(^|[/_\-])" + re.escape(key) + r"([/_\-]|$)")
            if pattern.search(normalized_cwd):
                mapping = full_map[key]
                folder = folders_lower.get(mapping.project.lower(), mapping.project)
                return ResolvedProject(folder, mapping.prefix)

        if "aegis-platform" in normalized_cwd or "aegis" in normalized_cwd:
            folder = folders_lower.get("aegis-platform", "aegis-platform")
            return ResolvedProject(folder)

    return None


_TAG_RE = re.compile(r"^\[[^\]]+\]\s*")


def format_task_title(title: str, auto_prefix: Optional[str] = None) -> str:
    """Добавляет тег-префикс сабмодуля к заголовку задачи, если его ещё нет.

    Заголовок с любым собственным тегом ``[...]`` не дополняется вторым.

    Args:
        title: исходный заголовок задачи.
        auto_prefix: тег-префикс (например ``"[hermes]"``) или None.

    Returns:
        Очищенный заголовок, при необходимости с префиксом.
    """
    clean_title = title.strip()
    if not auto_prefix:
        return clean_title
    clean_prefix = auto_prefix.strip()
    if clean_title.lower().startswith(clean_prefix.lower()):
        return clean_title
    if _TAG_RE.match(clean_title):
        return clean_title
    return f"{clean_prefix} {clean_title}"
