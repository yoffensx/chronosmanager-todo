import type { Task } from "@chronos/core/types";

/** Дней осталось до безвозвратной очистки (0 — уже просрочена). */
export function trashDaysLeft(
	deletedAt: string,
	retentionDays: number,
	now = Date.now(),
): number {
	const ageDays = Math.floor(
		(now - new Date(deletedAt).getTime()) / 86_400_000,
	);
	return Math.max(0, retentionDays - ageDays);
}

/** Id задач в корзине старше срока хранения — кандидаты на безвозвратное удаление. */
export function staleDeletedTaskIds(
	tasks: Task[],
	retentionDays: number,
	now = Date.now(),
): string[] {
	return tasks
		.filter(
			(t) =>
				t.deletedAt && trashDaysLeft(t.deletedAt, retentionDays, now) === 0,
		)
		.map((t) => t.id);
}
