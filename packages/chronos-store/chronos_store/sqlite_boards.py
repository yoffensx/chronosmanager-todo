"""Управление досками, проектами и роутингом колонок в SQLite хранилище."""

from __future__ import annotations

import datetime
import sqlite3
import uuid
from typing import Any

from chronos_store.sqlite_schema import (
    BOARD_ALIASES,
    DISSOLVED_BOARDS,
    DOMAIN_BOARDS_HINT,
    KIND_TO_NAME,
    NAME_TO_KIND,
    TALOS_TO_KIND,
    normalize_board_name,
)


class SqliteBoardOperations:
    @staticmethod
    def list_boards(con: sqlite3.Connection, project: str | None = None) -> list[dict[str, Any]]:
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_arch = "archived_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_act = "is_active" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        q = "SELECT id, name" + (", is_active" if has_act else "") + " FROM boards WHERE 1=1"
        if has_del:
            q += " AND deleted_at IS NULL"
        if has_arch:
            q += " AND archived_at IS NULL"
        if project:
            norm = normalize_board_name(project)
            if norm in BOARD_ALIASES:
                norm = BOARD_ALIASES[norm]
            q += f" AND name = '{norm}'"
        q += " ORDER BY name"
        rows = con.execute(q).fetchall()
        return [
            {
                "id": str(r["id"]),
                "name": str(r["name"]),
                "is_active": int(r["is_active"]) if has_act else 0,
            }
            for r in rows
        ]

    @staticmethod
    def get_active_board(con: sqlite3.Connection) -> dict[str, Any] | None:
        has_active = "is_active" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        if not has_active:
            return None
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        q = "SELECT id, name, is_active FROM boards WHERE is_active = 1"
        if has_del:
            q += " AND deleted_at IS NULL"
        q += " LIMIT 1"
        row = con.execute(q).fetchone()
        return (
            {"id": str(row["id"]), "name": str(row["name"]), "is_active": int(row["is_active"])}
            if row
            else None
        )

    @classmethod
    def set_active_board(cls, con: sqlite3.Connection, project: str) -> dict[str, Any]:
        norm = normalize_board_name(project)
        if norm in BOARD_ALIASES:
            norm = BOARD_ALIASES[norm]
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_arch = "archived_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_active = "is_active" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        if not has_active:
            con.execute("ALTER TABLE boards ADD COLUMN is_active INTEGER NOT NULL DEFAULT 0")
        con.execute("UPDATE boards SET is_active = 0")
        q = "SELECT id, name FROM boards WHERE name = ?"
        if has_del:
            q += " AND deleted_at IS NULL"
        if has_arch:
            q += " AND archived_at IS NULL"
        row = con.execute(q, (norm,)).fetchone()
        if not row:
            bid = cls.resolve_board_id(con, norm)
            con.execute("UPDATE boards SET is_active = 1 WHERE id = ?", (bid,))
            return {"id": bid, "name": norm, "is_active": 1}
        con.execute("UPDATE boards SET is_active = 1 WHERE id = ?", (row["id"],))
        return {"id": str(row["id"]), "name": str(row["name"]), "is_active": 1}

    @staticmethod
    def delete_board(con: sqlite3.Connection, project: str) -> dict[str, Any]:
        norm = normalize_board_name(project)
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_arch = "archived_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        q = "SELECT id, name FROM boards WHERE name = ?"
        if has_del:
            q += " AND deleted_at IS NULL"
        if has_arch:
            q += " AND archived_at IS NULL"
        row = con.execute(q, (norm,)).fetchone()
        if not row:
            raise ValueError(f"Доска '{norm}' not found (не найдена)")
        bid = str(row["id"])
        live_tasks = con.execute(
            "SELECT count(*) as c FROM tasks WHERE board_id = ? AND deleted_at IS NULL", (bid,)
        ).fetchone()["c"]
        if live_tasks > 0:
            raise ValueError(
                f"Доска '{norm}' содержит {live_tasks} живых задач — удаление запрещено"
            )
        now = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        if has_del:
            con.execute("UPDATE boards SET deleted_at = ?, is_active = 0 WHERE id = ?", (now, bid))
        else:
            con.execute("DELETE FROM boards WHERE id = ?", (bid,))
        return {"id": bid, "name": norm, "deleted": True, "deleted_board": norm}

    @staticmethod
    def resolve_board_id(con: sqlite3.Connection, project: str | None) -> str:
        b_name = normalize_board_name(project or "ops-meta")
        if b_name in BOARD_ALIASES:
            b_name = BOARD_ALIASES[b_name]
        if b_name in DISSOLVED_BOARDS:
            raise ValueError(f"{DISSOLVED_BOARDS[b_name]}\n\n{DOMAIN_BOARDS_HINT}")
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        has_arch = "archived_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        q = "SELECT id" + (", archived_at" if has_arch else "") + " FROM boards WHERE name = ?"
        if has_del:
            q += " AND deleted_at IS NULL"
        if has_arch:
            q += " AND archived_at IS NULL"
        row = con.execute(q, (b_name,)).fetchone()
        if row:
            return str(row["id"])
        bid = str(uuid.uuid4())
        now = (
            datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
        )
        cols = {str(r[1]) for r in con.execute("PRAGMA table_info(boards)")}
        b_cols: list[str] = ["id", "name", "created_at", "updated_at"]
        b_vals: list[str | int] = [bid, b_name, now, now]
        if "color" in cols:
            b_cols.append("color")
            b_vals.append("#3b82f6")
        if "position" in cols:
            b_cols.append("position")
            b_vals.append(0)
        con.execute(  # nosec: S608
            f"INSERT INTO boards ({', '.join(b_cols)}) VALUES ({', '.join(['?'] * len(b_vals))})",
            b_vals,
        )
        for idx, (kind, name) in enumerate(KIND_TO_NAME.items()):
            c_cols = {str(r[1]) for r in con.execute("PRAGMA table_info(columns)")}
            col_cols, col_vals = (
                ["id", "board_id", "name", "position"],
                [str(uuid.uuid4()), bid, name, idx],
            )
            if "kind" in c_cols:
                col_cols.append("kind")
                col_vals.append(kind)
            if "created_at" in c_cols:
                col_cols.append("created_at")
                col_vals.append(now)
            if "updated_at" in c_cols:
                col_cols.append("updated_at")
                col_vals.append(now)
            con.execute(  # nosec: S608
                f"INSERT INTO columns ({', '.join(col_cols)}) VALUES ({', '.join(['?'] * len(col_vals))})",
                col_vals,
            )
        return bid

    @staticmethod
    def column_id(con: sqlite3.Connection, board_id: str, status_or_kind: str) -> str:
        kind = TALOS_TO_KIND.get(status_or_kind, NAME_TO_KIND.get(status_or_kind, "todo"))
        has_del = "deleted_at" in {str(r[1]) for r in con.execute("PRAGMA table_info(columns)")}
        q1 = "SELECT id FROM columns WHERE board_id = ? AND kind = ?"
        if has_del:
            q1 += " AND deleted_at IS NULL"
        row = con.execute(q1, (board_id, kind)).fetchone()
        if row:
            return str(row["id"])
        q2 = "SELECT id FROM columns WHERE board_id = ? AND name = ?"
        if has_del:
            q2 += " AND deleted_at IS NULL"
        row2 = con.execute(q2, (board_id, status_or_kind)).fetchone()
        if row2:
            return str(row2["id"])
        raise ValueError(f"Колонка '{status_or_kind}' не найдена на доске {board_id}")
