"""Определения MCP-инструментов chronos__* (единственный SSOT).

Имена — «голые» (create_task, …): гейтвей неймспейсит ``<сервер>__<инструмент>``
и отдаёт агентам документированные ``chronos__create_task`` и т.д. (ADR-0006).
Прямые stdio-клиенты видят голые имена; legacy-алиасы ``chronos_*`` принимаются
dispatch'ем сервера (обратная совместимость).

Model-facing строки (описания тулов и параметров) — на английском: кириллица
в схемах стоит модели в 1.5–2.5 раза больше токенов (подзадача B5 карточки
1e336936). Комментарии для людей остаются на русском.
"""

from __future__ import annotations

TOOLS: list[dict] = [
    {
        "name": "list_projects",
        "description": "List all Chronos projects.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_boards",
        "description": "List Chronos boards (optionally by project).",
        "inputSchema": {"type": "object", "properties": {"project": {"type": "string"}}},
    },
    {
        "name": "get_active_board",
        "description": "Get the current active kanban board (where new tasks go by default).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cwd": {
                    "type": "string",
                    "description": "Working directory (to verify auto-detection)",
                }
            },
        },
    },
    {
        "name": "set_active_board",
        "description": "Set the board as the current active working board (agent focus).",
        "inputSchema": {
            "type": "object",
            "required": ["project"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Board name (from list_boards) to activate",
                }
            },
        },
    },
    {
        "name": "explain_board_routing",
        "description": (
            "Routing Explain Plan: which board will be selected for the current "
            "environment, which source matched (.chronos marker, talos.yaml, git remote, "
            "repo folder name, is_active in DB, env variable) and the full decision chain."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "cwd": {
                    "type": "string",
                    "description": "Working directory for the audit (default: current)",
                }
            },
        },
    },
    {
        "name": "init_repo",
        "description": (
            "Initialize a repository: writes a .chronos marker in the project root with a "
            "persistent board binding. All future tasks from this repo are routed to that "
            "board automatically."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["board"],
            "properties": {
                "board": {
                    "type": "string",
                    "description": "Chronos board name to bind the repository to",
                },
                "cwd": {
                    "type": "string",
                    "description": "Project working directory (default: current)",
                },
            },
        },
    },
    {
        "name": "list_tasks",
        "description": (
            "List tasks (optional status filter: To Do / Ready / In Progress / Blocked / "
            "Done). Compact card projection: id, title, status, priority, subtask progress. "
            "Use get_task for the full card. "
            "⚠️ Without project — returns tasks from ALL active boards; pass "
            "project=<board> to see only your context."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string"},
                "project": {
                    "type": "string",
                    "description": "Board filter (from list_boards). Omitted — all boards.",
                },
            },
        },
    },
    {
        "name": "get_task",
        "description": (
            "Task card by ID (or exact title): description, priority, invariants, gates, "
            "subtasks. Fuller state than get_context."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {"id": {"type": "string"}},
        },
    },
    {
        "name": "create_task",
        "description": (
            "Create a task card in Chronos SSOT. One feature/module = one card. "
            "⚠️ Description requirement: a detailed spec (>= 50 chars) covering: (a) goal, "
            "(b) file/module paths, (c) DoD, (d) constraints/invariants. "
            "If project is omitted, the board is auto-detected from talos.yaml / working "
            "directory / active task. "
            "⚠️ Right after create_task ALWAYS call create_subtask to decompose the plan."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["title", "description"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": (
                        "Board name (optional; auto-detected from talos.yaml / working "
                        "directory when omitted). If passed explicitly — must exist in list_boards."
                    ),
                },
                "title": {"type": "string", "description": "Short, specific task title"},
                "column": {
                    "type": "string",
                    "description": "Column: Ready / To Do / In Progress (default Ready)",
                },
                "description": {
                    "type": "string",
                    "description": "Detailed spec: goal, affected files/paths, DoD, constraints (>= 50 chars)",
                },
                "priority": {"type": "string", "enum": ["low", "medium", "high", "critical"]},
                "depends_on": {"type": "array", "items": {"type": "string"}},
            },
        },
    },
    {
        "name": "update_task",
        "description": "Update task fields (no direct completed_at).",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string"},
            },
        },
    },
    {
        "name": "move_task",
        "description": (
            "Move task between columns (To Do / Ready / In Progress / Blocked). "
            "Direct move to Done is forbidden — use finalize_task. "
            "With optional project — moves the card to another EXISTING board "
            "(cross-board distribution; column optional — keeps the kind-role of the "
            "current column). Nonexistent or dissolved board (aegis-platform) — error."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "column": {"type": "string"},
                "project": {
                    "type": "string",
                    "description": "Target board for cross-board move (must exist)",
                },
            },
        },
    },
    {
        "name": "create_subtask",
        "description": (
            "Add a subtask (a concrete atomic implementation step) to a task. "
            "Call right after create_task to decompose the plan. "
            "⚠️ TALOS invariant: a subtask must be specific and self-sufficient (>= 10 chars), "
            "e.g. '[core] Implement parser: src/parser.py, DoD: unit tests passed'. "
            "Vague phrasings ('do X', 'fix bug') are forbidden."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId", "title"],
            "properties": {
                "taskId": {"type": "string", "description": "Parent task ID"},
                "title": {
                    "type": "string",
                    "description": "Concrete step with module, files and DoD (>= 10 chars)",
                },
            },
        },
    },
    {
        "name": "decompose_task",
        "description": (
            "Automatically decompose a task into 3–7 step subtasks. "
            "If steps are omitted, analyzes the card spec (DoD, files) and generates an "
            "optimal checklist."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {
                "taskId": {"type": "string", "description": "Task ID to decompose"},
                "steps": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional explicit implementation steps (each >= 10 chars)",
                },
            },
        },
    },
    {
        "name": "update_subtask",
        "description": (
            "Mark a subtask done (done=true). Call AFTER finishing each step — it moves the "
            "[N/M ✓] progress footer. "
            "When all subtasks are done — call run_all_gates, then finalize_task."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {
                "taskId": {"type": "string"},
                "subtask": {"type": "string"},
                "done": {"type": "boolean"},
                "title": {"type": "string"},
            },
        },
    },
    {
        "name": "get_context",
        "description": (
            "⚠️ CALL THIS FIRST before any work. "
            "Returns the active task from Chronos SSOT: title, description, subtask "
            "checklist, file scope and the current step. Without it the task has not "
            "started — you don't know what to do. With session/agent — atomic lease from "
            "the Ready → In Progress queue."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "session": {"type": "string"},
                "agent": {"type": "string"},
            },
        },
    },
    {
        "name": "search_tasks",
        "description": "Search tasks by keyword.",
        "inputSchema": {
            "type": "object",
            "required": ["query"],
            "properties": {
                "query": {"type": "string"},
                "project": {"type": "string"},
                "limit": {"type": "number"},
            },
        },
    },
    {
        "name": "finalize_task",
        "description": (
            "The only path to Done. "
            "Runs ALL gates first (Zero-Trust): if any fails — the task goes to Blocked, "
            "Done is not written. Only at 100%% green gates: verifies subtasks, sets "
            "completed_at, writes the audit. "
            "skip_gates=true only together with force=true (requires reason)."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "summary": {"type": "string"},
                "force": {"type": "boolean"},
                "reason": {"type": "string"},
                "cwd": {"type": "string"},
                "skip_gates": {"type": "boolean"},
                "session": {
                    "type": "string",
                    "description": "Agent session ID: a PASS snapshot only counts for its own session",
                },
            },
        },
    },
    {
        "name": "audit_tasks",
        "description": "Stuck tasks: stale In Progress (older than stale_days) + Blocked (ADR-0006).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string"},
                "stale_days": {"type": "number"},
            },
        },
    },
    {
        "name": "run_gate",
        "description": (
            "Run a single TALOS gate by name (from talos.yaml). "
            "On failure the active task is automatically moved to Blocked with a reason. "
            "On success, if the task was Blocked — the block is lifted back to In Progress. "
            "Built-in names: test_tamper_guard, unit_tests, ast_security_guard, "
            "quality_guard, god_file_guard."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["gate"],
            "properties": {
                "gate": {"type": "string", "description": "Gate name from talos.yaml"},
                "task_id": {"type": "string", "description": "Task ID (default: active)"},
                "cwd": {"type": "string", "description": "Working directory for talos.yaml"},
                "session": {
                    "type": "string",
                    "description": "Agent session ID (written to the Verifier for lease snapshot checks)",
                },
            },
        },
    },
    {
        "name": "run_all_gates",
        "description": (
            "Runs ALL gates from talos.yaml sequentially. "
            "On the first fail_fast failure — the task goes to Blocked, remaining gates are "
            "skipped. At 100%% success — if the task was Blocked, the block is lifted -> In "
            "Progress. The canonical readiness check before finalize_task."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "description": "Task ID (default: active)"},
                "cwd": {"type": "string", "description": "Working directory for talos.yaml"},
                "session": {
                    "type": "string",
                    "description": "Agent session ID (written to the Verifier for lease snapshot checks)",
                },
            },
        },
    },
    {
        "name": "suggest_improvements",
        "description": (
            "Generate deterministic codebase improvement suggestions (Code Advisor). "
            "Analyzes god-file proximity (SLOC > 200/350), test coverage gaps, hexagonal "
            "boundary violations of the core, open TODOs and static typing deficits. "
            "Returns a ranked P0/P1/P2 report with concrete files and fix instructions."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Directory or module to analyze (default: project root).",
                },
                "category": {
                    "type": "string",
                    "description": "Category filter (architecture, tests, quality, typing).",
                },
            },
        },
    },
    {
        "name": "enhance_prompt",
        "description": (
            "Turn a raw user prompt into a strict engineering spec (Prompt Enhancer). "
            "Detects the task type (feature, bugfix, refactoring, security, optimization), "
            "injects mandatory TALOS invariants (diff <= 250 lines, SLOC <= 350, pure core "
            "without I/O, no Any), builds a TDD verification plan and a stepwise DAG."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["prompt"],
            "properties": {
                "prompt": {
                    "type": "string",
                    "description": "The raw prompt or task description.",
                },
                "intent": {
                    "type": "string",
                    "enum": ["feature", "bugfix", "refactoring", "security", "optimization"],
                    "description": "Explicit intent override (optional).",
                },
            },
        },
    },
]
