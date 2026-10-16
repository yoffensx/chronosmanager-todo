import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
	BackupService,
	type FullBackupPayload,
} from "../packages/core/src/backup-service";
import {
	BACKUP_FORMAT,
	BACKUP_VERSION,
	REQUIRED_TABLES,
	RUNTIME_TABLES,
	TABLE_COLUMNS,
	TABLE_ORDER,
} from "../packages/core/src/export-tables";

// --- фикстура -------------------------------------------------------------

function fixtureRows(): FullBackupPayload {
	return {
		version: BACKUP_VERSION,
		timestamp: "2026-10-16T12:00:00.000Z",
		boards: [
			{
				id: "b1",
				name: "Dev",
				color: "#3b82f6",
				position: 0,
				created_at: "2026-10-01T00:00:00Z",
				archived_at: null,
				group_name: null,
				updated_at: "2026-10-01T00:00:00Z",
				is_active: 1,
			},
		],
		columns: [
			{ id: "c1", board_id: "b1", name: "To Do", position: 0, wip_limit: null, kind: "todo" },
			{ id: "c2", board_id: "b1", name: "Done", position: 1, wip_limit: null, kind: "done" },
		],
		tasks: [
			{
				id: "t1",
				board_id: "b1",
				column_id: "c1",
				title: "Первая",
				description: null,
				priority: "high",
				due_date: "2026-10-20",
				position: 0,
				created_at: "2026-10-02T00:00:00Z",
				completed_at: null,
				deleted_at: null,
				archived_at: null,
				has_due_time: 0,
				due_end: null,
				recurrence: null,
				recurrence_days: null,
				recurrence_interval: null,
				recurrence_end: null,
				recurrence_count: null,
				dependency_ids: null,
				focus_seconds: 0,
				updated_at: "2026-10-02T00:00:00Z",
			},
			{
				id: "t2",
				board_id: "b1",
				column_id: "c2",
				title: "Вторая",
				description: null,
				priority: "medium",
				due_date: null,
				position: 0,
				created_at: "2026-10-03T00:00:00Z",
				completed_at: null,
				deleted_at: null,
				archived_at: null,
				has_due_time: 0,
				due_end: null,
				recurrence: null,
				recurrence_days: null,
				recurrence_interval: null,
				recurrence_end: null,
				recurrence_count: null,
				dependency_ids: null,
				focus_seconds: 0,
				updated_at: "2026-10-03T00:00:00Z",
			},
		],
		subtasks: [{ id: "s1", task_id: "t1", title: "Шаг", position: 0, done: 0, due_date: null }],
		labels: [
			{ id: "l1", name: "bug", color: "#ef4444" },
			{ id: "l2", name: "feat", color: "#22c55e" },
		],
		task_labels: [{ task_id: "t1", label_id: "l1" }],
		task_dependencies: [{ task_id: "t2", depends_on_id: "t1", created_at: "2026-10-03T00:00:00Z" }],
		calendars: [
			{
				id: "cal1",
				name: "Work",
				color: "#a855f7",
				source: "google",
				url: null,
				google_calendar_id: "g1",
				last_synced_at: null,
				updated_at: "2026-10-01T00:00:00Z",
			},
		],
		calendar_events: [
			{
				id: "e1",
				calendar_id: "cal1",
				uid: "u1",
				title: "Синк",
				start: "2026-10-16T10:00:00Z",
				all_day: 0,
				description: null,
			},
		],
		templates: [
			{
				id: "tpl1",
				name: "Sprint",
				kind: "board",
				payload: "{}",
				created_at: "2026-10-01T00:00:00Z",
				updated_at: "2026-10-01T00:00:00Z",
			},
		],
	};
}

// --- round-trip -----------------------------------------------------------

test("round-trip: createJsonBackup -> parseBackup -> строки совпадают по всем 10 таблицам", () => {
	const source = fixtureRows();
	const json = BackupService.createJsonBackup(source);
	const parsed = BackupService.parseBackup(json);
	assert.ok(parsed.ok, `parseBackup отказал: ${!parsed.ok ? parsed.error : ""}`);
	if (!parsed.ok) return;

	for (const table of TABLE_ORDER) {
		const before = (source as unknown as Record<string, unknown>)[table];
		const after: unknown = (parsed.payload as unknown as Record<string, unknown>)[table];
		assert.deepEqual(after ?? [], before ?? [], `таблица ${table} не совпала после round-trip`);
	}
});

