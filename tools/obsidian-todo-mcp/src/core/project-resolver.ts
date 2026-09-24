/**
 * Pure domain logic for resolving Obsidian Vault projects and submodules.
 *
 * Invariants:
 * - 100% in-memory testable, zero host I/O.
 * - Hexagonal architecture: pure domain service.
 * - Resolves submodules to their canonical top-level project folders in D:/STORAGEKIR/Projects.
 * - Auto-detects project from cwd if omitted.
 * - Never silently falls back to arbitrary projects.
 */

export interface SubmoduleMapping {
	project: string;
	prefix?: string;
}

/**
 * SSOT mapping of repo names, submodules, and aliases to Obsidian Vault Projects.
 */
export const SUBMODULE_MAP: Record<string, SubmoduleMapping> = {
	// athena-brain domain
	"athena-brain": { project: "athena-brain" },
	athena: { project: "athena-brain" },
	hermes: { project: "athena-brain", prefix: "[hermes]" },
	"llm-gateway": { project: "athena-brain", prefix: "[llm-gateway]" },
	bitwarden: { project: "athena-brain", prefix: "[bitwarden]" },
	"vault-sync": { project: "athena-brain", prefix: "[bitwarden]" },
	"telegram-bot": { project: "athena-brain", prefix: "[telegram-bot]" },
	"control-api": { project: "athena-brain", prefix: "[control-api]" },

	// argus-bot domain
	"argus-bot": { project: "argus-bot" },
	argus: { project: "argus-bot" },
	"android-farm": { project: "argus-bot", prefix: "[android-farm]" },
	"android-bot": { project: "argus-bot", prefix: "[android-farm]" },
	identity: { project: "argus-bot", prefix: "[identity]" },
	"ocr-captcha": { project: "argus-bot", prefix: "[ocr]" },
	ocr: { project: "argus-bot", prefix: "[ocr]" },

	// sybil-recon domain
	"sybil-recon": { project: "sybil-recon" },
	sybil: { project: "sybil-recon" },
	"surface-recon": { project: "sybil-recon", prefix: "[surface-recon]" },
	totalen: { project: "sybil-recon", prefix: "[totalen]" },
	"totalen-seeker": { project: "sybil-recon", prefix: "[totalen]" },
	zeroday: { project: "sybil-recon", prefix: "[zeroday-seeker]" },
	"zeroday-seeker": { project: "sybil-recon", prefix: "[zeroday-seeker]" },

	// behemoth-pentest domain
	"behemoth-pentest": { project: "behemoth-pentest" },
	behemoth: { project: "behemoth-pentest" },
	killchain: { project: "behemoth-pentest", prefix: "[killchain]" },

	// mirage-spoofing-system domain
	"mirage-spoofing-system": { project: "mirage-spoofing-system" },
	mirage: { project: "mirage-spoofing-system" },
	proteus: { project: "mirage-spoofing-system", prefix: "[proteus]" },

	// netfp domain
	netfp: { project: "netfp" },
	netstack: { project: "netfp", prefix: "[netstack]" },

	// ops-meta & tools domain (consolidated into aegis-platform)
	"ops-meta": { project: "aegis-platform", prefix: "[ops-meta]" },
	ops: { project: "aegis-platform", prefix: "[ops]" },
	"hephaestus-tools": { project: "aegis-platform", prefix: "[hephaestus]" },
	hephaestus: { project: "aegis-platform", prefix: "[hephaestus]" },
	"mcp-gateway": { project: "aegis-platform", prefix: "[gateway]" },
	deploy: { project: "aegis-platform", prefix: "[deploy]" },
	compose: { project: "aegis-platform", prefix: "[compose]" },
	fleet: { project: "aegis-platform", prefix: "[fleet]" },
	backup: { project: "aegis-platform", prefix: "[backup]" },

	// other standalone projects
	"metis-notes-keeper": { project: "metis-notes-keeper" },
	metis: { project: "metis-notes-keeper" },
	"patched-chromium": { project: "patched-chromium" },
	parkio: { project: "parkio" },

	// aegis umbrella root
	"aegis-platform": { project: "aegis-platform" },
	aegis: { project: "aegis-platform" },
};

export interface ResolvedProject {
	projectFolder: string;
	prefix?: string;
}

