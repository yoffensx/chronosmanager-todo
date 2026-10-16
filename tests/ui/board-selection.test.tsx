import type { Board as BoardType, Column, Task } from "@chronos/core/types";
import { Board } from "@chronos/features/kanban/components/board";
import { ensureLocale, translate } from "@chronos/i18n";
import type { Storage } from "@chronos/storage/index.ts";
import { useStore } from "@chronos/store/index.tsx";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { renderWithProviders } from "./helpers";

// Stub-хранилище: тесты проверяют выделение и bulk-действия доски,
// а не SQL — внешние записи просто фиксируются. replaceAll нужен для
// undo-восстановления (undo-actions персистит снапшот через него).
const storageStub = {
	type: "test",
	updateTask: () => Promise.resolve(),
	deleteTask: () => Promise.resolve(),
	saveTaskPositions: () => Promise.resolve(),
	replaceAll: () => Promise.resolve(),
} as unknown as Storage;

const board: BoardType = {
	id: "b1",
	name: "Тестовая доска",
	color: "#10b981",
	position: 0,
	createdAt: "2026-01-01T00:00:00Z",
	groupName: null,
	archivedAt: null,
};

const otherBoard: BoardType = {
	id: "b2",
	name: "Вторая доска",
	color: "#f59e0b",
	position: 1,
	createdAt: "2026-01-01T00:00:00Z",
	groupName: null,
	archivedAt: null,
};

const columns: Column[] = [
	{ id: "c1", boardId: "b1", name: "To Do", position: 0 },
	{ id: "c2", boardId: "b1", name: "Ready", position: 1 },
	{ id: "c3", boardId: "b2", name: "Backlog", position: 0 },
];

function makeTask(overrides: Partial<Task> & { id: string }): Task {
	return {
		columnId: "c1",
		boardId: "b1",
		title: `Задача`,
		description: "",
		priority: "medium",
		dueDate: null,
		hasDueTime: false,
		dueEnd: null,
		recurrence: "none",
		recurrenceDays: [],
		recurrenceInterval: 1,
		recurrenceEnd: null,
		recurrenceCount: null,
		position: 0,
		createdAt: "2026-01-01T00:00:00Z",
		completedAt: null,
		archivedAt: null,
		deletedAt: null,
		focusSeconds: 0,
		labelIds: [],
		subtasks: [],
		...overrides,
	};
}

const tasks: Task[] = [
	makeTask({ id: "t1", title: "Задача 1", position: 0 }),
	makeTask({ id: "t2", title: "Задача 2", position: 1 }),
	makeTask({ id: "t3", title: "Задача 3", columnId: "c2", position: 0 }),
];

function seedStore() {
	useStore.setState({
		ready: true,
		storage: storageStub,
		boards: [board, otherBoard],
		columns,
		tasks,
		activeTasks: tasks,
		labels: [],
		calendars: [],
		events: [],
		templates: [],
	});
}

function renderBoard() {
	renderWithProviders(<Board board={board} />);
}

function shiftContextMenu(title: string) {
	fireEvent.contextMenu(screen.getByText(title), { shiftKey: true, button: 2 });
}

function cardRoot(title: string): HTMLElement {
	return screen.getByText(title).closest("div")!;
}

beforeEach(async () => {
	// Дефолт локали приложения — en (theme.tsx DEFAULTS); тесты словаря пинят ru явно.
	localStorage.setItem(
		"chronosmanager:settings",
		JSON.stringify({ locale: "ru" }),
	);
	// Словарь локали — динамический чанк: догружаем до рендера, иначе первый
	// рендер покажет en-фолбэк.
	await ensureLocale("ru");
	seedStore();
});

