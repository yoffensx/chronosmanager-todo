import assert from "node:assert/strict";
import { test } from "node:test";

import { pickQuickCaptureTarget } from "../apps/desktop/src/quick-capture-target";
import type { Board, Column, Task } from "../packages/core/src/types";

function board(id: string, position: number, archivedAt: string | null = null): Board {
	return { id, name: id, color: "#000", position, createdAt: "", groupName: null, archivedAt } as Board;
}

function column(id: string, boardId: string, position: number, kind: Column["kind"] = null): Column {
	return { id, boardId, name: id, position, kind } as Column;
}

function task(id: string, columnId: string): Task {
	return { id, columnId } as Task;
}

const boards = [board("b2", 1), board("b1", 0), board("old", -1, "2026-01-01T00:00:00Z")];
const columns = [
	column("c2", "b1", 1, "done"),
	column("c1", "b1", 0, "todo"),
	column("c9", "b2", 0, null),
];
const tasks = [task("t1", "c1"), task("t2", "c1"), task("t3", "c2")];

test("предпочитаемая доска: todo-колонка, позиция — конец", () => {
	const target = pickQuickCaptureTarget(boards, columns, tasks, "b1");
	assert.deepEqual(target, { boardId: "b1", columnId: "c1", position: 2 });
});

test("без предпочтенной — первая неархивная по position", () => {
	const target = pickQuickCaptureTarget(boards, columns, tasks, null);
	assert.equal(target?.boardId, "b1");
});

test("архивная предпочтенная доска пропускается", () => {
	const target = pickQuickCaptureTarget(boards, columns, tasks, "old");
	assert.equal(target?.boardId, "b1");
});

test("нет todo-колонки — первая по position", () => {
	const target = pickQuickCaptureTarget(boards, columns, tasks, "b2");
	assert.deepEqual(target, { boardId: "b2", columnId: "c9", position: 0 });
});

test("нет досок или колонок — null", () => {
	assert.equal(pickQuickCaptureTarget([], columns, tasks, null), null);
	assert.equal(pickQuickCaptureTarget(boards, [], tasks, null), null);
});
