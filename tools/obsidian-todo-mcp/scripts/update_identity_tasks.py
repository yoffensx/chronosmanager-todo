#!/usr/bin/env python3
"""
Update identity tasks in argus-bot:
1. Add prefix [identity] to title and filename
2. Add property `submodule: "identity"` to YAML frontmatter
"""

import re
import sys
from pathlib import Path

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

argus_dir = Path(r"D:\STORAGEKIR\Projects\argus-bot")


def main():
    updated_count = 0

    for fpath in argus_dir.rglob("*.md"):
        if fpath.name.startswith("_"):
            continue

        content = fpath.read_text(encoding="utf-8")
        if "legacy:identity-verification-fabric" not in content:
            continue

        # 1. Add submodule property if not present
        if "submodule:" not in content:
            content = re.sub(
                r'^(project:\s*".*?"\r?\n)',
                '\\1submodule: "identity"\n',
                content,
                flags=re.MULTILINE,
            )

        # 2. Update H1 header
        h1_match = re.search(r"^#\s+(.+)$", content, flags=re.MULTILINE)
        if h1_match:
            old_h1 = h1_match.group(1).strip()
            if not old_h1.startswith("[identity]"):
                new_h1 = f"[identity] {old_h1}"
                content = content.replace(f"# {old_h1}", f"# {new_h1}", 1)

        # 3. Determine new filename
        clean_name = fpath.name
        if not clean_name.startswith("[identity]"):
            new_fname = f"[identity] {clean_name}"
        else:
            new_fname = clean_name

        new_fpath = fpath.parent / new_fname

        # Write updated content
        if new_fpath != fpath:
            new_fpath.write_text(content, encoding="utf-8")
            fpath.unlink()
        else:
            fpath.write_text(content, encoding="utf-8")

        print(f"Updated: {new_fname}")
        updated_count += 1

    print(f"\nSuccessfully updated {updated_count} identity tasks.")


if __name__ == "__main__":
    main()