test("board-selection: Shift+ПКМ выделяет карточку и показывает панель действий", async () => {
	renderBoard();
	expect(screen.queryByLabelText(translate("selectedTasks", "ru"))).toBeNull();

	shiftContextMenu("Задача 1");
	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")).textContent,
	).toBe("1");
	expect(cardRoot("Задача 1").className).toContain(
		"shadow-[0_0_0_2px_var(--primary)",
	);

	// Повторный Shift+ПКМ снимает выделение (панель уходит с анимацией).
	shiftContextMenu("Задача 1");
	await waitFor(() =>
		expect(
			screen.queryByLabelText(translate("selectedTasks", "ru")),
		).toBeNull(),
	);
	expect(cardRoot("Задача 1").className).not.toContain(
		"shadow-[0_0_0_2px_var(--primary)",
	);
});

test("board-selection: Shift+ПКМ и Shift+ЛКМ выделяют, но не открывают диалог задачи", () => {
	renderBoard();

	shiftContextMenu("Задача 1");
	// Shift+левый клик — тоже выделение (конвенция ОС).
	fireEvent.click(screen.getByText("Задача 2"), { shiftKey: true });

	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")).textContent,
	).toBe("2");
	// Диалог задачи закрыт: плейсхолдер заголовка не отрендерен.
	expect(
		screen.queryByPlaceholderText(translate("taskTitle", "ru")),
	).toBeNull();
});

test("board-selection: при активном выделении левый клик переключает выделение", () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	fireEvent.click(screen.getByText("Задача 2"));

	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")).textContent,
	).toBe("2");
	expect(cardRoot("Задача 2").className).toContain(
		"shadow-[0_0_0_2px_var(--primary)",
	);

	fireEvent.click(screen.getByText("Задача 2"));
	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")).textContent,
	).toBe("1");
});

test("board-selection: Escape снимает выделение", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")),
	).not.toBeNull();

	fireEvent.keyDown(window, { key: "Escape" });
	await waitFor(() =>
		expect(
			screen.queryByLabelText(translate("selectedTasks", "ru")),
		).toBeNull(),
	);
});

test("board-selection: массовое удаление помечает deletedAt, undo возвращает задачи", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	shiftContextMenu("Задача 2");
	fireEvent.click(screen.getByText(translate("deleteSelected", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
		).not.toBeNull();
		expect(
			useStore.getState().tasks.find((t) => t.id === "t2")!.deletedAt,
		).not.toBeNull();
	});
	expect(useStore.getState().activeTasks).toHaveLength(1);

	// Undo-тарост: восстанавливает все удалённые карточки.
	fireEvent.click(screen.getByText(translate("undoAction", "ru")));
	await waitFor(() => {
		expect(
			useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
		).toBeNull();
		expect(
			useStore.getState().tasks.find((t) => t.id === "t2")!.deletedAt,
		).toBeNull();
	});
	expect(useStore.getState().activeTasks).toHaveLength(3);
});

test("board-selection: хоткей D удаляет выбранные карточки", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	shiftContextMenu("Задача 2");

	fireEvent.keyDown(window, { key: "d", code: "KeyD" });

	await waitFor(() => {
		expect(
			useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
		).not.toBeNull();
		expect(
			useStore.getState().tasks.find((t) => t.id === "t2")!.deletedAt,
		).not.toBeNull();
	});
	expect(useStore.getState().activeTasks).toHaveLength(1);
});

test("board-selection: хоткей D игнорируется при наборе текста в поле", () => {
	renderBoard();
	shiftContextMenu("Задача 1");

	const input = document.createElement("input");
	document.body.appendChild(input);
	fireEvent.keyDown(input, { key: "d", code: "KeyD", bubbles: true });

	// Выделение не удаляется: хоткей молчит в полях ввода.
	expect(
		useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
	).toBeNull();
	input.remove();
});

test("board-selection: перенос в другую доску обновляет boardId", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");

	fireEvent.click(screen.getByText(translate("moveTo", "ru")));
	const popover = await screen.findByRole("dialog");
	fireEvent.click(within(popover).getByText("Backlog"));

	await waitFor(() => {
		const t1 = useStore.getState().tasks.find((t) => t.id === "t1")!;
		expect(t1.boardId).toBe("b2");
		expect(t1.columnId).toBe("c3");
		expect(t1.position).toBe(0);
	});
});

