/**
 * VaultFS Adapter — filesystem adapter for Obsidian vault Projects hierarchy.
 *
 * Directory structure:
 * ```
 * <vaultPath>/
 *   Projects/
 *     _index.md
 *     <ProjectName>/
 *       _project.md
 *       To Do/
 *         Task1.md
 *       In Progress/
 *         Task2.md
 *       Done/
 *         Task3.md
 * ```
 */

import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import {
	formatTaskTitle,
	resolveProject,
	type SubmoduleMapping,
} from "../core/project-resolver.js";
import {
	calculateSimilarity,
	parseMarkdownCheckboxes,
	removeCheckboxLine,
	syncMarkdownCheckboxes,
} from "../core/text-utils.js";
import type {
	Column,
	Priority,
	Project,
	Subtask,
	Task,
} from "../core/types.js";
import {
	generateId,
	sanitizeFilename,
	sanitizeFolderName,
} from "../core/types.js";
import { type ChangelogSyncResult, syncAllChangelogs } from "./changelog.js";
import { syncDashboard } from "./dashboard.js";
import { getGitMetadata } from "./git-cli.js";

export class VaultFS {
	private readonly projectsDir: string;
	private configCache: { data: any; loadedAt: number } | null = null;

	constructor(vaultPath: string) {
		const folderName = process.env.PROJECTS_DIR_NAME || "Projects";
		if (path.basename(vaultPath).toLowerCase() === folderName.toLowerCase()) {
			this.projectsDir = vaultPath;
		} else {
			this.projectsDir = path.join(vaultPath, folderName);
		}
	}

	async loadConfig(): Promise<{
		aliases?: Record<string, SubmoduleMapping>;
		deduplication?: { enabled?: boolean; similarityThreshold?: number };
		gitTraceability?: { enabled?: boolean };
	}> {
		const now = Date.now();
		if (this.configCache && now - this.configCache.loadedAt < 5000) {
			return this.configCache.data;
		}

		const cfgPath = path.join(this.projectsDir, "_config.json");
		try {
			const raw = await fs.readFile(cfgPath, "utf-8");
			const parsed = JSON.parse(raw);
			this.configCache = { data: parsed, loadedAt: now };
			return parsed;
		} catch {
			return {};
		}
	}

	// ─── Projects ──────────────────────────────────────────────────────────────

	async listProjects(): Promise<Project[]> {
		await fs.mkdir(this.projectsDir, { recursive: true });
		const entries = await fs.readdir(this.projectsDir, { withFileTypes: true });
		const projects: Project[] = [];

		for (const entry of entries) {
			if (
				!entry.isDirectory() ||
				entry.name.startsWith(".") ||
				entry.name.startsWith("_") ||
				entry.name.toUpperCase().includes("ARCHIVE")
			) {
				continue;
			}
			const project = await this.readProjectMeta(entry.name);
			if (project) {
				projects.push(project);
			}
		}

		return projects.sort(
			(a, b) => a.position - b.position || a.name.localeCompare(b.name),
		);
	}

	async findProject(query?: string, cwd?: string): Promise<Project | null> {
		const res = await this.resolveProjectWithPrefix(query, cwd);
		return res ? res.project : null;
	}

	async resolveProjectWithPrefix(
		query?: string,
		cwd?: string,
	): Promise<{ project: Project; autoPrefix?: string } | null> {
		const projects = await this.listProjects();
		const folders = projects.map((p) => p.folder);

		// 1. Resolve via domain resolver (submodules, aliases, CWD, custom config)
		const config = await this.loadConfig();
		const resolved = resolveProject(query, cwd, folders, config.aliases);
		if (resolved) {
			const project = projects.find(
				(p) => p.folder.toLowerCase() === resolved.projectFolder.toLowerCase(),
			);
			if (project) {
				return { project, autoPrefix: resolved.prefix };
			}
		}

		if (!query || !query.trim()) return null;
		const cleanQuery = query.trim().toLowerCase();

		// 2. Match by exact ID, name, or folder
		const exact = projects.find(
			(p) =>
				p.id === query ||
				p.name.toLowerCase() === cleanQuery ||
				p.folder.toLowerCase() === cleanQuery,
		);
		if (exact) return { project: exact };

		// 3. Fuzzy partial match
		const fuzzy = projects.find(
			(p) =>
				p.name.toLowerCase().includes(cleanQuery) ||
				p.folder.toLowerCase().includes(cleanQuery),
		);
		return fuzzy ? { project: fuzzy } : null;
	}

	async createProject(name: string, color = "#4f46e5"): Promise<Project> {
		const folder = sanitizeFolderName(name);
		const projectDir = path.join(this.projectsDir, folder);
		const defaultCols: Column[] = [
			{ id: generateId(), name: "To Do", position: 0 },
			{ id: generateId(), name: "In Progress", position: 1 },
			{ id: generateId(), name: "Done", position: 2 },
		];

		await fs.mkdir(projectDir, { recursive: true });
		for (const col of defaultCols) {
			await fs.mkdir(path.join(projectDir, sanitizeFolderName(col.name)), {
				recursive: true,
			});
		}

		const project: Project = {
			id: generateId(),
			name,
			folder,
			color,
			columns: defaultCols,
			created_at: new Date().toISOString(),
			position: (await this.listProjects()).length,
		};

		await this.writeProjectMeta(folder, project);
		return project;
	}

	// ─── Columns ───────────────────────────────────────────────────────────────

	async listColumns(projectQuery?: string): Promise<Column[]> {
		if (projectQuery) {
			const project = await this.findProject(projectQuery);
			return project ? project.columns : [];
		}

		const projects = await this.listProjects();
		const allCols: Column[] = [];
		for (const p of projects) {
			for (const c of p.columns) {
				allCols.push({ ...c, board_id: p.id });
			}
		}
		return allCols;
	}

