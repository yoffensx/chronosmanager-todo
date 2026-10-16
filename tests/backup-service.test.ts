import assert from "node:assert/strict";
import test from "node:test";
import { BackupService } from "../packages/core/src/backup-service.ts";

test("BackupService — Full JSON round-trip export and dry-run import", () => {
	const sampleData = {
		boards: [{ id: "b1", name: "Main Board" }],
		columns: [
			{ id: "c1", board_id: "b1", name: "To Do" },
			{ id: "c2", board_id: "b1", name: "Done" },
		],
		tasks: [
			{ id: "t1", board_id: "b1", column_id: "c1", title: "Task 1", priority: "high" },
			{ id: "t2", board_id: "b1", column_id: "c2", title: "Task 2", priority: "low" },
		],
		subtasks: [
			{ id: "st1", task_id: "t1", title: "Subtask 1.1", done: false },
			{ id: "st2", task_id: "t2", title: "Subtask 2.1", done: true },
		],
		labels: [{ id: "l1", name: "Bug", color: "#ff0000" }],
		task_labels: [{ task_id: "t1", label_id: "l1" }],
		// Контракт v1: task_dependencies обязательны (миграция 0014, задача e22d2f16)
		task_dependencies: [],
	};

	// 1. Export JSON
	const jsonDump = BackupService.createJsonBackup(sampleData);
	assert.ok(jsonDump.length > 50);

	// 2. Plan Dry-Run import with partial conflicts
	const existingIds = new Set(["t1"]);
	const report = BackupService.planImport(jsonDump, existingIds, true);

	assert.strictEqual(report.dry_run, true);
	assert.strictEqual(report.boards_imported, 1);
	assert.strictEqual(report.tasks_imported, 2);
	assert.strictEqual(report.subtasks_imported, 2);
	assert.strictEqual(report.conflicts.length, 1);
	assert.strictEqual(report.conflicts[0].id, "t1");
});

test("BackupService — Markdown export with YAML frontmatter", () => {
	const board = { id: "b1", name: "Alpha Project", description: "Test Project" };
	const tasks = [
		{
			id: "t1",
			title: "Build Auth",
			priority: "urgent",
			status: "In Progress",
			subtasks: [
				{ id: "st1", title: "Setup OAuth", done: true },
				{ id: "st2", title: "Test DPAPI", done: false },
			],
		},
	];

	const md = BackupService.exportBoardToMarkdown(board, tasks);
	assert.ok(md.includes('board_id: "b1"'));
	assert.ok(md.includes("# Alpha Project"));
	assert.ok(md.includes("### [urgent] Build Auth"));
	assert.ok(md.includes("- [x] Setup OAuth"));
	assert.ok(md.includes("- [ ] Test DPAPI"));
});
