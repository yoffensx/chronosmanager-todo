/**
 * Changelog Adapter — automated changelog generator and synchronization engine
 * for Obsidian Vault and repository `docs/CHANGELOG.md` across all Aegis Platform modules.
 *
 * Invariants:
 * - Single Source of Truth: Obsidian Vault Tasks in `Done/` columns.
 * - Updates `D:/STORAGEKIR/Projects/_changelog.md` with complete platform statistics & recent actions.
 * - Updates `docs/CHANGELOG.md` in all module repositories with Recent Actions & full history.
 * - Pure formatting logic is 100% in-memory testable.
 */

import fs from "node:fs/promises";
import path from "node:path";
import type { Task } from "../core/types.js";

export interface ChangelogSyncResult {
	vaultChangelogPath: string;
	moduleChangelogPaths: string[];
	totalDoneTasks: number;
	updatedAt: string;
}

export interface ModuleMappingInfo {
	repoDir: string;
	submodules: string[];
	vaultProjects: string[];
}

/**
 * Mapping between Aegis modules/repos and their corresponding vault projects and submodules.
 */
export const MODULE_REPO_MAP: Record<string, ModuleMappingInfo> = {
	"aegis-platform": {
		repoDir: ".",
		submodules: [
			"aegis",
			"ops-meta",
			"ops",
			"deploy",
			"compose",
			"fleet",
			"backup",
			"hephaestus",
			"gateway",
		],
		vaultProjects: ["aegis-platform"],
	},
	"argus-bot": {
		repoDir: "argus-bot",
		submodules: [
			"argus",
			"android-farm",
			"android-bot",
			"identity",
			"ocr",
			"ocr-captcha",
			"browser",
		],
		vaultProjects: ["argus-bot"],
	},
	"athena-brain": {
		repoDir: "athena-brain",
		submodules: [
			"athena",
			"hermes",
			"llm-gateway",
			"bitwarden",
			"vault-sync",
			"telegram-bot",
			"control-api",
		],
		vaultProjects: ["athena-brain"],
	},
	"behemoth-pentest": {
		repoDir: "behemoth-pentest",
		submodules: ["behemoth", "killchain", "cve", "fuzz", "intel"],
		vaultProjects: ["behemoth-pentest"],
	},
	"hephaestus-tools": {
		repoDir: "hephaestus-tools",
		submodules: [
			"hephaestus",
			"gateway",
			"choirboy",
			"obsidian",
			"obsidian-todo-mcp",
			"flare",
			"zaebal",
		],
		vaultProjects: ["hephaestus-tools", "aegis-platform"],
	},
	"mirage-spoofing-system": {
		repoDir: "mirage-spoofing-system",
		submodules: ["mirage", "proteus", "fingerprint", "stealth"],
		vaultProjects: ["mirage-spoofing-system"],
	},
	netfp: {
		repoDir: "netfp",
		submodules: ["netfp", "netstack", "egress", "tunnel"],
		vaultProjects: ["netfp"],
	},
	"ops-meta": {
		repoDir: "ops-meta",
		submodules: ["ops", "deploy", "compose", "fleet", "backup", "ci", "gates"],
		vaultProjects: ["ops-meta", "aegis-platform"],
	},
	"sybil-recon": {
		repoDir: "sybil-recon",
		submodules: [
			"sybil",
			"surface-recon",
			"totalen",
			"totalen-seeker",
			"zeroday",
			"zeroday-seeker",
		],
		vaultProjects: ["sybil-recon"],
	},
};

/**
 * Parse a reliable YYYY-MM-DD date from a task.
 */
export function parseTaskDate(t: Task): string {
	const raw = t.completed_at || t.created_at;
	if (!raw || raw === "null" || raw === "undefined") return "";
	const match = String(raw).match(/(\d{4}[-/.]\d{2}[-/.]\d{2})/);
	if (match) return match[1].replace(/[/.]/g, "-");
	return "";
}

/**
 * Format ISO date string to YYYY-MM-DD.
 */
export function formatDate(isoStr?: string | null): string {
	if (!isoStr || isoStr === "null" || isoStr === "undefined") return "N/A";
	try {
		const str = String(isoStr).trim();
		const match = str.match(/(\d{4}[-/.]\d{2}[-/.]\d{2})/);
		if (match) return match[1].replace(/[/.]/g, "-");
		const d = new Date(str);
		if (Number.isNaN(d.getTime())) return str.slice(0, 10);
		return d.toISOString().slice(0, 10);
	} catch {
		return String(isoStr).slice(0, 10);
	}
}

/**
 * Extract summary or key achievements from task description.
 */
