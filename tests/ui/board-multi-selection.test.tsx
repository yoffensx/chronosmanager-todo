import type { Board as BoardType } from "@chronos/core/types";
import { ensureLocale, translate } from "@chronos/i18n";
import type { Storage } from "@chronos/storage/index.ts";
import { useStore } from "@chronos/store/index.tsx";
import { Sidebar } from "@chronos/ui/components/sidebar";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, test, vi } from "vitest";
import { renderWithProviders } from "./helpers";

// Sidebar требует AuthProvider — в UI-тестах он не нужен, мокаем.
vi.mock("@chronos/features/auth/lib/auth", () => ({
	useAuth: () => ({ user: null, signOut: () => {} }),
}));
vi.mock("@chronos/features/auth/lib/supabase", () => ({
	supabaseConfigured: false,
	getCurrentUserId: () => null,
	getSupabase: () =>
		Promise.reject(new Error("supabase is mocked off in tests")),
	requireUserId: () =>
		Promise.reject(new Error("supabase is mocked off in tests")),
}));

const storageStub = {
	type: "test",
	createBoard: (_b: BoardType) => Promise.resolve(),
	createColumns: () => Promise.resolve(),
	renameBoard: () => Promise.resolve(),
	updateBoardColor: () => Promise.resolve(),
	setBoardArchived: vi.fn(() => Promise.resolve()),
	setBoardGroup: vi.fn(() => Promise.resolve()),
	reorderBoards: vi.fn(() => Promise.resolve()),
	deleteBoard: vi.fn(() => Promise.resolve()),
	updateTask: () => Promise.resolve(),
	saveTaskPositions: () => Promise.resolve(),
	replaceAll: vi.fn(() => Promise.resolve()),
} as unknown as Storage;

function makeBoard(
	overrides: Partial<BoardType> & {
		id: string;
		name: string;
		position: number;
	},
): BoardType {
	return {
		color: "#4c9aff",
		createdAt: "2026-01-01T00:00:00Z",
		groupName: null,
		archivedAt: null,
		...overrides,
	};
}

const boards: BoardType[] = [
	makeBoard({ id: "b1", name: "Личная", position: 0 }),
	makeBoard({ id: "b2", name: "Сервисы", position: 1, groupName: "Работа" }),
	makeBoard({ id: "b3", name: "Инфра", position: 2, groupName: "Работа" }),
];

function seedStore() {
	useStore.setState({
		ready: true,
		storage: storageStub,
		boards: boards.map((b) => ({ ...b })),
		columns: [],
		tasks: [],
		activeTasks: [],
		labels: [],
		calendars: [],
		events: [],
		templates: [],
	});
}

function renderSidebar() {
	return renderWithProviders(
		<MemoryRouter initialEntries={["/board/b1"]}>
			<Sidebar open />
		</MemoryRouter>,
	);
}

function shiftClickBoard(name: string) {
	fireEvent.click(screen.getByText(name), { shiftKey: true });
}

beforeEach(async () => {
	localStorage.setItem(
		"chronosmanager:settings",
		JSON.stringify({ locale: "ru" }),
	);
	await ensureLocale("ru");
	localStorage.removeItem("chronosmanager:sidebar:tab");
	localStorage.removeItem("chronosmanager:sidebar:collapsed-groups");
	vi.clearAllMocks();
	seedStore();
});

test("board-multi-selection: Shift+ЛКМ выделяет доску и показывает панель массовых действий", async () => {
	renderSidebar();
	expect(screen.queryByLabelText(translate("selectedBoards", "ru"))).toBeNull();

	shiftClickBoard("Личная");
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("1");

	// Повторный Shift+клик снимает выделение и скрывает панель
	shiftClickBoard("Личная");
	await waitFor(() => {
		expect(
			screen.queryByLabelText(translate("selectedBoards", "ru")),
		).toBeNull();
	});
});

test("board-multi-selection: при активном выделении клик переключает выбор досок", () => {
	renderSidebar();

	shiftClickBoard("Личная");
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("1");

	// Клик по второй доске добавляет её в мультивыбор
	fireEvent.click(screen.getByText("Сервисы"));
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("2");

	// Повторный клик снимает с неё выделение
	fireEvent.click(screen.getByText("Сервисы"));
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("1");
});

