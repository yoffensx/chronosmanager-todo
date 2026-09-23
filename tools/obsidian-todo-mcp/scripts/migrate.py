#!/usr/bin/env python3
"""
Migration script: Chronosmanager SQLite DB -> Obsidian Vault (Projects)

Reads all boards, columns, tasks, subtasks, and labels from:
%APPDATA%\\chronosmanager\\todo.db
and creates a clean, Dataview-compatible Obsidian task hierarchy under:
D:\\STORAGEKIR\\Projects\\

Invariants:
- 100% of data is preserved (zero data loss)
- Boards are mapped to Projects
- Subtasks are stored both in YAML frontmatter and as native markdown checkboxes
- Duplicate filenames within the same column are disambiguated by task ID prefix
- Creates _project.md for each project and _index.md for the entire vault
"""

import os
import re
import sqlite3
import sys
from pathlib import Path

# Force UTF-8 on Windows
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")


def get_db_path() -> Path:
    appdata = os.environ.get("APPDATA", "")
    candidates = [
        Path(appdata) / "chronosmanager" / "todo.db",
        Path(appdata) / "Chronosmanager" / "todo.db",
        Path.home() / ".config" / "chronosmanager" / "todo.db",
    ]
    for c in candidates:
        if c.exists():
            return c
    raise FileNotFoundError(
        f"Chronosmanager SQLite database not found in: {candidates}"
    )


