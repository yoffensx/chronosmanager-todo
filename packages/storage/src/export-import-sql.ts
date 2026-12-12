/**
 * SQL-планы экспорта/импорта для SQLite-транспорта (формат chronos-backup v1).
 * Домен (валидация, FK-порядок) — @chronos/core backup-service/export-tables;
 * здесь — только превращение плана в параметризованный SQL для SqlTransport.
 * Значения НИКОГДА не интерполируются в текст запроса — только $N-плейсхолдеры.
 */

import {
	BackupService,
	type FullBackupPayload,
	type ImportPlan,
} from "@chronos/core/backup-service";
import {
	BACKUP_FORMAT,
	BACKUP_VERSION,
	TABLE_COLUMNS,
	TABLE_ORDER,
} from "@chronos/core/export-tables";

/** SELECT-ы экспорта в порядке TABLE_ORDER (один вызов на таблицу, без фильтров). */
export function exportSelectStatements(): Array<{ table: string; sql: string }> {
	return TABLE_ORDER.map((table) => ({
		table,
		sql: `SELECT * FROM ${table}`,
	}));
}

/** Полный JSON-бэкап из результата батч-выборки (selectAll) в порядке TABLE_ORDER. */
export function buildBackupJson(
	rowsByTable: Record<string, Array<Record<string, unknown>>>,
): string {
	return BackupService.createJsonBackup({
		boards: rowsByTable.boards ?? [],
		columns: rowsByTable.columns ?? [],
		tasks: rowsByTable.tasks ?? [],
		subtasks: rowsByTable.subtasks ?? [],
		labels: rowsByTable.labels ?? [],
		task_labels: rowsByTable.task_labels ?? [],
		task_dependencies: rowsByTable.task_dependencies ?? [],
		calendars: rowsByTable.calendars ?? [],
		calendar_events: rowsByTable.calendar_events ?? [],
		templates: rowsByTable.templates ?? [],
	});
}

export interface SqlStatement {
	sql: string;
	params: unknown[];
}

/**
 * SQL-план импорта: TRUNCATE-аналог (DELETE FROM) всех таблиц TABLE_ORDER
 * (в обратном порядке — дети раньше родителей, чтобы FK не мешали), затем
 * параметризованные INSERT по строкам плана в прямом порядке. Строка с колонкой
 * вне канона таблицы = отказ (fail-closed, молча терять данные нельзя).
 */
export function generateImportStatements(json: string): {
	truncates: string[];
	inserts: SqlStatement[];
} {
	const parsed = BackupService.parseBackup(json);
	if (!parsed.ok) {
		throw new Error(`backup rejected: ${parsed.error}`);
	}
	const payload: FullBackupPayload = parsed.payload;
	const plan: ImportPlan[] = BackupService.importPlan(payload);

	const truncates = [...TABLE_ORDER].reverse().map((table) => `DELETE FROM ${table}`);
	const inserts: SqlStatement[] = [];
	for (const part of plan) {
		const columns: readonly string[] = TABLE_COLUMNS[part.table];
		for (const row of part.rows) {
			for (const key of Object.keys(row)) {
				if (!columns.includes(key)) {
					throw new Error(`${part.table}: неизвестная колонка "${key}"`);
				}
			}
			// INSERT использует только канонические колонки таблицы в фиксированном
			// порядке: недостающие ключи строки встанут NULL (DEFAULT у NOT NULL
			// отловит SQLite на выполнении, а не потеряется молча).
			const cols = columns.filter((c) => c in row);
			const placeholders = cols.map((_, i) => `$${i + 1}`).join(",");
			inserts.push({
				sql: `INSERT INTO ${part.table} (${cols.join(",")}) VALUES (${placeholders})`,
				params: cols.map((c) => (row as Record<string, unknown>)[c]),
			});
		}
	}
	return { truncates, inserts };
}

/** Отчёт сухого прогона импорта: что БЫЛО БЫ записано, без единого SQL к БД. */
export interface ImportDryRunReport {
	dryRun: true;
	tables: Array<{ table: string; rows: number }>;
	totalRows: number;
}

/**
 * Dry-run импорта: та же fail-closed валидация, что у реального импорта
 * (parseBackup: формат/версия/таблицы/колонки), плюс план строк по таблицам.
 * Ни один statement не выполняется и не строится.
 */
export function planImportDryRun(json: string): ImportDryRunReport {
	const parsed = BackupService.parseBackup(json);
	if (!parsed.ok) {
		throw new Error(`backup rejected: ${parsed.error}`);
	}
	const tables = BackupService.importPlan(parsed.payload).map((part) => ({
		table: part.table as string,
		rows: part.rows.length,
	}));
	return {
		dryRun: true,
		tables,
		totalRows: tables.reduce((sum, t) => sum + t.rows, 0),
	};
}

/** Маркер формата/версии — для UI-диалогов импорта (fail-closed проверка на входе). */
export function backupFormatIdentity(): { format: string; version: number } {
	return { format: BACKUP_FORMAT, version: BACKUP_VERSION };
}