test("board-multi-selection: Escape и кнопка закрытия снимают выделение", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	shiftClickBoard("Сервисы");
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("2");

	// Нажатие Escape
	fireEvent.keyDown(window, { key: "Escape" });
	await waitFor(() => {
		expect(
			screen.queryByLabelText(translate("selectedBoards", "ru")),
		).toBeNull();
	});

	// Выделяем снова и кликаем кнопку сброса
	shiftClickBoard("Личная");
	expect(
		screen.getByLabelText(translate("selectedBoards", "ru")).textContent,
	).toBe("1");

	fireEvent.click(screen.getByLabelText(translate("clearSelection", "ru")));
	await waitFor(() => {
		expect(
			screen.queryByLabelText(translate("selectedBoards", "ru")),
		).toBeNull();
	});
});

test("board-multi-selection: массовое объединение в новую группу", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	shiftClickBoard("Сервисы");

	// Открываем попап объединения в группу
	fireEvent.click(screen.getByLabelText(translate("mergeToGroup", "ru")));

	const input = screen.getByPlaceholderText(translate("boardGroup", "ru"));
	fireEvent.change(input, { target: { value: "Новый кластер" } });
	fireEvent.keyDown(input, { key: "Enter" });

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.groupName,
		).toBe("Новый кластер");
		expect(
			useStore.getState().boards.find((b) => b.id === "b2")!.groupName,
		).toBe("Новый кластер");
	});
	expect(storageStub.setBoardGroup).toHaveBeenCalledWith("b1", "Новый кластер");
	expect(storageStub.setBoardGroup).toHaveBeenCalledWith("b2", "Новый кластер");
	// Панель скрылась после применения
	expect(screen.queryByLabelText(translate("selectedBoards", "ru"))).toBeNull();
});

test("board-multi-selection: массовое объединение в существующую группу по клику", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	fireEvent.click(screen.getByLabelText(translate("mergeToGroup", "ru")));

	// Кликаем по кнопке существующей группы "Работа"
	const groupBtn = screen.getByRole("button", { name: "Работа" });
	fireEvent.click(groupBtn);

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.groupName,
		).toBe("Работа");
	});
	expect(storageStub.setBoardGroup).toHaveBeenCalledWith("b1", "Работа");
});

test("board-multi-selection: массовая архивация выбранных досок", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	shiftClickBoard("Сервисы");

	fireEvent.click(screen.getByLabelText(translate("archiveBoard", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.archivedAt,
		).not.toBeNull();
		expect(
			useStore.getState().boards.find((b) => b.id === "b2")!.archivedAt,
		).not.toBeNull();
	});
	expect(storageStub.setBoardArchived).toHaveBeenCalledWith(
		"b1",
		expect.any(String),
	);
	expect(storageStub.setBoardArchived).toHaveBeenCalledWith(
		"b2",
		expect.any(String),
	);
	await waitFor(() => {
		expect(
			screen.queryByLabelText(translate("selectedBoards", "ru")),
		).toBeNull();
	});
});

test("board-multi-selection: массовое удаление выбранных досок", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	shiftClickBoard("Сервисы");

	fireEvent.click(screen.getByLabelText(translate("deleteSelected", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1"),
		).toBeUndefined();
		expect(
			useStore.getState().boards.find((b) => b.id === "b2"),
		).toBeUndefined();
	});
	expect(useStore.getState().boards).toHaveLength(1);
	expect(useStore.getState().boards[0].id).toBe("b3");
});

test("board-multi-selection: удаление выбранных досок по горячей клавише D / Delete", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	shiftClickBoard("Сервисы");

	// Нажатие клавиши 'd' / 'KeyD'
	fireEvent.keyDown(window, { key: "d", code: "KeyD" });

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1"),
		).toBeUndefined();
		expect(
			useStore.getState().boards.find((b) => b.id === "b2"),
		).toBeUndefined();
	});
	expect(useStore.getState().boards).toHaveLength(1);
	expect(useStore.getState().boards[0].id).toBe("b3");
});

test("board-multi-selection: горячая клавиша D не удаляет доски при вводе в input", async () => {
	renderSidebar();

	shiftClickBoard("Личная");
	fireEvent.click(screen.getByLabelText(translate("mergeToGroup", "ru")));

	const input = screen.getByPlaceholderText(translate("boardGroup", "ru"));
	// Нажатие 'd' внутри инпута
	fireEvent.keyDown(input, { key: "d", code: "KeyD" });

	// Доска не должна быть удалена
	expect(useStore.getState().boards.find((b) => b.id === "b1")).toBeDefined();
});
