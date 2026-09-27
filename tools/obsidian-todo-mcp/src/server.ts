#!/usr/bin/env node
/**
 * obsidian-todo-mcp — Model Context Protocol server for Obsidian vault task management.
 *
 * Full, drop-in replacement for chronosmanager MCP.
 * Reads and writes directly to Markdown files with YAML frontmatter under:
 *   %OBSIDIAN_VAULT_PATH% / Projects / <ProjectName> / <ColumnName> / <Task>.md
 *
 * Default vault path: D:\STORAGEKIR
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
	type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { VaultFS } from "./adapters/vault-fs.js";

const VAULT_PATH = process.env.OBSIDIAN_VAULT_PATH || "D:\\STORAGEKIR";
const vault = new VaultFS(VAULT_PATH);

const TOOLS: Tool[] = [
	{
		name: "list_projects",
		description:
			"List all projects in the Obsidian vault (equivalent to list_boards in chronosmanager).",
		inputSchema: {
			type: "object",
			properties: {},
		},
	},
	{
		name: "list_boards",
		description:
			"Alias for list_projects (for full backward compatibility with chronosmanager).",
		inputSchema: {
			type: "object",
			properties: {},
		},
	},
	{
		name: "create_project",
		description:
			"Create a new project in the vault with default columns (To Do, In Progress, Done).",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				name: { type: "string", description: "Project name" },
				color: { type: "string", description: "Hex color (e.g. #4f46e5)" },
			},
		},
	},
	{
		name: "list_columns",
		description:
			"List columns of a project (or all projects if no project is specified).",
		inputSchema: {
			type: "object",
			properties: {
				project: { type: "string", description: "Project name or ID" },
				boardId: {
					type: "string",
					description: "Alias for project (board UUID or name)",
				},
				projectSlug: { type: "string", description: "Alias for project" },
			},
		},
	},
	{
		name: "create_column",
		description: "Add a new column to a project.",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				project: { type: "string", description: "Project name or ID" },
				boardId: { type: "string", description: "Alias for project" },
				name: { type: "string", description: "Column name" },
			},
		},
	},
	{
		name: "list_tasks",
		description: "List tasks in a project. Optionally filter by column/status.",
		inputSchema: {
			type: "object",
			properties: {
				project: { type: "string", description: "Project name or ID" },
				boardId: {
					type: "string",
					description: "Alias for project (board UUID or name)",
				},
				projectSlug: { type: "string", description: "Alias for project" },
				column: {
					type: "string",
					description:
						"Filter by column name or status (e.g. 'To Do', 'In Progress', 'Done')",
				},
				columnId: { type: "string", description: "Alias for column" },
				columnName: { type: "string", description: "Alias for column" },
			},
		},
	},
	{
		name: "create_task",
		description:
			"Create a new task in a project column. 🛑 ИНВАРИАНТ НЕДЕЛИМОСТИ: Категорически запрещено создавать отдельные задачи под фазы плана ('Фаза 1...', 'Фаза 2...'). 1 фича = 1 карточка! Для шагов плана используй create_subtask(taskId, title). Automatically resolves submodules and CWD to the proper Obsidian Vault project folder.",
		inputSchema: {
			type: "object",
			required: ["title"],
			properties: {
				project: {
					type: "string",
					description:
						"Project name or submodule (e.g. 'argus-bot', 'hermes', 'ops-meta', 'android-farm'). Auto-detects from CWD if omitted.",
				},
				boardId: { type: "string", description: "Alias for project" },
				cwd: {
					type: "string",
					description:
						"Current working directory for auto-detecting project and submodule if project is omitted",
				},
				column: {
					type: "string",
					description:
						"Column name or status (e.g. 'To Do', 'In Progress', 'Done')",
				},
				columnId: { type: "string", description: "Alias for column" },
				status: { type: "string", description: "Alias for column/status" },
				title: { type: "string", description: "Task title" },
				description: {
					type: "string",
					description: "Task description in Markdown",
				},
				priority: {
					type: "string",
					enum: ["low", "medium", "high", "critical"],
					description: "Task priority",
				},
				labels: {
					type: "array",
					items: { type: "string" },
					description: "Task labels",
				},
				due_date: {
					type: "string",
					description: "Due date (ISO string or date)",
				},
				force: {
					type: "boolean",
					description:
						"Bypass deduplication check and force create task even if a similar active task exists",
				},
			},
		},
	},
	{
		name: "update_task",
		description:
			"Update a task. Moving between columns changes status. Moving to Done sets completed_at.",
		inputSchema: {
			type: "object",
			required: ["id"],
			properties: {
				id: { type: "string", description: "Task UUID" },
				column: {
					type: "string",
					description: "Target column or status (e.g. 'In Progress', 'Done')",
				},
				columnId: { type: "string", description: "Alias for column" },
				status: { type: "string", description: "Alias for column" },
				title: { type: "string", description: "New task title" },
				description: { type: "string", description: "New task description" },
				priority: {
					type: "string",
					enum: ["low", "medium", "high", "critical"],
				},
				labels: { type: "array", items: { type: "string" } },
				completed_at: {
					type: "string",
					description: "ISO 8601 completion timestamp",
				},
				completedAt: { type: "string", description: "Alias for completed_at" },
				due_date: { type: "string" },
				tokens_in: {
					type: "number",
					description: "Number of input tokens consumed",
				},
				tokens_out: {
					type: "number",
					description: "Number of output tokens generated",
				},
				cost_est: {
					type: "number",
					description: "Estimated cost in USD (e.g. 0.045)",
				},
				duration_sec: {
					type: "number",
					description: "Execution duration in seconds",
				},
				force: {
					type: "boolean",
					description:
						"Принудительно переместить в Done, даже если остались незавершённые подзадачи (по умолчанию false)",
				},
			},
		},
	},
	{
		name: "delete_task",
		description: "Delete a task markdown file from the vault.",
		inputSchema: {
			type: "object",
			required: ["id"],
			properties: {
				id: { type: "string", description: "Task UUID" },
			},
		},
	},
	{
		name: "finalize_task",
		description:
			"Finalize a fully completed active task: verifies that all subtasks and checklist items are done (or force=true), records Git commit/branch metadata, sets column and status to Done, records completed_at timestamp, appends summary report to description, moves file to Done/, and syncs project _kanban.md and _dashboard.md. 🛑 ЗАПРЕЩЕНО закрывать задачи с незавершёнными подзадачами!",
		inputSchema: {
			type: "object",
			required: ["id"],
			properties: {
				id: { type: "string", description: "Task UUID" },
				summary: {
					type: "string",
					description: "Optional markdown summary of changes and results",
				},
				cwd: {
					type: "string",
					description:
						"Current working directory to bind Git commit and branch to completion report",
				},
				tokens_in: {
					type: "number",
					description: "Optional prompt tokens consumed",
				},
				tokens_out: {
					type: "number",
					description: "Optional completion tokens generated",
				},
				cost_est: {
					type: "number",
					description: "Optional estimated cost in USD (e.g. 0.042)",
				},
				duration_sec: {
					type: "number",
					description: "Optional duration of task execution in seconds",
				},
				force: {
					type: "boolean",
					description:
						"Принудительно закрыть задачу в Done, даже если остались незавершённые подзадачи или чекбоксы (по умолчанию false)",
				},
			},
		},
	},
	{
		name: "sync_dashboard",
		description:
			"Synchronize the root Dataview dashboard at D:/STORAGEKIR/Projects/_dashboard.md",
		inputSchema: {
			type: "object",
			properties: {},
		},
	},
	{
		name: "sync_changelog",
		description:
			"Synchronize changelog files across Obsidian Vault (_changelog.md) and repository documentation (docs/CHANGELOG.md) in all Aegis Platform submodules and modules.",
		inputSchema: {
			type: "object",
			properties: {
				aegisRoot: {
					type: "string",
					description:
						"Optional custom root directory of aegis-platform workspace (defaults to D:/git/aegis-platform or auto-detected)",
				},
			},
		},
	},
	{
		name: "audit_tasks",
		description:
			"Audit tasks in 'In Progress' status to identify abandoned, forgotten, or stale tasks across projects.",
		inputSchema: {
			type: "object",
			properties: {
				project: {
					type: "string",
					description: "Optional project name to filter",
				},
			},
		},
	},
	{
		name: "get_project_overview",
		description:
			"Get a concise, comprehensive overview of a project in 1 call: counts per column, all active In Progress tasks with subtasks progress, top urgent To Do tasks, and the last N completed tasks with implementation summaries. Essential for agents to quickly grasp what has been done and what is pending without flooding context.",
		inputSchema: {
			type: "object",
			required: ["project"],
			properties: {
				project: {
					type: "string",
					description: "Project name or ID (e.g. 'argus-bot', 'athena-brain')",
				},
				boardId: { type: "string", description: "Alias for project" },
				limit_done: {
					type: "number",
					description:
						"Number of recently completed tasks to return (default 5)",
				},
			},
		},
	},
	{
		name: "search_tasks",
		description:
			"Search across tasks by keyword in title, description, or labels. Returns matching tasks with their project, status, priority, and a relevant context snippet.",
		inputSchema: {
			type: "object",
			required: ["query"],
			properties: {
				query: { type: "string", description: "Search query or keyword" },
				project: {
					type: "string",
					description: "Optional project name to narrow search",
				},
				limit: {
					type: "number",
					description: "Max results to return (default 10)",
				},
			},
		},
	},
	{
		name: "list_subtasks",
		description: "List all subtasks of a task.",
		inputSchema: {
			type: "object",
			required: ["taskId"],
			properties: {
				taskId: { type: "string", description: "Task UUID" },
			},
		},
	},
	{
		name: "create_subtask",
		description: "Add a subtask to a task.",
		inputSchema: {
			type: "object",
			required: ["taskId", "title"],
			properties: {
				taskId: { type: "string", description: "Task UUID" },
				title: { type: "string", description: "Subtask title" },
			},
		},
	},
	{
		name: "update_subtask",
		description: "Update a subtask (mark done=true/false or rename).",
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "Subtask UUID or sequential ID" },
				taskId: { type: "string", description: "Task UUID" },
				subtaskId: {
					type: "string",
					description: "Subtask ID (if taskId is also provided)",
				},
				done: { type: "boolean", description: "Completion status" },
				title: { type: "string", description: "New subtask title" },
			},
		},
	},
	{
		name: "delete_subtask",
		description: "Delete a subtask from a task.",
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "Subtask UUID" },
				taskId: { type: "string", description: "Task UUID" },
				subtaskId: { type: "string", description: "Subtask ID" },
			},
		},
	},
	{
		name: "list_labels",
		description: "List labels defined in the vault.",
		inputSchema: {
			type: "object",
			properties: {
				project: { type: "string", description: "Optional project filter" },
				boardId: { type: "string", description: "Alias for project" },
			},
		},
	},
	{
		name: "create_label",
		description: "Create or declare a label.",
		inputSchema: {
			type: "object",
			required: ["name"],
			properties: {
				project: { type: "string" },
				name: { type: "string" },
				color: { type: "string" },
			},
		},
	},
	{
		name: "set_task_labels",
		description: "Set the labels on a task.",
		inputSchema: {
			type: "object",
			required: ["taskId", "labels"],
			properties: {
				taskId: { type: "string" },
				labels: { type: "array", items: { type: "string" } },
			},
		},
	},
];

const server = new Server(
	{ name: "obsidian-todo-mcp", version: "1.0.0" },
	{ capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
	tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
	const { name, arguments: args = {} } = request.params;

	try {
		let result: unknown;

		switch (name) {
			case "list_projects":
			case "list_boards":
				result = await vault.listProjects();
				break;

			case "create_project":
				result = await vault.createProject(
					String(args.name),
					args.color ? String(args.color) : undefined,
				);
				break;

			case "list_columns": {
				const projectKey = (args.project || args.boardId || args.projectSlug) as
					| string
					| undefined;
				result = await vault.listColumns(projectKey);
				break;
			}

			case "create_column": {
				const projectKey = String(args.project || args.boardId || "");
				result = await vault.createColumn(projectKey, String(args.name));
				break;
			}

			case "list_tasks": {
				const projectKey = (args.project || args.boardId || args.projectSlug) as
					| string
					| undefined;
				const columnKey = (args.column ||
					args.columnId ||
					args.columnName ||
					args.status) as string | undefined;
				result = await vault.listTasks(projectKey, columnKey);
				break;
			}

			case "create_task": {
				const projectKey =
					args.project || args.boardId
						? String(args.project || args.boardId)
						: undefined;
				const columnKey = (args.column || args.columnId || args.status) as
					| string
					| undefined;
				const cwd = args.cwd ? String(args.cwd) : process.cwd();
				result = await vault.createTask({
					project: projectKey,
					cwd,
					column: columnKey,
					title: String(args.title),
					description: args.description ? String(args.description) : undefined,
					priority: args.priority as any,
					labels: Array.isArray(args.labels)
						? args.labels.map(String)
						: undefined,
					due_date: args.due_date ? String(args.due_date) : undefined,
					force: Boolean(args.force),
				});
				break;
			}

			case "update_task": {
				const taskId = String(args.id);
				const updates: Record<string, unknown> = {};
				if (args.column !== undefined) updates.column = args.column;
				if (args.columnId !== undefined) updates.columnId = args.columnId;
				if (args.status !== undefined) updates.status = args.status;
				if (args.title !== undefined) updates.title = args.title;
				if (args.description !== undefined)
					updates.description = args.description;
				if (args.priority !== undefined) updates.priority = args.priority;
				if (args.labels !== undefined) updates.labels = args.labels;
				if (args.completed_at !== undefined)
					updates.completed_at = args.completed_at;
				if (args.completedAt !== undefined)
					updates.completedAt = args.completedAt;
				if (args.due_date !== undefined) updates.due_date = args.due_date;
				if (args.tokens_in !== undefined)
					updates.tokens_in = Number(args.tokens_in);
				if (args.tokens_out !== undefined)
					updates.tokens_out = Number(args.tokens_out);
				if (args.cost_est !== undefined)
					updates.cost_est = Number(args.cost_est);
				if (args.duration_sec !== undefined)
					updates.duration_sec = Number(args.duration_sec);
				if (args.force !== undefined) updates.force = Boolean(args.force);
				result = await vault.updateTask(taskId, updates as any);
				break;
			}

			case "delete_task":
				await vault.deleteTask(String(args.id));
				result = { success: true, deleted: args.id };
				break;

			case "finalize_task": {
				const taskId = String(args.id);
				const summary = args.summary ? String(args.summary) : undefined;
				const cwd = args.cwd ? String(args.cwd) : process.cwd();
				const telemetry = {
					tokens_in:
						args.tokens_in !== undefined ? Number(args.tokens_in) : undefined,
					tokens_out:
						args.tokens_out !== undefined ? Number(args.tokens_out) : undefined,
					cost_est:
						args.cost_est !== undefined ? Number(args.cost_est) : undefined,
					duration_sec:
						args.duration_sec !== undefined
							? Number(args.duration_sec)
							: undefined,
				};
				const force = Boolean(args.force);
				result = await vault.finalizeTask(
					taskId,
					summary,
					cwd,
					telemetry,
					force,
				);
				break;
			}

			case "sync_dashboard":
				result = { success: true, path: await vault.syncDashboard() };
				break;

			case "sync_changelog":
				result = await vault.syncChangelog(
					args.aegisRoot ? String(args.aegisRoot) : undefined,
				);
				break;

			case "audit_tasks": {
				const projectKey = (args.project || args.boardId) as string | undefined;
				result = await vault.auditTasks(projectKey);
				break;
			}

			case "get_project_overview": {
				const projectKey = String(args.project || args.boardId || "");
				if (!projectKey) throw new Error("Missing required argument: project");
				const limitDone = args.limit_done ? Number(args.limit_done) : 5;
				result = await vault.getProjectOverview(projectKey, limitDone);
				break;
			}

			case "search_tasks": {
				const query = String(args.query || "");
				if (!query) throw new Error("Missing required argument: query");
				const projectKey = (args.project || args.boardId) as string | undefined;
				const limit = args.limit ? Number(args.limit) : 10;
				result = await vault.searchTasks(query, projectKey, limit);
				break;
			}

			case "list_subtasks":
				result = await vault.listSubtasks(String(args.taskId));
				break;

			case "create_subtask":
				result = await vault.createSubtask(
					String(args.taskId),
					String(args.title),
				);
				break;

			case "update_subtask": {
				// Scoped form has priority: taskId + (subtaskId | id). The legacy
				// global search fires only without taskId, because checklist-derived
				// subtask ids ("1", "2", ...) collide across tasks.
				const scopedUpdateId =
					args.subtaskId !== undefined
						? args.subtaskId
						: args.taskId && args.id !== undefined
							? args.id
							: undefined;
				if (args.taskId && scopedUpdateId !== undefined) {
					result = await vault.updateSubtask(
						String(args.taskId),
						scopedUpdateId as string | number,
						Boolean(args.done),
						args.title ? String(args.title) : undefined,
					);
				} else if (args.id !== undefined) {
					result = await vault.updateSubtask(
						String(args.id),
						Boolean(args.done) as any,
						args.title as any,
					);
				} else {
					throw new Error("Missing required arguments for update_subtask");
				}
				break;
			}

			case "delete_subtask": {
				// Same scoping contract as update_subtask: taskId + id targets
				// the subtask inside that task only.
				const scopedDeleteId =
					args.subtaskId !== undefined
						? args.subtaskId
						: args.taskId && args.id !== undefined
							? args.id
							: undefined;
				if (args.taskId && scopedDeleteId !== undefined) {
					await vault.deleteSubtask(
						String(args.taskId),
						scopedDeleteId as string | number,
					);
				} else if (args.id !== undefined) {
					await vault.deleteSubtask(String(args.id));
				} else {
					throw new Error("Missing required arguments for delete_subtask");
				}
				result = { success: true };
				break;
			}

			case "list_labels": {
				const projectKey = (args.project || args.boardId) as string | undefined;
				result = await vault.listLabels(projectKey);
				break;
			}

			case "create_label":
				result = await vault.createLabel(
					String(args.project || ""),
					String(args.name),
					args.color ? String(args.color) : undefined,
				);
				break;

			case "set_task_labels":
				result = await vault.setTaskLabels(
					String(args.taskId),
					Array.isArray(args.labels) ? args.labels.map(String) : [],
				);
				break;

			default:
				throw new Error(`Unknown tool: ${name}`);
		}

		return {
			content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			content: [{ type: "text", text: `Error: ${message}` }],
			isError: true,
		};
	}
});

async function main() {
	const transport = new StdioServerTransport();
	await server.connect(transport);
	process.stderr.write(
		`[obsidian-todo-mcp] Connected via stdio. Vault Projects: ${VAULT_PATH}\\Projects\n`,
	);
}

main().catch((err) => {
	process.stderr.write(`[obsidian-todo-mcp] Fatal: ${err}\n`);
	process.exit(1);
});
