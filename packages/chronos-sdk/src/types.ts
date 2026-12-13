/** DTO REST-контракта chronos-api (ADR-0011): зеркало `_card_out` и входных моделей rest.py. */

export interface ChronosSubtask {
	id: string;
	title: string;
	done: boolean;
}

/** Карточка в формате REST (`_card_out`): плоский срез стора без колонок/дат. */
export interface ChronosCard {
	id: string;
	title: string;
	status: string;
	priority: string;
	/** Доска карточки (REST `_card_out`); пусто у старых серверов без поля. */
	board?: string;
	description: string;
	subtasks: ChronosSubtask[];
}

/** Вход создания задачи (`TaskIn`); project по умолчанию — «ops-meta» на сервере. */
export interface CreateTaskInput {
	project?: string;
	title: string;
	column?: string;
	description?: string;
	priority?: string;
	dependencyIds?: string[];
	aggregateRef?: string | null;
}

/** Вход переноса задачи (`MoveIn`): статус + опциональная целевая доска. */
export interface MoveTaskInput {
	status: string;
	project?: string;
}

/** Вход финализации (`DoneIn`): force — закрытие с незавершёнными подзадачами. */
export interface FinalizeTaskInput {
	summary?: string;
	force?: boolean;
}

/** Результат finalize_task стора (receipt): id/status/completed_at/summary + счётчики. */
export interface ChronosDoneResult {
	id?: string;
	status?: string;
	completed_at?: string;
	summary?: string;
	[key: string]: unknown;
}

/** Сводка канбана по колонкам (`GET /api/summary`). */
export type KanbanSummary = Record<string, number>;

/** Ответ живости `GET /healthz` (произвольный JSON сервера). */
export type ChronosHealth = Record<string, unknown>;
