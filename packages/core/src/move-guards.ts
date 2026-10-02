import type { Column, Task } from "@chronos/core/types";

/** Причина запрета перемещения: зависимость-блокер или WIP-лимит колонки. */
export type MoveBlockReason = "dependencyBlocked" | "wipLimit";

/**
 * WIP-лимит активен только при > 0: 0 и null — колонка без лимита. Ноль в БД
 * не должен означать «ноль задач» (иначе колонка блокирует любые переносы),
 * поэтому единая точка правды для guard'ов, бейджа и массовых переносов.
 * Type guard: после true в блоках сужает wipLimit до number (раньше это делал
 * прямой `!= null`).
 */
export function isWipLimited(
	wipLimit: number | null | undefined,
): wipLimit is number {
	return wipLimit != null && wipLimit > 0;
}

/**
 * Единое правило перемещения задачи в колонку (drag&drop на доске и moveTasks
 * в сторе): открытая зависимость-блокер или переполненный WIP-лимит запрещают
 * переход. boardTasks — набор, в котором ищутся блокеры и считается WIP
 * (call-site решает: только активные или все задачи).
 */
export function findMoveBlock(
	moving: Task,
	destColumn: Column | undefined,
	boardTasks: Task[],
): MoveBlockReason | null {
	const blocked = (moving.dependencyIds ?? [])
		.map((depId) => boardTasks.find((t) => t.id === depId))
		.some((t) => t && !t.completedAt);
	if (blocked) return "dependencyBlocked";

	if (destColumn && isWipLimited(destColumn.wipLimit)) {
		const count = boardTasks.filter(
			(t) =>
				t.columnId === destColumn.id &&
				t.id !== moving.id &&
				!t.archivedAt &&
				!t.deletedAt,
		).length;
		if (count >= destColumn.wipLimit) return "wipLimit";
	}
	return null;
}

/** Порядок задач колонки после дропа: active ставится на позицию over (или в конец). */
export function applyDropOrder(
	columnTasks: Task[],
	activeId: string,
	overId: string,
): Task[] {
	const sorted = [...columnTasks].sort((a, b) => a.position - b.position);
	let newIndex = sorted.findIndex((t) => t.id === overId);
	if (newIndex === -1) newIndex = sorted.length - 1;
	const oldIndex = sorted.findIndex((t) => t.id === activeId);
	if (oldIndex === -1) return sorted;
	const [moved] = sorted.splice(oldIndex, 1);
	sorted.splice(newIndex, 0, moved);
	return sorted;
}
