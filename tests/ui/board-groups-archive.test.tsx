import type { Board as BoardType } from "@chronos/core/types";
import { ensureLocale, translate } from "@chronos/i18n";
import type { Storage } from "@chronos/storage/index.ts";
import { useStore } from "@chronos/store/index.tsx";
import { Sidebar } from "@chronos/ui/components/sidebar";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
	// Ленивый клиент: в офлайн-тестах реальный supabase-js не нужен.
	getSupabase: () =>
		Promise.reject(new Error("supabase is mocked off in tests")),
	requireUserId: () =>
		Promise.reject(new Error("supabase is mocked off in tests")),
}));

// Stub-хранилище: тесты проверяют группировку/архив досок в сайдбаре,
// а не SQL — внешние записи фиксируются моками.
const storageStub = {
	type: "test",
	createBoard: (_b: BoardType) => Promise.resolve(),
	createColumns: () => Promise.resolve(),
	renameBoard: () => Promise.resolve(),
	updateBoardColor: () => Promise.resolve(),
	setBoardArchived: vi.fn(() => Promise.resolve()),
	setBoardGroup: vi.fn(() => Promise.resolve()),
	reorderBoards: vi.fn(() => Promise.resolve()),
	deleteBoard: () => Promise.resolve(),
	updateTask: () => Promise.resolve(),
	saveTaskPositions: () => Promise.resolve(),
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

/** Строка доски в сайдбаре — li, содержащий ссылку с её именем. */
function boardRow(name: string): HTMLElement {
	return screen.getByText(name).closest("li")!;
}

function openBoardMenu(name: string) {
	fireEvent.click(
		within(boardRow(name)).getByLabelText(translate("boardMenu", "ru")),
	);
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
	localStorage.removeItem("chronosmanager:sidebar:tab");
	localStorage.removeItem("chronosmanager:sidebar:collapsed-groups");
	vi.clearAllMocks();
	seedStore();
});

test("board-groups: стор архивирует доску и восстанавливает в конец списка", async () => {
	useStore.getState().setBoardArchived("b1", true);

	const b1 = useStore.getState().boards.find((b) => b.id === "b1")!;
	expect(b1.archivedAt).not.toBeNull();
	expect(storageStub.setBoardArchived).toHaveBeenCalledWith(
		"b1",
		expect.any(String),
	);

	useStore.getState().setBoardArchived("b1", false);
	const restored = useStore.getState().boards.find((b) => b.id === "b1")!;
	expect(restored.archivedAt).toBeNull();
	// Восстановленная доска встаёт в конец, а не возвращается на старую позицию.
	expect(restored.position).toBe(3);
});

test("board-groups: стор назначает группу (trim) и снимает по null", () => {
	useStore.getState().setBoardGroup("b1", "  Проекты  ");
	expect(useStore.getState().boards.find((b) => b.id === "b1")!.groupName).toBe(
		"Проекты",
	);
	expect(storageStub.setBoardGroup).toHaveBeenCalledWith("b1", "Проекты");

	useStore.getState().setBoardGroup("b1", null);
	expect(
		useStore.getState().boards.find((b) => b.id === "b1")!.groupName,
	).toBeNull();
});

test("board-groups: сайдбар группирует доски заголовками кластеров", () => {
	renderSidebar();

	// Заголовок группы с числом досок; доски без группы — без заголовка.
	const header = screen.getByText("Работа").closest("button")!;
	expect(header.getAttribute("aria-expanded")).toBe("true");
	expect(screen.getByText("Сервисы")).not.toBeNull();
	expect(screen.getByText("Инфра")).not.toBeNull();
	expect(screen.getByText("Личная")).not.toBeNull();
});

test("board-groups: клик по группе схлопывает и разворачивает кластер", () => {
	renderSidebar();

	fireEvent.click(screen.getByText("Работа"));
	expect(screen.queryByText("Сервисы")).toBeNull();
	expect(screen.queryByText("Инфра")).toBeNull();
	expect(screen.getByText("Личная")).not.toBeNull();
	// Состояние коллапса сохраняется между сессиями (device-local).
	expect(
		JSON.parse(
			localStorage.getItem("chronosmanager:sidebar:collapsed-groups")!,
		),
	).toEqual({
		Работа: true,
	});

	fireEvent.click(screen.getByText("Работа"));
	expect(screen.getByText("Сервисы")).not.toBeNull();
});

test("board-groups: меню доски назначает группу через поле группы", async () => {
	renderSidebar();

	openBoardMenu("Личная");
	const groupInput = screen.getByPlaceholderText(translate("boardGroup", "ru"));
	fireEvent.change(groupInput, { target: { value: "Проекты" } });
	fireEvent.keyDown(groupInput, { key: "Enter" });

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.groupName,
		).toBe("Проекты");
	});
	// Заголовок нового кластера появился сразу.
	expect(screen.getByText("Проекты")).not.toBeNull();
});

test("board-archive: архивные доски скрыты в Актив и видны в табе Архив", async () => {
	useStore.getState().setBoardArchived("b1", true);
	renderSidebar();

	// Актив по умолчанию: архивной доски нет, счётчик на табе Архив.
	expect(screen.queryByText("Личная")).toBeNull();
	const tablist = screen.getByRole("tablist");
	const archiveTab = within(tablist).getByText(translate("archive", "ru"));
	expect(archiveTab.textContent).toContain("1");

	fireEvent.click(archiveTab);
	expect(screen.getByText("Личная")).not.toBeNull();
	expect(screen.queryByText("Сервисы")).toBeNull();
	// Пустой группы в архиве нет — только архивные доски.
	expect(screen.queryByText("Работа")).toBeNull();
});

test("board-archive: доска восстанавливается из архива через меню", async () => {
	useStore.getState().setBoardArchived("b1", true);
	renderSidebar();

	fireEvent.click(screen.getByText(translate("archive", "ru")));
	openBoardMenu("Личная");
	fireEvent.click(screen.getByText(translate("restore", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.archivedAt,
		).toBeNull();
	});
	// Восстановленная доска доступна в табе Актив.
	fireEvent.click(screen.getByText(translate("boardsActive", "ru")));
	expect(screen.getByText("Личная")).not.toBeNull();
});

test("board-archive: меню активной доски предлагает «В архив»", async () => {
	renderSidebar();

	openBoardMenu("Личная");
	fireEvent.click(screen.getByText(translate("archiveBoard", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.archivedAt,
		).not.toBeNull();
	});
});

test("board-context: ПКМ по строке доски открывает рабочее меню", async () => {
	renderSidebar();

	fireEvent.contextMenu(boardRow("Личная"));
	// Меню открылось ПКМ — те же поля, что у ⋯-меню.
	expect(
		screen.getByPlaceholderText(translate("boardGroup", "ru")),
	).not.toBeNull();

	// Меню, открытое ПКМ, функционально: «В архив» архивирует доску.
	fireEvent.click(screen.getByText(translate("archiveBoard", "ru")));
	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.archivedAt,
		).not.toBeNull();
	});
});

test("board-context: ПКМ по архивной доске открывает меню с «Восстановить»", async () => {
	useStore.getState().setBoardArchived("b1", true);
	renderSidebar();

	fireEvent.click(screen.getByText(translate("archive", "ru")));
	fireEvent.contextMenu(boardRow("Личная"));
	fireEvent.click(screen.getByText(translate("restore", "ru")));

	await waitFor(() => {
		expect(
			useStore.getState().boards.find((b) => b.id === "b1")!.archivedAt,
		).toBeNull();
	});
});
