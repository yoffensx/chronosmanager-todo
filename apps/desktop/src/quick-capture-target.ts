import type { Board, Column, Task } from "@chronos/core/types";

/** Куда пишется задача быстрого захвата: доска + колонка + позиция в конце. */
export interface QuickCaptureTarget {
	boardId: string;
	columnId: string;
	position: number;
}

/**
 * Выбор цели захвата из снапшота хранилища: предпочитаемая доска (или первая
 * неархивная по position), в ней — колонка kind=todo, иначе первая по position;
 * позиция — конец колонки. Нет досок/колонок — null (захват невозможен).
 */
export function pickQuickCaptureTarget(
	boards: Board[],
	columns: Column[],
	tasks: Task[],
	preferredBoardId?: string | null,
): QuickCaptureTarget | null {
	const activeBoards = boards
		.filter((b) => !b.archivedAt)
		.sort((a, b) => a.position - b.position);
	const board =
		activeBoards.find((b) => b.id === preferredBoardId) ?? activeBoards[0];
	if (!board) return null;
	const boardColumns = columns
		.filter((c) => c.boardId === board.id)
		.sort((a, b) => a.position - b.position);
	const column = boardColumns.find((c) => c.kind === "todo") ?? boardColumns[0];
	if (!column) return null;
	return {
		boardId: board.id,
		columnId: column.id,
		position: tasks.filter((t) => t.columnId === column.id).length,
	};
}
