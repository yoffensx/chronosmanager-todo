import assert from "node:assert/strict";
import { test } from "node:test";

import { BackupService } from "../packages/core/src/backup-service";
import type { SqlTransport } from "../packages/storage/src/sql-common";
import { BaseSqlStorage } from "../packages/storage/src/sql-common";

/**
 * Fake-транспорт как в export-import-runtime.test.ts: in-memory таблицы +
 * интерпретатор DELETE/INSERT. Для dry-run ключевой ассерт — журнал вызовов
 * транспорта пуст: ни BEGIN, ни DELETE/INSERT, ни quick_check.
 */
class FakeSqlStorage extends BaseSqlStorage {
	rows: Record<string, Array<Record<string, unknown>>> = {};
	log: string[] = [];

	protected async openTransport(): Promise<SqlTransport> {
		const self = this;
		return {
			select: async <T>(sql: string): Promise<T> => {
				if (sql.startsWith("PRAGMA quick_check")) {
					self.log.push(sql);
					return [{ quick_check: "ok" }] as T;
				}
				const table = /FROM\s+(\w+)/.exec(sql)?.[1] ?? "";
				self.log.push(`SELECT ${table}`);
				return (self.rows[table] ?? []) as T;
			},
			selectAll: async (queries) =>
				queries.map((q) => {
					const table = /FROM\s+(\w+)/.exec(q)?.[1] ?? "";
					self.log.push(`SELECT ${table}`);
					return self.rows[table] ?? [];
				}),
			execute: async (sql, params) => {
				self.log.push(sql);
				const del = /^DELETE FROM (\w+)\s*;?\s*$/.exec(sql);
				if (del) {
					self.rows[del[1]] = [];
					return;
				}
				const ins = /^INSERT INTO (\w+) \(([^)]*)\) VALUES \(([^)]*)\)$/.exec(sql);
				if (ins) {
					const cols = ins[2].split(",").map((c) => c.trim());
					const values = (params ?? []).map((v) =>
						v === null || v === undefined ? null : v,
					);
					self.rows[ins[1]] = self.rows[ins[1]] ?? [];
					self.rows[ins[1]].push(Object.fromEntries(cols.map((c, i) => [c, values[i]])));
					return;
				}
				if (sql !== "BEGIN" && sql !== "COMMIT" && sql !== "ROLLBACK") {
					throw new Error(`fake transport: неожиданный SQL: ${sql}`);
				}
			},
		};
	}

	override async init(): Promise<void> {
		this.t = await this.openTransport();
	}
}

function seedRows(): Record<string, Array<Record<string, unknown>>> {
	return {
		boards: [{ id: "b1", name: "Dev", color: "#3b82f6", position: 0 }],
		columns: [{ id: "c1", board_id: "b1", name: "To Do", position: 0, kind: "todo" }],
		tasks: [{ id: "t1", board_id: "b1", column_id: "c1", title: "Задача", position: 0 }],
		subtasks: [{ id: "s1", task_id: "t1", title: "Шаг", position: 0, done: 0 }],
		labels: [{ id: "l1", name: "bug", color: "#ef4444" }],
		task_labels: [{ task_id: "t1", label_id: "l1" }],
		task_dependencies: [],
		calendars: [],
		calendar_events: [],
		templates: [],
	};
}

test("dry-run: отчёт по таблицам без единого вызова транспорта", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	storage.rows = seedRows();
	const json = await storage.exportBackupJson();
	const before = JSON.stringify(storage.rows);
	storage.log.length = 0;

	const report = await storage.importBackupJson(json, { dryRun: true });

	assert.equal(report?.dryRun, true);
	assert.equal(report?.totalRows, 6);
	assert.deepEqual(
		Object.fromEntries((report?.tables ?? []).map((t) => [t.table, t.rows])),
		{ boards: 1, columns: 1, tasks: 1, subtasks: 1, labels: 1, task_labels: 1 },
	);
	assert.deepEqual(storage.log, [], "dry-run не должен трогать транспорт");
	assert.equal(JSON.stringify(storage.rows), before);
});

test("dry-run: невалидный бэкап отклоняется до транспорта", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	storage.rows = seedRows();
	storage.log.length = 0;

	await assert.rejects(
		storage.importBackupJson('{"format":"nope","version":1}', { dryRun: true }),
		/backup rejected/,
	);
	assert.deepEqual(storage.log, []);
});

test("dry-run: неизвестная колонка — отказ, как у настоящего импорта", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	const bad = BackupService.createJsonBackup({
		boards: [],
		columns: [],
		tasks: [{ id: "t1", bogus_column: 1 }],
		subtasks: [],
		labels: [],
		task_labels: [],
		task_dependencies: [],
	});

	await assert.rejects(storage.importBackupJson(bad, { dryRun: true }), /неизвестная колонка/);
});

test("dry-run не мешает последующему настоящему импорту", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	storage.rows = seedRows();
	const json = await storage.exportBackupJson();
	storage.rows = { boards: [], columns: [], tasks: [], subtasks: [] };

	const report = await storage.importBackupJson(json, { dryRun: true });
	assert.equal(report?.totalRows, 6);
	assert.deepEqual(storage.rows.tasks, []);

	await storage.importBackupJson(json);
	assert.equal(storage.rows.tasks?.length, 1);
	assert.equal(storage.rows.boards?.length, 1);
});
