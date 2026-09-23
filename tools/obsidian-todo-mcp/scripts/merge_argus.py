#!/usr/bin/env python3
"""
Merge argus-bot-system and argus-control into argus-bot in Obsidian Projects.
"""

import re
import shutil
from pathlib import Path

vault_projects = Path(r"D:\STORAGEKIR\Projects")
target_proj = vault_projects / "argus-bot"
source_projs = [
    ("argus-bot-system", "legacy:argus-bot-system"),
    ("argus-control", "legacy:argus-control"),
]


def update_frontmatter(content: str, legacy_tag: str) -> str:
    # 1. Update project: "..." to "argus-bot"
    content = re.sub(
        r'^project:\s*".*?"', 'project: "argus-bot"', content, flags=re.MULTILINE
    )

    # 2. Add legacy label if labels list exists
    if "labels: []" in content:
        content = content.replace("labels: []", f'labels:\n  - "{legacy_tag}"')
    elif "labels:" in content:
        content = re.sub(
            r"^(labels:\s*\n)", f'\\1  - "{legacy_tag}"\n', content, flags=re.MULTILINE
        )
    return content


def main():
    print(f"Target project: {target_proj}")
    moved_count = 0

    for src_name, tag in source_projs:
        src_dir = vault_projects / src_name
        if not src_dir.exists():
            print(f"Warning: {src_dir} does not exist, skipping.")
            continue

        print(f"Processing source: {src_name} -> {tag}")

        for col in ["To Do", "In Progress", "Done"]:
            src_col = src_dir / col
            if not src_col.exists():
                continue

            target_col = target_proj / col
            target_col.mkdir(parents=True, exist_ok=True)

            for fpath in src_col.glob("*.md"):
                if fpath.name.startswith("_"):
                    continue

                raw = fpath.read_text(encoding="utf-8")
                updated = update_frontmatter(raw, tag)

                target_file = target_col / fpath.name
                if target_file.exists():
                    # Just in case disambiguate
                    stem = fpath.stem
                    target_file = target_col / f"{stem} (dup).md"

                target_file.write_text(updated, encoding="utf-8")
                fpath.unlink()
                moved_count += 1

        # Remove source project folder
        shutil.rmtree(src_dir)
        print(f"Removed source directory: {src_dir}")

    print(f"Total tasks moved: {moved_count}")

    # Verify target project tasks
    counts = {}
    total_target = 0
    for col in ["To Do", "In Progress", "Done"]:
        col_dir = target_proj / col
        if col_dir.exists():
            c = len(list(col_dir.glob("*.md")))
            counts[col] = c
            total_target += c

    print("--- Verification ---")
    print(f"argus-bot tasks: {counts} | Total: {total_target}")

    # Rebuild _index.md
    rebuild_index()


def rebuild_index():
    projects = []
    total_tasks = 0

    for pentry in sorted(vault_projects.iterdir()):
        if (
            not pentry.is_dir()
            or pentry.name.startswith("_")
            or pentry.name.startswith(".")
        ):
            continue

        p_name = pentry.name
        task_count = 0
        cols_count = 0
        for col_entry in pentry.iterdir():
            if (
                col_entry.is_dir()
                and not col_entry.name.startswith("_")
                and not col_entry.name.startswith(".")
            ):
                cols_count += 1
                task_count += len(list(col_entry.glob("*.md")))

        total_tasks += task_count
        projects.append(
            {
                "name": p_name,
                "folder": p_name,
                "columns_count": cols_count,
                "tasks_count": task_count,
            }
        )

    index_lines = [
        "---",
        "title: Projects Index",
        "type: task-index",
        "---",
        "",
        "# 📋 Projects & Tasks Index",
        "",
        f"> **Total Projects:** {len(projects)} | **Total Tasks:** {total_tasks}",
        "",
        "## Projects Overview",
        "",
        "| Project | Columns | Tasks | Link |",
        "|---|---|---|---|",
    ]
    for p in sorted(projects, key=lambda x: x["name"].lower()):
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

    (vault_projects / "_index.md").write_text("\n".join(index_lines), encoding="utf-8")
    print(f"Rebuilt {vault_projects / '_index.md'} with {len(projects)} projects.")


if __name__ == "__main__":
    main()
