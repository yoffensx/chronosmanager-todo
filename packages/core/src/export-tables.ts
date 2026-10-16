/**
 * Канон таблиц экспорта/импорта (формат chronos-backup v1, ADR-0008).
 * Колонки синхронизированы с packages/db-schema/migrations; контрактный тест
 * tests/export-import.test.ts сверяет TABLE_COLUMNS с sql-whitelist.json —
 * расхождение после новой миграции будет поймано тестом, а не потеряно молча.
 */

/** Порядок вставки, уважающий внешние ключи (boards -> labels -> columns -> tasks ...). */
export const TABLE_ORDER = [
	"boards",
	"labels",
	"columns",
	"tasks",
	"subtasks",
	"task_labels",
	"task_dependencies",
	"calendars",
	"calendar_events",
	"templates",
] as const;

export type ExportTable = (typeof TABLE_ORDER)[number];

/** Runtime/инфраструктурные таблицы: в бэкап не входят никогда (ADR-0013 leases, idempotency). */
export const RUNTIME_TABLES = [
	"task_leases",
	"idempotency_keys",
	"schema_migrations",
	"_sqlx_migrations",
] as const;

/** Таблицы, обязательные в бандле v1; остальные (из TABLE_ORDER) — опциональные. */
export const REQUIRED_TABLES = [
	"boards",
	"labels",
	"columns",
	"tasks",
	"subtasks",
	"task_labels",
	"task_dependencies",
] as const satisfies readonly ExportTable[];

/** Канонические колонки продукт-таблиц (порядок — алфавитный, как в sql-whitelist.json). */
export const TABLE_COLUMNS = {
	boards: [
		"archived_at",
		"color",
		"created_at",
		"group_name",
		"id",
		"is_active",
		"name",
		"position",
		"updated_at",
	],
	calendar_events: ["all_day", "calendar_id", "description", "id", "start", "title", "uid"],
	calendars: [
		"color",
		"google_calendar_id",
		"id",
		"last_synced_at",
		"name",
		"source",
		"updated_at",
		"url",
	],
	columns: ["board_id", "id", "kind", "name", "position", "wip_limit"],
	labels: ["color", "id", "name"],
	subtasks: ["done", "due_date", "id", "position", "task_id", "title"],
	task_dependencies: ["created_at", "depends_on_id", "task_id"],
	task_labels: ["label_id", "task_id"],
	tasks: [
		"archived_at",
		"board_id",
		"column_id",
		"completed_at",
		"created_at",
		"deleted_at",
		"dependency_ids",
		"description",
		"due_date",
		"due_end",
		"focus_seconds",
		"has_due_time",
		"id",
		"position",
		"priority",
		"recurrence",
		"recurrence_count",
		"recurrence_days",
		"recurrence_end",
		"recurrence_interval",
		"title",
		"updated_at",
	],
	templates: ["created_at", "id", "kind", "name", "payload", "updated_at"],
} as const satisfies Record<ExportTable, readonly string[]>;

/** Маркер и версия формата (см. BackupService.createJsonBackup). */
export const BACKUP_FORMAT = "chronos-backup";
export const BACKUP_VERSION = 1;
