"""SSOT-схема, миграции и базовые константы SQLite хранилища Chronos."""

from __future__ import annotations

import json
import os
from pathlib import Path


def default_chronos_db_path() -> Path | None:
    """Резолв пути к todo.db: CHRONOS_DB_PATH → $AEGIS_DATA/chronos/chronos.db → GUI-дефолты.

    SSOT платформы живёт в aegis-data (<root>/chronos/chronos.db); GUI-тень
    (%APPDATA%) — последний фолбэк. Без env-порядка потребители стора без
    явного db_path молча писали в теневую базу, невидимую MCP/серверу.
    """
    env_path = os.environ.get("CHRONOS_DB_PATH")
    if env_path:
        return Path(env_path)
    aegis_data = os.environ.get("AEGIS_DATA")
    if aegis_data:
        ssot = Path(aegis_data) / "chronos" / "chronos.db"
        if ssot.is_file():
            return ssot
    appdata = os.environ.get("APPDATA")
    if appdata:
        p = Path(appdata) / "com.kanbantodo.app" / "todo.db"
        if p.parent.is_dir():
            return p
    cfg = Path.home() / ".config" / "com.kanbantodo.app" / "todo.db"
    if cfg.parent.is_dir():
        return cfg
    cfg_legacy = Path.home() / ".config" / "chronosmanager" / "todo.db"
    if cfg_legacy.parent.is_dir():
        return cfg_legacy
    return None


def _find_schema_base_and_migrations_dir() -> tuple[Path, Path]:
    env = os.environ.get("CHRONOS_MIGRATIONS_DIR")
    if env:
        cand = Path(env)
        if (cand / "manifest.json").is_file():
            mig_dir = cand / "migrations" if (cand / "migrations").is_dir() else cand
            return cand, mig_dir
        if (cand / "0001_core_kanban.sql").is_file():
            base = cand.parent if (cand.parent / "manifest.json").is_file() else cand
            return base, cand

    pkg_base = Path(__file__).resolve().parent / "db_schema"
    if (pkg_base / "manifest.json").is_file():
        mig_dir = pkg_base / "migrations" if (pkg_base / "migrations").is_dir() else pkg_base
        return pkg_base, mig_dir

    repo_base = Path(__file__).resolve().parents[2] / "db-schema"
    if (repo_base / "manifest.json").is_file():
        mig_dir = repo_base / "migrations" if (repo_base / "migrations").is_dir() else repo_base
        return repo_base, mig_dir

    raise RuntimeError(
        "db-schema не найден: manifest.json отсутствует в CHRONOS_MIGRATIONS_DIR, chronos_store/db_schema и packages/db-schema"
    )


def _manifest_migrations() -> tuple[tuple[int, str, str], ...]:
    base, _ = _find_schema_base_and_migrations_dir()
    mf = base / "manifest.json"
    data = json.loads(mf.read_text(encoding="utf-8"))
    return tuple((int(m["version"]), m["file"], m["description"]) for m in data["migrations"])


MIGRATIONS: tuple[tuple[int, str, str], ...] = _manifest_migrations()

SCHEMA_MIGRATIONS_DDL = (
    "CREATE TABLE IF NOT EXISTS schema_migrations ("
    "version INTEGER PRIMARY KEY, "
    "description TEXT NOT NULL, "
    "applied_at TEXT NOT NULL DEFAULT (datetime('now')))"
)


def _canonical_migrations_dir() -> Path | None:
    try:
        _, mig_dir = _find_schema_base_and_migrations_dir()
        if (mig_dir / MIGRATIONS[0][1]).is_file():
            return mig_dir
    except Exception:
        pass
    return None


def _migration_sql(version: int, fname: str) -> str:
    """SQL-текст миграции из канонического каталога SSOT (ADR-0008).

    Читает файл миграции напрямую из `_canonical_migrations_dir()`; вшитой копии
    нет — единственный источник схемы это `packages/db-schema/migrations`.
    `version` сохраняется в сигнатуре как контракт с вызывающими (валидация/логи)
    и не участвует в выборке файла.

    Raises:
        RuntimeError: каталог миграций SSOT не найден.
    """
    canon = _canonical_migrations_dir()
    if canon is not None:
        return (canon / fname).read_text(encoding="utf-8")
    raise RuntimeError(
        "Каталог миграций chronos не найден: ожидается packages/db-schema/migrations "
        "в корне монорепо или CHRONOS_MIGRATIONS_DIR (ADR-0008). Вшитой копии больше нет."
    )


DONE_KEEP_VISIBLE = 10

CANONICAL_BOARDS = {
    "argus-bot": "🤖 Argus-bot: automation engine, farm, bots",
    "mirage-spoofing-system": "🎭 Mirage: antidetect platform & proteus daemon",
    "athena-brain": "🧠 Athena-brain: Hermes orchestrator, control plane",
    "sybil-recon": "🔎 Sybil-recon: ASM, OSINT, 0-day seeker",
    "behemoth-pentest": "⚔️ Behemoth-pentest: attack engine & killchains",
    "netfp": "🛡️ NetFP: egress proxy pool & JA3/JA4 netstack",
    "ops-meta": "🧰 Ops-meta: bootstrap, deploy, backup, TUI",
    "aegis-harness": "🧪 Aegis-harness: supervisor, metrics M1-M5",
    "logos-repos": "📝 Logos-repos: metis notes & SRS",
    "patched-chromium": "🌐 Patched-chromium: native Chromium patches",
    "chronosmanager-todo": "⚙️ Chronosmanager: task SSOT & MCP",
    # Живая доска репо integrity/talos: talos.yaml маршрутизирует сюда,
    # fallback_default резолвера возвращает её — канон доведён до факта.
    "talos": "🛡️ Talos: zero-trust supervisor, gates & MCP gateway",
}

BOARD_ALIASES: dict[str, str] = {
    "argus": "argus-bot",
    "mirage": "mirage-spoofing-system",
    "athena": "athena-brain",
    "sybil": "sybil-recon",
    "behemoth": "behemoth-pentest",
    "harness": "aegis-harness",
    "talos-orchestrator": "talos",
    "aegis-platform": "ops-meta",
    "logos": "logos-repos",
    "chronos": "chronosmanager-todo",
}

DISSOLVED_BOARDS = {
    "aegis-platform": "Доска 'aegis-platform' расформирована. Используйте доменные доски или ops-meta."
}

DOMAIN_BOARDS_HINT = "Доступные доменные доски:\n" + "\n".join(
    f"  • {k:<24} — {v}" for k, v in CANONICAL_BOARDS.items()
)

CHRONOS_KINDS = ("todo", "ready", "in_progress", "blocked", "done")
TALOS_TO_KIND = {
    "To Do": "todo",
    "Ready": "ready",
    "In Progress": "in_progress",
    "Blocked": "blocked",
    "Done": "done",
    "Todo": "todo",
}
KIND_TO_NAME = {
    "todo": "To Do",
    "ready": "Ready",
    "in_progress": "In Progress",
    "blocked": "Blocked",
    "done": "Done",
}
NAME_TO_KIND = {v: k for k, v in KIND_TO_NAME.items()}


def normalize_board_name(name: str) -> str:
    name = (name or "").strip()
    if name.startswith("Projects/"):
        name = name[len("Projects/") :]
    return name.rstrip("/").strip()
