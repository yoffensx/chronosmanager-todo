import assert from "node:assert/strict";
import { test } from "node:test";
import { parseJSON, parseWeekdays } from "../packages/storage/src/sql-common";
import type { StorageSnapshot } from "../packages/storage/src/types";
import {
	applyDropOrder,
	findMoveBlock,
} from "../packages/core/src/move-guards";
import {
	addMonthsClamped,
	computeNextDue,
} from "../packages/core/src/recurrence";
import type { Task } from "../packages/core/src/types";
import { isActiveTask } from "../packages/core/src/types";
import { ensureLocale, translate } from "../packages/i18n/src/i18n";
import { dict as dictDe } from "../packages/i18n/src/i18n/de";
import { dict as dictEn } from "../packages/i18n/src/i18n/en";
import { dict as dictEs } from "../packages/i18n/src/i18n/es";
import { dict as dictFr } from "../packages/i18n/src/i18n/fr";
import { dict as dictPl } from "../packages/i18n/src/i18n/pl";
import { dict as dictRu } from "../packages/i18n/src/i18n/ru";
import { snapshotToState } from "../packages/store/src/index.tsx";

// --- isActiveTask ---------------------------------------------------------

test("isActiveTask: archived/deleted исключают задачу из активных", () => {
	assert.equal(isActiveTask({ archivedAt: null, deletedAt: null }), true);
	assert.equal(
		isActiveTask({ archivedAt: "2026-01-01T00:00:00Z", deletedAt: null }),
		false,
	);
	assert.equal(
		isActiveTask({ archivedAt: null, deletedAt: "2026-01-01T00:00:00Z" }),
		false,
	);
	assert.equal(isActiveTask({ archivedAt: "x", deletedAt: "y" }), false);
});

// --- snapshotToState ------------------------------------------------------

