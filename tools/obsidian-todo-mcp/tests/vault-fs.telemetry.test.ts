import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { VaultFS } from "../dist/adapters/vault-fs.js";

const TASK_WITH_TELEMETRY = `---
id: task-telemetry-1
project: TelemetryProject
column: In Progress
priority: high
tokens_in: 12500
tokens_out: 1800
cost_est: 0.0645
duration_sec: 42.5
---
# Task with telemetry

Some task description.

## Чеклист реализации

- [ ] Step 1
- [ ] Step 2
`;

const SIMPLE_TASK = `---
id: task-simple-1
project: TelemetryProject
column: In Progress
priority: medium
---
# Simple Task

Task description without telemetry yet.

## Чеклист реализации

- [ ] Step 1
`;

async function makeTmpVault(): Promise<string> {
	const dir = await mkdtemp(path.join(tmpdir(), "obsidian-telemetry-"));
	const projectsDir = path.join(
		dir,
		"Projects",
		"TelemetryProject",
		"In Progress",
	);
	await mkdir(projectsDir, { recursive: true });
	await writeFile(
		path.join(projectsDir, "Task Telemetry.md"),
		TASK_WITH_TELEMETRY,
		"utf-8",
	);
	await writeFile(
		path.join(projectsDir, "Task Simple.md"),
		SIMPLE_TASK,
		"utf-8",
	);
	return dir;
}

let cleanupDir: string | null = null;
afterEach(async () => {
	if (cleanupDir) {
		await rm(cleanupDir, { recursive: true, force: true });
		cleanupDir = null;
	}
});

describe("VaultFS telemetry support", () => {
	it("reads telemetry fields from task frontmatter", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		const task = await vault.findTaskById("task-telemetry-1");
		assert.ok(task, "Task should be found");
		assert.equal(task.tokens_in, 12500);
		assert.equal(task.tokens_out, 1800);
		assert.equal(task.cost_est, 0.0645);
		assert.equal(task.duration_sec, 42.5);
	});

	it("updateTask updates telemetry in frontmatter", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		await vault.updateTask("task-simple-1", {
			tokens_in: 5000,
			tokens_out: 1200,
			cost_est: 0.033,
			duration_sec: 15.2,
		});

		const updated = await vault.findTaskById("task-simple-1");
		assert.ok(updated, "Task should exist");
		assert.equal(updated.tokens_in, 5000);
		assert.equal(updated.tokens_out, 1200);
		assert.equal(updated.cost_est, 0.033);
		assert.equal(updated.duration_sec, 15.2);
	});

	it("finalizeTask records telemetry and auto-calculates cost_est if missing", async () => {
		cleanupDir = await makeTmpVault();
		const vault = new VaultFS(cleanupDir);

		// Mark subtask done before finalizing (or use force)
		await vault.updateSubtask("task-simple-1", "1", true);

		// tokens_in: 100,000 ($3/M = $0.30), tokens_out: 20,000 ($15/M = $0.30) => total cost = $0.60
		const finalized = await vault.finalizeTask(
			"task-simple-1",
			"Everything completed successfully",
			{
				tokens_in: 100000,
				tokens_out: 20000,
				duration_sec: 35.0,
			},
		);

		assert.equal(finalized.column, "Done");
		assert.equal(finalized.tokens_in, 100000);
		assert.equal(finalized.tokens_out, 20000);
		assert.equal(finalized.cost_est, 0.6);
		assert.equal(finalized.duration_sec, 35.0);

		// Check markdown file content in Done folder
		assert.ok(finalized.filePath, "finalized task must have filePath");
		const content = await readFile(finalized.filePath, "utf-8");
		assert.match(content, /tokens_in: 100000/);
		assert.match(content, /tokens_out: 20000/);
		assert.match(content, /cost_est: 0\.6/);
		assert.match(content, /duration_sec: 35/);
		assert.match(content, /## Метаданные завершения \(Телеметрия\)/);
		assert.match(content, /\*\*Tokens In:\*\* 100,000/);
		assert.match(content, /\*\*Tokens Out:\*\* 20,000/);
		assert.match(content, /\*\*Cost Est:\*\* \$0\.6000/);
		assert.match(content, /\*\*Duration:\*\* 35s/);
	});
});
