#!/usr/bin/env python3
"""
Merge OCR-resolver-captcha into argus-bot with [ocr-captcha] prefix and submodule property.
"""

import re
import shutil
import sys
from pathlib import Path

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

vault_projects = Path(r"D:\STORAGEKIR\Projects")
target_proj = vault_projects / "argus-bot"
src_dir = vault_projects / "OCR-resolver-captcha"

prefix = "[ocr-captcha]"
submodule = "ocr-captcha"
legacy_tag = "legacy:ocr-resolver-captcha"


def update_content(content: str) -> str:
    # 1. Update project: "argus-bot"
    content = re.sub(
        r'^project:\s*".*?"', 'project: "argus-bot"', content, flags=re.MULTILINE
    )

    # 2. Add submodule property
    if "submodule:" not in content:
        content = re.sub(
            r'^(project:\s*".*?"\r?\n)',
            f'\\1submodule: "{submodule}"\n',
            content,
            flags=re.MULTILINE,
        )

    # 3. Add labels
    if "labels: []" in content:
        content = content.replace(
            "labels: []", f'labels:\n  - "{submodule}"\n  - "{legacy_tag}"'
        )
    elif "labels:" in content:
        content = re.sub(
            r"^(labels:\s*\n)",
            f'\\1  - "{submodule}"\n  - "{legacy_tag}"\n',
            content,
            flags=re.MULTILINE,
        )

    # 4. Update H1 header
    h1_match = re.search(r"^#\s+(.+)$", content, flags=re.MULTILINE)
    if h1_match:
        old_h1 = h1_match.group(1).strip()
        if not old_h1.startswith(prefix):
            new_h1 = f"{prefix} {old_h1}"
            content = content.replace(f"# {old_h1}", f"# {new_h1}", 1)

    return content


def main():
    if not src_dir.exists():
        print(f"Error: {src_dir} does not exist.")
        return

    print(f"Target project: {target_proj}")
    total_moved = 0

    for col in ["To Do", "In Progress", "Done", "Doing"]:
        src_col = src_dir / col
        if not src_col.exists():
            continue

        target_col_name = "In Progress" if col == "Doing" else col
        target_col = target_proj / target_col_name
        target_col.mkdir(parents=True, exist_ok=True)

        for fpath in src_col.glob("*.md"):
            if fpath.name.startswith("_"):
                continue

            raw = fpath.read_text(encoding="utf-8")
            updated = update_content(raw)

            clean_name = fpath.name
            if not clean_name.startswith(prefix):
                new_fname = f"{prefix} {clean_name}"
            else:
                new_fname = clean_name

            target_file = target_col / new_fname
            if target_file.exists():
                stem = target_file.stem
                target_file = target_col / f"{stem} (dup).md"

            target_file.write_text(updated, encoding="utf-8")
            fpath.unlink()
            total_moved += 1

    shutil.rmtree(src_dir)
    print(f"Removed source directory: {src_dir}")
    print(f"\nTotal tasks moved: {total_moved}")

    # Verify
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
