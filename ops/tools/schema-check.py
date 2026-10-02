#!/usr/bin/env python3
"""schema-check — кросс-раннерная сверка SSOT схемы (Rust / Node / Python).

Инвариант ADR-0008: один каталог миграций packages/db-schema/migrations на все
раннеры. Скрипт (stdlib-only, read-only):
  1. сверяет список файлов SSOT с include_str!-реестром db.rs (Tauri/sqlx);
  2. сверяет со списком MIGRATIONS в electron/main.ts;
  3. сверяет байты, отдаваемые chronos_store._migration_sql(), с файлами SSOT
     (Python-раннер в packages/chronos-store);
Запускается в pnpm test и в CI. Возвращает ненулевой код при расхождении.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

# Windows-runners (cp1252) падают на кириллице в выводе — форсируем UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

REPO = Path(__file__).resolve().parents[2]
SSOT = REPO / "packages" / "db-schema" / "migrations"
DB_RS = REPO / "apps" / "desktop" / "src-tauri" / "src" / "db.rs"
MAIN_TS = REPO / "apps" / "desktop" / "electron" / "main.ts"
STORE_PY = REPO / "packages" / "chronos-store" / "chronos_store" / "chronos_sqlite.py"

failures: list[str] = []


def fail(msg: str) -> None:
    failures.append(msg)
    print(f"  [ERR] {msg}")


def ok(msg: str) -> None:
    print(f"  [ok] {msg}")


def main() -> int:
    files = sorted(p.name for p in SSOT.glob("*.sql"))
    if not files:
        fail(f"SSOT пуст: {SSOT}")
        return 1
    print(f"SSOT: {len(files)} миграций в packages/db-schema/migrations")

    db_rs = DB_RS.read_text(encoding="utf-8")
    wired = re.findall(
        r'include_str!\("(?:\.\./)+packages/db-schema/migrations/([^"]+)"\)', db_rs
    )
    if wired == files:
        ok("db.rs: include_str! совпадает с SSOT")
    else:
        fail(f"db.rs: include_str! != SSOT ({len(wired)} vs {len(files)})")

    versions = [int(v) for v in re.findall(r"version:\s*(\d+)", db_rs)]
    if versions == list(range(1, len(files) + 1)):
        ok("db.rs: версии идут подряд с 1")
    else:
        fail(f"db.rs: нумерация версий нарушена: {versions}")

    main_ts = MAIN_TS.read_text(encoding="utf-8")
    electron = [
        (int(v), f)
        for v, f in re.findall(r'version:\s*(\d+),\s*file:\s*"([^"]+)"', main_ts)
    ]
    if electron == [(i + 1, f) for i, f in enumerate(files)]:
        ok("electron/main.ts: MIGRATIONS совпадает с SSOT")
    else:
        fail(f"electron/main.ts: MIGRATIONS != SSOT ({len(electron)} записей)")

    sys.path.insert(0, str(STORE_PY.parents[1]))
    try:
        from chronos_store.chronos_sqlite import (
            _canonical_migrations_dir,
            _migration_sql,
        )
    except Exception as exc:  # noqa: BLE001 - диагностика импорта Python-раннера
        fail(f"chronos_store не импортируется: {exc}")
        return 1

    canon = _canonical_migrations_dir()
    if canon and Path(canon).resolve() == SSOT.resolve():
        ok(f"chronos_store: резолвер указывает на SSOT ({canon})")
    else:
        fail(f"chronos_store: резолвер указывает на {canon}, а не на {SSOT}")
        return 1

    mismatch = [
        f
        for f in files
        if _migration_sql(int(f[:4]), f) != (SSOT / f).read_text(encoding="utf-8")
    ]
    if mismatch:
        fail(f"chronos_store: байты не совпадают для {mismatch}")
    else:
        ok("chronos_store: _migration_sql байт-идентична SSOT для всех файлов")

    # manifest.json — единый реестр (описания + sqlx-чексуммы, ADR-0012)
    manifest_path = SSOT.parent / "manifest.json"
    if not manifest_path.is_file():
        fail(f"manifest.json отсутствует: {manifest_path}")
        return 1
    manifest = {
        m["version"]: m
        for m in json.loads(manifest_path.read_text(encoding="utf-8"))["migrations"]
    }
    bad = []
    for i, fname in enumerate(files, start=1):
        m = manifest.get(i)
        # Канонический хеш — от LF-нормализованного текста (как sqlx и
        # ops/db/migrate.py: universal newlines + encode); EOL не участвует.
        sha = hashlib.sha384(
            (SSOT / fname).read_text(encoding="utf-8").encode("utf-8")
        ).hexdigest()
        if not m or m["file"] != fname or m["sha384"] != sha:
            bad.append(fname)
    if bad:
        fail(f"manifest.json разошёлся с SSOT: {bad}")
    else:
        ok(f"manifest.json: {len(manifest)} записей синхронны с SSOT (файлы+sha384)")

    if failures:
        print("schema-check: FAIL")
        return 1
    print("schema-check: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
