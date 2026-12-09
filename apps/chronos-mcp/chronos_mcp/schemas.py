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
        "description": "Set the current working board (used for routing new tasks).",
        "inputSchema": {
            "type": "object",
            "required": ["project"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Board name (from list_boards) to activate",
                },
                "board": {
                    "type": "string",
                    "description": "Alternative name for project (legacy alias)",
                },
            },
        },
    },
    {
        "name": "set_board_group",
        "description": "Assign a board to a sidebar group (or clear it with an empty group).",
        "inputSchema": {
            "type": "object",
            "required": ["project"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Board name (from list_boards)",
                },
                "board": {
                    "type": "string",
                    "description": "Alternative name for project (legacy alias)",
                },
                "group": {
                    "type": "string",
                    "description": "Group name; empty or omitted clears the group",
                },
            },
        },
    },
    {
        "name": "merge_board",
        "description": "Merge a board into another: all tasks move to the target board (columns remapped by role), then the source board is deleted.",
        "inputSchema": {
            "type": "object",
            "required": ["source", "target"],
            "properties": {
                "source": {
                    "type": "string",
                    "description": "Board to merge from (archived boards allowed)",
                },
                "target": {
                    "type": "string",
                    "description": "Live board to merge into",
                },
            },
        },
    },
    {
        "name": "explain_board_routing",
        "description": "Explain which board this cwd resolves to and why (full decision chain: marker, talos.yaml, git remote, DB, env).",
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
            "Bind this repository to a board: writes a .chronos marker (persistent routing)."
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
                "allow_override": {
                    "type": "boolean",
                    "description": "Explicitly allow a board outside CANONICAL_BOARDS",
                },
            },
        },
    },
    {
        "name": "list_tasks",
        "description": (
            "List tasks with optional status/project filters (compact projection: id, "
            "title, status, priority, subtask progress). Use get_task for the full card. "
            "Without project — tasks from ALL boards. Paginated: limit defaults "
            "to 100 (limit=0 — no limit), offset for slices."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string"},
                "project": {
                    "type": "string",
                    "description": "Board filter (from list_boards). Omitted — all boards.",
                },
                "limit": {"type": "integer", "description": "Max cards (default 100; 0 — all)"},
                "offset": {"type": "integer", "description": "Skip first N cards (default 0)"},
            },
        },
    },
    {
        "name": "get_task",
        "description": "Full task card by ID or exact title (description, gates, subtasks). Description is truncated to max_chars with a marker when provided.",
        "inputSchema": {
            "type": "object",
            "required": ["id"],
            "properties": {
                "id": {"type": "string"},
                "max_chars": {
                    "type": "integer",
                    "description": "Truncate description to N characters (default: no truncation)",
                },
            },
        },
    },
    {
        "name": "create_task",
        "description": (
            "Create one task card (one feature/module = one card). description is a "
            "detailed spec (>= 50 chars): goal, file paths, DoD, invariants."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["title"],
            "properties": {
                "project": {
                    "type": "string",
                    "description": "Board name (auto-detected from cwd when omitted).",
                },
                "title": {"type": "string", "description": "Short, specific task title"},
                "column": {
                    "type": "string",
                    "description": "Column: Ready / To Do / In Progress (default Ready)",
                },
                "description": {
                    "type": "string",
                    "description": "Detailed spec: goal, files, DoD, constraints (>= 50 chars)",
                },
                "goal": {
                    "type": "string",
                    "description": "Цель задачи и бизнес/технический контекст",
                },
                "scope": {
                    "type": "string",
                    "description": "Затронутые файлы и модули",
                },
                "dod": {
                    "type": "string",
                    "description": "Критерии сдачи (Definition of Done)",
                },
                "invariants": {
                    "type": "string",
                    "description": "Ограничения, лимиты diff и инварианты",
                },
                "type": {
                    "type": "string",
                    "enum": [
                        "feat",
                        "fix",
                        "chore",
                        "perf",
                        "test",
                        "doc",
                        "refactor",
                        "migration",
                    ],
                    "description": (
                        "Тип изменения для квоты TALOS diff_budget (по умолчанию feat). "
                        "Сохраняется в spec.type и переносится в task.md при pull."
                    ),
                },
                "priority": {"type": "string", "enum": ["low", "medium", "high", "critical"]},
                "depends_on": {"type": "array", "items": {"type": "string"}},
                "cwd": {
                    "type": "string",
                    "description": "Working directory for board auto-detection (fallback: TALOS_CWD)",
                },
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
                "type": {
                    "type": "string",
                    "enum": [
                        "feat",
                        "fix",
                        "chore",
                        "perf",
                        "test",
                        "doc",
                        "refactor",
                        "migration",
                    ],
                    "description": (
                        "Тип изменения для квоты TALOS diff_budget; сохраняется в spec.type "
                        "с остальными полями spec карточки."
                    ),
                },
            },
        },
    },
    {
        "name": "move_task",
        "description": (
            "Move task between columns. column=Done auto-finalizes a fully ready card "
            "(all subtasks done); otherwise the store rejects the move (finalize_task "
            "contracts apply). With project — moves to another board (column optional)."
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
            "Add a subtask: one atomic step (>= 10 chars) with module, files and DoD. "
            "Vague steps are rejected."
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
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token (validated against the parent task lease).",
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
                "id": {
                    "type": "string",
                    "description": "Alternative name for taskId (legacy alias)",
                },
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
            "Mark a subtask done. subtask accepts exact id or title (fuzzy fallback). "
            "With all subtasks done the card becomes finalizable."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["taskId"],
            "properties": {
                "taskId": {"type": "string"},
                "subtask": {"type": "string"},
                "done": {"type": "boolean"},
                "title": {"type": "string"},
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token; required when the task lease is active.",
                },
                "holder": {
                    "type": "string",
                    "description": "Lease holder ID; releases the subtask sub-lease on done=true.",
                },
                "status": {
                    "type": "string",
                    "description": "Status override when done=false (default: todo)",
                },
            },
        },
    },
    {
        "name": "get_context",
        "description": (
            "Returns the active task (title, checklist, scope) or claims it: bare call = "
            "read-only; with session/agent = atomic claim Ready → In Progress with lease; "
            "claim=true forces claim; task_id binds to that exact card."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "session": {"type": "string"},
                "agent": {"type": "string"},
                "project": {"type": "string"},
                "cwd": {
                    "type": "string",
                    "description": "Working directory for board auto-detection (default: TALOS_CWD or process cwd).",
                },
                "task_id": {"type": "string"},
                "subtask_id": {
                    "type": "string",
                    "description": "Optional subtask ID for fine-grained parallel worker lease on a dedicated branch",
                },
                "claim": {
                    "type": "boolean",
                    "description": "Force claim path without session/agent (mutations allowed)",
                },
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
            "Finalize a task: runs all gates first (fail → Blocked); at green gates "
            "verifies subtasks, sets completed_at, writes the audit. "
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
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token; required when the task lease is active.",
                },
                "idempotency_key": {
                    "type": "string",
                    "description": "Idempotency key for repeated finalize (PASS receipt).",
                },
            },
        },
    },
    {
        "name": "get_summary",
        "description": (
            "Kanban summary: card counts per canonical column "
            "(To Do/Ready/In Progress/Blocked/Done) for a project or all boards."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project/board name (default: all)"},
            },
        },
    },
    {
        "name": "list_events",
        "description": (
            "Lifecycle events from the persistent outbox (card_finalized, "
            "subtask_completed, task_reaped, lease_acquired, ...) newer than "
            "since_id, newest first. Poll-friendly: pass last_id back as since_id."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "since_id": {
                    "type": "integer",
                    "description": "Return events with id > since_id (default 0)",
                },
                "limit": {"type": "integer", "description": "Max events (default 50)"},
                "event_type": {"type": "string", "description": "Filter by event type"},
            },
        },
    },
    {
        "name": "audit_tasks",
        "description": (
            "Stuck tasks: stale In Progress (expired lease or idle > stale_days) "
            "list + Blocked list. Response includes kanban summary."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string"},
                "stale_days": {"type": "number", "description": "Idle window in days (default 3)"},
            },
        },
    },
    {
        "name": "run_gate",
        "description": (
            "Run one gate by name (talos.yaml or built-ins). Failure → Blocked; "
            "success lifts an existing block."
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
        "description": ("Run all gates sequentially (fail_fast, Blocked on first failure)."),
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
            "Deterministic codebase improvement report (god-files, test gaps, boundary "
            "violations, TODOs) as ranked P0/P1/P2 fixes."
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
            "Expand a raw prompt into a strict engineering spec with TALOS invariants, "
            "TDD verification plan and stepwise DAG."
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
    {
        "name": "format_commit_message",
        "description": (
            "Build a Conventional Commit message from a task card (type, scope, "
            "[closes: <id>], subtask checklist, invariants)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "Task ID or exact title (default: active task).",
                },
                "type": {
                    "type": "string",
                    "description": "Commit type (feat/fix/...; auto-inferred).",
                },
                "scope": {
                    "type": "string",
                    "description": "Commit scope (mcp/core/store/...; auto-inferred).",
                },
                "summary": {
                    "type": "string",
                    "description": "Short commit summary (auto from title).",
                },
                "action": {
                    "type": "string",
                    "enum": ["closes", "fixes", "refs", "none"],
                    "description": "Task linkage tag (default closes).",
                },
                "include_subtasks": {
                    "type": "boolean",
                    "description": "Include subtask checklist (default true).",
                },
                "include_invariants": {
                    "type": "boolean",
                    "description": "Include invariants and gates (default true).",
                },
                "breaking_change": {
                    "type": "string",
                    "description": "BREAKING CHANGE footer text.",
                },
                "body": {
                    "type": "string",
                    "description": "Extra commit body text.",
                },
            },
        },
    },
    {
        "name": "renew_lease",
        "description": "Renew active task lease heartbeat with fencing token verification (ADR-0013).",
        "inputSchema": {
            "type": "object",
            "required": ["task_id", "holder"],
            "properties": {
                "task_id": {"type": "string"},
                "holder": {"type": "string"},
                "generation": {
                    "type": "number",
                    "description": "Current lease generation fencing token",
                },
                "ttl_seconds": {
                    "type": "number",
                    "description": "Lease TTL in seconds (default 300)",
                },
            },
        },
    },
    {
        "name": "release_lease",
        "description": "Release task lease on completion or transfer (ADR-0013).",
        "inputSchema": {
            "type": "object",
            "required": ["task_id", "holder"],
            "properties": {
                "task_id": {"type": "string"},
                "holder": {"type": "string"},
                "generation": {
                    "type": "number",
                    "description": "Current lease generation fencing token",
                },
            },
        },
    },
]