	async createColumn(projectQuery: string, name: string): Promise<Column> {
		const project = await this.findProject(projectQuery);
		if (!project) throw new Error(`Project not found: ${projectQuery}`);

		const colFolder = sanitizeFolderName(name);
		await fs.mkdir(path.join(this.projectsDir, project.folder, colFolder), {
			recursive: true,
		});

		const maxPos = Math.max(-1, ...project.columns.map((c) => c.position));
		const newCol: Column = {
			id: generateId(),
			board_id: project.id,
			name,
			position: maxPos + 1,
		};

		project.columns.push(newCol);
		await this.writeProjectMeta(project.folder, project);
		return newCol;
	}

	// ─── Tasks ─────────────────────────────────────────────────────────────────

	async listTasks(
		projectQuery?: string,
		columnQuery?: string,
	): Promise<Task[]> {
		const projects = projectQuery
			? ([await this.findProject(projectQuery)].filter(Boolean) as Project[])
			: await this.listProjects();

		const tasks: Task[] = [];

		for (const project of projects) {
			const projectDir = path.join(this.projectsDir, project.folder);
			const subdirs = await fs
				.readdir(projectDir, { withFileTypes: true })
				.catch(() => []);

			for (const dirent of subdirs) {
				if (
					!dirent.isDirectory() ||
					dirent.name.startsWith("_") ||
					dirent.name.startsWith(".")
				) {
					continue;
				}

				const colName = dirent.name;

				// Column filtering
				if (columnQuery) {
					const colLower = columnQuery.toLowerCase();
					const colMatch = project.columns.find((c) => c.id === columnQuery);
					const expectedName = colMatch
						? colMatch.name.toLowerCase()
						: colLower;
					if (colName.toLowerCase() !== expectedName) {
						continue;
					}
				}

				const colDir = path.join(projectDir, colName);
				const files = await fs.readdir(colDir).catch(() => []);

				for (const file of files) {
					if (!file.endsWith(".md") || file.startsWith("_")) continue;
					const filePath = path.join(colDir, file);
					const task = await this.readTaskFile(filePath, project.name, colName);
					if (task) tasks.push(task);
				}
			}
		}

		return tasks.sort((a, b) => a.position - b.position);
	}

	async findTaskById(id: string): Promise<Task | null> {
		const projects = await this.listProjects();

		for (const project of projects) {
			const projectDir = path.join(this.projectsDir, project.folder);
			const subdirs = await fs
				.readdir(projectDir, { withFileTypes: true })
				.catch(() => []);

			for (const dirent of subdirs) {
				if (
					!dirent.isDirectory() ||
					dirent.name.startsWith("_") ||
					dirent.name.startsWith(".")
				) {
					continue;
				}

				const colDir = path.join(projectDir, dirent.name);
				const files = await fs.readdir(colDir).catch(() => []);

				for (const file of files) {
					if (!file.endsWith(".md") || file.startsWith("_")) continue;
					const filePath = path.join(colDir, file);
					const task = await this.readTaskFile(
						filePath,
						project.name,
						dirent.name,
					);
					if (task && task.id === id) {
						return task;
					}
				}
			}
		}

		return null;
	}

	async createTask(params: {
		project?: string;
		cwd?: string;
		column?: string;
		status?: string;
		title: string;
		description?: string;
		priority?: Priority;
		labels?: string[];
		due_date?: string | null;
		force?: boolean;
	}): Promise<Task> {
		const resolved = await this.resolveProjectWithPrefix(
			params.project,
			params.cwd,
		);
		if (!resolved) {
			const projects = await this.listProjects();
			const available = projects.map((p) => p.name).join(", ");
			throw new Error(
				`Проект '${params.project || params.cwd || "undefined"}' не найден в Obsidian Vault! Доступные проекты: ${available}. Укажите имя проекта (напр. 'argus-bot', 'athena-brain', 'ops-meta') или известный сабмодуль ('hermes', 'android-farm', 'surface-recon').`,
			);
		}

		const { project, autoPrefix } = resolved;
		const cleanTitle = formatTaskTitle(params.title, autoPrefix);

		// Проверка Инварианта неделимости задачи (Anti-Splitting Invariant)
		if (!params.force) {
			const phasePattern =
				/^(\[.*?\]\s*)?(фаза\s*\d+|phase\s*\d+|шаг\s*\d+|step\s*\d+)/i;
			if (phasePattern.test(params.title) || phasePattern.test(cleanTitle)) {
				throw new Error(
					`🛑 ОШИБКА ИНВАРИАНТА НЕДЕЛИМОСТИ ЗАДАЧИ (_RULES.md):\n` +
						`Запрещено создавать отдельный task-файл под фазу или шаг плана ('${params.title}')!\n` +
						`1 фича / эпик = СТРОГО 1 карточка в Obsidian Vault.\n` +
						`Все фазы и этапы оформляются заголовками H3 ('### Фаза X: ...') внутри секции '## Чеклист реализации' единой карточки,\n` +
						`а подзадачи регистрируются через create_subtask(taskId, title) с отметкой через update_subtask.\n` +
						`Если создание задачи с таким названием действительно необходимо, передайте force: true.`,
				);
			}
		}

		// Check deduplication against active tasks
		const config = await this.loadConfig();
		if (!params.force && config.deduplication?.enabled !== false) {
			const threshold = config.deduplication?.similarityThreshold ?? 0.75;
			const existingTasks = await this.listTasks(project.name);
			for (const t of existingTasks) {
				const colLower = t.column.toLowerCase();
				if (colLower === "in progress" || colLower === "to do") {
					const sim = calculateSimilarity(cleanTitle, t.title);
					if (sim >= threshold) {
						return {
							...t,
							existing: true,
							similarity: Math.round(sim * 100) / 100,
							message: `[Deduplication] Найдена похожая открытая задача [${t.id}] '${t.title}' (${Math.round(sim * 100)}% совпадение). Работа продолжена в ней. Укажите force: true для создания дубликата.`,
						} as any;
					}
				}
			}
		}

		const colInput = params.column || params.status || "To Do";
		const matchedCol =
			project.columns.find(
				(c) =>
					c.id === colInput || c.name.toLowerCase() === colInput.toLowerCase(),
			) || project.columns[0];

		const colName = matchedCol ? matchedCol.name : colInput;
		const colFolder = sanitizeFolderName(colName);
		const targetDir = path.join(this.projectsDir, project.folder, colFolder);
		await fs.mkdir(targetDir, { recursive: true });

		const id = generateId();
		const baseFname = sanitizeFilename(cleanTitle) || "task";
		let fname = `${baseFname}.md`;
		let filePath = path.join(targetDir, fname);

		// Disambiguate if file exists
		try {
			await fs.access(filePath);
			fname = `${baseFname} (${id.slice(0, 6)}).md`;
			filePath = path.join(targetDir, fname);
		} catch {
			// file does not exist, good
		}

		const submoduleTag = autoPrefix?.replace(/[[\]]/g, "") || undefined;

		const task: Task = {
			id,
			project: project.name,
			column: colName,
			status: colName,
			title: cleanTitle,
			description: params.description || "",
			priority: params.priority || "medium",
			labels: params.labels || [],
			subtasks: [],
			created_at: new Date().toISOString(),
			completed_at:
				colName.toLowerCase() === "done" ? new Date().toISOString() : null,
			due_date: params.due_date || null,
			submodule: submoduleTag,
			position: (await fs.readdir(targetDir).catch(() => [])).length,
			filePath,
		};

		await this.writeTaskFile(task);
		return task;
	}

