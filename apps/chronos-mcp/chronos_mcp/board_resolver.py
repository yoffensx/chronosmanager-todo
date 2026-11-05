"""Маршрутизация и авто-определение целевых досок Chronos MCP (SLOC <= 350)."""

from __future__ import annotations

import configparser
import os
from dataclasses import dataclass
from pathlib import Path

from chronos_store.chronos_sqlite import (
    BOARD_ALIASES,
    ChronosTaskStore,
    normalize_board_name,
)
from chronos_store.sqlite_schema import CANONICAL_BOARDS


def _find_git_root(cwd: Path) -> Path | None:
    curr = cwd.resolve()
    for p in [curr, *curr.parents]:
        if (p / ".git").exists():
            return p
    return None


def _get_git_remote_repo_name(git_root: Path) -> str | None:
    cfg_file = git_root / ".git" / "config"
    if not cfg_file.is_file():
        if (git_root / ".git").is_file():
            try:
                content = (git_root / ".git").read_text(encoding="utf-8").strip()
                if content.startswith("gitdir:"):
                    git_dir = (git_root / content[len("gitdir:") :].strip()).resolve()
                    cfg_file = git_dir / "config"
            except Exception:
                pass
    if not cfg_file.is_file():
        return None
    try:
        cp = configparser.ConfigParser()
        cp.read(str(cfg_file), encoding="utf-8")
        if 'remote "origin"' in cp and "url" in cp['remote "origin"']:
            raw_url = cp['remote "origin"']["url"].strip()
            repo_part = raw_url.split("/")[-1].split(":")[-1]
            if repo_part.endswith(".git"):
                repo_part = repo_part[:-4]
            norm = normalize_board_name(repo_part.lower())
            return BOARD_ALIASES.get(norm, norm)
    except Exception:
        pass
    return None


def _detect_exact_board_from_path(cwd: Path) -> str | None:
    """Точное совпадение части пути с канонической доской (без loose-маппинга).

    Локальный сигнал repo-изоляции: cwd, названный как каноническая доска,
    сильнее глобальной активной доски (карточка 29f17d68 — восстановлен
    контракт теста test_mcp_explain_board_routing).
    """
    try:
        for part in reversed([p.lower() for p in cwd.resolve().parts]):
            norm = normalize_board_name(part)
            if norm in CANONICAL_BOARDS:
                return norm
    except Exception:
        pass
    return None


def _detect_board_from_path(cwd: Path) -> str | None:
    try:
        detected = _detect_exact_board_from_path(cwd)
        if detected:
            return detected
        parts = [p.lower() for p in cwd.resolve().parts]
        for part in reversed(parts):
            dir_mapping = {
                "chronosmanager": "chronosmanager-todo",
                "athena": "athena-brain",
                "metis": "logos-repos",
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


def invalidate_routing_cache() -> None:
    _ROUTING_CACHE.clear()


def resolve_board_with_source(store: ChronosTaskStore, cwd: str | None = None) -> tuple[str, str]:
    eff_cwd = Path(cwd).resolve() if cwd else Path.cwd().resolve()
    git_root = _find_git_root(eff_cwd)
    search_dirs = [eff_cwd]
    if git_root and git_root != eff_cwd:
        curr = eff_cwd
        while curr != git_root and curr != curr.parent:
            curr = curr.parent
            search_dirs.append(curr)
        if git_root not in search_dirs:
            search_dirs.append(git_root)

    # 1. .talos/board или .talos/task.md или .chronos маркер
    curr_marker_dir = eff_cwd
    marker_dirs = [curr_marker_dir, *curr_marker_dir.parents]
    for d in marker_dirs:
        tb = d / ".talos" / "board"
        if tb.is_file():
            try:
                val = tb.read_text(encoding="utf-8").strip()
                if val:
                    n = normalize_board_name(val)
                    return BOARD_ALIASES.get(n, n), "dot_talos_board"
            except Exception:
                pass

        tm = d / ".talos" / "task.md"
        if tm.is_file():
            try:
                for line in tm.read_text(encoding="utf-8").splitlines():
                    clean = line.strip()
                    if clean.startswith("board:"):
                        val = clean[6:].strip().strip('"').strip("'")
                        if val:
                            n = normalize_board_name(val)
                            return BOARD_ALIASES.get(n, n), "dot_talos_task_md"
            except Exception:
                pass

        m = d / ".chronos"
        if m.is_file():
            try:
                for line in m.read_text(encoding="utf-8").splitlines():
                    clean = line.strip()
                    if clean.startswith("board:"):
                        clean = clean[6:].strip()
                    if clean:
                        n = normalize_board_name(clean)
                        return BOARD_ALIASES.get(n, n), "dot_chronos"
            except Exception:
                pass

    # 2. talos.yaml (проверяем project: и name:)
    for d in search_dirs:
        t = d / "talos.yaml"
        if t.is_file():
            try:
                for line in t.read_text(encoding="utf-8").splitlines():
                    clean = line.strip()
                    if clean.startswith(("project:", "name:")):
                        val = clean.split(":", 1)[1].strip().strip('"').strip("'")
                        if val and val in CANONICAL_BOARDS:
                            n = normalize_board_name(val)
                            return BOARD_ALIASES.get(n, n), "talos_yaml"
            except Exception:
                pass

    # 3. Репозиторная изоляция по имени корня git (если совпадает с канонической доской)
    if git_root:
        norm_root = normalize_board_name(git_root.name.lower())
        if norm_root in CANONICAL_BOARDS:
            return norm_root, "git_root"

    # 3.5 Точное имя канонической доски в пути cwd — локальный сигнал сильнее
    # глобальной активной доски (карточка 29f17d68); loose-маппинг остаётся
    # ниже, в fallback-ветке path_scan.
    exact = _detect_exact_board_from_path(eff_cwd)
    if exact:
        return exact, "path_scan"

    # 4. Active board in DB
    try:
        act = store.get_active_board()
        if act and act.get("name"):
            n = normalize_board_name(str(act["name"]))
            return BOARD_ALIASES.get(n, n), "active_board"
    except Exception:
        pass

    # 4. Fallbacks (git remote, env, git root, path scan, active task)
    if git_root:
        rb = _get_git_remote_repo_name(git_root)
        if rb and (rb in CANONICAL_BOARDS or any(b["name"] == rb for b in store.list_boards())):
            return rb, "git_remote"

    env_proj = os.environ.get("CHRONOS_DEFAULT_PROJECT")
    if env_proj and env_proj.strip():
        n = normalize_board_name(env_proj.strip())
        return BOARD_ALIASES.get(n, n), "env_var"

    if git_root:
        norm_root = normalize_board_name(git_root.name.lower())
        if norm_root in CANONICAL_BOARDS:
            return norm_root, "git_root"

    detected = _detect_board_from_path(eff_cwd)
    if detected:
        return detected, "path_scan"

    try:
        active = store.get_active_task()
        if active and active.board:
            n = normalize_board_name(active.board)
            return BOARD_ALIASES.get(n, n), "active_task"
    except Exception:
        pass

    return "talos", "fallback_default"


def resolve_default_board(store: ChronosTaskStore, cwd: str | None = None) -> str:
    board, _ = resolve_board_with_source(store, cwd)
    return board
