/**
 * BackupService — сервис экспорта/импорта данных и снапшотов (ADR-0014 / Волна 5).
 */

export interface FullBackupPayload {
	version: number;
	timestamp: string;
	boards: Array<Record<string, unknown>>;
	columns: Array<Record<string, unknown>>;
	tasks: Array<Record<string, unknown>>;
	subtasks: Array<Record<string, unknown>>;
	labels: Array<Record<string, unknown>>;
	task_labels: Array<Record<string, unknown>>;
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
		calendars?: Array<Record<string, unknown>>;
		calendar_events?: Array<Record<string, unknown>>;
		templates?: Array<Record<string, unknown>>;
	}): string {
		const payload: FullBackupPayload = {
			version: 1,
			timestamp: new Date().toISOString(),
			boards: data.boards || [],
			columns: data.columns || [],
			tasks: data.tasks || [],
			subtasks: data.subtasks || [],
			labels: data.labels || [],
			task_labels: data.task_labels || [],
			calendars: data.calendars || [],
			calendar_events: data.calendar_events || [],
			templates: data.templates || [],
		};
		return JSON.stringify(payload, null, 2);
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
