import { test } from "node:test"
import assert from "node:assert/strict"

import { DONE_KEEP_VISIBLE, staleDoneTaskIds } from "../gui/shared/lib/archive"
import type { Column, Task } from "../gui/shared/lib/types"

// Авто-архив: чистая функция staleDoneTaskIds — завершённые задачи в done-kind
// колонках сверх последних DONE_KEEP_VISIBLE на каждую доску. Окно считается
// по completedAt (новейшие остаются); незавершённые/архивные/удалённые не
// трогаются. Синхронно с DONE_KEEP_VISIBLE в talos storage/chronos_sqlite.py.

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    columnId: "col-done",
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
    completedAt: "2026-01-01T00:00:00Z",
    archivedAt: null,
    deletedAt: null,
    focusSeconds: 0,
    labelIds: [],
    subtasks: [],
    ...overrides,
  }
}

function column(id: string, kind: Column["kind"]): Column {
  return { id, boardId: "b1", name: id, position: 0, kind }
}

const cols = [
  column("col-todo", "todo"),
  column("col-progress", "in_progress"),
  column("col-done", "done"),
]

test("константа окна синхронна с Python-стором (обе стороны — один SSOT)", () => {
  assert.equal(DONE_KEEP_VISIBLE, 10)
})

test("все Done в пределах окна — архивировать нечего", () => {
  const tasks = [
    task("t1", { completedAt: "2026-03-01T00:00:00Z" }),
    task("t2", { completedAt: "2026-03-02T00:00:00Z" }),
    task("t3", { completedAt: "2026-03-03T00:00:00Z" }),
  ]
  assert.deepEqual(staleDoneTaskIds(tasks, cols, 3), [])
})

test("сверх окна уходят самые старые, новейшие остаются", () => {
  const tasks = [
    task("old-1", { completedAt: "2026-03-01T00:00:00Z" }),
    task("old-2", { completedAt: "2026-03-02T00:00:00Z" }),
    task("new-1", { completedAt: "2026-03-05T00:00:00Z" }),
    task("new-2", { completedAt: "2026-03-04T00:00:00Z" }),
  ]
  // stale возвращаются в порядке убывания completedAt (как лежат в окне после сортировки).
  assert.deepEqual(staleDoneTaskIds(tasks, cols, 2), ["old-2", "old-1"])
})

test("окно ведётся на каждую доску отдельно", () => {
  const tasks = [
    task("a-old", { boardId: "b1", completedAt: "2026-03-01T00:00:00Z" }),
    task("a-new", { boardId: "b1", completedAt: "2026-03-03T00:00:00Z" }),
    task("b-old", { boardId: "b2", completedAt: "2026-03-01T00:00:00Z" }),
    task("b-new", { boardId: "b2", completedAt: "2026-03-03T00:00:00Z" }),
  ]
  assert.deepEqual(staleDoneTaskIds(tasks, cols, 1), ["a-old", "b-old"])
})

test("не-завершённые, архивные и удалённые не архивируются", () => {
  const tasks = [
    task("fresh", { completedAt: null }),
    task("already", { archivedAt: "2026-03-01T00:00:00Z" }),
    task("trashed", { deletedAt: "2026-03-01T00:00:00Z" }),
  ]
  assert.deepEqual(staleDoneTaskIds(tasks, cols, 0), [])
})

test("задачи вне done-kind колонок не учитываются в окне", () => {
  const tasks = [
    task("progress", { columnId: "col-progress" }),
    task("todo", { columnId: "col-todo" }),
    task("done-1"),
    task("done-2"),
  ]
  // keep=1: из окна конкурируют только две done-задачи (равные completedAt —
  // стабильная сортировка сохраняет порядок, остаётся первая); in_progress/to Do мимо.
  assert.deepEqual(staleDoneTaskIds(tasks, cols, 1), ["done-2"])
})

test("custom-колонки (kind null) не считаются done", () => {
  const custom = column("col-custom", null)
  const tasks = [task("c1", { columnId: "col-custom" }), task("c2", { columnId: "col-custom" })]
  assert.deepEqual(staleDoneTaskIds([...tasks], [...cols, custom], 0), [])
})
