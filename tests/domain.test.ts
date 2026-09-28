import { test } from "node:test"
import assert from "node:assert/strict"

import { isActiveTask } from "../gui/shared/lib/types"
import { snapshotToState } from "../gui/shared/lib/store.tsx"
import { addMonthsClamped, computeNextDue } from "../gui/shared/lib/recurrence"
import { translate } from "../gui/shared/lib/i18n"
import { parseJSON, parseWeekdays } from "../gui/shared/storage/sql-common"
import type { StorageSnapshot } from "../gui/shared/storage/types"
import type { Task } from "../gui/shared/lib/types"

// --- isActiveTask ---------------------------------------------------------

test("isActiveTask: archived/deleted исключают задачу из активных", () => {
  assert.equal(isActiveTask({ archivedAt: null, deletedAt: null }), true)
  assert.equal(isActiveTask({ archivedAt: "2026-01-01T00:00:00Z", deletedAt: null }), false)
  assert.equal(isActiveTask({ archivedAt: null, deletedAt: "2026-01-01T00:00:00Z" }), false)
  assert.equal(isActiveTask({ archivedAt: "x", deletedAt: "y" }), false)
})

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
  }
}

const SNAPSHOT: StorageSnapshot = {
  boards: [],
  columns: [],
  tasks: [task("a"), task("b", { archivedAt: "x" }), task("c", { deletedAt: "y" })],
  labels: [],
  calendars: [],
  events: [],
  templates: [],
}

test("snapshotToState: activeTasks пересчитывается из tasks, снапшот проходит насквозь", () => {
  const state = snapshotToState(SNAPSHOT)
  assert.deepEqual(state.activeTasks.map((t) => t.id), ["a"])
  assert.equal(state.boards, SNAPSHOT.boards)
  assert.equal(state.templates, SNAPSHOT.templates)
})

// --- addMonthsClamped / computeNextDue ------------------------------------

test("addMonthsClamped: 31 января + 1 месяц = 28/29 февраля, а не 3 марта", () => {
  assert.equal(addMonthsClamped(new Date(2026, 0, 31), 1).getDate(), 28)
  assert.equal(addMonthsClamped(new Date(2026, 0, 31), 1).getMonth(), 1)
  assert.equal(addMonthsClamped(new Date(2024, 0, 31), 1).getDate(), 29) // високосный
  const same = addMonthsClamped(new Date(2026, 2, 15), 0)
  assert.equal(same.getMonth(), 2)
  assert.equal(same.getDate(), 15)
})

test("computeNextDue: none/нет даты/count<=1 — серия закончена", () => {
  const base = { dueDate: "2026-01-01T10:00:00", recurrenceDays: [], recurrenceInterval: 1, recurrenceEnd: null, recurrenceCount: null }
  assert.equal(computeNextDue({ ...base, recurrence: "none" }), null)
  assert.equal(computeNextDue({ ...base, recurrence: "daily", dueDate: null }), null)
  assert.equal(computeNextDue({ ...base, recurrence: "daily", recurrenceCount: 1 }), null)
})

test("computeNextDue: daily без дней недели — интервал в днях, время сохраняется", () => {
  const next = computeNextDue({
    dueDate: new Date(2026, 0, 1, 10, 30).toISOString(),
    recurrence: "daily",
    recurrenceDays: [],
    recurrenceInterval: 3,
    recurrenceEnd: null,
    recurrenceCount: null,
  })
  assert.ok(next)
  assert.equal(next.getDate(), 4)
  assert.equal(next.getHours(), 10)
  assert.equal(next.getMinutes(), 30)
})

test("computeNextDue: daily с выбранными днями — следующий выбранный день недели", () => {
  // 2026-01-02 — пятница; выбраны пн-пт (1-5): следующая — понедельник 5-е.
  const next = computeNextDue({
    dueDate: new Date(2026, 0, 2, 9, 0).toISOString(),
    recurrence: "daily",
    recurrenceDays: [1, 2, 3, 4, 5],
    recurrenceInterval: 1,
    recurrenceEnd: null,
    recurrenceCount: null,
  })
  assert.ok(next)
  assert.equal(next.getDay(), 1)
  assert.equal(next.getDate(), 5)
})

test("computeNextDue: weekly без дней — +7*interval дней", () => {
  const next = computeNextDue({
    dueDate: new Date(2026, 0, 1).toISOString(),
    recurrence: "weekly",
    recurrenceDays: [],
    recurrenceInterval: 2,
    recurrenceEnd: null,
    recurrenceCount: null,
  })
  assert.ok(next)
  assert.equal(next.getDate(), 15)
})

test("computeNextDue: monthly — с клампом дня месяца", () => {
  const next = computeNextDue({
    dueDate: new Date(2026, 0, 31).toISOString(),
    recurrence: "monthly",
    recurrenceDays: [],
    recurrenceInterval: 1,
    recurrenceEnd: null,
    recurrenceCount: null,
  })
  assert.ok(next)
  assert.equal(next.getMonth(), 1)
  assert.equal(next.getDate(), 28)
})

test("computeNextDue: recurrenceEnd — включительно, после — серия закончена", () => {
  const base = {
    dueDate: new Date(2026, 0, 1).toISOString(),
    recurrence: "daily" as const,
    recurrenceDays: [],
    recurrenceInterval: 1,
    recurrenceCount: null,
  }
  // Следующее 2 января; конец 2 января (включительно) — происходит.
  assert.ok(computeNextDue({ ...base, recurrenceEnd: "2026-01-02" }))
  // Конец 1 января — следующая уже за пределами.
  assert.equal(computeNextDue({ ...base, recurrenceEnd: "2026-01-01" }), null)
})

// --- i18n ------------------------------------------------------------------

const LOCALES = ["ru", "en", "es", "de", "fr", "pl"] as const

test("i18n: новый ключ noOtherTasks заполнен во всех локалях", () => {
  for (const l of LOCALES) {
    assert.ok(translate("noOtherTasks", l).length > 0, `пустой перевод noOtherTasks для ${l}`)
  }
})

test("i18n: translate падает в ru при неизвестной локали", () => {
  assert.equal(translate("calendar", "xx" as never), translate("calendar", "ru"))
})

// --- парсеры SQL-колонок ----------------------------------------------------

test("parseWeekdays/parseJSON: мусор и null не роняют разбор", () => {
  assert.deepEqual(parseWeekdays(null), [])
  assert.deepEqual(parseWeekdays(undefined), [])
  assert.deepEqual(parseWeekdays("not json"), [])
  assert.deepEqual(parseWeekdays("[1,3]"), [1, 3])
  assert.deepEqual(parseJSON("not json"), [])
  assert.deepEqual(parseJSON('["a","b"]'), ["a", "b"])
  assert.deepEqual(parseJSON('{"x":1}'), []) // не массив -> пусто
})