	async updateTask(
		id: string,
		updates: Partial<Omit<Task, "id">> & {
			columnId?: string;
			completedAt?: string;
			force?: boolean;
		},
	): Promise<Task> {
		const task = await this.findTaskById(id);
		if (!task) throw new Error(`Task not found: ${id}`);

		const project = await this.findProject(task.project);
		if (!project) throw new Error(`Project not found: ${task.project}`);

		const oldFilePath = task.filePath!;
		const oldCol = task.column;
		const oldTitle = task.title;

		// Resolve new column/status
		let newCol = task.column;
		const rawCol = updates.column || updates.status || updates.columnId;
		if (rawCol) {
			const match = project.columns.find(
				(c) => c.id === rawCol || c.name.toLowerCase() === rawCol.toLowerCase(),
			);
			newCol = match ? match.name : rawCol;
		}

		const newTitle = updates.title ? updates.title.trim() : oldTitle;
		const newPriority = updates.priority || task.priority;
		const newLabels =
			updates.labels !== undefined ? updates.labels : task.labels;
		const newDescription =
			updates.description !== undefined
				? updates.description
				: task.description;

		let newCompletedAt = task.completed_at;
		if (updates.completed_at !== undefined) {
			newCompletedAt = updates.completed_at;
		} else if (updates.completedAt !== undefined) {
			newCompletedAt = updates.completedAt;
		} else if (
			newCol.toLowerCase() === "done" &&
			oldCol.toLowerCase() !== "done"
		) {
			const incomplete = task.subtasks.filter((s) => !s.done);
			if (incomplete.length > 0 && !updates.force) {
				const preview = incomplete
					.slice(0, 5)
					.map((s) => `  - [ ] ${s.title}`)
					.join("\n");
				const extra =
					incomplete.length > 5
						? `\n  ... и ещё ${incomplete.length - 5} подзадач`
						: "";
				throw new Error(
					`[IncompleteSubtasksError] 🛑 ЗАПРЕЩЕНО перемещать незавершённую задачу в Done! В задаче "${task.title}" (ID: ${id}) обнаружено ${incomplete.length} из ${task.subtasks.length} незавершённых подзадач:\n${preview}${extra}\n\nСначала завершите подзадачи (update_subtask) или передайте force: true при осознанном принудительном закрытии.`,
				);
			}
			newCompletedAt = new Date().toISOString();
		} else if (
			newCol.toLowerCase() !== "done" &&
			oldCol.toLowerCase() === "done"
		) {
			newCompletedAt = null;
		}

		const newDueDate =
			updates.due_date !== undefined ? updates.due_date : task.due_date;

		const colFolder = sanitizeFolderName(newCol);
		const targetDir = path.join(this.projectsDir, project.folder, colFolder);
		await fs.mkdir(targetDir, { recursive: true });

		let targetFilePath = oldFilePath;
		const needsMove = newCol !== oldCol;
		const needsRename = newTitle !== oldTitle;

		if (needsMove || needsRename) {
			const baseFname = sanitizeFilename(newTitle) || "task";
			let fname = `${baseFname}.md`;
			targetFilePath = path.join(targetDir, fname);

			if (targetFilePath !== oldFilePath) {
				try {
					await fs.access(targetFilePath);
					fname = `${baseFname} (${id.slice(0, 6)}).md`;
					targetFilePath = path.join(targetDir, fname);
				} catch {
					// free
				}
				await fs.unlink(oldFilePath).catch(() => {});
			}
		}

		const updatedTask: Task = {
			...task,
			title: newTitle,
			column: newCol,
			status: newCol,
			priority: newPriority,
			labels: newLabels,
			description: newDescription,
			completed_at: newCompletedAt,
			due_date: newDueDate,
			filePath: targetFilePath,
			tokens_in:
				updates.tokens_in !== undefined ? updates.tokens_in : task.tokens_in,
			tokens_out:
				updates.tokens_out !== undefined ? updates.tokens_out : task.tokens_out,
			cost_est:
				updates.cost_est !== undefined ? updates.cost_est : task.cost_est,
			duration_sec:
				updates.duration_sec !== undefined
					? updates.duration_sec
					: task.duration_sec,
		};

		await this.writeTaskFile(updatedTask);

		if (newCol.toLowerCase() === "done" && oldCol.toLowerCase() !== "done") {
			this.syncDashboard().catch(() => {});
			this.syncChangelog().catch(() => {});
		}

		return updatedTask;
	}

