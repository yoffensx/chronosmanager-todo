import { test } from "node:test"
import assert from "node:assert/strict"

import { createTasksSlice } from "../gui/shared/lib/store/tasks-slice"
import { createBoardsSlice } from "../gui/shared/lib/store/boards-slice"
import type { Column, Task } from "../gui/shared/lib/types"
import type { MoveSourceState } from "../gui/shared/lib/store/types"
import type { PersistFn } from "../gui/shared/lib/store/persist"
import type { StoreGet, StoreSet } from "../gui/shared/lib/store/types"

// --- харнес: минимальный стор вокруг слайса, фейковое хранилище ------------

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    columnId: "col-todo",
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

function column(id: string, kind: Column["kind"]): Column {
  return { id, boardId: "b1", name: id, position: 0, kind }
}

class FakeStorage {
  savedPositions: Task[] = []
  updated: { id: string; input: Record<string, unknown> }[] = []
  created: CreateTaskLike[] = []
  kinds: { id: string; kind: Column["kind"] }[] = []

  async saveTaskPositions(tasks: Task[]): Promise<void> {
    this.savedPositions.push(...tasks)
  }
  async updateTask(id: string, input: Record<string, unknown>): Promise<void> {
    this.updated.push({ id, input })
  }
  async createTask(input: Record<string, unknown> & { title: string; columnId: string; dueDate?: string | null }): Promise<Task> {
    const created = task(input.title, {
      columnId: input.columnId,
      dueDate: input.dueDate ?? null,
      recurrence: (input.recurrence as Task["recurrence"]) ?? "none",
    })
    this.created.push(created)
    return created
  }
  async setTaskLabels(): Promise<void> {}
  async updateColumnKind(id: string, kind: Column["kind"]): Promise<void> {
    this.kinds.push({ id, kind })
  }
}
type CreateTaskLike = Task

function makeHarness(initial: { columns: Column[]; tasks: Task[] }) {
  const storage = new FakeStorage()
  let state: {
    columns: Column[]
    tasks: Task[]
    labels: unknown[]
    activeTasks: Task[]
    storage: FakeStorage
  } = {
    columns: initial.columns,
    tasks: initial.tasks,
    labels: [],
    activeTasks: initial.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
    storage,
  }
  const get = (() => state) as unknown as StoreGet
  const set = ((partial: Record<string, unknown> | ((prev: unknown) => Record<string, unknown>)) => {
    const patch = typeof partial === "function" ? partial(state) : partial
    state = { ...state, ...patch }
  }) as unknown as StoreSet
  const persist: PersistFn = (op) => {
    void op()
  }
  return {
    storage,
    tasksSlice: createTasksSlice(set, get, persist),
    boardsSlice: createBoardsSlice(set, get, persist),
    state: () => state,
  }
}

// --- moveTasks: kind-переходы ----------------------------------------------

test("moveTasks: вход в колонку с ролью done завершает задачу и пишет completedAt", () => {
  const h = makeHarness({
    columns: [column("col-todo", "todo"), column("col-done", "done")],
    tasks: [task("a")],
  })

  h.tasksSlice.moveTasks([task("a", { columnId: "col-done" })])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.ok(a.completedAt, "completedAt должен быть выставлен")
  assert.deepEqual(
    h.storage.updated.map((u) => ({ id: u.id, completedAt: u.input.completedAt })),
    [{ id: "a", completedAt: a.completedAt }],
  )
  assert.equal(h.storage.savedPositions[0]?.columnId, "col-done")
})

test("moveTasks: выход из done переоткрывает задачу", () => {
  const h = makeHarness({
    columns: [column("col-todo", "todo"), column("col-done", "done")],
    tasks: [task("a", { columnId: "col-done", completedAt: "2026-01-02T00:00:00Z" })],
  })

  h.tasksSlice.moveTasks([task("a", { columnId: "col-todo", completedAt: "2026-01-02T00:00:00Z" })])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.equal(a.completedAt, null)
  assert.deepEqual(h.storage.updated, [{ id: "a", input: { completedAt: null } }])
})

test("moveTasks: перенос между двумя done-колонками завершённость не сбрасывает", () => {
  const h = makeHarness({
    columns: [column("col-done-1", "done"), column("col-done-2", "done")],
    tasks: [task("a", { columnId: "col-done-1", completedAt: "2026-01-02T00:00:00Z" })],
  })

  h.tasksSlice.moveTasks([
    task("a", { columnId: "col-done-2", completedAt: "2026-01-02T00:00:00Z" }),
  ])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.equal(a.completedAt, "2026-01-02T00:00:00Z")
  assert.deepEqual(h.storage.updated, [])
})

