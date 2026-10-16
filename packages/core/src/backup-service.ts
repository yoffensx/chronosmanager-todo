/**
 * BackupService — сервис экспорта/импорта данных и снапшотов (ADR-0014 / Волна 5).
 * Валидация и план импорта — fail-closed; канон таблиц и колонок — export-tables.ts
 * (контракт со схемой — tests/export-import.test.ts против sql-whitelist.json).
 */

import {
	BACKUP_FORMAT,
	BACKUP_VERSION,
	REQUIRED_TABLES,
	TABLE_COLUMNS,
	TABLE_ORDER,
	type ExportTable,
} from "./export-tables";
import { isActiveTask, type Board, type Column, type Task } from "./types";

export interface FullBackupPayload {
	version: number;
	timestamp: string;
	boards: Array<Record<string, unknown>>;
	columns: Array<Record<string, unknown>>;
	tasks: Array<Record<string, unknown>>;
	subtasks: Array<Record<string, unknown>>;
	labels: Array<Record<string, unknown>>;
	task_labels: Array<Record<string, unknown>>;
	task_dependencies: Array<Record<string, unknown>>;
	calendars?: Array<Record<string, unknown>>;
	calendar_events?: Array<Record<string, unknown>>;
	templates?: Array<Record<string, unknown>>;
}

export interface ImportReport {
	success: boolean;
	dry_run: boolean;
	boards_imported: number;
	tasks_imported: number;
	subtasks_imported: number;
	conflicts: Array<{ type: string; id: string; title: string }>;
}

/** План импорта: таблицы в FK-безопасном порядке, строки по канону колонок. */
export interface ImportPlan {
	table: ExportTable;
	rows: Array<Record<string, unknown>>;
}

/** Результат parseBackup: данные или причина отказа (без исключений на пути UI). */
export type ParseBackupResult =
	| { ok: true; payload: FullBackupPayload }
	| { ok: false; error: string };

export class BackupService {
	/**
	 * Формирует JSON-дамп всех сущностей системы.
	 */
	static createJsonBackup(data: {
		boards: Array<Record<string, unknown>>;
		columns: Array<Record<string, unknown>>;
		tasks: Array<Record<string, unknown>>;
		subtasks: Array<Record<string, unknown>>;
		labels: Array<Record<string, unknown>>;
		task_labels: Array<Record<string, unknown>>;
		task_dependencies: Array<Record<string, unknown>>;
		calendars?: Array<Record<string, unknown>>;
		calendar_events?: Array<Record<string, unknown>>;
		templates?: Array<Record<string, unknown>>;
	}): string {
		const payload: FullBackupPayload = {
			version: BACKUP_VERSION,
			timestamp: new Date().toISOString(),
			boards: data.boards || [],
			columns: data.columns || [],
			tasks: data.tasks || [],
			subtasks: data.subtasks || [],
			labels: data.labels || [],
			task_labels: data.task_labels || [],
			task_dependencies: data.task_dependencies || [],
			calendars: data.calendars || [],
			calendar_events: data.calendar_events || [],
			templates: data.templates || [],
		};
		return JSON.stringify({ format: BACKUP_FORMAT, ...payload }, null, 2);
	}

	/**
	 * Fail-closed парсинг и валидация бэкапа: формат/версия, обязательные таблицы —
	 * массивы, каждая строка — объект, ключи строк — только канонические колонки
	 * (неизвестная колонка = отказ, молча терять данные нельзя).
	 */
	static parseBackup(json: string): ParseBackupResult {
		let raw: unknown;
		try {
			raw = JSON.parse(json);
		} catch {
			return { ok: false, error: "бэкап не является валидным JSON" };
		}
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			return { ok: false, error: "бэкап должен быть JSON-объектом" };
		}
		const obj = raw as Record<string, unknown>;
		if (typeof obj.format === "string" && obj.format !== BACKUP_FORMAT) {
			return { ok: false, error: `неизвестный format: ${obj.format}` };
		}
		if (obj.version !== BACKUP_VERSION) {
			return { ok: false, error: `ожидается version ${BACKUP_VERSION}, получено ${String(obj.version)}` };
		}
		if (typeof obj.timestamp !== "string") {
			return { ok: false, error: "timestamp отсутствует или не строка" };
		}

