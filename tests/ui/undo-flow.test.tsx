import { beforeEach, expect, test, vi } from "vitest"
import { useStore } from "@/shared/lib/store"
import { clearUndoHistory, peekUndo, undoDepth } from "@/shared/lib/undo-history"
import { redoLatest, undoLatest, withUndoBatch } from "@/shared/lib/undo-actions"
import type { Storage } from "@/shared/storage"
import type { Board as BoardType, Column, Task } from "@/shared/lib/types"

// Stub-хранилище: undo восстанавливает состояние через replaceAll — фиксируем
// вызовы, SQL не проверяем.
const replaceAll = vi.fn()
const storageStub = {
  type: "test",
  updateTask: () => Promise.resolve(),
  deleteTask: () => Promise.resolve(),
  replaceAll: (...args: Parameters<Storage["replaceAll"]>) => {
    replaceAll(...args)
    return Promise.resolve()
  },
} as unknown as Storage

const board: BoardType = {
  id: "b1",
  name: "Доска",
  color: "#10b981",
  position: 0,
  createdAt: "2026-01-01T00:00:00Z",
  groupName: null,
  archivedAt: null,
}

const column: Column = { id: "c1", boardId: "b1", name: "To Do", position: 0, kind: "todo" }

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    columnId: "c1",
    boardId: "b1",
    title: "Задача",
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

function seed(tasks: Task[]) {
  useStore.setState({
    storage: storageStub,
    ready: true,
    boards: [board],
    columns: [column],
    tasks,
    labels: [],
    calendars: [],
    events: [],
    templates: [],
    activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
  })
}

beforeEach(() => {
  replaceAll.mockClear()
  clearUndoHistory()
})

test("undo-flow: deleteTask → Ctrl+Z возвращает задачу, redo удаляет снова", () => {
  const task = makeTask({ id: "t1" })
  seed([task])

  useStore.getState().deleteTask("t1")
  expect(useStore.getState().tasks[0].deletedAt).not.toBeNull()
  expect(useStore.getState().activeTasks).toHaveLength(0)
  expect(peekUndo()?.labelKey).toBe("actDeleteTask")

  expect(undoLatest()).toBe(true)
  const restored = useStore.getState().tasks[0]
  expect(restored.deletedAt).toBeNull()
  expect(useStore.getState().activeTasks).toHaveLength(1)
  // Восстановление персистится через Storage.replaceAll.
  expect(replaceAll).toHaveBeenCalledTimes(1)
  expect(replaceAll.mock.calls[0][0].tasks[0].deletedAt).toBeNull()

  expect(redoLatest()).toBe(true)
  expect(useStore.getState().tasks[0].deletedAt).not.toBeNull()
  expect(replaceAll).toHaveBeenCalledTimes(2)
})

test("undo-flow: updateTask откатывается к прежнему значению", () => {
  seed([makeTask({ id: "t1", title: "Было" })])

  useStore.getState().updateTask("t1", { title: "Стало" })
  expect(useStore.getState().tasks[0].title).toBe("Стало")

  undoLatest()
  expect(useStore.getState().tasks[0].title).toBe("Было")

  redoLatest()
  expect(useStore.getState().tasks[0].title).toBe("Стало")
})

test("undo-flow: пачка удалений — одна запись undo, откат возвращает все", () => {
  seed([makeTask({ id: "t1" }), makeTask({ id: "t2" }), makeTask({ id: "t3" })])

  withUndoBatch("actDeleteTask", () => {
    useStore.getState().deleteTask("t1")
    useStore.getState().deleteTask("t2")
  })
  expect(undoDepth()).toBe(1)
  expect(useStore.getState().activeTasks).toHaveLength(1)

  undoLatest()
  expect(useStore.getState().activeTasks).toHaveLength(3)
})

test("undo-flow: глубина истории ограничена десятью действиями", () => {
  seed(Array.from({ length: 12 }, (_, i) => makeTask({ id: `t${i}` })))

  for (let i = 0; i < 12; i++) useStore.getState().deleteTask(`t${i}`)
  expect(undoDepth()).toBe(10)

  // Откатываем все 10 доступных шагов; первые два удаления уже вне истории.
  for (let i = 0; i < 10; i++) expect(undoLatest()).toBe(true)
  expect(undoLatest()).toBe(false)

  const tasks = useStore.getState().tasks
  expect(tasks.filter((t) => t.deletedAt)).toHaveLength(2)
  expect(tasks.filter((t) => !t.deletedAt)).toHaveLength(10)
})

test("undo-flow: действие без изменений не создаёт запись истории", () => {
  seed([makeTask({ id: "t1" })])
  useStore.getState().updateTask("missing-id", { title: "X" })
  expect(undoDepth()).toBe(0)
})
