import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	extractTaskSummary,
	formatDate,
	generateModuleChangelogContent,
	generateVaultChangelogContent,
	isTaskForModule,
	syncAllChangelogs,
} from "../dist/adapters/changelog.js";
import type { Task } from "../dist/core/types.js";

describe("Changelog Adapter Unit Tests", () => {
	const mockTasks: Task[] = [
		{
			id: "task-1",
			project: "argus-bot",
			column: "Done",
			status: "Done",
			title: "[android-farm] Fix ADB multi-device reconnection daemon",
			description:
				"Task description\n\n## Результаты реализации\n- Stabilized ADB bridge.\n- Added heartbeat polling.\n\n## Метаданные завершения (Git)\n- **Коммит:** `abc1234`",
			priority: "high",
			labels: ["android", "daemon"],
			subtasks: [],
			created_at: "2026-09-24T10:00:00.000Z",
			completed_at: "2026-09-25T14:30:00.000Z",
			due_date: null,
			submodule: "android-farm",
			position: 0,
		},
		{
			id: "task-2",
			project: "athena-brain",
			column: "Done",
			status: "Done",
			title: "[hermes] Implement semantic search with pgvector",
			description:
				"Integrate vector embeddings.\n\n## Summary\n- Created pgvector schema\n- Optimized index lookups",
			priority: "critical",
			labels: ["rag", "hermes"],
			subtasks: [],
			created_at: "2026-09-23T08:00:00.000Z",
			completed_at: "2026-09-24T16:00:00.000Z",
			due_date: null,
			submodule: "hermes",
			position: 1,
		},
		{
			id: "task-3",
			project: "aegis-platform",
			column: "Done",
			status: "Done",
			title: "[hephaestus] Add changelog sync tool to obsidian-todo-mcp",
			description:
				"Automated changelog generation across repositories.\n\n## Отчёт о реализации\n- Added changelog adapter\n- Added sync_changelog tool",
			priority: "high",
			labels: ["mcp", "tools"],
			subtasks: [],
			created_at: "2026-09-26T00:00:00.000Z",
			completed_at: "2026-09-26T01:00:00.000Z",
			due_date: null,
			submodule: "hephaestus",
			position: 2,
		},
	];

	it("formatDate handles ISO strings and nulls", () => {
		assert.equal(formatDate("2026-09-25T14:30:00.000Z"), "2026-09-25");
		assert.equal(formatDate(null), "N/A");
		assert.equal(formatDate(undefined), "N/A");
	});

	it("extractTaskSummary parses result sections correctly", () => {
		const desc1 = "Intro text\n\n## Результаты реализации\n- Line 1\n- Line 2";
		assert.equal(extractTaskSummary(desc1), "- Line 1\n- Line 2");

		const desc2 = "## Summary\n- Key feature added";
		assert.equal(extractTaskSummary(desc2), "- Key feature added");

		const desc3 = "Direct plain text line 1\nDirect plain text line 2";
		assert.equal(
			extractTaskSummary(desc3),
			"Direct plain text line 1\nDirect plain text line 2",
		);
	});

	it("isTaskForModule accurately routes tasks to corresponding repos", () => {
		assert.equal(isTaskForModule(mockTasks[0], "argus-bot"), true);
		assert.equal(isTaskForModule(mockTasks[0], "athena-brain"), false);

		assert.equal(isTaskForModule(mockTasks[1], "athena-brain"), true);
		assert.equal(isTaskForModule(mockTasks[1], "argus-bot"), false);

		assert.equal(isTaskForModule(mockTasks[2], "hephaestus-tools"), true);
		assert.equal(isTaskForModule(mockTasks[2], "aegis-platform"), true);
	});

	it("generateVaultChangelogContent produces valid markdown with stats and sections", () => {
		const content = generateVaultChangelogContent(mockTasks);
		assert.ok(content.includes("# 🚀 Aegis Platform Changelog"));
		assert.ok(content.includes("> **Всего завершено задач:** 3"));
		assert.ok(content.includes("## ⚡ Недавние действия платформы"));
		assert.ok(
			content.includes(
				"[android-farm] Fix ADB multi-device reconnection daemon",
			),
		);
		assert.ok(content.includes("## 📦 `argus-bot` (1 задач)"));
	});

	it("generateModuleChangelogContent produces module-specific changelog", () => {
		const content = generateModuleChangelogContent("argus-bot", mockTasks);
		assert.ok(content.includes("# 📜 Changelog — argus-bot"));
		assert.ok(content.includes("> **Всего завершено задач:** 1"));
		assert.ok(
			content.includes(
				"### 🔹 `[android-farm]` [android-farm] Fix ADB multi-device reconnection daemon",
			),
		);
		assert.ok(content.includes("Stabilized ADB bridge."));
	});

	it("syncAllChangelogs writes vault _changelog.md and repo docs/CHANGELOG.md", async () => {
		const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "changelog-test-"));
		const vaultDir = path.join(tempDir, "Projects");
		const reposDir = path.join(tempDir, "repos");
		const argusDir = path.join(reposDir, "argus-bot");

		await fs.mkdir(vaultDir, { recursive: true });
		await fs.mkdir(argusDir, { recursive: true });

		const result = await syncAllChangelogs(vaultDir, reposDir, mockTasks);

		assert.equal(result.totalDoneTasks, 3);
		assert.ok(result.vaultChangelogPath.includes("_changelog.md"));

		const vaultFile = await fs.readFile(result.vaultChangelogPath, "utf-8");
		assert.ok(vaultFile.includes("Aegis Platform Changelog"));

		const argusDocsChangelog = path.join(argusDir, "docs", "CHANGELOG.md");
		const argusFile = await fs.readFile(argusDocsChangelog, "utf-8");
		assert.ok(argusFile.includes("Changelog — argus-bot"));

		// Cleanup
		await fs.rm(tempDir, { recursive: true, force: true });
	});
});