test("createJsonBackup: бандл помечен format=chronos-backup и version=1", () => {
	const raw = JSON.parse(BackupService.createJsonBackup(fixtureRows())) as Record<string, unknown>;
	assert.equal(raw.format, BACKUP_FORMAT);
	assert.equal(raw.version, BACKUP_VERSION);
});

test("importPlan: FK-порядок (boards первым), пустые таблицы отфильтрованы", () => {
	const parsed = BackupService.parseBackup(BackupService.createJsonBackup(fixtureRows()));
	assert.ok(parsed.ok);
	if (!parsed.ok) return;
	const plan = BackupService.importPlan(parsed.payload);
	assert.equal(plan[0]?.table, "boards");
	const tables = plan.map((p) => p.table);
	assert.ok(tables.indexOf("columns") < tables.indexOf("tasks"), "columns раньше tasks");
	assert.ok(tables.indexOf("tasks") < tables.indexOf("subtasks"), "tasks раньше subtasks");
	assert.ok(tables.indexOf("calendars") < tables.indexOf("calendar_events"));
	assert.equal(tables.includes("templates"), true);
});

// --- валидация (fail-closed) ---------------------------------------------

function parseOf(mutate: (obj: Record<string, unknown>) => Record<string, unknown>) {
	const raw = JSON.parse(BackupService.createJsonBackup(fixtureRows())) as Record<string, unknown>;
	return BackupService.parseBackup(JSON.stringify(mutate(raw)));
}

test("валидация: битый JSON и не-объект отклоняются", () => {
	const bad = BackupService.parseBackup("{не json");
	assert.equal(bad.ok, false);
	if (!bad.ok) assert.match(bad.error, /JSON/);
	const arr = BackupService.parseBackup("[]");
	assert.equal(arr.ok, false);
});

test("валидация: неизвестный format и неверная version отклоняются", () => {
	const fmt = parseOf((o) => ({ ...o, format: "alien-backup" }));
	assert.equal(fmt.ok, false);
	const ver = parseOf((o) => ({ ...o, version: 999 }));
	assert.equal(ver.ok, false);
});

test("валидация: отсутствующая обязательная таблица и не-массив отклоняются", () => {
	const noBoards = parseOf((o) => {
		const copy = { ...o };
		delete copy.boards;
		return copy;
	});
	assert.equal(noBoards.ok, false);
	if (!noBoards.ok) assert.match(noBoards.error, /boards/);
	const notArray = parseOf((o) => ({ ...o, subtasks: "все задачи" }));
	assert.equal(notArray.ok, false);
});

test("валидация: строка-не-объект и неизвестная колонка отклоняются", () => {
	const rowArr = parseOf((o) => ({ ...o, labels: ["bug"] }));
	assert.equal(rowArr.ok, false);
	const extra = parseOf((o) => ({
		...o,
		boards: [{ ...(o.boards as Array<Record<string, unknown>>)[0], hacked: 1 }],
	}));
	assert.equal(extra.ok, false);
	if (!extra.ok) assert.match(extra.error, /hacked/);
});

// --- markdown-экспорт ------------------------------------------------------

import type { Board, Column, Task } from "../packages/core/src/types";
import { isActiveTask } from "../packages/core/src/types";

function mdTask(overrides: Partial<Task> & { id: string; columnId: string }): Task {
	return {
		id: overrides.id,
		columnId: overrides.columnId,
		boardId: overrides.boardId ?? "b1",
		title: overrides.title ?? "Задача",
		description: overrides.description ?? "",
		priority: overrides.priority ?? "medium",
		dueDate: null,
		hasDueTime: false,
		dueEnd: null,
		recurrence: "none",
		recurrenceDays: [],
		recurrenceInterval: 1,
		recurrenceEnd: null,
		recurrenceCount: null,
		position: overrides.position ?? 0,
		createdAt: "2026-10-01T00:00:00Z",
		completedAt: overrides.completedAt ?? null,
		archivedAt: overrides.archivedAt ?? null,
		deletedAt: overrides.deletedAt ?? null,
		focusSeconds: 0,
		labelIds: [],
		subtasks: overrides.subtasks ?? [],
	};
}