function task(id: string, overrides: Partial<Task> = {}): Task {
	return {
		id,
		columnId: "c1",
		boardId: "b1",
		title: id,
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

const SNAPSHOT: StorageSnapshot = {
	boards: [],
	columns: [],
	tasks: [
		task("a"),
		task("b", { archivedAt: "x" }),
		task("c", { deletedAt: "y" }),
	],
	labels: [],
	calendars: [],
	events: [],
	templates: [],
};

test("snapshotToState: activeTasks пересчитывается из tasks, снапшот проходит насквозь", () => {
	const state = snapshotToState(SNAPSHOT);
	assert.deepEqual(
		state.activeTasks.map((t) => t.id),
		["a"],
	);
	assert.equal(state.boards, SNAPSHOT.boards);
	assert.equal(state.templates, SNAPSHOT.templates);
});

// --- addMonthsClamped / computeNextDue ------------------------------------

test("addMonthsClamped: 31 января + 1 месяц = 28/29 февраля, а не 3 марта", () => {
	assert.equal(addMonthsClamped(new Date(2026, 0, 31), 1).getDate(), 28);
	assert.equal(addMonthsClamped(new Date(2026, 0, 31), 1).getMonth(), 1);
	assert.equal(addMonthsClamped(new Date(2024, 0, 31), 1).getDate(), 29); // високосный
	const same = addMonthsClamped(new Date(2026, 2, 15), 0);
	assert.equal(same.getMonth(), 2);
	assert.equal(same.getDate(), 15);
});

test("computeNextDue: none/нет даты/count<=1 — серия закончена", () => {
	const base = {
		dueDate: "2026-01-01T10:00:00",
		recurrenceDays: [],
		recurrenceInterval: 1,
		recurrenceEnd: null,
		recurrenceCount: null,
	};
	assert.equal(computeNextDue({ ...base, recurrence: "none" }), null);
	assert.equal(
		computeNextDue({ ...base, recurrence: "daily", dueDate: null }),
		null,
	);
	assert.equal(
		computeNextDue({ ...base, recurrence: "daily", recurrenceCount: 1 }),
		null,
	);
});

test("computeNextDue: daily без дней недели — интервал в днях, время сохраняется", () => {
	const next = computeNextDue({
		dueDate: new Date(2026, 0, 1, 10, 30).toISOString(),
		recurrence: "daily",
		recurrenceDays: [],
		recurrenceInterval: 3,
		recurrenceEnd: null,
		recurrenceCount: null,
	});
	assert.ok(next);
	assert.equal(next.getDate(), 4);
	assert.equal(next.getHours(), 10);
	assert.equal(next.getMinutes(), 30);
});

test("computeNextDue: daily с выбранными днями — следующий выбранный день недели", () => {
	// 2026-01-02 — пятница; выбраны пн-пт (1-5): следующая — понедельник 5-е.
	const next = computeNextDue({
		dueDate: new Date(2026, 0, 2, 9, 0).toISOString(),
		recurrence: "daily",
		recurrenceDays: [1, 2, 3, 4, 5],
		recurrenceInterval: 1,
		recurrenceEnd: null,
		recurrenceCount: null,
	});
	assert.ok(next);
	assert.equal(next.getDay(), 1);
	assert.equal(next.getDate(), 5);
});

test("computeNextDue: weekly без дней — +7*interval дней", () => {
	const next = computeNextDue({
		dueDate: new Date(2026, 0, 1).toISOString(),
		recurrence: "weekly",
		recurrenceDays: [],
		recurrenceInterval: 2,
		recurrenceEnd: null,
		recurrenceCount: null,
	});
	assert.ok(next);
	assert.equal(next.getDate(), 15);
});

test("computeNextDue: monthly — с клампом дня месяца", () => {
	const next = computeNextDue({
		dueDate: new Date(2026, 0, 31).toISOString(),
		recurrence: "monthly",
		recurrenceDays: [],
		recurrenceInterval: 1,
		recurrenceEnd: null,
		recurrenceCount: null,
	});
	assert.ok(next);
	assert.equal(next.getMonth(), 1);
	assert.equal(next.getDate(), 28);
});

test("computeNextDue: recurrenceEnd — включительно, после — серия закончена", () => {
	const base = {
		dueDate: new Date(2026, 0, 1).toISOString(),
		recurrence: "daily" as const,
		recurrenceDays: [],
		recurrenceInterval: 1,
		recurrenceCount: null,
	};
	// Следующее 2 января; конец 2 января (включительно) — происходит.
	assert.ok(computeNextDue({ ...base, recurrenceEnd: "2026-01-02" }));
	// Конец 1 января — следующая уже за пределами.
	assert.equal(computeNextDue({ ...base, recurrenceEnd: "2026-01-01" }), null);
});

// --- i18n ------------------------------------------------------------------

const LOCALES = ["ru", "en", "es", "de", "fr", "pl"] as const;
const DICTS: Record<(typeof LOCALES)[number], Record<string, string>> = {
	ru: dictRu,
	en: dictEn,
	es: dictEs,
	de: dictDe,
	fr: dictFr,
	pl: dictPl,
};

test("i18n: словари всех локалей содержат ключи 1:1 с en-базой и непустые значения", () => {
	const keys = Object.keys(dictEn).sort();
	for (const l of LOCALES) {
		const dict = DICTS[l];
		assert.deepEqual(
			Object.keys(dict).sort(),
			keys,
			`расхождение ключей в ${l}`,
		);
		for (const key of keys) {
			assert.ok(dict[key].length > 0, `пустой перевод ${key} для ${l}`);
		}
	}
});

test("i18n: translate отдаёт значение активной локали после ensureLocale", async () => {
	// В node-окружении словарь не-en локали — динамический импорт: догружаем явно.
	await ensureLocale("ru");
	await ensureLocale("de");
	assert.equal(translate("calendar", "ru"), dictRu.calendar);
	assert.equal(translate("calendar", "de"), dictDe.calendar);
});

test("i18n: translate падает в английскую базу при неизвестной локали", () => {
	assert.equal(translate("calendar", "xx" as never), dictEn.calendar);
});

// --- move-guards -----------------------------------------------------------

const column = (id: string, wipLimit: number | null = null) => ({
	id,
	boardId: "b1",
	name: id,
	position: 0,
	wipLimit,
});

test("findMoveBlock: зависимость с незавершённой задачей блокирует перемещение", () => {
	const blocker = task("blocker");
	const moving = task("m", { dependencyIds: ["blocker"] });
	assert.equal(
		findMoveBlock(moving, column("c2"), [blocker, moving]),
		"dependencyBlocked",
	);
	// Завершённый блокер не мешает.
	const done = task("blocker", { completedAt: "2026-01-01T00:00:00Z" });
	assert.equal(findMoveBlock(moving, column("c2"), [done, moving]), null);
});

test("findMoveBlock: WIP-лимит цели запрещает переход", () => {
	const dest = column("c2", 2);
	const moving = task("m");
	const inDest = [task("x", { columnId: "c2" }), task("y", { columnId: "c2" })];
	assert.equal(findMoveBlock(moving, dest, [...inDest, moving]), "wipLimit");
	// С учётом уходящей задачи место есть; архив/удаление не считаются.
	assert.equal(
		findMoveBlock(moving, dest, [
			task("x", { columnId: "c2", archivedAt: "a" }),
			task("y", { columnId: "c2" }),
			moving,
		]),
		null,
	);
});

test("findMoveBlock: WIP=0 — колонка без лимита, а не «ноль задач»", () => {
	// Историческая ловушка: wip_limit = 0 в БД раньше блокировал любые переносы
	// (2/0 красным). 0 и null — единая семантика «без лимита».
	const dest = column("c2", 0);
	const moving = task("m");
	const inDest = [task("x", { columnId: "c2" }), task("y", { columnId: "c2" })];
	assert.equal(findMoveBlock(moving, dest, [...inDest, moving]), null);
	assert.equal(
		findMoveBlock(moving, column("c2", null), [...inDest, moving]),
		null,
	);
});

test("applyDropOrder: active встаёт на позицию over, позиции нормализуются", () => {
	const a = task("a", { position: 0 });
	const b = task("b", { position: 1 });
	const c = task("c", { position: 2 });
	const ordered = applyDropOrder([a, b, c], "c", "a");
	// active "c" встаёт на индекс over "a" (семантика прежнего splice-кода доски).
	assert.deepEqual(
		ordered.map((t) => t.id),
		["c", "a", "b"],
	);
	// over нет в колонке — в конец.
	const tail = applyDropOrder([a, b, c], "c", "missing");
	assert.deepEqual(
		tail.map((t) => t.id),
		["a", "b", "c"],
	);
	// active отсутствует — порядок не меняется.
	assert.deepEqual(
		applyDropOrder([a, b, c], "missing", "a").map((t) => t.id),
		["a", "b", "c"],
	);
});

// --- парсеры SQL-колонок ----------------------------------------------------

test("parseWeekdays/parseJSON: мусор и null не роняют разбор", () => {
	assert.deepEqual(parseWeekdays(null), []);
	assert.deepEqual(parseWeekdays(undefined), []);
	assert.deepEqual(parseWeekdays("not json"), []);
	assert.deepEqual(parseWeekdays("[1,3]"), [1, 3]);
	assert.deepEqual(parseJSON("not json"), []);
	assert.deepEqual(parseJSON('["a","b"]'), ["a", "b"]);
	assert.deepEqual(parseJSON('{"x":1}'), []); // не массив -> пусто
});