# ---------------------------------------------------------------------------
# Zero-Trust tool registry (T1, ADR-0008 aegis-harness): authoritative
# per-tool metadata exposed via tools/list annotations + meta. Model
# visibility is false for EVERY chronos tool by construction: the model
# plane never selects coordination/finalize/gates tools.
# ---------------------------------------------------------------------------

TOOL_REGISTRY_VERSION = "chronos-tool-registry-v1"
_SUPPORTED_REGISTRY_VERSIONS: tuple[str, ...] = (TOOL_REGISTRY_VERSION,)

_FINALIZE_TOOLS = frozenset({"finalize_task"})
_GATES_TOOLS = frozenset({"run_gate", "run_all_gates"})


def _schema_hash(tool: dict) -> str:
    """sha256 of the canonical inputSchema (stable across dict key order)."""
    import hashlib
    import json as _json

    return hashlib.sha256(
        _json.dumps(tool.get("inputSchema", {}), sort_keys=True).encode("utf-8")
    ).hexdigest()


def _tool_risk(name: str) -> str:
    if name in _FINALIZE_TOOLS or name in _GATES_TOOLS:
        return "high"
    if name.startswith(("list_", "get_", "search_", "explain_", "audit_", "format_")):
        return "low"
    return "medium"


def tool_registry_metadata(tool: dict) -> dict[str, object]:
    """Authoritative metadata for one tool (T1): ids, hashes, classes."""
    name = tool["name"]
    return {
        "tool_id": name,
        "schema_hash": _schema_hash(tool),
        "plane": "coordinator",
        "model_visible": False,
        "risk": _tool_risk(name),
        "registry_version": TOOL_REGISTRY_VERSION,
    }


def tool_registry() -> list[dict[str, object]]:
    """Full registry (byte-stable: sorted by tool_id, canonical dict build)."""
    return [tool_registry_metadata(t) for t in sorted(TOOLS, key=lambda t: t["name"])]


def tool_registry_hash() -> str:
    """Registry fingerprint bound into audit receipts (T4)."""
    import hashlib
    import json as _json

    return hashlib.sha256(_json.dumps(tool_registry(), sort_keys=True).encode("utf-8")).hexdigest()


def assert_registry_version(version: str) -> None:
    """Fail-closed on an unknown registry version (contract T1)."""
    if version not in _SUPPORTED_REGISTRY_VERSIONS:
        raise ValueError(
            f"unsupported tool registry version {version!r} "
            f"(supported: {list(_SUPPORTED_REGISTRY_VERSIONS)})"
        )
