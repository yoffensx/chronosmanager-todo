import { beforeEach, expect, test, vi } from "vitest"
import { useStore } from "@/shared/lib/store"
import { clearUndoHistory } from "@/shared/lib/undo-history"
import type { Storage } from "@/shared/storage"
import type { Board as BoardType, Column, Subtask, Task } from "@/shared/lib/types"

// Сабтаск-мутации должны клонировать только задачу-владельца: раньше
// безусловный map по всем задачам пересоздавал объекты каждой задачи и
// каждого сабтаска, ломая memo карточек и аллоцируя n объектов на один
// чекбокс.

const updateSubtask = vi.fn<Storage["updateSubtask"]>(() => Promise.resolve())
const deleteSubtask = vi.fn<Storage["deleteSubtask"]>(() => Promise.resolve())
const storageStub = {
  type: "test",
  updateSubtask: (...args: Parameters<Storage["updateSubtask"]>) => updateSubtask(...args),
  deleteSubtask: (...args: Parameters<Storage["deleteSubtask"]>) => deleteSubtask(...args),
  replaceAll: () => Promise.resolve(),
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

function makeSubtask(overrides: Partial<Subtask> & { id: string; taskId: string }): Subtask {
  return {
    title: "Сабтаск",
    done: false,
    position: 0,
    dueDate: null,
    ...overrides,
  }
}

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
  updateSubtask.mockClear()
  deleteSubtask.mockClear()
  clearUndoHistory()
})

test("toggleSubtask: клонируется только владелец, соседняя задача остаётся тем же объектом", () => {
  const sub = makeSubtask({ id: "s1", taskId: "t1" })
  const untouched = makeSubtask({ id: "s2", taskId: "t1", title: "Другой", position: 1 })
  const owner = makeTask({ id: "t1", subtasks: [sub, untouched] })
  const sibling = makeTask({ id: "t2" })
  seed([owner, sibling])

  useStore.getState().toggleSubtask("s1", true)

  const tasks = useStore.getState().tasks
  expect(tasks.find((t) => t.id === "t2")).toBe(sibling)
  const updatedOwner = tasks.find((t) => t.id === "t1")!
  expect(updatedOwner).not.toBe(owner)
  expect(updatedOwner.subtasks.find((st) => st.id === "s1")!.done).toBe(true)
  // Нетронутые сабтаски владельца не пересоздаются.
  expect(updatedOwner.subtasks.find((st) => st.id === "s2")).toBe(untouched)
})

test("toggleSubtask: несуществующий сабтаск не меняет состояние вовсе", () => {
  const owner = makeTask({ id: "t1" })
  const sibling = makeTask({ id: "t2" })
  seed([owner, sibling])
  const before = useStore.getState()

  useStore.getState().toggleSubtask("missing", true)

  expect(useStore.getState().tasks).toBe(before.tasks)
  expect(useStore.getState().activeTasks).toBe(before.activeTasks)
})

test("updateSubtaskTitle и setSubtaskDueDate правят только владельца", () => {
  const subA = makeSubtask({ id: "s1", taskId: "t1" })
  const subB = makeSubtask({ id: "s2", taskId: "t2" })
  const ownerA = makeTask({ id: "t1", subtasks: [subA] })
  const ownerB = makeTask({ id: "t2", subtasks: [subB] })
  seed([ownerA, ownerB])

  useStore.getState().updateSubtaskTitle("s1", "Новое имя")
  useStore.getState().setSubtaskDueDate("s1", "2026-10-01T00:00:00Z")

  const tasks = useStore.getState().tasks
  expect(tasks.find((t) => t.id === "t2")).toBe(ownerB)
  expect(tasks.find((t) => t.id === "t1")!.subtasks[0].title).toBe("Новое имя")
  expect(tasks.find((t) => t.id === "t1")!.subtasks[0].dueDate).toBe("2026-10-01T00:00:00Z")
})

test("deleteSubtask: удаляется сабтаск владельца, соседние задачи не трогаются", () => {
  const sub = makeSubtask({ id: "s1", taskId: "t1" })
  const owner = makeTask({ id: "t1", subtasks: [sub] })
  const sibling = makeTask({ id: "t2" })
  seed([owner, sibling])

  useStore.getState().deleteSubtask("s1")

  const tasks = useStore.getState().tasks
  expect(tasks.find((t) => t.id === "t1")!.subtasks).toHaveLength(0)
  expect(tasks.find((t) => t.id === "t2")).toBe(sibling)
  expect(deleteSubtask).toHaveBeenCalledWith("s1")
})
