import assert from "node:assert/strict";
import { test } from "node:test";

import {
	buildBackupJson,
	exportSelectStatements,
	generateImportStatements,
} from "../packages/storage/src/export-import-sql";
import { BackupService } from "../packages/core/src/backup-service";
import { TABLE_ORDER } from "../packages/core/src/export-tables";

function bundleJson(): string {
	return BackupService.createJsonBackup({
		boards: [
			{
				id: "b1",
				name: "Dev",
				color: "#3b82f6",
				position: 0,
				created_at: "2026-10-01T00:00:00Z",
				updated_at: "2026-10-01T00:00:00Z",
			},
		],
		columns: [{ id: "c1", board_id: "b1", name: "To Do", position: 0, kind: "todo" }],
		tasks: [
			{
				id: "t1",
				board_id: "b1",
				column_id: "c1",
				title: "Первая",
				position: 0,
				priority: "high",
				created_at: "2026-10-02T00:00:00Z",
			},
		],
		subtasks: [{ id: "s1", task_id: "t1", title: "Шаг", position: 0, done: 0 }],
		labels: [{ id: "l1", name: "bug", color: "#ef4444" }],
		task_labels: [{ task_id: "t1", label_id: "l1" }],
		task_dependencies: [],
	});
}

test("exportSelectStatements: 10 SELECT-ов в порядке TABLE_ORDER, без фильтров", () => {
	const stmts = exportSelectStatements();
	assert.equal(stmts.length, TABLE_ORDER.length);
	assert.deepEqual(
		stmts.map((s) => s.table),
		[...TABLE_ORDER],
	);
	for (const s of stmts) {
		assert.equal(s.sql, `SELECT * FROM ${s.table}`);
	}
});

test("buildBackupJson: батч-выборка собирается в валидный бандл с маркером формата", () => {
	const rows = { boards: [{ id: "b1", name: "Dev" }], tasks: [], columns: [] };
	const json = buildBackupJson(rows);
	const raw = JSON.parse(json) as Record<string, unknown>;
	assert.equal(raw.format, "chronos-backup");
	assert.equal(raw.version, 1);
	assert.equal((raw.boards as unknown[]).length, 1);
});

test("generateImportStatements: DELETE в обратном порядке + параметризованные INSERT", () => {
	const plan = generateImportStatements(bundleJson());
	assert.deepEqual(
		plan.truncates,
		[...TABLE_ORDER].reverse().map((t) => `DELETE FROM ${t}`),
	);
	const insert = plan.inserts.find((i) => i.sql.startsWith("INSERT INTO boards"));
	assert.ok(insert, "INSERT INTO boards отсутствует");
	assert.match(insert.sql, /^INSERT INTO boards \([a-z_,]+\)\ VALUES \(\$1(,\$\d+)*\)$/);
	assert.equal(insert.params.length, (insert.sql.match(/\$\d+/g) ?? []).length);
	// Значения не интерполируются в текст запроса — только плейсхолдеры.
	assert.doesNotMatch(insert.sql, /Dev|b1/);
});

test("generateImportStatements: строка с подмножеством колонок — INSERT только по ним", () => {
	const plan = generateImportStatements(bundleJson());
	const labels = plan.inserts.filter((i) => i.sql.startsWith("INSERT INTO labels"));
	assert.equal(labels.length, 1);
	assert.equal(labels[0]?.sql, "INSERT INTO labels (color,id,name) VALUES ($1,$2,$3)");
	assert.deepEqual(labels[0]?.params, ["#ef4444", "l1", "bug"]);
});

test("generateImportStatements: unknown column и битый бэкап — fail-closed throw", () => {
	const raw = JSON.parse(bundleJson()) as Record<string, unknown>;
	raw.boards = [{ id: "b1", hacked: true }];
	assert.throws(() => generateImportStatements(JSON.stringify(raw)), /hacked/);
	assert.throws(() => generateImportStatements("{не json"), /backup rejected/);
	const empty = generateImportStatements(
		BackupService.createJsonBackup({
			boards: [],
			columns: [],
			tasks: [],
			subtasks: [],
			labels: [],
			task_labels: [],
			task_dependencies: [],
		}),
	);
	assert.equal(empty.inserts.length, 0, "пустой бандл не даёт INSERT");
});
