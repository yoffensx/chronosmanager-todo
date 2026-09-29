import { expect, test } from "vitest"
import { staleDeletedTaskIds, trashDaysLeft } from "@/shared/lib/trash"
import type { Task } from "@/shared/lib/types"

const DAY = 86_400_000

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

test("trash: daysLeft считает остаток и не уходит в минус", () => {
  const now = Date.now()
  // Удалена сегодня, срок 7 дней → 7 осталось.
  expect(trashDaysLeft(new Date(now).toISOString(), 7, now)).toBe(7)
  // Удалена 3 дня назад → 4 осталось.
  expect(trashDaysLeft(new Date(now - 3 * DAY).toISOString(), 7, now)).toBe(4)
  // Удалена 10 дней назад → 0 (просрочена).
  expect(trashDaysLeft(new Date(now - 10 * DAY).toISOString(), 7, now)).toBe(0)
})

test("trash: staleDeletedTaskIds выбирает только просроченные удалённые", () => {
  const now = Date.now()
  const tasks: Task[] = [
    makeTask({ id: "fresh", deletedAt: new Date(now - 1 * DAY).toISOString() }),
    makeTask({ id: "stale", deletedAt: new Date(now - 9 * DAY).toISOString() }),
    // Активная (не удалённая) — никогда не кандидат.
    makeTask({ id: "active", deletedAt: null }),
  ]
  expect(staleDeletedTaskIds(tasks, 7, now)).toEqual(["stale"])
})