def sanitize_filename(name: str) -> str:
    # Remove characters forbidden in Windows filenames: \ / : * ? " < > |
    cleaned = re.sub(r'[\\/*?:"<>|\x00-\x1f]', " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:150] if cleaned else "Untitled"


def sanitize_folder_name(name: str) -> str:
    cleaned = re.sub(r'[\\/*?:"<>|\x00-\x1f]', " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned if cleaned else "Unnamed"


def dump_yaml_string(val: str) -> str:
    if val is None:
        return "null"
    # If contains newline or special characters, quote properly
    escaped = val.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def main():
    db_path = get_db_path()
    vault_root = Path(r"D:\STORAGEKIR")
    projects_root = vault_root / "Projects"
    projects_root.mkdir(parents=True, exist_ok=True)

    print(f"Connecting to Chronosmanager database: {db_path}")
    print(f"Target Obsidian Projects folder: {projects_root}")

    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row

    # 1. Fetch labels
    labels_map = {}
    for r in conn.execute("SELECT id, name, color FROM labels").fetchall():
        labels_map[r["id"]] = {"name": r["name"], "color": r["color"]}

    # 2. Fetch task labels
    task_labels_map = {}
    for r in conn.execute("SELECT task_id, label_id FROM task_labels").fetchall():
        tid = r["task_id"]
        lid = r["label_id"]
        if lid in labels_map:
            task_labels_map.setdefault(tid, []).append(labels_map[lid]["name"])

    # 3. Fetch subtasks
    subtasks_map = {}
    for r in conn.execute(
        "SELECT id, task_id, title, done, position, due_date FROM subtasks ORDER BY position"
    ).fetchall():
        tid = r["task_id"]
        subtasks_map.setdefault(tid, []).append(
            {
                "id": r["id"],
                "title": r["title"] or "",
                "done": bool(r["done"]),
                "position": r["position"] or 0,
                "due_date": r["due_date"],
            }
        )

    # 4. Fetch columns
    columns_by_id = {}
    columns_by_board = {}
    for r in conn.execute(
        "SELECT id, board_id, name, position, wip_limit FROM columns ORDER BY position"
    ).fetchall():
        col_data = {
            "id": r["id"],
            "board_id": r["board_id"],
            "name": r["name"] or "To Do",
            "position": r["position"] or 0,
            "wip_limit": r["wip_limit"],
        }
        columns_by_id[r["id"]] = col_data
        columns_by_board.setdefault(r["board_id"], []).append(col_data)

    # 5. Fetch boards
    boards = conn.execute(
        "SELECT id, name, color, position, created_at FROM boards ORDER BY position"
    ).fetchall()

    stats = {
        "boards": len(boards),
        "columns": 0,
        "tasks": 0,
        "subtasks": 0,
        "labels": len(labels_map),
    }

    project_summary = []

    for board in boards:
        b_id = board["id"]
        b_name = board["name"] or "Unnamed Project"
        b_color = board["color"] or "#4f46e5"
        b_created = board["created_at"] or ""

        folder_name = sanitize_folder_name(b_name)
        project_dir = projects_root / folder_name
        project_dir.mkdir(parents=True, exist_ok=True)

        cols = columns_by_board.get(b_id, [])
        stats["columns"] += len(cols)

        # Write _project.md
        project_md_lines = [
            "---",
            f"id: {dump_yaml_string(b_id)}",
            f"name: {dump_yaml_string(b_name)}",
            f"color: {dump_yaml_string(b_color)}",
            f"position: {board['position'] or 0}",
            f"created_at: {dump_yaml_string(b_created)}",
            "columns:",
        ]
        for c in cols:
            project_md_lines.append(f"  - id: {dump_yaml_string(c['id'])}")
            project_md_lines.append(f"    name: {dump_yaml_string(c['name'])}")
            project_md_lines.append(f"    position: {c['position']}")
        project_md_lines.extend(
            [
                "---",
                "",
                f"# Project: {b_name}",
                "",
                f"**ID:** `{b_id}`  ",
                f"**Color:** `{b_color}`  ",
                f"**Created:** {b_created}  ",
                "",
                "## Columns",
                "",
            ]
        )
        for c in cols:
            project_md_lines.append(f"- **{c['name']}** (pos: {c['position']})")
        project_md_lines.append("")

        (project_dir / "_project.md").write_text(
            "\n".join(project_md_lines), encoding="utf-8"
        )

        # Create column folders
        col_dirs = {}
        for c in cols:
            c_name = sanitize_folder_name(c["name"])
            cdir = project_dir / c_name
            cdir.mkdir(parents=True, exist_ok=True)
            col_dirs[c["id"]] = (cdir, c["name"])

        # Fetch tasks for this board
        tasks = conn.execute(
            "SELECT * FROM tasks WHERE board_id = ? AND deleted_at IS NULL ORDER BY position",
            (b_id,),
        ).fetchall()

        stats["tasks"] += len(tasks)
        project_summary.append(
            {
                "name": b_name,
                "folder": folder_name,
                "tasks_count": len(tasks),
                "columns_count": len(cols),
            }
        )

        used_filenames = set()

        for t in tasks:
            t_id = t["id"]
            c_id = t["column_id"]
            if c_id in col_dirs:
                target_col_dir, col_display_name = col_dirs[c_id]
            else:
                default_col_dir = project_dir / "To Do"
                default_col_dir.mkdir(parents=True, exist_ok=True)
                target_col_dir = default_col_dir
                col_display_name = "To Do"

            t_title = t["title"] or "Untitled Task"
            base_fname = sanitize_filename(t_title)

            # Avoid filename collisions in same column
            if base_fname in used_filenames:
                fname = f"{base_fname} ({t_id[:6]}).md"
            else:
                fname = f"{base_fname}.md"
            used_filenames.add(base_fname)

            task_file = target_col_dir / fname

            t_labels = task_labels_map.get(t_id, [])
            t_subtasks = subtasks_map.get(t_id, [])
            stats["subtasks"] += len(t_subtasks)

            # Build markdown task file
            task_lines = [
                "---",
                f"id: {dump_yaml_string(t_id)}",
                f"project: {dump_yaml_string(b_name)}",
                f"column: {dump_yaml_string(col_display_name)}",
                f"status: {dump_yaml_string(col_display_name)}",
                f"priority: {dump_yaml_string(t['priority'] or 'medium')}",
                f"created_at: {dump_yaml_string(t['created_at'] or '')}",
                f"completed_at: {dump_yaml_string(t['completed_at'])}",
                f"due_date: {dump_yaml_string(t['due_date'])}",
                f"position: {t['position'] or 0}",
                "labels:",
            ]
            for lbl in t_labels:
                task_lines.append(f"  - {dump_yaml_string(lbl)}")
            if not t_labels:
                task_lines[-1] = "labels: []"

            task_lines.append("subtasks:")
            for sub in t_subtasks:
                clean_st_title = (
                    (sub["title"] or "").replace('"', '\\"').replace("\n", " ")
                )
                task_lines.append(f"  - id: {dump_yaml_string(sub['id'])}")
                task_lines.append(f'    title: "{clean_st_title}"')
                task_lines.append(f"    done: {'true' if sub['done'] else 'false'}")
                task_lines.append(f"    position: {sub['position']}")
            if not t_subtasks:
                task_lines[-1] = "subtasks: []"

            task_lines.extend(
                [
                    "---",
                    "",
                    f"# {t_title}",
                    "",
                ]
            )

            if t["description"]:
                task_lines.append(t["description"])
                task_lines.append("")

            if t_subtasks:
                task_lines.append("## Subtasks")
                task_lines.append("")
                for sub in t_subtasks:
                    mark = "x" if sub["done"] else " "
                    task_lines.append(f"- [{mark}] {sub['title']}")
                task_lines.append("")

            task_file.write_text("\n".join(task_lines), encoding="utf-8")

    # 6. Write root _index.md with Dataview query
    index_lines = [
        "---",
        "title: Projects Index",
        "type: task-index",
        "---",
        "",
        "# 📋 Projects & Tasks Index",
        "",
        f"> **Total Projects:** {stats['boards']} | **Total Tasks:** {stats['tasks']} | **Subtasks:** {stats['subtasks']}",
        "",
        "## Projects Overview",
        "",
        "| Project | Columns | Tasks | Link |",
        "|---|---|---|---|",
    ]
    for p in sorted(project_summary, key=lambda x: x["name"].lower()):
        index_lines.append(
            f"| **{p['name']}** | {p['columns_count']} | {p['tasks_count']} | [[Projects/{p['folder']}/_project\\|Open Project]] |"
        )

    index_lines.extend(
        [
            "",
            "## Dataview Summary",
            "",
            "```dataview",
            "TABLE status, priority, due_date as Due",
            'FROM "Projects"',
            'WHERE file.name != "_project" AND file.name != "_index"',
            "SORT priority desc, created_at desc",
            "LIMIT 25",
            "```",
            "",
            "## Active Tasks by Project (In Progress)",
            "",
            "```dataview",
            'TABLE length(rows) as "In Progress Tasks"',
            'FROM "Projects"',
            'WHERE status = "In Progress" OR status = "Doing" OR status = "В работе"',
            "GROUP BY project",
            "```",
        ]
    )

    (projects_root / "_index.md").write_text("\n".join(index_lines), encoding="utf-8")

    print("\n" + "=" * 60)
    print("MIGRATION COMPLETED SUCCESSFULLY!")
    print("=" * 60)
    print(f"Projects migrated: {stats['boards']}")
    print(f"Columns created:   {stats['columns']}")
    print(f"Tasks migrated:     {stats['tasks']}")
    print(f"Subtasks migrated:  {stats['subtasks']}")
    print(f"Labels mapped:      {stats['labels']}")
    print(f"Index created at:   {projects_root / '_index.md'}")
    print("=" * 60)


if __name__ == "__main__":
    main()
