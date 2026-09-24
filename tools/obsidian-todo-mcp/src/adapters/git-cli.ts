/**
 * Git CLI adapter for task completion traceability.
 *
 * Invariants:
 * - Fail-soft: if Git is missing or cwd is not a repo, returns null without throwing.
 * - Non-blocking: bounded timeout (2000ms max).
 * - Extracts branch, commit hash, and dirty status.
 */

import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

export interface GitMetadata {
	commit?: string;
	branch?: string;
	dirty?: boolean;
	repo?: string;
}

export async function getGitMetadata(
	cwd?: string,
): Promise<GitMetadata | null> {
	const dir = cwd || process.cwd();
	const opts = { cwd: dir, timeout: 2000, windowsHide: true };

	try {
		const [commitRes, branchRes, statusRes] = await Promise.all([
			execAsync("git rev-parse --short HEAD", opts).catch(() => ({
				stdout: "",
			})),
			execAsync("git rev-parse --abbrev-ref HEAD", opts).catch(() => ({
				stdout: "",
			})),
			execAsync("git status --porcelain", opts).catch(() => ({ stdout: "" })),
		]);

		const commit = commitRes.stdout.trim();
		const branch = branchRes.stdout.trim();
		const dirty = statusRes.stdout.trim().length > 0;

		if (!commit && !branch) {
			return null;
		}

		return {
			commit: commit || undefined,
			branch: branch || undefined,
			dirty,
		};
	} catch {
		return null;
	}
}
