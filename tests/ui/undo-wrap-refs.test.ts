import { beforeEach, expect, test, vi } from "vitest"
import { useStore } from "@/shared/lib/store"
import { clearUndoHistory, undoDepth } from "@/shared/lib/undo-history"
import { commitIfChanged, snapshotOf } from "@/shared/lib/store/undo-wrap"
import { undoLatest } from "@/shared/lib/undo-actions"
import type { Storage } from "@/shared/storage"
import type { Board as BoardType, Column, Task } from "@/shared/lib/types"

// Снапшоты undo держат живые ссылки на массивы стора (без копий) и
// сравниваются по ссылкам/элементам — здесь фиксируем этот контракт.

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

test("undo-wrap: snapshotOf держит живые ссылки на массивы стора, без копий", () => {
  seed([makeTask({ id: "t1" })])
  const state = useStore.getState()
  const snapshot = snapshotOf(state)
  expect(snapshot.tasks).toBe(state.tasks)
  expect(snapshot.boards).toBe(state.boards)
  expect(snapshot.columns).toBe(state.columns)
})

test("undo-wrap: no-op действие (новый массив, те же элементы) не создаёт запись", () => {
  seed([makeTask({ id: "t1" })])
  const before = snapshotOf(useStore.getState())
  // Как map() по несуществующему id: новый массив, элементы те же.
  const noopTasks = [...useStore.getState().tasks]
  useStore.setState({ tasks: noopTasks })
  expect(commitIfChanged(before, snapshotOf(useStore.getState()), null)).toBeNull()
  expect(undoDepth()).toBe(0)
})

test("undo-wrap: реальное изменение фиксирует снапшот «до»", () => {
  const task = makeTask({ id: "t1", title: "Было" })
  seed([task])
  const before = snapshotOf(useStore.getState())

  useStore.getState().updateTask("t1", { title: "Стало" })
  const entry = commitIfChanged(before, snapshotOf(useStore.getState()), "actUpdateTask")
  expect(entry).not.toBeNull()
  expect(entry!.snapshot.tasks).toBe(before.tasks)
  expect(entry!.snapshot.tasks[0].title).toBe("Было")
})

test("undo-wrap: откат возвращает те же ссылки массивов, что были до действия", () => {
  const task = makeTask({ id: "t1" })
  seed([task])
  const originalTasks = useStore.getState().tasks

  useStore.getState().deleteTask("t1")
  expect(useStore.getState().tasks[0].deletedAt).not.toBeNull()

  expect(undoLatest()).toBe(true)
  // Восстановление переиспользует снапшот-ссылки: идентичность объектов
  // сохраняется, память не дублируется.
  expect(useStore.getState().tasks).toBe(originalTasks)
})
