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
                },
                "board": {
                    "type": "string",
                    "description": "Alternative name for project (legacy alias)",
                },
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
            "Supports either structured fields (goal, scope, dod, invariants) or canonical markdown description. "
            "If project is omitted, the board is auto-detected from talos.yaml / working "
            "directory / active task. "
            "⚠️ Right after create_task ALWAYS call create_subtask to decompose the plan."
        ),
        "inputSchema": {
            "type": "object",
            "required": ["title"],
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
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token из get_context; валидируется при активном lease родительской задачи",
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
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token из get_context (lease_generation); обязателен при активном lease задачи",
                },
                "holder": {
                    "type": "string",
                    "description": "Lease holder ID; при done=true освобождает суб-lease подзадачи",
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
            "⚠️ CALL THIS FIRST before any work. "
            "Returns the active task from Chronos SSOT: title, description, subtask "
            "checklist, file scope and the current step. Without it the task has not "
            "started — you don't know what to do. Claim semantics: a bare call is a "
            "read-only projection (no lease, no promotion, no reaper); pass "
            "session/agent — atomic lease from the Ready → In Progress queue; "
            "claim=true forces claim without session. Optional project scopes the "
            "dispatch to one board: without it the first In Progress card across ALL "
            "boards preempts the Ready queue of the target board. Optional task_id "
            "binds the session to that exact card (full UUID; fail-closed, ADR-0007 "
            "subtask check) — takes precedence over the active-first dispatch."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "session": {"type": "string"},
                "agent": {"type": "string"},
                "project": {"type": "string"},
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
                "lease_generation": {
                    "type": "number",
                    "description": "Fencing token из get_context (lease_generation); обязателен при активном lease задачи",
                },
                "idempotency_key": {
                    "type": "string",
                    "description": "Ключ идемпотентности повторной финализации (PASS-квитанция VerificationStore)",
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
    {
        "name": "format_commit_message",
        "description": (
            "Generate a structured Conventional Commit message based on a Chronos task card. "
            "Includes inferred or explicit type, scope, title summary, action tag [closes: <id>], "
            "subtasks checklist, invariants, gates, and task metadata."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {
                    "type": "string",
                    "description": "Task ID (or exact title). If omitted, uses active In Progress / Ready task.",
                },
                "type": {
                    "type": "string",
                    "description": "Commit type: feat, fix, refactor, test, docs, chore, perf, ci, build, style, etc. (auto-inferred if omitted).",
                },
                "scope": {
                    "type": "string",
                    "description": "Commit scope, e.g. mcp, core, store, api, tui (auto-inferred if omitted).",
                },
                "summary": {
                    "type": "string",
                    "description": "Short commit summary (auto-cleaned from task title if omitted).",
                },
                "action": {
                    "type": "string",
                    "enum": ["closes", "fixes", "refs", "none"],
                    "description": "Task linkage action tag in header: closes -> [closes: <id>], fixes -> [fixes: <id>], refs -> [task: <id>], none -> no tag. Default: closes.",
                },
                "include_subtasks": {
                    "type": "boolean",
                    "description": "Whether to include subtasks checklist in the commit body (default: true).",
                },
                "include_invariants": {
                    "type": "boolean",
                    "description": "Whether to include invariants and gates in the commit body (default: true).",
                },
                "breaking_change": {
                    "type": "string",
                    "description": "Optional description of a breaking change for the BREAKING CHANGE footer/section.",
                },
                "body": {
                    "type": "string",
                    "description": "Optional extra body text to append to the commit description.",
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
