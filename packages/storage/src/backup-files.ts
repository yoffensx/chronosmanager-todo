/**
 * Файловый I/O бэкапов (chronos-backup v1, веха 1).
 * Tauri — нативные диалоги rfd (commands::save/open_backup_file);
 * web/electron-webview — blob-download и file input без плагинов.
 */

import { isTauri } from "./index";

export type BackupSaveResult = "saved" | "cancelled";
export type BackupOpenResult = { status: "loaded"; json: string } | { status: "cancelled" };

export function defaultBackupName(): string {
	const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
	return `chronos-backup-${stamp}.json`;
}

export function defaultMarkdownName(): string {
	const stamp = new Date().toISOString().slice(0, 10);
	return `chronos-boards-${stamp}.md`;
}

export async function saveMarkdownFile(
	defaultName: string,
	content: string,
): Promise<BackupSaveResult> {
	if (isTauri()) {
		const { invoke } = await import("@tauri-apps/api/core");
		try {
			await invoke("save_markdown_file", { defaultName, content });
			return "saved";
		} catch (e) {
			if (String(e).includes("отменён")) return "cancelled";
			throw e;
		}
	}
	const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = defaultName;
	anchor.click();
	URL.revokeObjectURL(url);
	return "saved";
}

export async function saveBackupFile(
	defaultName: string,
	content: string,
): Promise<BackupSaveResult> {
	if (isTauri()) {
		const { invoke } = await import("@tauri-apps/api/core");
		try {
			await invoke("save_backup_file", { defaultName, content });
			return "saved";
		} catch (e) {
			if (String(e).includes("отменён")) return "cancelled";
			throw e;
		}
	}
	// Web-путь: стандартный download через blob (работает в браузере).
	const blob = new Blob([content], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = defaultName;
	anchor.click();
	URL.revokeObjectURL(url);
	return "saved";
}

export async function openBackupFile(): Promise<BackupOpenResult> {
	if (isTauri()) {
		const { invoke } = await import("@tauri-apps/api/core");
		try {
			const json = await invoke<string>("open_backup_file");
			return { status: "loaded", json };
		} catch (e) {
			if (String(e).includes("отменён")) return { status: "cancelled" };
			throw e;
		}
	}
	// Web-путь: <input type="file"> + FileReader.
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = "application/json,.json";
		input.onchange = () => {
			const file = input.files?.[0];
			if (!file) {
				resolve({ status: "cancelled" });
				return;
			}
			const reader = new FileReader();
			reader.onload = () => resolve({ status: "loaded", json: String(reader.result) });
			reader.onerror = () => resolve({ status: "cancelled" });
			reader.readAsText(file);
		};
		input.click();
	});
}

/**
 * Безусловный pre-import снапшот БД (VACUUM INTO todo-preimport-*.db, ротация 10).
 * Только Tauri: импорт заменяет все данные — прежнее состояние должно быть
 * восстановимо даже при валидном, но нежелательном бандле. Сбой — не блокирует
 * импорт (warn на месте вызова).
 */
export async function snapshotDatabase(): Promise<string | null> {
	if (!isTauri()) return null;
	const { invoke } = await import("@tauri-apps/api/core");
	const path = await invoke<string | null>("snapshot_db_cmd");
	return path ?? null;
}