	async deleteTask(id: string): Promise<void> {
		const task = await this.findTaskById(id);
		if (!task || !task.filePath) throw new Error(`Task not found: ${id}`);
		await fs.unlink(task.filePath).catch(() => {});
	}

	async finalizeTask(
		id: string,
		summary?: string,
		cwdOrTelemetry?:
			| string
			| {
					tokens_in?: number;
					tokens_out?: number;
					cost_est?: number;
					duration_sec?: number;
			  },
		explicitTelemetry?: {
			tokens_in?: number;
			tokens_out?: number;
			cost_est?: number;
			duration_sec?: number;
		},
		force?: boolean,
	): Promise<Task> {
		let cwd: string | undefined;
		let telemetry:
			| {
					tokens_in?: number;
					tokens_out?: number;
					cost_est?: number;
					duration_sec?: number;
			  }
			| undefined;

		if (typeof cwdOrTelemetry === "string") {
			cwd = cwdOrTelemetry;
			telemetry = explicitTelemetry;
		} else if (cwdOrTelemetry && typeof cwdOrTelemetry === "object") {
			telemetry = cwdOrTelemetry;
			cwd = undefined;
		} else {
			telemetry = explicitTelemetry;
		}

		const task = await this.findTaskById(id);
		if (!task) throw new Error(`Task not found: ${id}`);

		const incomplete = task.subtasks.filter((s) => !s.done);
		if (incomplete.length > 0 && !force) {
			const preview = incomplete
				.slice(0, 5)
				.map((s) => `  - [ ] ${s.title}`)
				.join("\n");
			const extra =
				incomplete.length > 5
					? `\n  ... и ещё ${incomplete.length - 5} подзадач`
					: "";
			throw new Error(
				`[IncompleteSubtasksError] 🛑 ЗАПРЕЩЕНО закрывать незавершённую задачу! Задача "${task.title}" (ID: ${id}) содержит ${incomplete.length} незавершённых подзадач:\n${preview}${extra}\n\nСначала выполните подзадачи через update_subtask(id, done=true). Если задача многофазная и работа продолжается — держите её в 'In Progress'! Для осознанного досрочного закрытия передайте force: true.`,
			);
		}

		const uncheckedMatches = task.description.match(/^[ \t]*- \[ \]/gm);
		const uncheckedCount = uncheckedMatches ? uncheckedMatches.length : 0;
		if (uncheckedCount > 0 && !force) {
			throw new Error(
				`[IncompleteChecklistError] 🛑 ЗАПРЕЩЕНО закрывать задачу с невыполненным чеклистом! В описании задачи "${task.title}" (ID: ${id}) обнаружено ${uncheckedCount} невыполненных чекбоксов (- [ ]).\n` +
					`Отметьте выполненные пункты чеклиста или передайте force: true при осознанном принудительном закрытии.`,
			);
		}

		// Mark all subtasks as done
		const completedSubtasks = task.subtasks.map((s) => ({ ...s, done: true }));

		// Fetch Git metadata if enabled
		const config = await this.loadConfig();
		let gitSection = "";
		if (config.gitTraceability?.enabled !== false) {
			const git = await getGitMetadata(cwd);
			if (git && (git.commit || git.branch)) {
				const parts: string[] = [];
				if (git.commit) parts.push(`- **Коммит:** \`${git.commit}\``);
				if (git.branch)
					parts.push(
						`- **Ветка:** \`${git.branch}\`${git.dirty ? " *(есть незакоммиченные изменения)*" : ""}`,
					);
				parts.push(`- **Дата:** \`${new Date().toISOString()}\``);
				gitSection = `\n\n## Метаданные завершения (Git)\n${parts.join("\n")}`;
			}
		}

		// Calculate cost_est and format telemetry section
		let telemetrySection = "";
		const tokensIn = telemetry?.tokens_in;
		const tokensOut = telemetry?.tokens_out;
		let costEst = telemetry?.cost_est;
		const durationSec = telemetry?.duration_sec;

		if (
			tokensIn !== undefined ||
			tokensOut !== undefined ||
			costEst !== undefined ||
			durationSec !== undefined
		) {
			if (
				costEst === undefined &&
				(tokensIn !== undefined || tokensOut !== undefined)
			) {
				// Default blended tariff: $3.00/1M prompt, $15.00/1M completion
				const inCost = ((tokensIn || 0) * 3.0) / 1_000_000;
				const outCost = ((tokensOut || 0) * 15.0) / 1_000_000;
				costEst = Math.round((inCost + outCost) * 10000) / 10000;
			}
			const tParts: string[] = [];
			if (tokensIn !== undefined) {
				tParts.push(`- **Tokens In:** ${tokensIn.toLocaleString("en-US")}`);
			}
			if (tokensOut !== undefined) {
				tParts.push(`- **Tokens Out:** ${tokensOut.toLocaleString("en-US")}`);
			}
			if (costEst !== undefined) {
				tParts.push(`- **Cost Est:** $${costEst.toFixed(4)}`);
			}
			if (durationSec !== undefined) {
				tParts.push(`- **Duration:** ${durationSec}s`);
			}
			if (tParts.length > 0) {
				telemetrySection = `\n\n## Метаданные завершения (Телеметрия)\n${tParts.join("\n")}`;
			}
		}

		// Append summary, git metadata and telemetry to description
		let newDescription = task.description;
		if (summary && summary.trim()) {
			newDescription = newDescription.trim()
				? `${newDescription.trim()}\n\n## Результаты реализации\n\n${summary.trim()}`
				: `## Результаты реализации\n\n${summary.trim()}`;
		}
		if (gitSection) {
			newDescription = `${newDescription.trim()}${gitSection}`;
		}
		if (telemetrySection) {
			newDescription = `${newDescription.trim()}${telemetrySection}`;
		}

		if (incomplete.length > 0 && force) {
			newDescription = `${newDescription.trim()}\n\n> ⚠️ **Внимание:** Задача закрыта принудительно (force: true) с ${incomplete.length} незавершёнными подзадачами.`;
		}

		const completedAt = new Date().toISOString();

		const updatedTask = await this.updateTask(id, {
			column: "Done",
			status: "Done",
			completed_at: completedAt,
			description: newDescription,
			tokens_in: tokensIn,
			tokens_out: tokensOut,
			cost_est: costEst,
			duration_sec: durationSec,
			force: true,
		});

		updatedTask.subtasks = completedSubtasks;
		await this.writeTaskFile(updatedTask);

		await this.syncProjectKanban(updatedTask.project).catch(() => {});
		await this.syncDashboard().catch(() => {});
		await this.syncChangelog().catch(() => {});

		return updatedTask;
	}