test("markdown-экспорт: активный срез, статус из колонки, чекбоксы подзадач, разделитель", () => {
	const boards: Board[] = [
		{ id: "b1", name: "Dev", color: "#3b82f6", position: 0, createdAt: "", groupName: null, archivedAt: null },
		{ id: "b2", name: "Home", color: "#22c55e", position: 1, createdAt: "", groupName: null, archivedAt: null },
	];
	const columns: Column[] = [
		{ id: "c1", boardId: "b1", name: "To Do", position: 0, kind: "todo" },
		{ id: "c2", boardId: "b1", name: "Done", position: 1, kind: "done" },
		{ id: "c3", boardId: "b2", name: "To Do", position: 0, kind: "todo" },
	];
	const tasks: Task[] = [
		mdTask({ id: "t1", columnId: "c1", title: "Первая", priority: "high", position: 0,
			subtasks: [{ id: "s1", taskId: "t1", title: "Готовый шаг", done: true, position: 0, dueDate: null },
				{ id: "s2", taskId: "t1", title: "Открытый шаг", done: false, position: 1, dueDate: null }] }),
		mdTask({ id: "t2", columnId: "c2", title: "Завершённая", position: 0 }),
		mdTask({ id: "t3", columnId: "c1", title: "Удалённая", position: 1, deletedAt: "2026-10-15T00:00:00Z" }),
		mdTask({ id: "t4", columnId: "c3", title: "Домашняя", boardId: "b2", position: 0 }),
	];

	const markdown = BackupService.exportAllBoardsToMarkdown({ boards, columns, tasks });

	assert.match(markdown, /board_id: "b1"/);
	assert.match(markdown, /# Dev/);
	assert.match(markdown, /### \[high\] Первая/);
	assert.match(markdown, /- \*\*Статус:\*\* To Do/);
	assert.match(markdown, /- \[x\] Готовый шаг/);
	assert.match(markdown, /- \[ \] Открытый шаг/);
	assert.match(markdown, /### \[medium\] Завершённая/);
	assert.match(markdown, /- \*\*Статус:\*\* Done/);
	assert.doesNotMatch(markdown, /Удалённая/, "soft-deleted не входит в активный срез");
	assert.match(markdown, /# Home/);
	assert.match(markdown, /### \[medium\] Домашняя/);
	const hrCount = (markdown.match(/^---$/gm) ?? []).length;
	assert.ok(hrCount >= 4, `frontmatter+разделители: hr >= 4, фактически ${hrCount}`);
});

// --- контракт со схемой ----------------------------------------------------

test("контракт: TABLE_COLUMNS байт-в-байт соответствует sql-whitelist.json", () => {
	const wlPath = path.resolve(process.cwd(), "packages/db-schema/sql-whitelist.json");
	const whitelist = JSON.parse(fs.readFileSync(wlPath, "utf-8")) as {
		tables: Record<string, string[]>;
	};
	for (const table of TABLE_ORDER) {
		const canonical = [...TABLE_COLUMNS[table]].sort();
		const actual = [...(whitelist.tables[table] ?? [])].sort();
		assert.deepEqual(
			canonical,
			actual,
			`колонки ${table} разошлись с packages/db-schema — обнови export-tables.ts`,
		);
	}
});

test("контракт: runtime-таблицы никогда не экспортируются", () => {
	for (const rt of RUNTIME_TABLES) {
		assert.equal(
			(TABLE_ORDER as readonly string[]).includes(rt),
			false,
			`${rt} попал в экспорт`,
		);
	}
	for (const req of REQUIRED_TABLES) {
		assert.equal((TABLE_ORDER as readonly string[]).includes(req), true);
	}
});