test("moveTasks: колонки без ролей факт завершённости не трогают", () => {
  const h = makeHarness({
    columns: [column("c1", null), column("c2", null)],
    tasks: [task("a", { columnId: "c1" })],
  })

  h.tasksSlice.moveTasks([task("a", { columnId: "c2" })])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.equal(a.completedAt, null)
  assert.deepEqual(h.storage.updated, [])
})

test("moveTasks: реордер внутри done-колонки не меняет завершённость", () => {
  const h = makeHarness({
    columns: [column("col-done", "done")],
    tasks: [task("a", { columnId: "col-done" }), task("b", { columnId: "col-done", position: 1 })],
  })

  // drag-превью уже переставило a в конец: обновление приходит с той же колонкой
  h.tasksSlice.moveTasks([
    task("b", { columnId: "col-done", position: 0 }),
    task("a", { columnId: "col-done", position: 1 }),
  ])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.equal(a.completedAt, null)
  assert.deepEqual(h.storage.updated, [])
})

test("moveTasks: после drag-превью решение принимается по снимку источника (sourceState)", () => {
  // Живое состояние уже считает задачу в done (moveTasksLocally на dragOver),
  // поэтому без снимка источник определён бы не был.
  const h = makeHarness({
    columns: [column("col-todo", "todo"), column("col-done", "done")],
    tasks: [task("a", { columnId: "col-done" })],
  })
  const sourceState: MoveSourceState = new Map([
    ["a", { columnId: "col-todo", completedAt: null }],
  ])

  h.tasksSlice.moveTasks([task("a", { columnId: "col-done" })], sourceState)

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.ok(a.completedAt, "задача должна быть завершена по kind-переходу из снимка")
})

test("moveTasks: рекуррентная задача при автозавершении продолжает цепочку в колонке-источнике", () => {
  const h = makeHarness({
    columns: [column("col-todo", "todo"), column("col-done", "done")],
    tasks: [
      task("a", {
        recurrence: "daily",
        recurrenceInterval: 1,
        dueDate: "2026-01-01T12:00:00Z",
      }),
    ],
  })

  h.tasksSlice.moveTasks([
    task("a", {
      columnId: "col-done",
      recurrence: "daily",
      recurrenceInterval: 1,
      dueDate: "2026-01-01T12:00:00Z",
    }),
  ])

  const a = h.state().tasks.find((t) => t.id === "a")!
  assert.ok(a.completedAt)
  assert.equal(h.storage.created.length, 1)
  assert.equal(h.storage.created[0].columnId, "col-todo")
  assert.equal(h.storage.created[0].recurrence, "daily")
})

test("moveTasks: мультивыбор — только задачи, сменившие колонку, получают kind-переход", () => {
  const h = makeHarness({
    columns: [column("col-todo", "todo"), column("col-done", "done")],
    tasks: [task("a", { columnId: "col-todo" }), task("b", { columnId: "col-done" })],
  })

  // a едет в done, b — реордер внутри done (позиция), завершённость не трогается
  h.tasksSlice.moveTasks([
    task("a", { columnId: "col-done", position: 1 }),
    task("b", { columnId: "col-done", position: 0 }),
  ])

  const a = h.state().tasks.find((t) => t.id === "a")!
  const b = h.state().tasks.find((t) => t.id === "b")!
  assert.ok(a.completedAt)
  assert.equal(b.completedAt, null)
})

// --- boards-slice: updateColumnKind -----------------------------------------

test("updateColumnKind: смена роли пишется в стор и хранилище", () => {
  const h = makeHarness({
    columns: [column("c1", "todo"), column("c2", null)],
    tasks: [],
  })

  h.boardsSlice.updateColumnKind("c2", "done")
  assert.equal(h.state().columns.find((c) => c.id === "c2")?.kind, "done")
  assert.deepEqual(h.storage.kinds, [{ id: "c2", kind: "done" }])

  h.boardsSlice.updateColumnKind("c1", null)
  assert.equal(h.state().columns.find((c) => c.id === "c1")?.kind, null)
  assert.deepEqual(h.storage.kinds[1], { id: "c1", kind: null })
})
