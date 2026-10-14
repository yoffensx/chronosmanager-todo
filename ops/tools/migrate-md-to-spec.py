"""Скрипт миграции исторических Markdown описаний задач в структурированный spec_json."""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

from chronos_store.chronos_sqlite import default_chronos_db_path


def migrate_database(db_path: Path | str) -> int:
    path = Path(db_path)
    if not path.exists():
        print(f"Error: {path} does not exist", file=sys.stderr)
        return 1

    con = sqlite3.connect(str(path))
    con.row_factory = sqlite3.Row
    cols = {str(r[1]) for r in con.execute("PRAGMA table_info(tasks)").fetchall()}
    if "spec_json" not in cols:
        con.execute("ALTER TABLE tasks ADD COLUMN spec_json TEXT")

    rows = con.execute(
        "SELECT id, title, description, spec_json FROM tasks WHERE deleted_at IS NULL"
    ).fetchall()
    migrated = 0
    for r in rows:
        existing_spec = r["spec_json"]
        if existing_spec:
            try:
                parsed = json.loads(existing_spec)
                if isinstance(parsed, dict) and parsed.get("goal"):
                    continue
            except (json.JSONDecodeError, TypeError):
                pass

        desc = str(r["description"] or "")
        lines = [line.strip() for line in desc.splitlines() if line.strip()]

        goal = lines[0] if lines else str(r["title"])
        scope: list[str] = []
        dod: list[str] = []
        invariants: list[str] = []

        current_section = "goal"
        for line in lines:
            lower = line.lower()
            if "скоуп" in lower or "scope" in lower:
                current_section = "scope"
                continue
            elif "dod" in lower or "критерии" in lower:
                current_section = "dod"
                continue
            elif "инвариант" in lower or "ограничения" in lower:
                current_section = "invariants"
                continue
            elif "цель" in lower or "goal" in lower:
                current_section = "goal"
                continue

            if line.startswith(("- ", "* ")):
                item = line.lstrip("-* ").strip()
                if current_section == "scope":
                    scope.append(item)
                elif current_section == "dod":
                    dod.append(item)
                elif current_section == "invariants":
                    invariants.append(item)

        spec = {
            "goal": goal,
            "scope": scope,
            "dod": dod,
            "invariants": invariants,
        }
        con.execute(
            "UPDATE tasks SET spec_json = ? WHERE id = ?",
            (json.dumps(spec, ensure_ascii=False), str(r["id"])),
        )
        migrated += 1

    con.commit()
    con.close()
    print(f"Successfully migrated {migrated} tasks in {path}")
    return 0


if __name__ == "__main__":
    target_db = sys.argv[1] if len(sys.argv) > 1 else default_chronos_db_path()
    if not target_db:
        print("No database path provided or found", file=sys.stderr)
        sys.exit(1)
    sys.exit(migrate_database(target_db))