test("board-selection: удалённые задачи восстанавливаются из корзины", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	fireEvent.keyDown(window, { key: "d", code: "KeyD" });
	await waitFor(() =>
		expect(
			useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
		).not.toBeNull(),
	);

	// Открываем корзину и восстанавливаем задачу.
	fireEvent.click(screen.getByLabelText(translate("trash", "ru")));
	const dialog = await screen.findByRole("dialog");
	expect(within(dialog).getByText("Задача 1")).not.toBeNull();
	fireEvent.click(within(dialog).getByLabelText(translate("restore", "ru")));

	await waitFor(() =>
		expect(
			useStore.getState().tasks.find((t) => t.id === "t1")!.deletedAt,
		).toBeNull(),
	);
	expect(useStore.getState().activeTasks).toHaveLength(3);
});

test("board-selection: просроченные в корзине задачи чистятся при открытии", async () => {
	seedStore();
	const staleTask = {
		...makeTask({ id: "t9", title: "Старая задача" }),
		deletedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
	};
	useStore.setState({ tasks: [...tasks, staleTask], activeTasks: tasks });
	renderBoard();

	fireEvent.click(screen.getByLabelText(translate("trash", "ru")));

	await waitFor(() =>
		expect(
			useStore.getState().tasks.find((t) => t.id === "t9"),
		).toBeUndefined(),
	);
});

test("board-selection: в корзине выделение строк и массовое восстановление", async () => {
	seedStore();
	const now = Date.now();
	const d1 = {
		...makeTask({ id: "t9", title: "Корзина 1" }),
		deletedAt: new Date(now).toISOString(),
	};
	const d2 = {
		...makeTask({ id: "t10", title: "Корзина 2" }),
		deletedAt: new Date(now).toISOString(),
	};
	useStore.setState({ tasks: [...tasks, d1, d2], activeTasks: tasks });
	renderBoard();

	fireEvent.click(screen.getByLabelText(translate("trash", "ru")));
	const dialog = await screen.findByRole("dialog");

	// Клик и Shift+клик по строкам — выделение.
	fireEvent.click(within(dialog).getByText("Корзина 1"));
	fireEvent.click(within(dialog).getByText("Корзина 2"), { shiftKey: true });
	expect(
		screen.getByLabelText(translate("selectedTasks", "ru")).textContent,
	).toBe("2");

	// Массовое восстановление выделенного.
	fireEvent.click(
		within(dialog).getByRole("button", {
			name: `${translate("restore", "ru")} (2)`,
		}),
	);
	await waitFor(() => {
		expect(
			useStore.getState().tasks.find((t) => t.id === "t9")!.deletedAt,
		).toBeNull();
		expect(
			useStore.getState().tasks.find((t) => t.id === "t10")!.deletedAt,
		).toBeNull();
	});
	expect(useStore.getState().activeTasks).toHaveLength(5);
});

test("board-selection: массовый перенос пишет columnId и позиции в конец целевой колонки", async () => {
	renderBoard();
	shiftContextMenu("Задача 1");
	shiftContextMenu("Задача 2");

	fireEvent.click(screen.getByText(translate("moveTo", "ru")));
	// Пункт меню ищем внутри поповера (role=dialog), не в заголовке колонки.
	const popover = await screen.findByRole("dialog");
	fireEvent.click(within(popover).getByText("Ready"));

	await waitFor(() => {
		const t1 = useStore.getState().tasks.find((t) => t.id === "t1")!;
		const t2 = useStore.getState().tasks.find((t) => t.id === "t2")!;
		expect(t1.columnId).toBe("c2");
		expect(t2.columnId).toBe("c2");
		expect(t1.position).toBe(1);
		expect(t2.position).toBe(2);
	});
});