	async syncDashboard(): Promise<string> {
		return syncDashboard(this.projectsDir);
	}

	async syncChangelog(customAegisRoot?: string): Promise<ChangelogSyncResult> {
		const aegisRoot =
			customAegisRoot ||
			process.env.AEGIS_ROOT ||
			(process.cwd().toLowerCase().includes("aegis-platform")
				? process
						.cwd()
						.slice(
							0,
							process.cwd().toLowerCase().indexOf("aegis-platform") +
								"aegis-platform".length,
						)
				: "D:\\git\\aegis-platform");

		const allTasks = await this.listTasks();
		return syncAllChangelogs(this.projectsDir, aegisRoot, allTasks);
	}

	async auditTasks(projectQuery?: string): Promise<{
		inProgress: Task[];
		count: number;
		staleCount: number;
		message: string;
	}> {
		const tasks = await this.listTasks(projectQuery, "In Progress");
		const now = Date.now();
		const stale = tasks.filter((t) => {
			if (!t.created_at) return false;
			const created = new Date(t.created_at).getTime();
			return now - created > 24 * 3600 * 1000;
		});

		return {
			inProgress: tasks,
			count: tasks.length,
			staleCount: stale.length,
			message:
				tasks.length === 0
					? "Отлично: нет незавершённых задач в 'In Progress'."
					: `Внимание: обнаружено ${tasks.length} задач в 'In Progress' (из них ${stale.length} старше 24ч). Завершите их через finalize_task.`,
		};
	}

	async getProjectOverview(
		projectQuery: string,
		limitDone: number = 5,
	): Promise<{
		project: string;
		totalTasks: number;
		counts: Record<string, number>;
		inProgress: Array<{
			id: string;
			title: string;
			priority: Priority;
			submodule?: string;
			subtasksProgress: string;
			created_at: string;
		}>;
		urgentToDo: Array<{
			id: string;
			title: string;
			priority: Priority;
			submodule?: string;
		}>;
		recentDone: Array<{
			id: string;
			title: string;
			completed_at: string | null;
			submodule?: string;
			summary?: string;
		}>;
	}> {
		const project = await this.findProject(projectQuery);
		if (!project) throw new Error(`Project not found: ${projectQuery}`);

		const allTasks = await this.listTasks(project.name);

		const counts: Record<string, number> = {};
		for (const c of project.columns) {
			counts[c.name] = 0;
		}

		const inProgList: Task[] = [];
		const todoList: Task[] = [];
		const doneList: Task[] = [];

		for (const t of allTasks) {
			const col = t.column || t.status || "To Do";
			counts[col] = (counts[col] || 0) + 1;

			const colLower = col.toLowerCase();
			if (colLower === "in progress") {
				inProgList.push(t);
			} else if (colLower === "to do") {
				todoList.push(t);
			} else if (colLower === "done") {
				doneList.push(t);
			}
		}

		const prioWeight: Record<Priority, number> = {
			critical: 4,
			high: 3,
			medium: 2,
			low: 1,
		};
		inProgList.sort(
			(a, b) => (prioWeight[b.priority] || 0) - (prioWeight[a.priority] || 0),
		);

		todoList.sort(
			(a, b) => (prioWeight[b.priority] || 0) - (prioWeight[a.priority] || 0),
		);
		const urgentToDo = todoList.slice(0, 5).map((t) => ({
			id: t.id,
			title: t.title,
			priority: t.priority,
			submodule: t.submodule,
		}));

		doneList.sort((a, b) => {
			const timeA = a.completed_at ? new Date(a.completed_at).getTime() : 0;
			const timeB = b.completed_at ? new Date(b.completed_at).getTime() : 0;
			return timeB - timeA;
		});

		const recentDone = doneList.slice(0, limitDone).map((t) => {
			let summarySnippet: string | undefined;
			const resMatch = t.description?.match(
				/## Результаты реализации\s*([\s\S]+?)(?=\n##|$)/,
			);
			if (resMatch) {
				summarySnippet = resMatch[1].trim().slice(0, 300);
			} else if (t.description) {
				summarySnippet = t.description.trim().slice(0, 200);
			}
			return {
				id: t.id,
				title: t.title,
				completed_at: t.completed_at,
				submodule: t.submodule,
				summary: summarySnippet,
			};
		});

		return {
			project: project.name,
			totalTasks: allTasks.length,
			counts,
			inProgress: inProgList.map((t) => {
				const doneSubs = t.subtasks.filter((s) => s.done).length;
				return {
					id: t.id,
					title: t.title,
					priority: t.priority,
					submodule: t.submodule,
					subtasksProgress:
						t.subtasks.length > 0 ? `${doneSubs}/${t.subtasks.length}` : "none",
					created_at: t.created_at,
				};
			}),
			urgentToDo,
			recentDone,
		};
	}

