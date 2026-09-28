"""Определения MCP-инструментов сервера talos-supervisor (чистые данные).

Модуль — единственный источник правды по контракту инструментов: имена,
описания и JSON Schema в точности воспроизводят контракт obsidian-todo
(включая алиасы boardId/columnId/status для совместимости с chronosmanager)
и добавляют нативные talos-инструменты супервизора.

Инварианты:
- только статические данные, без I/O и логики диспетчеризации;
- описания инструментов содержат контракты-инварианты, которые агенты видят
  при листинге инструментов, поэтому тексты не сокращать.
"""

from __future__ import annotations

TOOLS: list[dict] = [
    # ── Нативные инструменты супервизора ────────────────────────────────────
    {
        "name": "talos_get_active_task",
        "description": "Получить оконную проекцию (Windowed Slice) активной задачи и ТЗ пайплайна TALOS.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "talos_tick_subtask",
        "description": "Отметить выполненную подзадачу активной задачи пайплайна TALOS (файл карточки изменяется детерминированно).",
        "inputSchema": {
            "type": "object",
            "required": ["subtask_title"],
            "properties": {
                "subtask_title": {"type": "string", "description": "Имя или ID подзадачи"}
            },
        },
    },
    {
        "name": "talos_run_gates",
        "description": "Запустить детерминированные проверки качества и Anti-Cheat гейты пайплайна TALOS.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    # ── Контракт obsidian-todo ──────────────────────────────────────────────
    {
        "name": "list_projects",
        "description": "List all projects in the Obsidian vault (equivalent to list_boards in chronosmanager).",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_boards",
        "description": "Alias for list_projects (for full backward compatibility with chronosmanager).",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "create_project",
        "description": "Create a new project in the vault with default columns (To Do, In Progress, Done).",
        "inputSchema": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "name": {"type": "string", "description": "Project name"},
                "color": {"type": "string", "description": "Hex color (e.g. #4f46e5)"},
            },
        },
    },
    {
        "name": "list_columns",
        "description": "List columns of a project (or all projects if no project is specified).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project name or ID"},
                "boardId": {"type": "string", "description": "Alias for project (board UUID or name)"},
                "projectSlug": {"type": "string", "description": "Alias for project"},
            },
        },
    },
    {
        "name": "create_column",
        "description": "Add a new column to a project.",
        "inputSchema": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "project": {"type": "string", "description": "Project name or ID"},
                "boardId": {"type": "string", "description": "Alias for project"},
                "name": {"type": "string", "description": "Column name"},
            },
        },
    },
    {
        "name": "list_tasks",
        "description": "List tasks in a project. Optionally filter by column/status.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project name or ID"},
                "boardId": {"type": "string", "description": "Alias for project (board UUID or name)"},
                "projectSlug": {"type": "string", "description": "Alias for project"},
                "column": {
                    "type": "string",
                    "description": "Filter by column name or status (e.g. 'To Do', 'In Progress', 'Done')",
                },
                "columnId": {"type": "string", "description": "Alias for column"},
                "columnName": {"type": "string", "description": "Alias for column"},
            },
        },
    },
    {
        "name": "create_task",
        "description": (
            "Create a new task in a project column. 🛑 ИНВАРИАНТ НЕДЕЛИМОСТИ: Категорически запрещено "
            "создавать отдельные задачи под фазы плана ('Фаза 1...', 'Фаза 2...'). 1 фича = 1 карточка! "
            "Для шагов плана используй create_subtask(taskId, title). Automatically resolves submodules "
            "and CWD to the proper Obsidian Vault project folder."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["title"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Project name or submodule (e.g. 'argus-bot', 'hermes', 'ops-meta', 'android-farm'). Auto-detects from CWD if omitted.",
                },
                "boardId": {"type": "string", "description": "Alias for project"},
                "cwd": {
                    "type": "string",
                    "description": "Current working directory for auto-detecting project and submodule if project is omitted",
                },
                "column": {
                    "type": "string",
                    "description": "Column name or status (e.g. 'To Do', 'In Progress', 'Done')",
                },
                "columnId": {"type": "string", "description": "Alias for column"},
                "status": {"type": "string", "description": "Alias for column/status"},
                "title": {"type": "string", "description": "Task title"},
                "description": {"type": "string", "description": "Task description in Markdown"},
                "priority": {
                    "type": "string",
                    "enum": ["low", "medium", "high", "critical"],
                    "description": "Task priority",
                },
                "labels": {"type": "array", "items": {"type": "string"}, "description": "Task labels"},
                "due_date": {"type": "string", "description": "Due date (ISO string or date)"},
                "force": {
                    "type": "boolean",
                    "description": "Bypass deduplication check and force create task even if a similar active task exists",
                },
            },
        },
    },
    {
        "name": "update_task",
        "description": "Update a task. Moving between columns changes status. Moving to Done sets completed_at.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string", "description": "Task UUID"},
                "column": {"type": "string", "description": "Target column or status (e.g. 'In Progress', 'Done')"},
                "columnId": {"type": "string", "description": "Alias for column"},
                "status": {"type": "string", "description": "Alias for column"},
                "title": {"type": "string", "description": "New task title"},
                "description": {"type": "string", "description": "New task description"},
                "priority": {"type": "string", "enum": ["low", "medium", "high", "critical"]},
                "labels": {"type": "array", "items": {"type": "string"}},
                "completed_at": {"type": "string", "description": "ISO 8601 completion timestamp"},
                "completedAt": {"type": "string", "description": "Alias for completed_at"},
                "due_date": {"type": "string"},
                "tokens_in": {"type": "number", "description": "Number of input tokens consumed"},
                "tokens_out": {"type": "number", "description": "Number of output tokens generated"},
                "cost_est": {"type": "number", "description": "Estimated cost in USD (e.g. 0.045)"},
                "duration_sec": {"type": "number", "description": "Execution duration in seconds"},
                "force": {
                    "type": "boolean",
                    "description": "Принудительно переместить в Done, даже если остались незавершённые подзадачи (по умолчанию false)",
                },
            },
        },
    },
    {
        "name": "delete_task",
        "description": "Delete a task markdown file from the vault.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {"id": {"type": "string", "description": "Task UUID"}},
        },
    },
    {
        "name": "finalize_task",
        "description": (
            "Finalize a fully completed active task: verifies that all subtasks and checklist items are done "
            "(or force=true), records Git commit/branch metadata, sets column and status to Done, records "
            "completed_at timestamp, appends summary report to description, moves file to Done/, and syncs "
            "project _kanban.md and _dashboard.md. 🛑 ЗАПРЕЩЕНО закрывать задачи с незавершёнными подзадачами!"
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string", "description": "Task UUID"},
                "summary": {"type": "string", "description": "Optional markdown summary of changes and results"},
                "cwd": {
                    "type": "string",
                    "description": "Current working directory to bind Git commit and branch to completion report",
                },
                "tokens_in": {"type": "number", "description": "Optional prompt tokens consumed"},
                "tokens_out": {"type": "number", "description": "Optional completion tokens generated"},
                "cost_est": {"type": "number", "description": "Optional estimated cost in USD (e.g. 0.042)"},
                "duration_sec": {"type": "number", "description": "Optional duration of task execution in seconds"},
                "force": {
                    "type": "boolean",
                    "description": "Принудительно закрыть задачу в Done, даже если остались незавершённые подзадачи или чекбоксы (по умолчанию false)",
                },
            },
        },
    },
    {
        "name": "sync_dashboard",
        "description": "Synchronize the root Dataview dashboard at D:/STORAGEKIR/Projects/_dashboard.md",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "sync_changelog",
        "description": (
            "Synchronize changelog files across Obsidian Vault (_changelog.md) and repository "
            "documentation (docs/CHANGELOG.md) in all Aegis Platform submodules and modules."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "aegisRoot": {
                    "type": "string",
                    "description": "Optional custom root directory of aegis-platform workspace (defaults to D:/git/aegis-platform or auto-detected)",
                },
            },
        },
    },
    {
        "name": "audit_tasks",
        "description": "Audit tasks in 'In Progress' status to identify abandoned, forgotten, or stale tasks across projects.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Optional project name to filter"},
            },
        },
    },
    {
        "name": "get_project_overview",
        "description": (
            "Get a concise, comprehensive overview of a project in 1 call: counts per column, all active "
            "In Progress tasks with subtasks progress, top urgent To Do tasks, and the last N completed "
            "tasks with implementation summaries. Essential for agents to quickly grasp what has been done "
            "and what is pending without flooding context."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["project"],
            "properties": {
                "project": {"type": "string", "description": "Project name or ID (e.g. 'argus-bot', 'athena-brain')"},
                "boardId": {"type": "string", "description": "Alias for project"},
                "limit_done": {
                    "type": "number",
                    "description": "Number of recently completed tasks to return (default 5)",
                },
            },
        },
    },
    {
        "name": "search_tasks",
        "description": (
            "Search across tasks by keyword in title, description, or labels. Returns matching tasks with "
            "their project, status, priority, and a relevant context snippet."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["query"],
            "properties": {
                "query": {"type": "string", "description": "Search query or keyword"},
                "project": {"type": "string", "description": "Optional project name to narrow search"},
                "limit": {"type": "number", "description": "Max results to return (default 10)"},
            },
        },
    },
    {
        "name": "list_subtasks",
        "description": "List all subtasks of a task.",
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {"taskId": {"type": "string", "description": "Task UUID"}},
        },
    },
    {
        "name": "create_subtask",
        "description": "Add a subtask to a task.",
        "inputSchema": {
            "type": "object",
            "required": ["taskId", "title"],
            "properties": {
                "taskId": {"type": "string", "description": "Task UUID"},
                "title": {"type": "string", "description": "Subtask title"},
            },
        },
    },
    {
        "name": "update_subtask",
        "description": "Update a subtask (mark done=true/false or rename).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "Subtask UUID or sequential ID"},
                "taskId": {"type": "string", "description": "Task UUID"},
                "subtaskId": {"type": "string", "description": "Subtask ID (if taskId is also provided)"},
                "done": {"type": "boolean", "description": "Completion status"},
                "title": {"type": "string", "description": "New subtask title"},
            },
        },
    },
    {
        "name": "delete_subtask",
        "description": "Delete a subtask from a task.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "Subtask UUID"},
                "taskId": {"type": "string", "description": "Task UUID"},
                "subtaskId": {"type": "string", "description": "Subtask ID"},
            },
        },
    },
    {
        "name": "list_labels",
        "description": "List labels defined in the vault.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Optional project filter"},
                "boardId": {"type": "string", "description": "Alias for project"},
            },
        },
    },
    {
        "name": "create_label",
        "description": "Create or declare a label.",
        "inputSchema": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "project": {"type": "string"},
                "name": {"type": "string"},
                "color": {"type": "string"},
            },
        },
    },
    {
        "name": "set_task_labels",
        "description": "Set the labels on a task.",
        "inputSchema": {
            "type": "object",
            "required": ["taskId", "labels"],
            "properties": {
                "taskId": {"type": "string"},
                "labels": {"type": "array", "items": {"type": "string"}},
            },
        },
    },
]
