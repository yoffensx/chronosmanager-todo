import assert from "node:assert/strict";
import { test } from "node:test";

import { BackupService } from "../packages/core/src/backup-service";
import type { SqlTransport } from "../packages/storage/src/sql-common";
import { BaseSqlStorage } from "../packages/storage/src/sql-common";

/**
 * Fake-транспорт: in-memory «таблицы» + минимальный интерпретатор DELETE/INSERT,
 * порождённого generateImportStatements. Достаточно для round-trip-оркестрации
 * BaseSqlStorage.exportBackupJson/importBackupJson без реальной SQLite.
 */
class FakeSqlStorage extends BaseSqlStorage {
	rows: Record<string, Array<Record<string, unknown>>> = {};
	log: string[] = [];
	/** Ответ PRAGMA quick_check: "ok" по умолчанию; для fail-теста — иное. */
	quickCheckVerdict: string = "ok";

	protected async openTransport(): Promise<SqlTransport> {
		const self = this;
		return {
			select: async <T>(sql: string): Promise<T> => {
				if (sql.startsWith("PRAGMA quick_check")) {
					self.log.push(sql);
					return [{ quick_check: self.quickCheckVerdict }] as T;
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

	// Базовый init делает ALTER/seed — фейку нужно только открыть транспорт.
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

test("оркестрация: exportBackupJson валиден и содержит строки всех таблиц", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	(storage as unknown as FakeSqlStorage).rows = seedRows();
	const json = await storage.exportBackupJson();
	const parsed = BackupService.parseBackup(json);
	assert.ok(parsed.ok, `parseBackup отказал: ${!parsed.ok ? parsed.error : ""}`);
	if (parsed.ok) {
		assert.equal(parsed.payload.boards.length, 1);
		assert.equal(parsed.payload.tasks.length, 1);
		assert.deepEqual(parsed.payload.task_labels, [{ task_id: "t1", label_id: "l1" }]);
	}
});

test("оркестрация: importBackupJson атомарен — BEGIN, DELETE в обратном порядке, INSERT, COMMIT", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	const json = BackupService.createJsonBackup({
		boards: [{ id: "b2", name: "Imported", color: "#22c55e", position: 0 }],
		columns: [{ id: "c9", board_id: "b2", name: "To Do", position: 0, kind: "todo" }],
		tasks: [{ id: "t9", board_id: "b2", column_id: "c9", title: "Импорт", position: 0 }],
		subtasks: [],
		labels: [],
		task_labels: [],
		task_dependencies: [],
	});

	await storage.importBackupJson(json);

	const begins = storage.log.filter((x) => x === "BEGIN");
	const commits = storage.log.filter((x) => x === "COMMIT");
	assert.equal(begins.length, 1, "ровно одна транзакция");
	assert.equal(commits.length, 1, "COMMIT после успешной работы");
	assert.equal(storage.log.indexOf("BEGIN"), 0, "BEGIN первым");
	assert.equal(
		storage.log[storage.log.length - 1],
		"PRAGMA quick_check",
		"quick_check после COMMIT (веха 2.7)",
	);
	assert.equal(
		storage.log.indexOf("DELETE FROM templates") < storage.log.indexOf("DELETE FROM boards"),
		true,
		"DELETE дети раньше родителей",
	);
	assert.equal(storage.rows.boards?.length, 1, "board вставлена");
	assert.equal(storage.rows.boards?.[0]?.name, "Imported");
	assert.equal(storage.rows.tasks?.[0]?.title, "Импорт");
});

test("оркестрация: round-trip export -> import -> export идентичен по данным", async () => {
	const source = new FakeSqlStorage();
	await source.init();
	source.rows = seedRows();
	const backup = await source.exportBackupJson();

	const target = new FakeSqlStorage();
	await target.init();
	await target.importBackupJson(backup);
	const restored = await target.exportBackupJson();

	const a = BackupService.parseBackup(backup);
	const b = BackupService.parseBackup(restored);
	assert.ok(a.ok && b.ok);
	if (a.ok && b.ok) {
		for (const table of [
			"boards",
			"columns",
			"tasks",
			"subtasks",
			"labels",
			"task_labels",
		] as const) {
			assert.deepEqual(
				b.payload[table],
				a.payload[table],
				`таблица ${table} не совпала после переезда`,
			);
		}
	}
});

test("оркестрация: невалидный бэкап отклоняется до любых DELETE", async () => {
	const storage = new FakeSqlStorage();
	await storage.init();
	storage.rows = seedRows();
	await assert.rejects(
		() => storage.importBackupJson("{ битый json"),
		/backup rejected/,
	);
	assert.equal(
		storage.log.includes("BEGIN"),
		false,
		"транзакция не открывалась — данные не тронуты",
	);
	assert.equal(storage.rows.boards?.length, 1, "данные остались на месте");
});

test("оркестрация: quick_check после COMMIT — ok проходит, не-ok = честный throw", async () => {
	const bundle = BackupService.createJsonBackup({
		boards: [{ id: "b3", name: "Ok", color: "#3b82f6", position: 0 }],
		columns: [],
		tasks: [],
		subtasks: [],
		labels: [],
		task_labels: [],
		task_dependencies: [],
	});

	const okStorage = new FakeSqlStorage();
	await okStorage.init();
	await okStorage.importBackupJson(bundle);
	assert.equal(
		okStorage.log.includes("COMMIT"),
		true,
		`COMMIT был до quick_check; лог: ${JSON.stringify(okStorage.log)}`,
	);
	assert.equal(okStorage.log.includes("PRAGMA quick_check"), true);

	const badStorage = new FakeSqlStorage();
	await badStorage.init();
	badStorage.quickCheckVerdict = "corrupted";
	await assert.rejects(
		() => badStorage.importBackupJson(bundle),
		/integrity check после импорта/,
	);
	assert.equal(badStorage.log.includes("COMMIT"), true, "данные уже применены");
});