	async searchTasks(
		query: string,
		projectQuery?: string,
		limit: number = 10,
	): Promise<
		Array<{
			id: string;
			title: string;
			project: string;
			column: string;
			priority: Priority;
			submodule?: string;
			completed_at?: string | null;
			snippet: string;
		}>
	> {
		const qLower = query.toLowerCase().trim();
		const tasks = await this.listTasks(projectQuery);

		const matches: Array<{
			id: string;
			title: string;
			project: string;
			column: string;
			priority: Priority;
			submodule?: string;
			completed_at?: string | null;
			snippet: string;
			score: number;
		}> = [];

		for (const t of tasks) {
			const titleLower = t.title.toLowerCase();
			const descLower = (t.description || "").toLowerCase();
			const labelsLower = t.labels.map((l) => l.toLowerCase()).join(" ");

			let score = 0;
			if (titleLower.includes(qLower)) score += 10;
			if (labelsLower.includes(qLower)) score += 5;
			if (descLower.includes(qLower)) score += 2;

			if (score > 0) {
				let snippet = "";
				const idx = descLower.indexOf(qLower);
				if (idx !== -1) {
					const start = Math.max(0, idx - 40);
					const end = Math.min(t.description.length, idx + qLower.length + 60);
					snippet =
						"..." +
						t.description.slice(start, end).replace(/\r?\n/g, " ") +
						"...";
				} else {
					snippet = t.description
						? t.description.slice(0, 100).replace(/\r?\n/g, " ")
						: "";
				}

				matches.push({
					id: t.id,
					title: t.title,
					project: t.project,
					column: t.column,
					priority: t.priority,
					submodule: t.submodule,
					completed_at: t.completed_at,
					snippet,
					score,
				});
			}
		}

		matches.sort((a, b) => b.score - a.score);
		return matches.slice(0, limit);
	}

	async syncProjectKanban(projectName: string): Promise<void> {
		const project = await this.findProject(projectName);
		if (!project) return;

		const projPath = path.join(this.projectsDir, project.folder);
		const todoDir = path.join(projPath, "To Do");
		const inprogDir = path.join(projPath, "In Progress");
		const doneDir = path.join(projPath, "Done");

		const getFiles = async (dir: string) => {
			try {
				const files = await fs.readdir(dir);
				return files
					.filter((f) => f.endsWith(".md") && !f.startsWith("_"))
					.sort();
			} catch {
				return [];
			}
		};

		const [todoFiles, inprogFiles, doneFiles] = await Promise.all([
			getFiles(todoDir),
			getFiles(inprogDir),
			getFiles(doneDir),
		]);

		const lines: string[] = [
			"---",
			"kanban-plugin: basic",
			"---",
			"",
			"## To Do",
			"",
			...todoFiles.map((f) => {
				const name = path.basename(f, ".md");
				return `- [ ] [[Projects/${project.folder}/To Do/${name}|${name}]]`;
			}),
			"",
			"## In Progress",
			"",
			...inprogFiles.map((f) => {
				const name = path.basename(f, ".md");
				return `- [ ] [[Projects/${project.folder}/In Progress/${name}|${name}]]`;
			}),
			"",
			"## Done",
			"",
			...doneFiles.map((f) => {
				const name = path.basename(f, ".md");
				return `- [x] [[Projects/${project.folder}/Done/${name}|${name}]]`;
			}),
			"",
			"%% kanban:settings",
			"```",
			'{"kanban-plugin":"basic"}',
			"```",
			"%%",
			"",
		];

		const kanbanPath = path.join(projPath, "_kanban.md");
		await fs.writeFile(kanbanPath, lines.join("\n"), "utf-8");
	}

	// ─── Subtasks ──────────────────────────────────────────────────────────────

	async listSubtasks(taskId: string): Promise<Subtask[]> {
		const task = await this.findTaskById(taskId);
		return task ? task.subtasks : [];
	}

	async createSubtask(taskId: string, title: string): Promise<Subtask> {
		const task = await this.findTaskById(taskId);
		if (!task) throw new Error(`Task not found: ${taskId}`);

		const subtask: Subtask = {
			id: generateId(),
			title: title.trim(),
			done: false,
			position: task.subtasks.length,
		};

		task.subtasks.push(subtask);
		await this.writeTaskFile(task);
		return subtask;
	}

