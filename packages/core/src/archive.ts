import type { Column, Task } from "@chronos/core/types";

/**
 * Сколько последних завершённых задач на каждую доску остаётся видимыми
 * (доска и контекст ИИ); остальные Done автоматически уходят в архив
 * (archivedAt). Константа синхронна с DONE_KEEP_VISIBLE в
 * apps/talos-orchestrator/src/talos/storage/chronos_sqlite.py: обе стороны
 * пишут один SSOT (todo.db) и должны сходиться к одному окну видимости.
 */
export const DONE_KEEP_VISIBLE = 10;

/**
 * Id задач, подлежащих авто-архивации: завершённые (completedAt) задачи в
 * done-kind колонках сверх последних `keep` на каждую доску — новейшие по
 * completedAt остаются видимыми. Незавершённые, архивные и удалённые не
 * трогаются. Чистая функция — тестируется без стора (см. tests/archive-auto.test.ts).
 */
export function staleDoneTaskIds(
	tasks: Task[],
	columns: Pick<Column, "id" | "kind">[],
	keep: number = DONE_KEEP_VISIBLE,
): string[] {
	if (keep < 0) return [];
	const doneColumns = new Set(
		columns.filter((c) => c.kind === "done").map((c) => c.id),
	);
	const doneByBoard = new Map<string, Task[]>();
	for (const t of tasks) {
		if (t.archivedAt || t.deletedAt || !t.completedAt) continue;
		if (!doneColumns.has(t.columnId)) continue;
		const list = doneByBoard.get(t.boardId);
		if (list) list.push(t);
		else doneByBoard.set(t.boardId, [t]);
	}
	const stale: string[] = [];
	for (const list of doneByBoard.values()) {
		list.sort((a, b) =>
			(b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
		);
		for (const t of list.slice(keep)) stale.push(t.id);
	}
	return stale;
}
