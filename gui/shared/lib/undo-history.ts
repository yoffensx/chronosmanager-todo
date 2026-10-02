/**
 * Глобальный стек undo/redo для мутаций данных Chronos.
 *
 * Единица отката — снапшот данных, снятый ДО действия (см. snapshotOf в
 * store/undo-wrap). Модуль не зависит от React и стора: восстановление
 * снапшота выполняет undo-actions (zustand setState + Storage.replaceAll),
 * здесь живёт только история. Глубина — MAX_UNDO_ENTRIES последних действий.
 */
import type {
	Board,
	CalendarEvent,
	Column,
	ExternalCalendar,
	Label,
	Task,
	Template,
} from "@chronos/core/types";
import type { TranslationKey } from "@/shared/lib/i18n";

/** Сколько последних действий доступно для Ctrl+Z. */
export const MAX_UNDO_ENTRIES = 10;

/** Срез данных приложения, достаточный для полного восстановления состояния. */
export interface UndoDataSnapshot {
	boards: Board[];
	columns: Column[];
	tasks: Task[];
	labels: Label[];
	calendars: ExternalCalendar[];
	events: CalendarEvent[];
	templates: Template[];
}

export interface UndoEntry {
	id: number;
	/** Ключ перевода подписи действия (для тостов); null — без подписи. */
	labelKey: TranslationKey | null;
	snapshot: UndoDataSnapshot;
}

export type UndoHistoryEvent =
	| { type: "commit"; entry: UndoEntry }
	| { type: "undo"; entry: UndoEntry }
	| { type: "redo"; entry: UndoEntry }
	| { type: "clear" };

let undoStack: UndoEntry[] = [];
let redoStack: UndoEntry[] = [];
let nextEntryId = 1;
let batchDepth = 0;
const listeners = new Set<(e: UndoHistoryEvent) => void>();

function emit(event: UndoHistoryEvent): void {
	for (const listener of listeners) listener(event);
}

export function subscribeUndoHistory(
	cb: (e: UndoHistoryEvent) => void,
): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

export function canUndo(): boolean {
	return undoStack.length > 0;
}

export function canRedo(): boolean {
	return redoStack.length > 0;
}

export function undoDepth(): number {
	return undoStack.length;
}

export function peekUndo(): UndoEntry | null {
	return undoStack.length ? undoStack[undoStack.length - 1] : null;
}

export function topEntryId(): number | null {
	return peekUndo()?.id ?? null;
}

export function stackHasEntry(id: number): boolean {
	return undoStack.some((e) => e.id === id);
}

/** Внутри пачки (begin/endUndoBatch) обёртки действий не создают записей. */
export function beginUndoBatch(): void {
	batchDepth++;
}

export function endUndoBatch(): void {
	if (batchDepth > 0) batchDepth--;
}

export function isUndoBatched(): boolean {
	return batchDepth > 0;
}

/**
 * Зафиксировать снапшот «до действия» в стеке отката. Сбрасывает redo
 * (новое действие отменяет ветку повтора), обрезает глубину до лимита.
 * Внутри пачки запись не создаётся (её создаст сама пачка).
 */
export function commitUndoEntry(entry: {
	labelKey: TranslationKey | null;
	snapshot: UndoDataSnapshot;
}): UndoEntry | null {
	if (batchDepth > 0) return null;
	const full: UndoEntry = {
		id: nextEntryId++,
		labelKey: entry.labelKey,
		snapshot: entry.snapshot,
	};
	undoStack = [...undoStack, full];
	if (undoStack.length > MAX_UNDO_ENTRIES) {
		undoStack = undoStack.slice(undoStack.length - MAX_UNDO_ENTRIES);
	}
	redoStack = [];
	emit({ type: "commit", entry: full });
	return full;
}

/**
 * Снять верхнюю запись отката. Текущее состояние вызывающий передаёт как
 * `currentSnapshot` — оно попадает в стек повтора.
 */
export function popUndo(currentSnapshot: UndoDataSnapshot): UndoEntry | null {
	if (!undoStack.length) return null;
	const entry = undoStack[undoStack.length - 1];
	undoStack = undoStack.slice(0, -1);
	redoStack = [
		...redoStack,
		{ id: nextEntryId++, labelKey: entry.labelKey, snapshot: currentSnapshot },
	];
	if (redoStack.length > MAX_UNDO_ENTRIES) {
		redoStack = redoStack.slice(redoStack.length - MAX_UNDO_ENTRIES);
	}
	emit({ type: "undo", entry });
	return entry;
}

/** Симметрично popUndo: восстановить последнее отменённое действие. */
export function popRedo(currentSnapshot: UndoDataSnapshot): UndoEntry | null {
	if (!redoStack.length) return null;
	const entry = redoStack[redoStack.length - 1];
	redoStack = redoStack.slice(0, -1);
	undoStack = [
		...undoStack,
		{ id: nextEntryId++, labelKey: entry.labelKey, snapshot: currentSnapshot },
	];
	if (undoStack.length > MAX_UNDO_ENTRIES) {
		undoStack = undoStack.slice(undoStack.length - MAX_UNDO_ENTRIES);
	}
	emit({ type: "redo", entry });
	return entry;
}

/** Полная очистка истории (загрузка данных, смена аккаунта). */
export function clearUndoHistory(): void {
	if (!undoStack.length && !redoStack.length) return;
	undoStack = [];
	redoStack = [];
	emit({ type: "clear" });
}
