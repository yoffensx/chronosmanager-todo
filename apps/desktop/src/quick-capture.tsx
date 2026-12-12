import type { Board } from "@chronos/core/types";
import { useI18n } from "@chronos/i18n";
import { getStorage } from "@chronos/storage";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { pickQuickCaptureTarget } from "./quick-capture-target";

/** Окно быстрого захвата (Win+Alt+N): одна строка — и задача на доске. */
export function QuickCapture() {
	const { t } = useI18n();
	const [boards, setBoards] = useState<Board[]>([]);
	const [boardId, setBoardId] = useState<string>("");
	const [title, setTitle] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const snapshot = await (await getStorage()).load();
				if (cancelled) return;
				const active = snapshot.boards
					.filter((b) => !b.archivedAt)
					.sort((a, b) => a.position - b.position);
				setBoards(active);
				setBoardId((prev) =>
					active.some((b) => b.id === prev) ? prev : (active[0]?.id ?? ""),
				);
			} catch {
				// Доски не загрузились — submit покажет ошибку честно.
			}
		})();
		const focusInput = () => inputRef.current?.focus();
		window.addEventListener("focus", focusInput);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", focusInput);
		};
	}, []);

	function hideWindow() {
		if ("__TAURI_INTERNALS__" in window) {
			void getCurrentWindow().hide();
		}
	}

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		const trimmed = title.trim();
		if (!trimmed || busy) return;
		setBusy(true);
		setError(null);
		try {
			const storage = await getStorage();
			const snapshot = await storage.load();
			const target = pickQuickCaptureTarget(
				snapshot.boards,
				snapshot.columns,
				snapshot.tasks,
				boardId || null,
			);
			if (!target) throw new Error("no board/column");
			await storage.createTask({
				boardId: target.boardId,
				columnId: target.columnId,
				title: trimmed,
				position: target.position,
			});
			setTitle("");
			hideWindow();
		} catch {
			setError(t("quickCaptureFailed"));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="flex h-screen flex-col gap-3 bg-background p-4 text-foreground">
			{boards.length > 1 && (
				<select
					aria-label={t("quickCaptureBoard")}
					className="rounded-md border bg-transparent px-2 py-1 text-sm"
					value={boardId}
					onChange={(e) => setBoardId(e.target.value)}
					disabled={busy}
				>
					{boards.map((b) => (
						<option key={b.id} value={b.id}>
							{b.name}
						</option>
					))}
				</select>
			)}
			<form className="flex gap-2" onSubmit={handleSubmit}>
				<input
					ref={inputRef}
					autoFocus
					className="min-w-0 flex-1 rounded-md border bg-transparent px-3 py-2 text-sm outline-none"
					placeholder={t("quickCapturePlaceholder")}
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Escape") hideWindow();
					}}
					disabled={busy}
				/>
				<button
					type="submit"
					className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
					disabled={busy || !title.trim()}
				>
					{t("quickCaptureAdd")}
				</button>
			</form>
			{error && <p className="text-sm text-destructive">{error}</p>}
		</div>
	);
}
