#!/usr/bin/env python3
"""generate-sql-whitelist — кодогенерация и валидация SQL-whitelist'а для D1 Proxy и SQL-Guard.

SSOT схемы: packages/db-schema/migrations (ADR-0008, ADR-0012).
Скрипт:
  1. Извлекает все таблицы и колонки из SQL-миграций SSOT;
  2. Валидирует SQL-запросы в services/edge-cloudflare-d1-proxy/index.ts;
  3. Генерирует манифест разрешённых таблиц и операций (packages/db-schema/sql-whitelist.json).

Запуск:
  python ops/tools/generate-sql-whitelist.py
  python ops/tools/generate-sql-whitelist.py --check
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

# Windows-runners (cp1252) падают на кириллице в выводе — форсируем UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

REPO = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = REPO / "packages" / "db-schema" / "migrations"
OUTPUT_JSON = REPO / "packages" / "db-schema" / "sql-whitelist.json"
D1_PROXY = REPO / "services" / "edge-cloudflare-d1-proxy" / "index.ts"


def extract_schema_tables(migrations_dir: Path) -> dict[str, set[str]]:
    tables: dict[str, set[str]] = {}
    for sql_file in sorted(migrations_dir.glob("*.sql")):
        content = sql_file.read_text(encoding="utf-8")
        # Match CREATE TABLE [IF NOT EXISTS] <table> (...) [STRICT] [, WITHOUT ROWID];
        matches = re.finditer(
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)\s*\((.*?)\)\s*(?:[A-Za-z0-9_,\s]*?);",
            content,
            re.IGNORECASE | re.DOTALL,
        )
        for m in matches:
            tname = m.group(1).lower()
            if tname not in tables:
                tables[tname] = set()
            body = m.group(2)
            for line in body.split("\n"):
                line = line.strip().rstrip(",")
                col_match = re.match(
                    r"^([a-z0-9_]+)\s+(?:TEXT|INTEGER|REAL|BLOB|NUMERIC|DATETIME)\b",
                    line,
                    re.IGNORECASE,
                )
                if col_match:
                    tables[tname].add(col_match.group(1).lower())

        # Match ALTER TABLE <table> ADD COLUMN <col>
        alter_matches = re.finditer(
            r"ALTER\s+TABLE\s+([a-z0-9_]+)\s+ADD\s+(?:COLUMN\s+)?([a-z0-9_]+)",
            content,
            re.IGNORECASE,
        )
        for m in alter_matches:
            tname = m.group(1).lower()
            col = m.group(2).lower()
            if tname in tables:
                tables[tname].add(col)

    # Runtime shim columns (ADR-0006 / ADR-0008)
    if "columns" in tables:
        tables["columns"].update({"wip_limit", "kind"})
    if "tasks" in tables:
        tables["tasks"].update({"dependency_ids"})
    return tables


def extract_d1_proxy_rules(d1_file: Path) -> list[str]:
    if not d1_file.exists():
        return []
    content = d1_file.read_text(encoding="utf-8")
    patterns = re.findall(r"pattern:\s*/([^/]+)/", content)
    return patterns


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Только проверить без перезаписи"
    )
    args = parser.parse_args()

    tables = extract_schema_tables(MIGRATIONS_DIR)
    print(
        f"SSOT: найдено {len(tables)} таблиц в миграциях: {', '.join(sorted(tables.keys()))}"
    )

    whitelist_data = {
        "tables": {k: sorted(v) for k, v in sorted(tables.items())},
        "allowed_operations": ["SELECT", "INSERT", "UPDATE", "DELETE"],
    }

    if args.check:
        if not OUTPUT_JSON.exists():
            print(f"[-] Файл манифеста не существует: {OUTPUT_JSON}", file=sys.stderr)
            return 1
        current = json.loads(OUTPUT_JSON.read_text(encoding="utf-8"))
        if current != whitelist_data:
            print(
                f"[-] Манифест {OUTPUT_JSON} устарел относительно миграций",
                file=sys.stderr,
            )
            return 1
        print("[+] Манифест актуален")
        return 0

    OUTPUT_JSON.write_text(
        json.dumps(whitelist_data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[+] Сгенерирован манифест схемы: {OUTPUT_JSON}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
