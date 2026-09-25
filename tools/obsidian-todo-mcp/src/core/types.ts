/**
 * Core domain types for obsidian-todo-mcp.
 *
 * Invariants:
 * - Pure data structures, 100% in-memory testable.
 * - UUID-based IDs preserve compatibility with chronosmanager.
 * - Project maps to top-level folder in vault Projects/.
 * - Column / Status maps to subfolder inside Project.
 */

export type Priority = "low" | "medium" | "high" | "critical";

export interface Subtask {
	id: string | number;
	title: string;
	done: boolean;
	position?: number;
}

export interface Label {
	id?: string;
	name: string;
	color?: string;
}

export interface Task {
	id: string;
	project: string;
	column: string;
	status: string;
	title: string;
	description: string;
	priority: Priority;
	labels: string[];
	subtasks: Subtask[];
	created_at: string;
	completed_at: string | null;
	due_date: string | null;
	submodule?: string;
	position: number;
	filePath?: string;
	tokens_in?: number;
	tokens_out?: number;
	cost_est?: number;
	duration_sec?: number;
}

export interface Column {
	id: string;
	board_id?: string;
	name: string;
	position: number;
}

export interface Project {
	id: string;
	name: string;
	folder: string;
	color: string;
	columns: Column[];
	created_at: string;
	position: number;
}

export function sanitizeFilename(name: string): string {
	return (
		name
			// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional strip of control chars from filenames
			.replace(/[\\/*?:"<>|\x00-\x1f]/g, " ")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 150)
	);
}

export function sanitizeFolderName(name: string): string {
	return (
		name
			// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional strip of control chars from folder names
			.replace(/[\\/*?:"<>|\x00-\x1f]/g, " ")
			.replace(/\s+/g, " ")
			.trim()
	);
}

export function generateId(): string {
	return crypto.randomUUID();
}
