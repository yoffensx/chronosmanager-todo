import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { VaultFS } from "../dist/adapters/vault-fs.js";

// Регрессия: чеклист-подзадачи получают последовательные id ("1", "2", ...),
// одинаковые у разных карточек. Поэтому резолв подзадачи обязан быть ограничен
// задачей (taskId) — иначе updateSubtask("1", done) отмечает чужую карточку
// (первую попавшуюся в порядке обхода vault).

const TASK_TEMPLATE = (id: string, title: string): string => `---
id: ${id}
project: DemoProject
column: In Progress
priority: high
---
# ${title}

## Чеклист реализации

- [ ] Step one
- [ ] Step two
`;

async function makeTmpVault(): Promise<string> {
	const dir = await mkdtemp(path.join(tmpdir(), "obsidian-todo-"));
	const projectsDir = path.join(dir, "Projects", "DemoProject", "In Progress");
	await mkdir(projectsDir, { recursive: true });
	await writeFile(
		path.join(projectsDir, "Task A.md"),
		TASK_TEMPLATE("task-a", "Task A"),
		"utf-8",
	);
	await writeFile(
		path.join(projectsDir, "Task B.md"),
		TASK_TEMPLATE("task-b", "Task B"),
		"utf-8",
	);
	return dir;
}

let cleanupDir: string | null = null;
afterEach(async () => {
	if (cleanupDir) {
		await rm(cleanupDir, {
			recursive: true,
			force: true,
			maxRetries: 5,
			retryDelay: 100,
		});
		cleanupDir = null;
	}
});

describe("VaultFS subtask scoping", () => {
	it("updateSubtask(taskId, subId, done) touches only the scoped task", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		const taskA = await vault.findTaskById("task-a");
		const taskB = await vault.findTaskById("task-b");
		assert.ok(taskA && taskB);
		// Коллизия воспроизведена: у обеих карточек подзадача с id "1"
		assert.equal(taskA.subtasks[0].id, "1");
		assert.equal(taskB.subtasks[0].id, "1");

		await vault.updateSubtask(taskB.id, "1", true);

		const afterA = await vault.findTaskById("task-a");
		const afterB = await vault.findTaskById("task-b");
		assert.equal(
			afterA?.subtasks[0].done,
			false,
			"чужая карточка не должна меняться",
		);
		assert.equal(afterB?.subtasks[0].done, true);
		assert.equal(afterA?.subtasks[1].done, false);
	});

	it("deleteSubtask(taskId, subId) removes only from the scoped task", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		const taskA = await vault.findTaskById("task-a");
		const taskB = await vault.findTaskById("task-b");
		assert.ok(taskA && taskB);

		await vault.deleteSubtask(taskB.id, "1");

		const afterA = await vault.findTaskById("task-a");
		const afterB = await vault.findTaskById("task-b");
		assert.equal(
			afterA?.subtasks.length,
			2,
			"чужая карточка не должна меняться",
		);
		assert.equal(afterB?.subtasks.length, 1);
		assert.equal(afterB?.subtasks[0].title, "Step two");
	});

	it("updateSubtask with unknown subtask id inside task fails without touching others", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		await assert.rejects(
			() => vault.updateSubtask("task-b", "99", true),
			/Subtask not found/,
		);

		const afterA = await vault.findTaskById("task-a");
		assert.equal(afterA?.subtasks[0].done, false);
	});

	it("finalizeTask throws IncompleteSubtasksError when subtasks are incomplete without force", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		await assert.rejects(
			() => vault.finalizeTask("task-a", "Premature finish attempt"),
			/IncompleteSubtasksError/,
		);

		const taskA = await vault.findTaskById("task-a");
		assert.equal(taskA?.column, "In Progress");
	});

	it("finalizeTask succeeds when force: true is passed", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		const finalized = await vault.finalizeTask(
			"task-a",
			"Force completed",
			undefined,
			undefined,
			true,
		);
		assert.equal(finalized.column, "Done");
	});

	it("updateTask throws IncompleteSubtasksError when moving to Done without force", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		await assert.rejects(
			() => vault.updateTask("task-b", { column: "Done" }),
			/IncompleteSubtasksError/,
		);

		const taskB = await vault.findTaskById("task-b");
		assert.equal(taskB?.column, "In Progress");
	});

	it("updateTask succeeds moving to Done when force: true is provided", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		const updated = await vault.updateTask("task-b", {
			column: "Done",
			force: true,
		});
		assert.equal(updated.column, "Done");
	});
});
