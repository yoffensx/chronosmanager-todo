// Общий слой SQLite-адаптеров (electron-sql.ts / tauri-sql.ts): row-типы,
// парсеры, маппинг строк в домен, билдер UPDATE, seed, replaceAll и все
// операции Storage. Адаптеры различаются только транспортом (SqlTransport)
// и способом подключения; логика схемы — здесь, в одном месте.
import type {
	Board,
	CalendarEvent,
	CalendarSource,
	Column,
	ExternalCalendar,
	Label,
	Priority,
	Recurrence,
	Subtask,
	Task,
	Template,
} from "@chronos/core/types";
import { uid } from "@chronos/core/uid";
import {
	buildBackupJson,
	exportSelectStatements,
	generateImportStatements,
	type ImportDryRunReport,
	planImportDryRun,
} from "./export-import-sql";
import { buildSeed } from "./seed";
import type {
	CreateTaskInput,
	Storage,
	StorageSnapshot,
	UpdateTaskInput,
} from "./types";

/** Транспорт к SQLite: плейсхолдеры $N (Electron транслирует их в ? сам). */
export interface SqlTransport {
	select<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
	execute(sql: string, params?: unknown[]): Promise<void>;
	/** Батч-выборка всех запросов одним IPC-хопом (Electron); опционально. */
	selectAll?(queries: string[]): Promise<unknown[][]>;
}

interface BoardRow {
	id: string;
	name: string;
	color: string;
	position: number;
	created_at: string;
	archived_at?: string | null;
	group_name?: string | null;
}
interface ColumnRow {
	id: string;
	board_id: string;
	name: string;
	position: number;
	wip_limit?: number | null;
	kind?: string | null;
}
interface TaskRow {
	id: string;
	column_id: string;
	board_id: string;
	title: string;
	description: string;
	priority: Priority;
	due_date: string | null;
	has_due_time: number;
	due_end: string | null;
	recurrence: Recurrence;
	recurrence_days: string | null;
	recurrence_interval: number | null;
	recurrence_end: string | null;
	recurrence_count: number | null;
	position: number;
	created_at: string;
	completed_at: string | null;
	archived_at: string | null;
	deleted_at: string | null;
	focus_seconds: number;
	dependency_ids?: string | null;
}

/** Parse the JSON-encoded weekday list stored in SQLite; tolerate nulls/garbage. */
export function parseWeekdays(raw: string | null | undefined): number[] {
	if (!raw) return [];
	try {
		const v = JSON.parse(raw);
		return Array.isArray(v) ? (v as number[]) : [];
	} catch {
		return [];
	}
}

export function parseJSON(raw: string | null | undefined): any[] {
	if (!raw) return [];
	try {
		const v = JSON.parse(raw);
		return Array.isArray(v) ? v : [];
	} catch {
		return [];
	}
}

