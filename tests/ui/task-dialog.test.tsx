import { beforeEach, expect, test } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { TaskDialog } from "@/features/kanban/components/task-dialog"
import { useStore } from "@/shared/lib/store"
import { ensureLocale, translate } from "@/shared/lib/i18n"
import type { Storage } from "@/shared/storage"
import type { Task } from "@/shared/lib/types"
import { renderWithProviders } from "./helpers"

// Stub-хранилище: компонентные тесты проверяют поведение стора/диалога,
// а не SQL — внешние записи просто фиксируются.
const storageStub = {
  type: "test",
  updateTask: () => Promise.resolve(),
  createSubtask: () => Promise.resolve(),
  deleteTask: () => Promise.resolve(),
} as unknown as Storage

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "t1",
    columnId: "c1",
    boardId: "b1",
    title: "Написать отчёт",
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

function seedStore(task: Task) {
  useStore.setState({
    ready: true,
    storage: storageStub,
    boards: [],
    columns: [{ id: "c1", boardId: "b1", name: "To Do", position: 0 }],
    tasks: [task],
    activeTasks: [task],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
  })
}

beforeEach(async () => {
  // Дефолт локали приложения — en (theme.tsx DEFAULTS); тесты словаря пинят ru явно.
  localStorage.setItem("chronosmanager:settings", JSON.stringify({ locale: "ru" }))
  // Словарь локали — динамический чанк: догружаем до рендера, иначе первый
  // рендер покажет en-фолбэк.
  await ensureLocale("ru")
  seedStore(makeTask())
})

test("task-dialog: завершение задачи пишет completedAt в стор", async () => {
  renderWithProviders(<TaskDialog taskId="t1" open onOpenChange={() => {}} />)
  fireEvent.click(screen.getByText(translate("markDone", "ru")))
  await waitFor(() => expect(useStore.getState().tasks[0].completedAt).not.toBeNull())
})

test("task-dialog: переименование коммитится в стор по blur", async () => {
  renderWithProviders(<TaskDialog taskId="t1" open onOpenChange={() => {}} />)
  const input = screen.getByPlaceholderText(translate("taskTitle", "ru")) as HTMLInputElement
  expect(input.value).toBe("Написать отчёт")
  fireEvent.change(input, { target: { value: "Новый заголовок" } })
  fireEvent.blur(input)
  await waitFor(() => expect(useStore.getState().tasks[0].title).toBe("Новый заголовок"))
})

test("task-dialog: закрытая задача не рендерится без taskId", () => {
  renderWithProviders(<TaskDialog taskId={null} open={false} onOpenChange={() => {}} />)
  expect(screen.queryByPlaceholderText(translate("taskTitle", "ru"))).toBeNull()
})
