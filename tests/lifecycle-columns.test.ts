import assert from "node:assert/strict";
import { test } from "node:test";

import { lifecycleRepairPlan } from "../packages/storage/src/sql-common";

// Ремонт одной доски до полного жизненного цикла (ADR-0006): чистая функция
// lifecycleRepairPlan — план INSERT'ов недостающих kind-колонок + итоговый
// порядок существующих. Раскладка healthy-досок не меняется.

function col(id: string, kind: string | null, position = 0) {
	return { id, board_id: "b1", name: kind ?? `custom-${id}`, position, kind };
}

test("полный набор kind-ролей — план пуст, порядок не тронут", () => {
	const rows = [
		col("c1", "todo", 0),
		col("c2", "ready", 1),
		col("c3", "in_progress", 2),
		col("c4", "blocked", 3),
		col("c5", "done", 4),
	];
	const plan = lifecycleRepairPlan(rows);
	assert.equal(plan.inserts.length, 0);
	assert.deepEqual(plan.orderedIds, ["c1", "c2", "c3", "c4", "c5"]);
});

test("старое трио todo/in_progress/done — вставляются Ready и Blocked", () => {
	const rows = [
		col("c1", "todo", 0),
		col("c2", "in_progress", 1),
		col("c3", "done", 2),
	];
	const plan = lifecycleRepairPlan(rows);
	assert.deepEqual(
		plan.inserts.map((c) => c.kind),
		["ready", "blocked"],
	);
	assert.deepEqual(
		plan.inserts.map((c) => c.name),
		["Ready", "Blocked"],
	);
	assert.deepEqual(plan.orderedIds, [
		"c1",
		plan.inserts[0].id,
		"c2",
		plan.inserts[1].id,
		"c3",
	]);
});

test("дубликат kind-роли уходит в хвост, канонический слот занимает первый", () => {
	const rows = [
		col("c1", "todo", 0),
		col("c2", "in_progress", 1),
		col("c3", "in_progress", 2),
		col("c4", "done", 3),
	];
	const plan = lifecycleRepairPlan(rows);
	assert.equal(plan.inserts.length, 2); // ready + blocked
	assert.deepEqual(plan.orderedIds, [
		"c1",
		plan.inserts[0].id,
		"c2",
		plan.inserts[1].id,
		"c4",
		"c3",
	]);
});

test("custom-колонки сохраняют относительный порядок в хвосте", () => {
	const rows = [
		col("c1", "todo", 0),
		col("cX", null, 1),
		col("cY", null, 2),
		col("c3", "done", 3),
	];
	const plan = lifecycleRepairPlan(rows);
	assert.equal(plan.inserts.length, 3); // ready + in_progress + blocked
	assert.deepEqual(plan.orderedIds, [
		"c1",
		plan.inserts[0].id,
		plan.inserts[1].id,
		plan.inserts[2].id,
		"c3",
		"cX",
		"cY",
	]);
});

test("пустая доска получает все пять канонических колонок", () => {
	const plan = lifecycleRepairPlan([]);
	assert.deepEqual(
		plan.inserts.map((c) => c.kind),
		["todo", "ready", "in_progress", "blocked", "done"],
	);
	assert.deepEqual(
		plan.orderedIds,
		plan.inserts.map((c) => c.id),
	);
});