/** JSON-значение из текстовой колонки; повреждённая строка не роняет load(). */
function parseJsonValue(raw: string | null | undefined): unknown {
	if (!raw) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

// Ожидаемый отказ аддитивного шима — «колонка уже есть». Любая другая ошибка
// означает реальную проблему схемы; глушить её нельзя, поэтому пробрасываем.
function ignoreDuplicateColumn(err: unknown): void {
	const msg = err instanceof Error ? err.message : String(err);
	if (!/duplicate column name/i.test(msg)) throw err;
}

// Аддитивные колонки для БД, созданных до версионированных миграций: CREATE TABLE
// в 0001–0009 их уже содержит, так что на свежих БД шим не должен делать ничего.
// Каждый ALTER — (таблица, колонка) для предварительной сверки с фактической схемой.
const ADDITIVE_COLUMNS: { table: string; column: string; sql: string }[] = [
	{
		table: "tasks",
		column: "due_end",
		sql: "ALTER TABLE tasks ADD COLUMN due_end TEXT",
	},
	{
		table: "tasks",
		column: "recurrence_days",
		sql: "ALTER TABLE tasks ADD COLUMN recurrence_days TEXT NOT NULL DEFAULT '[]'",
	},
	{
		table: "tasks",
		column: "recurrence_interval",
		sql: "ALTER TABLE tasks ADD COLUMN recurrence_interval INTEGER NOT NULL DEFAULT 1",
	},
	{
		table: "tasks",
		column: "recurrence_end",
		sql: "ALTER TABLE tasks ADD COLUMN recurrence_end TEXT",
	},
	{
		table: "tasks",
		column: "recurrence_count",
		sql: "ALTER TABLE tasks ADD COLUMN recurrence_count INTEGER",
	},
	{
		table: "columns",
		column: "wip_limit",
		sql: "ALTER TABLE columns ADD COLUMN wip_limit INTEGER",
	},
	{
		table: "columns",
		column: "kind",
		sql: "ALTER TABLE columns ADD COLUMN kind TEXT",
	},
	{
		table: "tasks",
		column: "dependency_ids",
		sql: "ALTER TABLE tasks ADD COLUMN dependency_ids TEXT",
	},
	{
		table: "boards",
		column: "archived_at",
		sql: "ALTER TABLE boards ADD COLUMN archived_at TEXT",
	},
	{
		table: "boards",
		column: "group_name",
		sql: "ALTER TABLE boards ADD COLUMN group_name TEXT",
	},
];

// Шим сверяет фактические колонки с ожидаемыми одним SELECT (pragma_table_info —
// табличная функция, SQLite 3.16+) и выполняет только недостающие ALTER: слепые
// ALTER'ы на каждой загрузке — это N IPC-хопов с гарантированным duplicate column.
async function ensureAdditiveColumns(t: SqlTransport): Promise<void> {
	const tables = [...new Set(ADDITIVE_COLUMNS.map((c) => c.table))];
	const query = tables
		.map(
			(tb) =>
				`SELECT '${tb}' AS table_name, name FROM pragma_table_info('${tb}')`,
		)
		.join(" UNION ALL ");
	const rows = await t.select<{ table_name: string; name: string }[]>(query);
	const present = new Set(rows.map((r) => `${r.table_name}.${r.name}`));
	for (const { table, column, sql } of ADDITIVE_COLUMNS) {
		if (present.has(`${table}.${column}`)) continue;
		try {
			await t.execute(sql);
		} catch (err) {
			ignoreDuplicateColumn(err);
		}
	}
}

// Канон жизненного цикла доски (ADR-0006): пять kind-ролей в каноническом
// порядке; имена — английский канон (как getDefaultColumns() и миграция 0008).
const LIFECYCLE_KINDS: { kind: NonNullable<Column["kind"]>; name: string }[] = [
	{ kind: "todo", name: "To Do" },
	{ kind: "ready", name: "Ready" },
	{ kind: "in_progress", name: "In Progress" },
	{ kind: "blocked", name: "Blocked" },
	{ kind: "done", name: "Done" },
];

export interface LifecycleRepairPlan {
	/** Недостающие kind-колонки для INSERT (в каноническом порядке). */
	inserts: { id: string; name: string; kind: string }[];
	/** Итоговый порядок колонок доски → позиции 0..N-1. */
	orderedIds: string[];
}

/** План ремонта одной доски до полного жизненного цикла (чистая функция, тестируется). */
export function lifecycleRepairPlan(rows: ColumnRow[]): LifecycleRepairPlan {
	const ordered: ColumnRow[] = [];
	const used = new Set<string>();
	const inserts: { id: string; name: string; kind: string }[] = [];
	for (const { kind, name } of LIFECYCLE_KINDS) {
		const existing = rows.find((r) => r.kind === kind);
		if (existing) {
			ordered.push(existing);
			used.add(existing.id);
		} else {
			const id = uid();
			inserts.push({ id, name, kind });
			ordered.push({ id, board_id: "", name, position: -1, kind });
		}
	}
	// Дубликаты kind-ролей и custom-колонки (kind IS NULL) — в хвост доски
	// с сохранением относительного порядка: раскладку healthy-досок не трогаем.
	for (const r of rows) {
		if (!used.has(r.id)) ordered.push(r);
	}
	return { inserts, orderedIds: ordered.map((r) => r.id) };
}

interface LabelRow {
	id: string;
	name: string;
	color: string;
}
interface TaskLabelRow {
	task_id: string;
	label_id: string;
}
interface SubtaskRow {
	id: string;
	task_id: string;
	title: string;
	done: number;
	position: number;
	due_date: string | null;
}
interface TemplateRow {
	id: string;
	name: string;
	kind: "task" | "board";
	payload: string;
	created_at: string;
}
interface CalendarRow {
	id: string;
	name: string;
	color: string;
	source: CalendarSource;
	url: string | null;
	google_calendar_id: string | null;
	last_synced_at: string | null;
}
interface EventRow {
	id: string;
	calendar_id: string;
	uid: string;
	title: string;
	description: string;
	start: string;
	end: string | null;
	all_day: number;
}

// Запросы полного снапшота: одинаковый набор для батч-транспорта (selectAll,
// 1 IPC-хоп) и обычного (select × 9).
const LOAD_QUERIES = [
	"SELECT * FROM boards ORDER BY position",
	"SELECT * FROM columns ORDER BY position",
	"SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY position",
	"SELECT * FROM labels",
	"SELECT * FROM task_labels",
	"SELECT * FROM subtasks ORDER BY position",
	"SELECT * FROM calendars",
	'SELECT id, calendar_id, uid, title, description, start, "end", all_day FROM calendar_events',
	"SELECT * FROM templates ORDER BY created_at",
] as const;

type LoadRows = [
	BoardRow[],
	ColumnRow[],
	TaskRow[],
	LabelRow[],
	TaskLabelRow[],
	SubtaskRow[],
	CalendarRow[],
	EventRow[],
	TemplateRow[],
];

/**
 * Общая реализация Storage поверх SQLite. Подкласс открывает соединение
 * и возвращает транспорт (openTransport); дальше всё одинаково.
 */
export abstract class BaseSqlStorage implements Storage {
	protected t!: SqlTransport;

	async init(): Promise<void> {
		this.t = await this.openTransport();
		await ensureAdditiveColumns(this.t);
		await this.ensureLifecycleColumns();
		// Seed on first run (no boards yet).
		const boards = await this.t.select<BoardRow[]>(
			"SELECT id FROM boards LIMIT 1",
		);
		if (boards.length === 0) {
			await this.seed();
		}
	}

	/**
	 * Самовосстановление жизненного цикла (ADR-0006): каждая доска всегда содержит
	 * все пять kind-колонок. Миграции 0006/0007 сеют Ready/Blocked один раз; колонку
	 * могли удалить через GUI, доска могла прийти из старого билда или синка —
	 * поэтому набор сверяется и чинится при каждом открытии хранилища.
	 * Healthy-доски не трогаются: ремонт только при фактической нехватке роли.
	 */
	private async ensureLifecycleColumns(): Promise<void> {
		const missing = await this.t.select<{ board_id: string; kind: string }[]>(`
      WITH kinds(rank, kind) AS (
        VALUES (0, 'todo'), (1, 'ready'), (2, 'in_progress'), (3, 'blocked'), (4, 'done')
      )
      SELECT b.id AS board_id, k.kind AS kind
      FROM boards b JOIN kinds k
        ON NOT EXISTS (SELECT 1 FROM columns c WHERE c.board_id = b.id AND c.kind = k.kind)
      ORDER BY b.position, k.rank
    `);
		if (missing.length === 0) return;
		const broken = new Set(missing.map((m) => m.board_id));
		const all = await this.t.select<ColumnRow[]>(
			"SELECT id, board_id, name, position, wip_limit, kind FROM columns ORDER BY board_id, position",
		);
		const byBoard = new Map<string, ColumnRow[]>();
		for (const r of all) {
			if (!broken.has(r.board_id)) continue;
			const list = byBoard.get(r.board_id);
			if (list) list.push(r);
			else byBoard.set(r.board_id, [r]);
		}
		await this.tx(async () => {
			for (const [boardId, rows] of byBoard) {
				const plan = lifecycleRepairPlan(rows);
				for (const c of plan.inserts) {
					await this.t.execute(
						"INSERT INTO columns (id, board_id, name, position, wip_limit, kind) VALUES ($1,$2,$3,$4,$5,$6)",
						[c.id, boardId, c.name, -1, null, c.kind],
					);
				}
				for (const [position, id] of plan.orderedIds.entries()) {
					await this.t.execute(
						"UPDATE columns SET position = $1 WHERE id = $2",
						[position, id],
					);
				}
			}
		});
	}

	/** Открыть соединение и вернуть транспорт к SQLite. */
	protected abstract openTransport(): Promise<SqlTransport>;

	/**
	 * Run a group of writes atomically inside a single SQLite transaction.
	 * This makes bulk operations far faster (one fsync instead of N) and prevents
	 * half-written state if the app crashes or a statement fails midway.
	 */
	private async tx(work: () => Promise<void>): Promise<void> {
		await this.t.execute("BEGIN");
		try {
			await work();
			await this.t.execute("COMMIT");
		} catch (e) {
			try {
				await this.t.execute("ROLLBACK");
			} catch {
				// ignore rollback failure; original error is more useful
			}
			throw e;
		}
	}

	private async seed(): Promise<void> {
		const snapshot = buildSeed();
		await this.tx(async () => {
			for (const b of snapshot.boards) await this.createBoard(b);
			for (const c of snapshot.columns) await this.createColumn(c);
			for (const l of snapshot.labels) await this.createLabel(l);
			for (const t of snapshot.tasks) {
				await this.t.execute(
					`INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, position, created_at, completed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
					[
						t.id,
						t.columnId,
						t.boardId,
						t.title,
						t.description,
						t.priority,
						t.dueDate,
						t.position,
						t.createdAt,
						t.completedAt,
					],
				);
				for (const lid of t.labelIds) {
					await this.t.execute(
						"INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
						[t.id, lid],
					);
				}
				for (const s of t.subtasks) {
					await this.createSubtask(s);
				}
			}
		});
	}

	private async loadRows(): Promise<LoadRows> {
		if (this.t.selectAll) {
			// Электроный транспорт умеет батч: все таблицы одним IPC-вызовом.
			const rows = await this.t.selectAll([...LOAD_QUERIES]);
			return rows as LoadRows;
		}
		return Promise.all([
			this.t.select<BoardRow[]>(LOAD_QUERIES[0]),
			this.t.select<ColumnRow[]>(LOAD_QUERIES[1]),
			this.t.select<TaskRow[]>(LOAD_QUERIES[2]),
			this.t.select<LabelRow[]>(LOAD_QUERIES[3]),
			this.t.select<TaskLabelRow[]>(LOAD_QUERIES[4]),
			this.t.select<SubtaskRow[]>(LOAD_QUERIES[5]),
			this.t.select<CalendarRow[]>(LOAD_QUERIES[6]),
			this.t.select<EventRow[]>(LOAD_QUERIES[7]),
			this.t.select<TemplateRow[]>(LOAD_QUERIES[8]),
		]) as Promise<LoadRows>;
	}

	async load(): Promise<StorageSnapshot> {
		const [
			boardRows,
			columnRows,
			taskRows,
			labelRows,
			taskLabelRows,
			subtaskRows,
			calendarRows,
			eventRows,
			templateRows,
		] = await this.loadRows();

		const labelsByTask = new Map<string, string[]>();
		for (const tl of taskLabelRows) {
			const arr = labelsByTask.get(tl.task_id) ?? [];
			arr.push(tl.label_id);
			labelsByTask.set(tl.task_id, arr);
		}

		const subtasksByTask = new Map<string, Subtask[]>();
		for (const s of subtaskRows) {
			const arr = subtasksByTask.get(s.task_id) ?? [];
			arr.push({
				id: s.id,
				taskId: s.task_id,
				title: s.title,
				done: s.done === 1,
				position: s.position,
				dueDate: s.due_date,
			});
			subtasksByTask.set(s.task_id, arr);
		}

		return {
			boards: boardRows.map((b) => ({
				id: b.id,
				name: b.name,
				color: b.color,
				position: b.position,
				createdAt: b.created_at,
				groupName: b.group_name ?? null,
				archivedAt: b.archived_at ?? null,
			})),
			columns: columnRows.map((c) => ({
				id: c.id,
				boardId: c.board_id,
				name: c.name,
				position: c.position,
				wipLimit: c.wip_limit !== undefined ? c.wip_limit : null,
				kind: (c.kind ?? null) as Column["kind"],
			})),
			tasks: taskRows.map((t) => ({
				id: t.id,
				columnId: t.column_id,
				boardId: t.board_id,
				title: t.title,
				description: t.description,
				priority: t.priority,
				dueDate: t.due_date,
				hasDueTime: t.has_due_time === 1,
				dueEnd: t.due_end ?? null,
				recurrence: t.recurrence ?? "none",
				recurrenceDays: parseWeekdays(t.recurrence_days),
				recurrenceInterval: t.recurrence_interval ?? 1,
				recurrenceEnd: t.recurrence_end ?? null,
				recurrenceCount: t.recurrence_count ?? null,
				position: t.position,
				createdAt: t.created_at,
				completedAt: t.completed_at,
				archivedAt: t.archived_at,
				deletedAt: t.deleted_at,
				focusSeconds: t.focus_seconds ?? 0,
				labelIds: labelsByTask.get(t.id) ?? [],
				subtasks: subtasksByTask.get(t.id) ?? [],
				dependencyIds: t.dependency_ids ? parseJSON(t.dependency_ids) : [],
			})),
			labels: labelRows.map((l) => ({
				id: l.id,
				name: l.name,
				color: l.color,
			})),
			calendars: calendarRows.map((c) => ({
				id: c.id,
				name: c.name,
				color: c.color,
				source: c.source,
				url: c.url,
				googleCalendarId: c.google_calendar_id,
				lastSyncedAt: c.last_synced_at,
			})),
			events: eventRows.map((e) => ({
				id: e.id,
				calendarId: e.calendar_id,
				uid: e.uid,
				title: e.title,
				description: e.description,
				start: e.start,
				end: e.end,
				allDay: e.all_day === 1,
			})),
			templates: templateRows.map((t) => ({
				id: t.id,
				name: t.name,
				kind: t.kind,
				payload: parseJsonValue(t.payload) as Template["payload"],
				createdAt: t.created_at,
			})),
		};
	}

	// boards
	async createBoard(board: Board): Promise<void> {
		await this.t.execute(
			"INSERT INTO boards (id, name, color, position, created_at, archived_at, group_name) VALUES ($1,$2,$3,$4,$5,$6,$7)",
			[
				board.id,
				board.name,
				board.color,
				board.position,
				board.createdAt,
				board.archivedAt ?? null,
				board.groupName ?? null,
			],
		);
	}
	// UPDATE-стейтменты boards/tasks бампают updated_at явно: триггеры
	// tasks/boards_updated_at демонтированы миграцией 0011 (каждый UPDATE
	// триггера был второй записью в hot-path).
	async renameBoard(id: string, name: string): Promise<void> {
		await this.t.execute(
			"UPDATE boards SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
			[name, id],
		);
	}
	async updateBoardColor(id: string, color: string): Promise<void> {
		await this.t.execute(
			"UPDATE boards SET color = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
			[color, id],
		);
	}
	async setBoardArchived(id: string, archivedAt: string | null): Promise<void> {
		await this.t.execute(
			"UPDATE boards SET archived_at = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
			[archivedAt, id],
		);
	}
	async setBoardGroup(id: string, groupName: string | null): Promise<void> {
		await this.t.execute(
			"UPDATE boards SET group_name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
			[groupName, id],
		);
	}
	async deleteBoard(id: string): Promise<void> {
		await this.tx(async () => {
			await this.t.execute("DELETE FROM tasks WHERE board_id = $1", [id]);
			await this.t.execute("DELETE FROM columns WHERE board_id = $1", [id]);
			await this.t.execute("DELETE FROM boards WHERE id = $1", [id]);
		});
	}
	async reorderBoards(boards: Board[]): Promise<void> {
		await this.tx(async () => {
			for (const b of boards) {
				await this.t.execute(
					"UPDATE boards SET position = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
					[b.position, b.id],
				);
			}
		});
	}

	// columns
	async createColumn(column: Column): Promise<void> {
		await this.t.execute(
			"INSERT INTO columns (id, board_id, name, position, wip_limit, kind) VALUES ($1,$2,$3,$4,$5,$6)",
			[
				column.id,
				column.boardId,
				column.name,
				column.position,
				column.wipLimit ?? null,
				column.kind ?? null,
			],
		);
	}
	async createColumns(columns: Column[]): Promise<void> {
		await this.tx(async () => {
			for (const column of columns) {
				await this.t.execute(
					"INSERT INTO columns (id, board_id, name, position, wip_limit, kind) VALUES ($1,$2,$3,$4,$5,$6)",
					[
						column.id,
						column.boardId,
						column.name,
						column.position,
						column.wipLimit ?? null,
						column.kind ?? null,
					],
				);
			}
		});
	}
	async renameColumn(id: string, name: string): Promise<void> {
		await this.t.execute("UPDATE columns SET name = $1 WHERE id = $2", [
			name,
			id,
		]);
	}
	async deleteColumn(id: string): Promise<void> {
		await this.t.execute("DELETE FROM columns WHERE id = $1", [id]);
	}
	async reorderColumns(columns: Column[]): Promise<void> {
		await this.tx(async () => {
			for (const c of columns) {
				await this.t.execute("UPDATE columns SET position = $1 WHERE id = $2", [
					c.position,
					c.id,
				]);
			}
		});
	}
	async updateColumnWipLimit(
		id: string,
		wipLimit: number | null,
	): Promise<void> {
		await this.t.execute("UPDATE columns SET wip_limit = $1 WHERE id = $2", [
			wipLimit,
			id,
		]);
	}
	async updateColumnKind(id: string, kind: Column["kind"]): Promise<void> {
		await this.t.execute("UPDATE columns SET kind = $1 WHERE id = $2", [
			kind ?? null,
			id,
		]);
	}

	// tasks
	async createTask(input: CreateTaskInput): Promise<Task> {
		const task: Task = {
			id: uid(),
			columnId: input.columnId,
			boardId: input.boardId,
			title: input.title,
			description: input.description ?? "",
			priority: input.priority ?? "medium",
			dueDate: input.dueDate ?? null,
			hasDueTime: input.hasDueTime ?? false,
			dueEnd: input.dueEnd ?? null,
			recurrence: input.recurrence ?? "none",
			recurrenceDays: input.recurrenceDays ?? [],
			recurrenceInterval: input.recurrenceInterval ?? 1,
			recurrenceEnd: input.recurrenceEnd ?? null,
			recurrenceCount: input.recurrenceCount ?? null,
			position: input.position,
			createdAt: new Date().toISOString(),
			completedAt: null,
			archivedAt: null,
			deletedAt: null,
			focusSeconds: 0,
			labelIds: [],
			subtasks: [],
			dependencyIds: input.dependencyIds ?? [],
		};
		await this.t.execute(
			`INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, has_due_time, due_end, recurrence, recurrence_days, recurrence_interval, recurrence_end, recurrence_count, position, created_at, completed_at, dependency_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
			[
				task.id,
				task.columnId,
				task.boardId,
				task.title,
				task.description,
				task.priority,
				task.dueDate,
				task.hasDueTime ? 1 : 0,
				task.dueEnd,
				task.recurrence,
				JSON.stringify(task.recurrenceDays ?? []),
				task.recurrenceInterval,
				task.recurrenceEnd,
				task.recurrenceCount,
				task.position,
				task.createdAt,
				task.completedAt,
				JSON.stringify(task.dependencyIds ?? []),
			],
		);
		return task;
	}
	async updateTask(id: string, input: UpdateTaskInput): Promise<void> {
		const fields: string[] = [];
		const values: unknown[] = [];
		let i = 1;
		const map: Record<string, string> = {
			title: "title",
			description: "description",
			priority: "priority",
			dueDate: "due_date",
			hasDueTime: "has_due_time",
			dueEnd: "due_end",
			recurrence: "recurrence",
			recurrenceDays: "recurrence_days",
			recurrenceInterval: "recurrence_interval",
			recurrenceEnd: "recurrence_end",
			recurrenceCount: "recurrence_count",
			completedAt: "completed_at",
			archivedAt: "archived_at",
			deletedAt: "deleted_at",
			focusSeconds: "focus_seconds",
			dependencyIds: "dependency_ids",
		};
		for (const [key, col] of Object.entries(map)) {
			let v = (input as Record<string, unknown>)[key];
			if (v !== undefined) {
				if (key === "hasDueTime") v = v ? 1 : 0;
				if (key === "recurrenceDays") v = JSON.stringify(v ?? []);
				if (key === "dependencyIds") v = JSON.stringify(v ?? []);
				fields.push(`${col} = $${i++}`);
				values.push(v);
			}
		}
		if (fields.length === 0) return;
		fields.push("updated_at = CURRENT_TIMESTAMP");
		values.push(id);
		await this.t.execute(
			`UPDATE tasks SET ${fields.join(", ")} WHERE id = $${i}`,
			values,
		);
	}
	async deleteTask(id: string): Promise<void> {
		await this.t.execute("DELETE FROM tasks WHERE id = $1", [id]);
	}
	async saveTaskPositions(tasks: Task[]): Promise<void> {
		await this.tx(async () => {
			for (const t of tasks) {
				await this.t.execute(
					// board_id пишется вместе с column_id: bulk-перенос умеет двигать
					// задачи между досками.
					"UPDATE tasks SET column_id = $1, position = $2, board_id = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4",
					[t.columnId, t.position, t.boardId, t.id],
				);
			}
		});
	}

	// labels
	async createLabel(label: Label): Promise<void> {
		await this.t.execute(
			"INSERT INTO labels (id, name, color) VALUES ($1,$2,$3)",
			[label.id, label.name, label.color],
		);
	}
	async deleteLabel(id: string): Promise<void> {
		await this.t.execute("DELETE FROM labels WHERE id = $1", [id]);
	}
	async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
		await this.tx(async () => {
			await this.t.execute("DELETE FROM task_labels WHERE task_id = $1", [
				taskId,
			]);
			for (const lid of labelIds) {
				await this.t.execute(
					"INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
					[taskId, lid],
				);
			}
		});
	}

	// subtasks
	async createSubtask(subtask: Subtask): Promise<void> {
		await this.t.execute(
			"INSERT INTO subtasks (id, task_id, title, done, position, due_date) VALUES ($1,$2,$3,$4,$5,$6)",
			[
				subtask.id,
				subtask.taskId,
				subtask.title,
				subtask.done ? 1 : 0,
				subtask.position,
				subtask.dueDate,
			],
		);
	}
	async createSubtasks(subtasks: Subtask[]): Promise<void> {
		await this.tx(async () => {
			for (const subtask of subtasks) {
				await this.createSubtask(subtask);
			}
		});
	}
	async updateSubtask(
		id: string,
		patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>,
	): Promise<void> {
		// Один UPDATE с динамическим SET: прежняя версия делала до 4 отдельных
		// IPC-вызова (по одному на заполненное поле).
		const colByField: Array<[string, string]> = [
			["title", "title"],
			["done", "done"],
			["dueDate", "due_date"],
			["position", "position"],
		];
		let i = 1;
		const sets: string[] = [];
		const values: unknown[] = [];
		for (const [field, col] of colByField) {
			let v = (patch as Record<string, unknown>)[field];
			if (v !== undefined) {
				if (field === "done") v = v ? 1 : 0;
				sets.push(`${col} = $${i++}`);
				values.push(v);
			}
		}
		if (sets.length === 0) return;
		values.push(id);
		await this.t.execute(
			`UPDATE subtasks SET ${sets.join(", ")} WHERE id = $${i}`,
			values,
		);
	}
	async deleteSubtask(id: string): Promise<void> {
		await this.t.execute("DELETE FROM subtasks WHERE id = $1", [id]);
	}
	async saveSubtaskPositions(
		items: { id: string; position: number }[],
	): Promise<void> {
		// Одна транзакция на весь реордер: N отдельных батчей давали N fsync.
		await this.tx(async () => {
			for (const it of items) {
				await this.t.execute(
					"UPDATE subtasks SET position = $1 WHERE id = $2",
					[it.position, it.id],
				);
			}
		});
	}

	// external calendars
	async saveCalendar(calendar: ExternalCalendar): Promise<void> {
		await this.t.execute(
			`INSERT INTO calendars (id, name, color, source, url, google_calendar_id, last_synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         color = excluded.color,
         source = excluded.source,
         url = excluded.url,
         google_calendar_id = excluded.google_calendar_id,
         last_synced_at = excluded.last_synced_at`,
			[
				calendar.id,
				calendar.name,
				calendar.color,
				calendar.source,
				calendar.url,
				calendar.googleCalendarId,
				calendar.lastSyncedAt,
			],
		);
	}
	async deleteCalendar(id: string): Promise<void> {
		await this.t.execute("DELETE FROM calendar_events WHERE calendar_id = $1", [
			id,
		]);
		await this.t.execute("DELETE FROM calendars WHERE id = $1", [id]);
	}
	async replaceCalendarEvents(
		calendarId: string,
		events: CalendarEvent[],
	): Promise<void> {
		await this.tx(async () => {
			await this.t.execute(
				"DELETE FROM calendar_events WHERE calendar_id = $1",
				[calendarId],
			);
			for (const e of events) {
				await this.t.execute(
					`INSERT INTO calendar_events (id, calendar_id, uid, title, description, start, "end", all_day)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
					[
						e.id,
						e.calendarId,
						e.uid,
						e.title,
						e.description,
						e.start,
						e.end,
						e.allDay ? 1 : 0,
					],
				);
			}
		});
	}

	// templates
	async createTemplate(template: Template): Promise<void> {
		await this.t.execute(
			"INSERT INTO templates (id, name, kind, payload, created_at) VALUES ($1,$2,$3,$4,$5)",
			[
				template.id,
				template.name,
				template.kind,
				JSON.stringify(template.payload),
				template.createdAt,
			],
		);
	}
	async deleteTemplate(id: string): Promise<void> {
		await this.t.execute("DELETE FROM templates WHERE id = $1", [id]);
	}

	// backup
	async replaceAll(snapshot: StorageSnapshot): Promise<void> {
		await this.tx(async () => {
			for (const table of [
				"task_labels",
				"subtasks",
				"tasks",
				"columns",
				"boards",
				"labels",
				"calendar_events",
				"calendars",
				"templates",
			]) {
				await this.t.execute(`DELETE FROM ${table}`);
			}

			for (const b of snapshot.boards) {
				await this.t.execute(
					"INSERT INTO boards (id, name, color, position, created_at, archived_at, group_name) VALUES ($1,$2,$3,$4,$5,$6,$7)",
					[
						b.id,
						b.name,
						b.color,
						b.position,
						b.createdAt,
						b.archivedAt ?? null,
						b.groupName ?? null,
					],
				);
			}
			for (const c of snapshot.columns) {
				await this.t.execute(
					"INSERT INTO columns (id, board_id, name, position, wip_limit, kind) VALUES ($1,$2,$3,$4,$5,$6)",
					[
						c.id,
						c.boardId,
						c.name,
						c.position,
						c.wipLimit ?? null,
						c.kind ?? null,
					],
				);
			}
			for (const l of snapshot.labels) {
				await this.t.execute(
					"INSERT INTO labels (id, name, color) VALUES ($1,$2,$3)",
					[l.id, l.name, l.color],
				);
			}
			for (const t of snapshot.tasks) {
				await this.t.execute(
					`INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, has_due_time, due_end, recurrence, recurrence_days, recurrence_interval, recurrence_end, recurrence_count, position, created_at, completed_at, archived_at, deleted_at, focus_seconds)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
					[
						t.id,
						t.columnId,
						t.boardId,
						t.title,
						t.description,
						t.priority,
						t.dueDate,
						t.hasDueTime ? 1 : 0,
						t.dueEnd,
						t.recurrence,
						JSON.stringify(t.recurrenceDays ?? []),
						t.recurrenceInterval,
						t.recurrenceEnd,
						t.recurrenceCount,
						t.position,
						t.createdAt,
						t.completedAt,
						t.archivedAt,
						t.deletedAt,
						t.focusSeconds,
					],
				);
				for (const lid of t.labelIds) {
					await this.t.execute(
						"INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
						[t.id, lid],
					);
				}
				for (const st of t.subtasks) {
					await this.t.execute(
						"INSERT INTO subtasks (id, task_id, title, done, position, due_date) VALUES ($1,$2,$3,$4,$5,$6)",
						[
							st.id,
							st.taskId,
							st.title,
							st.done ? 1 : 0,
							st.position,
							st.dueDate,
						],
					);
				}
			}
			for (const c of snapshot.calendars) {
				await this.saveCalendar(c);
			}
			for (const e of snapshot.events) {
				await this.t.execute(
					`INSERT INTO calendar_events (id, calendar_id, uid, title, description, start, "end", all_day)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
					[
						e.id,
						e.calendarId,
						e.uid,
						e.title,
						e.description,
						e.start,
						e.end,
						e.allDay ? 1 : 0,
					],
				);
			}
			for (const t of snapshot.templates) {
				await this.createTemplate(t);
			}
		});
	}

	// backup: export/import JSON (chronos-backup v1, веха 1)
	async exportBackupJson(): Promise<string> {
		const stmts = exportSelectStatements();
		const rows = this.t.selectAll
			? await this.t.selectAll(stmts.map((s) => s.sql))
			: await Promise.all(stmts.map((s) => this.t.select(s.sql)));
		const rowsByTable: Record<string, Array<Record<string, unknown>>> = {};
		stmts.forEach((stmt, i) => {
			rowsByTable[stmt.table] = (rows[i] ?? []) as Array<Record<string, unknown>>;
		});
		return buildBackupJson(rowsByTable);
	}

	async importBackupJson(
		json: string,
		options?: { dryRun?: boolean },
	): Promise<ImportDryRunReport | undefined> {
		// Сухой прогон: валидация + план по таблицам без единого SQL к БД
		// (ни BEGIN, ни DELETE/INSERT, ни quick_check) — только отчёт для UI.
		if (options?.dryRun) {
			return planImportDryRun(json);
		}
		const { truncates, inserts } = generateImportStatements(json);
		// Атомарность обеспечивает tx(): в Tauri-адаптере BEGIN..COMMIT буферизуются
		// и выполняются одним sql_batch (одна транзакция в Rust, rollback при ошибке).
		await this.tx(async () => {
			for (const sql of truncates) await this.t.execute(sql);
			for (const stmt of inserts) await this.t.execute(stmt.sql, stmt.params);
		});
		// Веха 2.7: целостность после restore. Если быстрый чек не «ok» — честная
		// ошибка пользователю (восстановление из pre-import снапшота — вручную).
		const rows = await this.t.select<{ [key: string]: unknown }>("PRAGMA quick_check");
		const verdict = rows?.[0] ? Object.values(rows[0])[0] : undefined;
		if (verdict !== "ok") {
			throw new Error(`integrity check после импорта: ${String(verdict)}`);
		}
	}
}