export function extractTaskSummary(description: string, maxLines = 4): string {
	if (!description || !description.trim()) return "";

	// Look for Report / Summary / Changes sections
	const sectionRegex =
		/##\s+(?:Отчёт о реализации|Отчет о реализации|Summary|Изменения|Результаты|Метаданные завершения)[\s\S]*?(?=\n##\s+|$)/i;
	const match = description.match(sectionRegex);
	if (match) {
		const body = match[0].replace(/##\s+[^\n]+\n/, "").trim();
		const lines = body.split("\n").filter((l) => l.trim().length > 0);
		if (lines.length > 0) {
			return lines.slice(0, maxLines).join("\n").trim();
		}
	}

	// Fallback to first non-heading, non-checkbox block
	const lines = description.split("\n");
	const meaningful: string[] = [];
	for (const line of lines) {
		const trimmed = line.trim();
		if (
			!trimmed ||
			trimmed.startsWith("#") ||
			trimmed.startsWith("- [") ||
			trimmed.startsWith("```") ||
			trimmed.startsWith("<!--")
		) {
			continue;
		}
		meaningful.push(trimmed);
		if (meaningful.length >= maxLines) break;
	}

	return meaningful.join("\n").trim();
}

/**
 * Check if a task belongs to a given module/repo.
 */
export function isTaskForModule(task: Task, moduleKey: string): boolean {
	const info = MODULE_REPO_MAP[moduleKey];
	if (!info) return false;

	const taskProject = (task.project || "").toLowerCase();
	const taskSubmodule = (task.submodule || "").toLowerCase();
	const taskTitle = (task.title || "").toLowerCase();

	// Root aegis-platform changelog contains all tasks
	if (moduleKey === "aegis-platform") {
		return true;
	}

	// Direct project match for dedicated projects
	if (
		moduleKey !== "hephaestus-tools" &&
		moduleKey !== "ops-meta" &&
		info.vaultProjects.some((p) => p.toLowerCase() === taskProject)
	) {
		return true;
	}

	// Submodule match
	for (const sub of info.submodules) {
		if (
			taskSubmodule === sub.toLowerCase() ||
			taskSubmodule.includes(sub.toLowerCase())
		) {
			return true;
		}
		if (
			taskTitle.includes(`[${sub.toLowerCase()}]`) ||
			taskTitle.includes(`[${sub.toLowerCase()}-`) ||
			taskTitle.includes(`${sub.toLowerCase()}:`)
		) {
			return true;
		}
	}

	// Module key in title or submodule
	if (
		taskTitle.includes(`[${moduleKey.toLowerCase()}]`) ||
		taskSubmodule.includes(moduleKey.toLowerCase())
	) {
		return true;
	}

	return false;
}

/**
 * Sort done tasks with most recent valid dates first.
 */
export function sortDoneTasks(tasks: Task[]): Task[] {
	return [...tasks].sort((a, b) => {
		const dateA = parseTaskDate(a);
		const dateB = parseTaskDate(b);
		if (dateA && !dateB) return -1;
		if (!dateA && dateB) return 1;
		if (dateA && dateB && dateA !== dateB) {
			return dateB.localeCompare(dateA);
		}
		return (b.completed_at || b.created_at || "").localeCompare(
			a.completed_at || a.created_at || "",
		);
	});
}

/**
 * Generate Obsidian Vault root `_changelog.md`.
 */
export function generateVaultChangelogContent(tasks: Task[]): string {
	const rawDone = tasks.filter(
		(t) => t.status === "Done" || t.column === "Done",
	);
	const doneTasks = sortDoneTasks(rawDone);

	const totalCount = doneTasks.length;
	const validDates = doneTasks
		.map((t) => parseTaskDate(t))
		.filter((d) => d && d.startsWith("20"))
		.sort();
	const minDate = validDates[0] || "2025-07-03";
	const maxDate =
		validDates[validDates.length - 1] || formatDate(new Date().toISOString());
	const nowStr = new Date().toISOString();

	// Group tasks by project
	const projectGroups = new Map<string, Task[]>();
	for (const task of doneTasks) {
		const pName = task.project || "aegis-platform";
		if (!projectGroups.has(pName)) {
			projectGroups.set(pName, []);
		}
		projectGroups.get(pName)!.push(task);
	}

	// Recent actions (top 30 most recent completed tasks)
	const recentTasks = doneTasks.slice(0, 30);
	const recentList = recentTasks
		.map((t) => {
			const d = formatDate(t.completed_at || t.created_at);
			const sub = t.submodule ? `\`[${t.submodule}]\` ` : "";
			const prio =
				t.priority === "critical" ? " 🔥" : t.priority === "high" ? " ⚡" : "";
			const summary = extractTaskSummary(t.description, 2);
			const summaryText = summary
				? `\n  > ${summary.replace(/\n/g, "\n  > ")}`
				: "";
			return `- **${sub}${t.title}** (\`${d}\`)${prio}${summaryText}`;
		})
		.join("\n");

	// Project-by-project breakdown
	const projectSections: string[] = [];
	for (const [pName, pTasks] of projectGroups.entries()) {
		const items = pTasks
			.map((t) => {
				const d = formatDate(t.completed_at || t.created_at);
				return `- **${t.title}** (\`${d}\`)`;
			})
			.join("\n");

		projectSections.push(
			`## 📦 \`${pName}\` (${pTasks.length} задач)\n\n${items}`,
		);
	}

	return `# 🚀 Aegis Platform Changelog (${minDate} — ${maxDate})

> **Всего завершено задач:** ${totalCount}  
> **Период:** с ${minDate} по ${maxDate}  
> **Последняя синхронизация:** \`${nowStr}\`  
> **Источник правды:** Obsidian Vault (\`D:\\STORAGEKIR\\Projects\`)

---

## ⚡ Недавние действия платформы (Recent Actions)

${recentList}

---

${projectSections.join("\n\n---\n\n")}
`;
}

/**
 * Generate Module `docs/CHANGELOG.md` content.
 */
export function generateModuleChangelogContent(
	moduleKey: string,
	tasks: Task[],
): string {
	const rawModuleTasks = tasks.filter(
		(t) =>
			(t.status === "Done" || t.column === "Done") &&
			isTaskForModule(t, moduleKey),
	);
	const moduleTasks = sortDoneTasks(rawModuleTasks);

	const totalCount = moduleTasks.length;
	const validDates = moduleTasks
		.map((t) => parseTaskDate(t))
		.filter((d) => d && d.startsWith("20"))
		.sort();
	const minDate = validDates[0] || "2025-07-03";
	const maxDate =
		validDates[validDates.length - 1] || formatDate(new Date().toISOString());
	const nowStr = new Date().toISOString();

	// Recent actions (top 15 latest tasks)
	const recentTasks = moduleTasks.slice(0, 15);
	const recentBlocks =
		recentTasks.length > 0
			? recentTasks
					.map((t) => {
						const d = formatDate(t.completed_at || t.created_at);
						const sub = t.submodule ? `\`[${t.submodule}]\` ` : "";
						const prioBadge =
							t.priority === "critical"
								? " `[critical]`"
								: t.priority === "high"
									? " `[high]`"
									: "";
						const summary = extractTaskSummary(t.description, 3);
						const summaryMd = summary ? `\n\n${summary}` : "";
						return `### 🔹 ${sub}${t.title}\n- **Дата:** \`${d}\` | **Приоритет:**${prioBadge || " `[normal]`"}${summaryMd}`;
					})
					.join("\n\n")
			: "_Пока нет завершённых задач в данном модуле._";

	// Chronological task list
	const historyList =
		moduleTasks.length > 0
			? moduleTasks
					.map((t) => {
						const d = formatDate(t.completed_at || t.created_at);
						return `- **${t.title}** (\`${d}\`)`;
					})
					.join("\n")
			: "_История пуста._";

	return `# 📜 Changelog — ${moduleKey}

> **Модуль / Подсистема:** \`${moduleKey}\`  
> **Всего завершено задач:** ${totalCount}  
> **Период:** с ${minDate} по ${maxDate}  
> **Последнее обновление:** \`${nowStr}\`  
> **Источник:** Obsidian Task Tracker (\`obsidian-todo-mcp\`)

---

## ⚡ Недавние действия (Recent Actions)

${recentBlocks}

---

## 📋 Полная хронология задач (${totalCount})

${historyList}
`;
}

/**
 * Synchronize all changelog files in Obsidian Vault and repository `docs/CHANGELOG.md` across all modules.
 */
export async function syncAllChangelogs(
	projectsDir: string,
	aegisRoot: string,
	tasks: Task[],
): Promise<ChangelogSyncResult> {
	const now = new Date().toISOString();
	const updatedDocs: string[] = [];

	// 1. Write root Obsidian Vault _changelog.md
	const vaultChangelogPath = path.join(projectsDir, "_changelog.md");
	const vaultChangelogContent = generateVaultChangelogContent(tasks);
	await fs.writeFile(vaultChangelogPath, vaultChangelogContent, "utf-8");

	// 2. Write docs/CHANGELOG.md for all configured modules
	for (const [moduleKey, info] of Object.entries(MODULE_REPO_MAP)) {
		const targetRepoDir = path.resolve(aegisRoot, info.repoDir);
		try {
			const stat = await fs.stat(targetRepoDir);
			if (!stat.isDirectory()) continue;

			const docsDir = path.join(targetRepoDir, "docs");
			await fs.mkdir(docsDir, { recursive: true });

			const changelogFile = path.join(docsDir, "CHANGELOG.md");
			const content = generateModuleChangelogContent(moduleKey, tasks);
			await fs.writeFile(changelogFile, content, "utf-8");
			updatedDocs.push(changelogFile);
		} catch {
			// Skip repos that don't exist on disk
		}
	}

	const totalDone = tasks.filter(
		(t) => t.status === "Done" || t.column === "Done",
	).length;

	return {
		vaultChangelogPath,
		moduleChangelogPaths: updatedDocs,
		totalDoneTasks: totalDone,
		updatedAt: now,
	};
}
