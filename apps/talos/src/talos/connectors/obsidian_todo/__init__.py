"""Нативная подсистема obsidian-todo: управление задачами Obsidian Vault через MCP.

Пакет воспроизводит полный контракт инструментов бывшего Node-сервера
obsidian-todo-mcp (включая chronos-алиасы) поверх Markdown-карточек с YAML
frontmatter. Слои:

- ``types`` / ``text_utils`` / ``project_resolver`` — чистое ядро (без I/O);
- ``changelog`` / ``dashboard`` — генераторы (форматирование чистое, запись в адаптерах);
- ``git_cli`` / ``vault_fs`` — адаптеры хостового I/O.
"""

from .types import Column, Project, Subtask, Task
from .vault_fs import VaultFS

__all__ = ["Column", "Project", "Subtask", "Task", "VaultFS"]
