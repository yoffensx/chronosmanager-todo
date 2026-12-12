import { BackupService } from "@chronos/core/backup-service";
import { useI18n } from "@chronos/i18n";
import { getStorage } from "@chronos/storage";
import {
	defaultBackupName,
	defaultMarkdownName,
	openBackupFile,
	saveBackupFile,
	saveMarkdownFile,
	snapshotDatabase,
} from "@chronos/storage/backup-files";
import { Button } from "@chronos/ui/primitives/button";
import { Check, Download, FileText, Loader2, TriangleAlert, Upload } from "lucide-react";
import { motion, type Variants } from "motion/react";
import { useState } from "react";

type BackupMethods = {
	exportBackupJson?: () => Promise<string>;
	importBackupJson?: (
		json: string,
		options?: { dryRun?: boolean },
	) => Promise<{ totalRows: number; tables: Array<{ table: string; rows: number }> } | undefined>;
};

type Status =
	| { kind: "idle" }
	| { kind: "busy" }
	| { kind: "done"; message: string }
	| { kind: "error"; message: string };

const item: Variants = {
	hidden: { opacity: 0, y: 12 },
	show: {
		opacity: 1,
		y: 0,
		transition: { type: "spring", stiffness: 320, damping: 26 },
	},
};

/** Backup-методы есть только на SQL-адаптерах (SQLite desktop); web-fallback — нет. */
async function backupMethods(): Promise<BackupMethods | null> {
	const storage = (await getStorage()) as unknown as BackupMethods;
	if (typeof storage.exportBackupJson !== "function") return null;
	return storage;
}

export function BackupSection({ variants }: { variants?: Variants }) {
	const { t } = useI18n();
	const [status, setStatus] = useState<Status>({ kind: "idle" });
	const [dryRun, setDryRun] = useState(false);

	async function handleExport() {
		setStatus({ kind: "busy" });
		try {
			const methods = await backupMethods();
			if (!methods) {
				setStatus({ kind: "error", message: t("backupDesktopOnly") });
				return;
			}
			const json = await methods.exportBackupJson?.();
			if (json === undefined) {
				setStatus({ kind: "error", message: t("backupDesktopOnly") });
				return;
			}
			const result = await saveBackupFile(defaultBackupName(), json);
			setStatus(
				result === "saved"
					? { kind: "done", message: t("backupExported") }
					: { kind: "done", message: t("backupCancelled") },
			);
		} catch (e) {
			setStatus({ kind: "error", message: String(e) });
		}
	}

	async function handleExportMarkdown() {
		setStatus({ kind: "busy" });
		try {
			const storage = await getStorage();
			const snapshot = await storage.load();
			const markdown = BackupService.exportAllBoardsToMarkdown({
				boards: snapshot.boards,
				columns: snapshot.columns,
				tasks: snapshot.tasks,
			});
			const result = await saveMarkdownFile(defaultMarkdownName(), markdown);
			setStatus(
				result === "saved"
					? { kind: "done", message: t("backupMdExported") }
					: { kind: "done", message: t("backupCancelled") },
			);
		} catch (e) {
			setStatus({ kind: "error", message: String(e) });
		}
	}

	async function handleImport() {
		setStatus({ kind: "busy" });
		try {
			const methods = await backupMethods();
			if (!methods) {
				setStatus({ kind: "error", message: t("backupDesktopOnly") });
				return;
			}
			const opened = await openBackupFile();
			if (opened.status === "cancelled") {
				setStatus({ kind: "done", message: t("backupCancelled") });
				return;
			}
			// Сухой прогон: только валидация + план по таблицам, без снапшота,
			// без записей и без перезагрузки.
			if (dryRun) {
				const report = await methods.importBackupJson?.(opened.json, { dryRun: true });
				const summary = report
					? report.tables.map((part) => `${part.table}: ${part.rows}`).join(", ")
					: "";
				setStatus({
					kind: "done",
					message: `${t("backupDryRunDone")} (${report?.totalRows ?? 0})${summary ? ` — ${summary}` : ""}`,
				});
				return;
			}
			// Pre-import снапшот (Tauri): импорт заменяет ВСЕ данные — прежнее
			// состояние восстанавливаемо из backups/todo-preimport-*.db.
			// Сбой снапшота не блокирует импорт.
			try {
				await snapshotDatabase();
			} catch (warn) {
				console.warn("[backup] pre-import снапшот не выполнен:", warn);
			}
			await methods.importBackupJson?.(opened.json);
			// Импорт заменяет все данные: стор перечитает snapshot при перезагрузке.
			setStatus({ kind: "done", message: t("backupImported") });
			window.location.reload();
		} catch (e) {
			setStatus({ kind: "error", message: `${t("backupImportFailed")}: ${String(e)}` });
		}
	}

	return (
		<motion.div variants={variants} className="flex flex-col gap-3">
			<p className="text-sm text-muted-foreground">{t("backupDesc")}</p>
			<div className="flex flex-wrap gap-3">
				<Button variant="outline" size="sm" onClick={handleExport} disabled={status.kind === "busy"}>
					{status.kind === "busy" ? (
						<Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
					) : (
						<Download className="mr-1.5 h-3.5 w-3.5" />
					)}
					{t("backupExport")}
				</Button>
				<Button variant="outline" size="sm" onClick={handleImport} disabled={status.kind === "busy"}>
					<Upload className="mr-1.5 h-3.5 w-3.5" />
					{t("backupImport")}
				</Button>
				<Button
					variant="outline"
					size="sm"
					onClick={handleExportMarkdown}
					disabled={status.kind === "busy"}
				>
					<FileText className="mr-1.5 h-3.5 w-3.5" />
					{t("backupExportMd")}
				</Button>
			</div>
			<label className="flex items-center gap-2 text-sm text-muted-foreground">
				<input
					type="checkbox"
					checked={dryRun}
					onChange={(e) => setDryRun(e.target.checked)}
					disabled={status.kind === "busy"}
				/>
				{t("backupDryRun")}
			</label>
			{status.kind === "done" && (
				<p className="flex items-center gap-1.5 text-sm text-emerald-500">
					<Check className="h-3.5 w-3.5" />
					{status.message}
				</p>
			)}
			{status.kind === "error" && (
				<p className="flex items-center gap-1.5 text-sm text-destructive">
					<TriangleAlert className="h-3.5 w-3.5" />
					{status.message}
				</p>
			)}
		</motion.div>
	);
}
