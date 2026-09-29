import { beforeEach, expect, test, vi } from "vitest"
import {
  MAX_UNDO_ENTRIES,
  beginUndoBatch,
  canRedo,
  canUndo,
  clearUndoHistory,
  commitUndoEntry,
  endUndoBatch,
  popRedo,
  popUndo,
  subscribeUndoHistory,
  undoDepth,
  type UndoDataSnapshot,
} from "@/shared/lib/undo-history"
import type { Task } from "@/shared/lib/types"

function snap(overrides: Partial<UndoDataSnapshot> = {}): UndoDataSnapshot {
  return {
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
    ...overrides,
  }
}

function taskSnap(id: string): UndoDataSnapshot {
  return snap({ tasks: [{ id, title: id } as unknown as Task] })
}

beforeEach(() => {
  clearUndoHistory()
})

test("undo-history: commit кладёт записи в стек, popUndo снимает по LIFO", () => {
  const e1 = commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  const e2 = commitUndoEntry({ labelKey: null, snapshot: taskSnap("b") })
  expect(undoDepth()).toBe(2)
  expect(canUndo()).toBe(true)

  const popped1 = popUndo(snap())
  expect(popped1?.id).toBe(e2!.id)
  const popped2 = popUndo(snap())
  expect(popped2?.id).toBe(e1!.id)
  expect(canUndo()).toBe(false)
})

test("undo-history: popUndo/popRedo симметричны (redo возвращает отменённое)", () => {
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  const undone = popUndo(snap())
  expect(undone).not.toBeNull()
  expect(canRedo()).toBe(true)

  const redone = popRedo(snap())
  expect(redone).not.toBeNull()
  expect(canRedo()).toBe(false)
  expect(canUndo()).toBe(true)
})

test(`undo-history: глубина ограничена ${MAX_UNDO_ENTRIES} — старые записи вытесняются`, () => {
  for (let i = 0; i < MAX_UNDO_ENTRIES + 5; i++) {
    commitUndoEntry({ labelKey: null, snapshot: taskSnap(`t${i}`) })
  }
  expect(undoDepth()).toBe(MAX_UNDO_ENTRIES)

  // Самая старая запись вытеснена: первый undo возвращает последний commit.
  const top = popUndo(snap())
  expect(top?.snapshot.tasks[0]?.id).toBe(`t${MAX_UNDO_ENTRIES + 4}`)
})

test("undo-history: новый commit после undo сбрасывает redo", () => {
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  popUndo(snap())
  expect(canRedo()).toBe(true)

  commitUndoEntry({ labelKey: null, snapshot: taskSnap("b") })
  expect(canRedo()).toBe(false)
})

test("undo-history: пачка подавляет записи, явный commit после пачки работает", () => {
  beginUndoBatch()
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("b") })
  expect(undoDepth()).toBe(0)
  endUndoBatch()

  commitUndoEntry({ labelKey: null, snapshot: taskSnap("c") })
  expect(undoDepth()).toBe(1)
})

test("undo-history: clearUndoHistory очищает undo и redo", () => {
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  popUndo(snap())
  clearUndoHistory()
  expect(canUndo()).toBe(false)
  expect(canRedo()).toBe(false)
})

test("undo-history: подписчик получает события commit/undo/redo/clear", () => {
  const events: string[] = []
  const unsubscribe = subscribeUndoHistory((e) => events.push(e.type))
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  popUndo(snap())
  popRedo(snap())
  clearUndoHistory()
  unsubscribe()

  expect(events).toEqual(["commit", "undo", "redo", "clear"])
})

test("undo-history: после отписки события не доставляются", () => {
  const listener = vi.fn()
  const unsubscribe = subscribeUndoHistory(listener)
  unsubscribe()
  commitUndoEntry({ labelKey: null, snapshot: taskSnap("a") })
  expect(listener).not.toHaveBeenCalled()
})