/**
 * Resolves project name and optional title prefix from a query or cwd path.
 *
 * @param query - Explicit project name or submodule provided by user/agent.
 * @param cwd - Current working directory path (used for auto-detection).
 * @param availableProjectFolders - List of known valid project folders in Obsidian vault.
 * @returns ResolvedProject or null if not found.
 */
export function resolveProject(
	query?: string,
	cwd?: string,
	availableProjectFolders: string[] = [],
	customAliases?: Record<string, SubmoduleMapping>,
): ResolvedProject | null {
	const validFoldersLower = new Map<string, string>();
	for (const folder of availableProjectFolders) {
		validFoldersLower.set(folder.toLowerCase(), folder);
	}

	const fullMap: Record<string, SubmoduleMapping> = {
		...SUBMODULE_MAP,
		...(customAliases || {}),
	};

	// 1. Try explicit query first
	if (query && query.trim()) {
		const cleanQuery = query.trim().toLowerCase();

		// Exact match in fullMap (custom aliases take precedence)
		if (fullMap[cleanQuery]) {
			const target = fullMap[cleanQuery];
			const actualFolder =
				validFoldersLower.get(target.project.toLowerCase()) || target.project;
			return {
				projectFolder: actualFolder,
				prefix: target.prefix,
			};
		}

		// Exact match against available vault folders
		if (validFoldersLower.has(cleanQuery)) {
			return {
				projectFolder: validFoldersLower.get(cleanQuery)!,
			};
		}

		// Partial substring match in available folders
		for (const [folderLower, originalFolder] of validFoldersLower.entries()) {
			if (
				folderLower.includes(cleanQuery) ||
				cleanQuery.includes(folderLower)
			) {
				return { projectFolder: originalFolder };
			}
		}
	}

	// 2. Fall back to CWD inspection if query wasn't resolved
	if (cwd && cwd.trim()) {
		const normalizedCwd = cwd.replace(/\\/g, "/").toLowerCase();
		const segments = normalizedCwd.split("/").filter(Boolean);

		// Scan path segments from right to left (deepest / most specific first)
		for (let i = segments.length - 1; i >= 0; i--) {
			const seg = segments[i];
			if (fullMap[seg]) {
				const target = fullMap[seg];
				const actualFolder =
					validFoldersLower.get(target.project.toLowerCase()) || target.project;
				return {
					projectFolder: actualFolder,
					prefix: target.prefix,
				};
			}

			if (validFoldersLower.has(seg)) {
				return { projectFolder: validFoldersLower.get(seg)! };
			}
		}

		// Fallback: check if any submodule key appears in cwd as a word
		const sortedSubmoduleKeys = Object.keys(fullMap)
			.filter((k) => k !== "aegis" && k !== "aegis-platform")
			.sort((a, b) => b.length - a.length);

		for (const key of sortedSubmoduleKeys) {
			const pattern = new RegExp(`(^|[/_\\-])${key.toLowerCase()}([/_\\-]|$)`);
			if (pattern.test(normalizedCwd)) {
				const target = SUBMODULE_MAP[key];
				const actualFolder =
					validFoldersLower.get(target.project.toLowerCase()) || target.project;
				return {
					projectFolder: actualFolder,
					prefix: target.prefix,
				};
			}
		}

		// Root umbrella fallback if cwd explicitly contains aegis-platform
		if (
			normalizedCwd.includes("aegis-platform") ||
			normalizedCwd.includes("aegis")
		) {
			const actualFolder =
				validFoldersLower.get("aegis-platform") || "aegis-platform";
			return { projectFolder: actualFolder };
		}
	}

	return null;
}

/**
 * Automatically applies prefix to task title if not already present.
 */
export function formatTaskTitle(title: string, autoPrefix?: string): string {
	const cleanTitle = title.trim();
	if (!autoPrefix) return cleanTitle;

	const cleanPrefix = autoPrefix.trim();
	// Check if already prefixed with this prefix or any standard tag [something]
	if (cleanTitle.toLowerCase().startsWith(cleanPrefix.toLowerCase())) {
		return cleanTitle;
	}

	// If title already has its own bracket tag (e.g. "[ops] ..."), do not prepend another tag
	if (/^\[[^\]]+\]\s*/.test(cleanTitle)) {
		return cleanTitle;
	}

	return `${cleanPrefix} ${cleanTitle}`;
}