	async updateSubtask(
		subtaskIdOrTaskId: string,
		subtaskIdParam?: string | number,
		doneParam?: boolean,
		titleParam?: string,
	): Promise<Subtask> {
		// Supports both (taskId, subtaskId, done, title) and (subtaskId, done, title)
		let targetTaskId: string | null = null;
		let targetSubId: string | number;
		let done = false;
		let title: string | undefined;

		if (
			typeof subtaskIdParam === "number" ||
			(typeof subtaskIdParam === "string" && doneParam !== undefined)
		) {
			targetTaskId = subtaskIdOrTaskId;
			targetSubId = subtaskIdParam;
			done = Boolean(doneParam);
			title = titleParam;
		} else {
			targetSubId = subtaskIdOrTaskId;
			done = Boolean(subtaskIdParam);
			title = doneParam as unknown as string;
		}

		let task: Task | null = null;
		if (targetTaskId) {
			task = await this.findTaskById(targetTaskId);
		} else {
			// Search all tasks for this subtaskId
			const allTasks = await this.listTasks();
			for (const t of allTasks) {
				if (t.subtasks.some((s) => String(s.id) === String(targetSubId))) {
					task = t;
					break;
				}
			}
		}

		if (!task) throw new Error(`Task for subtask ${targetSubId} not found`);

		const sub = task.subtasks.find((s) => String(s.id) === String(targetSubId));
		if (!sub)
			throw new Error(`Subtask not found in task ${task.id}: ${targetSubId}`);

		const previousTitle = sub.title;
		sub.done = done;
		if (title !== undefined) sub.title = title.trim();
		if (
			title !== undefined &&
			previousTitle.toLowerCase() !== sub.title.toLowerCase()
		) {
			// Переименование: прежний чекбокс в теле «воскресил» бы старое название
			// при следующем чтении (bidirectional sync) — вычищаем строку.
			task.description = removeCheckboxLine(task.description, previousTitle);
		}

		await this.writeTaskFile(task);
		return sub;
	}

	async deleteSubtask(
		subtaskIdOrTaskId: string,
		subtaskIdParam?: string | number,
	): Promise<void> {
		let targetTaskId: string | null = null;
		let targetSubId: string | number;

		if (subtaskIdParam !== undefined) {
			targetTaskId = subtaskIdOrTaskId;
			targetSubId = subtaskIdParam;
		} else {
			targetSubId = subtaskIdOrTaskId;
		}

		let task: Task | null = null;
		if (targetTaskId) {
			task = await this.findTaskById(targetTaskId);
		} else {
			const allTasks = await this.listTasks();
			for (const t of allTasks) {
				if (t.subtasks.some((s) => String(s.id) === String(targetSubId))) {
					task = t;
					break;
				}
			}
		}

		if (!task) throw new Error(`Task for subtask ${targetSubId} not found`);
		const removed = task.subtasks.find(
			(s) => String(s.id) === String(targetSubId),
		);
		task.subtasks = task.subtasks.filter(
			(s) => String(s.id) !== String(targetSubId),
		);
		if (removed) {
			// Удалённая подзадача: её чекбокс в теле «воскресил» бы её при
			// следующем чтении (bidirectional sync) — вычищаем строку.
			task.description = removeCheckboxLine(task.description, removed.title);
		}
		await this.writeTaskFile(task);
	}

	// ─── Labels ────────────────────────────────────────────────────────────────

	async listLabels(
		projectQuery?: string,
	): Promise<{ name: string; color?: string }[]> {
		const tasks = await this.listTasks(projectQuery);
		const labelSet = new Set<string>();
		for (const t of tasks) {
			for (const l of t.labels) {
				labelSet.add(l);
			}
		}
		return Array.from(labelSet).map((name) => ({ name }));
	}

	async createLabel(
		projectQuery: string,
		name: string,
		color?: string,
	): Promise<{ name: string; color?: string }> {
		return { name, color };
	}

	async setTaskLabels(taskId: string, labels: string[]): Promise<Task> {
		return this.updateTask(taskId, { labels });
	}

	// ─── Internal helpers ──────────────────────────────────────────────────────

	private async readProjectMeta(folderName: string): Promise<Project | null> {
		const metaPath = path.join(this.projectsDir, folderName, "_project.md");
		try {
			const raw = await fs.readFile(metaPath, "utf-8");
			const { data } = matter(raw);
			return {
				id: String(data.id || generateId()),
				name: String(data.name || folderName),
				folder: folderName,
				color: String(data.color || "#4f46e5"),
				position: Number(data.position || 0),
				created_at: String(data.created_at || ""),
				columns: Array.isArray(data.columns)
					? data.columns.map((c: any, idx: number) => ({
							id: String(c.id || generateId()),
							name: String(c.name || "Column"),
							position: Number(c.position ?? idx),
						}))
					: [
							{ id: generateId(), name: "To Do", position: 0 },
							{ id: generateId(), name: "In Progress", position: 1 },
							{ id: generateId(), name: "Done", position: 2 },
						],
			};
		} catch {
			// If no _project.md, infer from folder
			return {
				id: generateId(),
				name: folderName,
				folder: folderName,
				color: "#4f46e5",
				position: 0,
				created_at: new Date().toISOString(),
				columns: [
					{ id: generateId(), name: "To Do", position: 0 },
					{ id: generateId(), name: "In Progress", position: 1 },
					{ id: generateId(), name: "Done", position: 2 },
				],
			};
		}
	}

	private async writeProjectMeta(
		folderName: string,
		project: Project,
	): Promise<void> {
		const metaPath = path.join(this.projectsDir, folderName, "_project.md");
		const frontmatter = {
			id: project.id,
			name: project.name,
			color: project.color,
			position: project.position,
			created_at: project.created_at,
			columns: project.columns.map((c) => ({
				id: c.id,
				name: c.name,
				position: c.position,
			})),
		};

		const lines = [
			`# Project: ${project.name}`,
			"",
			`**ID:** \`${project.id}\`  `,
			`**Color:** \`${project.color}\`  `,
			`**Created:** ${project.created_at}  `,
			"",
			"## Columns",
			"",
			...project.columns.map((c) => `- **${c.name}** (pos: ${c.position})`),
			"",
		];

		const content = matter.stringify(lines.join("\n"), frontmatter);
		await fs.writeFile(metaPath, content, "utf-8");
	}