		const payload: FullBackupPayload = {
			version: BACKUP_VERSION,
			timestamp: obj.timestamp,
			boards: [],
			columns: [],
			tasks: [],
			subtasks: [],
			labels: [],
			task_labels: [],
			task_dependencies: [],
		};
		for (const table of TABLE_ORDER) {
			const value = obj[table];
			if (value === undefined || value === null) {
				if ((REQUIRED_TABLES as readonly string[]).includes(table)) {
					return { ok: false, error: `обязательная таблица ${table} отсутствует` };
				}
				continue;
			}
			if (!Array.isArray(value)) {
				return { ok: false, error: `таблица ${table} должна быть массивом` };
			}
			const allowed: readonly string[] = TABLE_COLUMNS[table];
			for (let i = 0; i < value.length; i++) {
				const row = value[i];
				if (typeof row !== "object" || row === null || Array.isArray(row)) {
					return { ok: false, error: `${table}[${i}]: строка должна быть объектом` };
				}
				for (const key of Object.keys(row)) {
					if (!allowed.includes(key)) {
						return {
							ok: false,
							error: `${table}[${i}]: неизвестная колонка "${key}"`,
						};
					}
				}
			}
			(payload as unknown as Record<ExportTable, Array<Record<string, unknown>>>)[table] =
				value;
		}
		return { ok: true, payload };
	}

	/**
	 * План импорта: таблицы в FK-безопасном порядке TABLE_ORDER (boards -> labels
	 * -> columns -> tasks -> ...), строки после валидации parseBackup.
	 */
	static importPlan(payload: FullBackupPayload): ImportPlan[] {
		return TABLE_ORDER.map((table) => ({
			table,
			rows: (payload[table as keyof FullBackupPayload] ?? []) as Array<
				Record<string, unknown>
			>,
		})).filter((part) => part.rows.length > 0);
	}

	/**
	 * Экспорт всех досок в один Markdown (Logseq/Notion/локальные заметки, веха 1).
	 * Активный срез (isActiveTask): soft-deleted и архивированные не включаются.
	 * Порядок задач — по колонкам доски; статус задачи — имя её колонки;
	 * подзадачи — чекбоксы. Доски разделяются горизонтальной линией.
	 */
	static exportAllBoardsToMarkdown(input: {
		boards: Board[];
		columns: Column[];
		tasks: Task[];
	}): string {
		const boardColumns = (boardId: string): Column[] =>
			input.columns
				.filter((c) => c.boardId === boardId)
				.sort((a, b) => a.position - b.position);
		const activeBoardTasks = (boardId: string): Task[] =>
			input.tasks
				.filter((task) => task.boardId === boardId && isActiveTask(task))
				.sort((a, b) => a.position - b.position);

		return input.boards
			.map((board) =>
				this.exportBoardToMarkdown(
					{ id: board.id, name: board.name },
					boardColumns(board.id).flatMap((column) =>
						activeBoardTasks(board.id)
							.filter((task) => task.columnId === column.id)
							.map((task) => ({
								id: task.id,
								title: task.title,
								description: task.description || undefined,
								priority: task.priority,
								status: column.name,
								subtasks: task.subtasks.map((st) => ({
									id: st.id,
									title: st.title,
									done: st.done,
								})),
							})),
					),
				),
			)
			.join("\n\n---\n\n");
	}

	/**
	 * Экспортирует доску и задачи в Markdown с frontmatter YAML.
	 */
	static exportBoardToMarkdown(
		board: { id: string; name: string; description?: string },
		tasks: Array<{
			id: string;
			title: string;
			description?: string;
			priority?: string;
			status?: string;
			subtasks?: Array<{ id: string; title: string; done: boolean }>;
		}>,
	): string {
		const lines: string[] = [
			"---",
			`board_id: "${board.id}"`,
			`title: "${board.name}"`,
			`exported_at: "${new Date().toISOString()}"`,
			"---",
			"",
			`# ${board.name}`,
			"",
		];

		if (board.description) {
			lines.push(`> ${board.description}`, "");
		}

		lines.push("## Задачи", "");
		for (const t of tasks) {
			lines.push(`### [${t.priority || "medium"}] ${t.title}`);
			lines.push(`- **ID:** \`${t.id}\``);
			lines.push(`- **Статус:** ${t.status || "To Do"}`);
			if (t.description) {
				lines.push(`- **Описание:** ${t.description}`);
			}
			if (t.subtasks && t.subtasks.length > 0) {
				lines.push("- **Подзадачи:**");
				for (const st of t.subtasks) {
					lines.push(`  - [${st.done ? "x" : " "}] ${st.title}`);
				}
			}
			lines.push("");
		}

		return lines.join("\n");
	}

	/**
	 * Выполняет валидацию и расчет конфликтов импорта (dry-run или боевой режим).
	 */
	static planImport(
		backupJson: string,
		existingTaskIds: Set<string>,
		dryRun: boolean = true,
	): ImportReport {
		const parsed: FullBackupPayload = JSON.parse(backupJson);
		if (!parsed.version || !Array.isArray(parsed.tasks)) {
			throw new Error("Invalid backup JSON schema");
		}

		const conflicts: Array<{ type: string; id: string; title: string }> = [];
		for (const t of parsed.tasks) {
			const tid = String(t.id || "");
			if (existingTaskIds.has(tid)) {
				conflicts.push({
					type: "task",
					id: tid,
					title: String(t.title || ""),
				});
			}
		}

		return {
			success: true,
			dry_run: dryRun,
			boards_imported: parsed.boards.length,
			tasks_imported: parsed.tasks.length,
			subtasks_imported: parsed.subtasks.length,
			conflicts,
		};
	}
}