	private async readTaskFile(
		filePath: string,
		defaultProject: string,
		defaultColumn: string,
	): Promise<Task | null> {
		try {
			const raw = await fs.readFile(filePath, "utf-8");
			const { data, content } = matter(raw);

			// Clean up body: remove leading "# Title" if present, and remove "## Subtasks" if we reconstruct it
			let body = content.trim();
			const titleMatch = body.match(/^#\s+(.+)\r?\n/);
			let titleFromHeader = "";
			if (titleMatch) {
				titleFromHeader = titleMatch[1].trim();
				body = body.slice(titleMatch[0].length).trim();
			}

			const subtasksIdx = body.indexOf("## Subtasks");
			if (subtasksIdx !== -1) {
				body = body.slice(0, subtasksIdx).trim();
			}

			const subtasks: Subtask[] = Array.isArray(data.subtasks)
				? data.subtasks.map((s: any, idx: number) => ({
						id: s.id || String(idx + 1),
						title: s.title || "",
						done: Boolean(s.done),
						position: s.position ?? idx,
					}))
				: [];

			// Bidirectional sync: extract markdown checkboxes from body
			const bodyCheckboxes = parseMarkdownCheckboxes(body);
			for (const cb of bodyCheckboxes) {
				const existing = subtasks.find(
					(s) => s.title.trim().toLowerCase() === cb.title.trim().toLowerCase(),
				);
				if (!existing) {
					subtasks.push({
						id: String(subtasks.length + 1),
						title: cb.title,
						done: cb.done,
						position: subtasks.length,
					});
				} else {
					// Body checkbox takes precedence if user edited the markdown directly in Obsidian!
					existing.done = cb.done;
				}
			}

			return {
				id: String(data.id || generateId()),
				project: String(data.project || defaultProject),
				column: String(data.column || data.status || defaultColumn),
				status: String(data.status || data.column || defaultColumn),
				title: titleFromHeader || path.basename(filePath, ".md"),
				description: body,
				priority: (data.priority as Priority) || "medium",
				labels: Array.isArray(data.labels) ? data.labels.map(String) : [],
				subtasks,
				created_at: String(data.created_at || ""),
				completed_at: data.completed_at ? String(data.completed_at) : null,
				due_date: data.due_date ? String(data.due_date) : null,
				submodule: data.submodule ? String(data.submodule) : undefined,
				position: Number(data.position || 0),
				filePath,
				tokens_in:
					data.tokens_in !== undefined && data.tokens_in !== null
						? Number(data.tokens_in)
						: undefined,
				tokens_out:
					data.tokens_out !== undefined && data.tokens_out !== null
						? Number(data.tokens_out)
						: undefined,
				cost_est:
					data.cost_est !== undefined && data.cost_est !== null
						? Number(data.cost_est)
						: undefined,
				duration_sec:
					data.duration_sec !== undefined && data.duration_sec !== null
						? Number(data.duration_sec)
						: undefined,
			};
		} catch {
			return null;
		}
	}

	private async writeTaskFile(task: Task): Promise<void> {
		if (!task.filePath) {
			throw new Error(`Cannot write task ${task.id}: missing filePath`);
		}

		const frontmatter: Record<string, unknown> = {
			id: task.id,
			project: task.project,
			column: task.column,
			status: task.status,
			priority: task.priority,
			created_at: task.created_at,
			completed_at: task.completed_at ?? null,
			due_date: task.due_date ?? null,
			position: task.position,
			labels: task.labels,
			subtasks: task.subtasks.map((s) => ({
				id: s.id,
				title: s.title,
				done: s.done,
				position: s.position,
			})),
		};

		if (task.submodule) {
			frontmatter.submodule = task.submodule;
		}
		if (task.tokens_in !== undefined && task.tokens_in !== null) {
			frontmatter.tokens_in = task.tokens_in;
		}
		if (task.tokens_out !== undefined && task.tokens_out !== null) {
			frontmatter.tokens_out = task.tokens_out;
		}
		if (task.cost_est !== undefined && task.cost_est !== null) {
			frontmatter.cost_est = task.cost_est;
		}
		if (task.duration_sec !== undefined && task.duration_sec !== null) {
			frontmatter.duration_sec = task.duration_sec;
		}

		const bodyParts: string[] = [`# ${task.title}`, ""];

		let desc = task.description;
		if (desc && task.subtasks.length > 0) {
			desc = syncMarkdownCheckboxes(desc, task.subtasks);
		}

		if (desc) {
			bodyParts.push(desc);
			bodyParts.push("");
		}

		// Only append "## Subtasks" if description does not already contain all subtasks
		const descCheckboxes = parseMarkdownCheckboxes(desc || "");
		const descCheckboxTitles = new Set(
			descCheckboxes.map((c) => c.title.trim().toLowerCase()),
		);
		const remainingSubtasks = task.subtasks.filter(
			(s) => !descCheckboxTitles.has(s.title.trim().toLowerCase()),
		);

		if (remainingSubtasks.length > 0) {
			bodyParts.push("## Subtasks");
			bodyParts.push("");
			for (const s of remainingSubtasks) {
				bodyParts.push(`- [${s.done ? "x" : " "}] ${s.title}`);
			}
			bodyParts.push("");
		}

		const content = matter.stringify(bodyParts.join("\n"), frontmatter);
		await fs.writeFile(task.filePath, content, "utf-8");
	}
}
