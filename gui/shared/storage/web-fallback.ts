import type {
  Board,
  CalendarEvent,
  Column,
  ExternalCalendar,
  Label,
  Subtask,
  Task,
  Template,
} from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { buildSeed } from "./seed"
import type {
  CreateTaskInput,
  Storage,
  StorageSnapshot,
  UpdateTaskInput,
} from "./types"

const KEY = "kanban-todo:data:v1"

/**
 * Browser/preview storage backed by localStorage.
 * Mirrors the shape returned by the Tauri SQL implementation so the app
 * behaves identically in the v0 preview and in the native build.
 */
export class WebFallbackStorage implements Storage {
  private data: StorageSnapshot = {
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
  }

  async init(): Promise<void> {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<StorageSnapshot>
        // Backward compat: older snapshots have no calendars/events.
        this.data = {
          boards: (parsed.boards ?? []).map((b) => ({
            ...b,
            groupName: b.groupName ?? null,
            archivedAt: b.archivedAt ?? null,
          })),
          columns: (parsed.columns ?? []).map((c) => ({
            ...c,
            wipLimit: c.wipLimit ?? null,
            kind: c.kind ?? null,
          })),
          // Backward compat: fill fields introduced after the initial release.
          tasks: (parsed.tasks ?? []).map((t) => ({
            ...t,
            hasDueTime: t.hasDueTime ?? false,
            dueEnd: t.dueEnd ?? null,
            recurrence: t.recurrence ?? "none",
            recurrenceDays: t.recurrenceDays ?? [],
            recurrenceInterval: t.recurrenceInterval ?? 1,
            recurrenceEnd: t.recurrenceEnd ?? null,
            recurrenceCount: t.recurrenceCount ?? null,
            archivedAt: t.archivedAt ?? null,
            deletedAt: t.deletedAt ?? null,
            focusSeconds: t.focusSeconds ?? 0,
            dependencyIds: t.dependencyIds ?? [],
            subtasks: (t.subtasks ?? []).map((st) => ({
              ...st,
              dueDate: st.dueDate ?? null,
            })),
          })),
          labels: parsed.labels ?? [],
          calendars: parsed.calendars ?? [],
          events: parsed.events ?? [],
          templates: parsed.templates ?? [],
        }
        return
      } catch {
        // fall through to seed
      }
    }
    this.data = buildSeed()
    this.persist()
  }

  async load(): Promise<StorageSnapshot> {
    return structuredClone(this.data)
  }

  private persist() {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(KEY, JSON.stringify(this.data))
    }
  }

  // boards
  async createBoard(board: Board): Promise<void> {
    this.data.boards.push(board)
    this.persist()
  }
  async renameBoard(id: string, name: string): Promise<void> {
    const b = this.data.boards.find((b) => b.id === id)
    if (b) b.name = name
    this.persist()
  }
  async updateBoardColor(id: string, color: string): Promise<void> {
    const b = this.data.boards.find((b) => b.id === id)
    if (b) b.color = color
    this.persist()
  }
  async setBoardArchived(id: string, archivedAt: string | null): Promise<void> {
    const b = this.data.boards.find((b) => b.id === id)
    if (b) b.archivedAt = archivedAt
    this.persist()
  }
  async setBoardGroup(id: string, groupName: string | null): Promise<void> {
    const b = this.data.boards.find((b) => b.id === id)
    if (b) b.groupName = groupName
    this.persist()
  }
  async deleteBoard(id: string): Promise<void> {
    this.data.boards = this.data.boards.filter((b) => b.id !== id)
    this.data.columns = this.data.columns.filter((c) => c.boardId !== id)
    // Tasks carry boardId directly — filter by it (O(n)) so orphaned tasks are
    // also removed, matching the store / Supabase delete semantics.
    this.data.tasks = this.data.tasks.filter((t) => t.boardId !== id)
    this.persist()
  }
  async reorderBoards(boards: Board[]): Promise<void> {
    for (const board of boards) {
      const b = this.data.boards.find((x) => x.id === board.id)
      if (b) b.position = board.position
    }
    this.persist()
  }

  // columns
  async createColumn(column: Column): Promise<void> {
    this.data.columns.push(column)
    this.persist()
  }
  async createColumns(columns: Column[]): Promise<void> {
    this.data.columns.push(...columns)
    this.persist()
  }
  async renameColumn(id: string, name: string): Promise<void> {
    const c = this.data.columns.find((c) => c.id === id)
    if (c) c.name = name
    this.persist()
  }
  async deleteColumn(id: string): Promise<void> {
    this.data.columns = this.data.columns.filter((c) => c.id !== id)
    this.data.tasks = this.data.tasks.filter((t) => t.columnId !== id)
    this.persist()
  }
  async reorderColumns(columns: Column[]): Promise<void> {
    for (const col of columns) {
      const c = this.data.columns.find((x) => x.id === col.id)
      if (c) c.position = col.position
    }
    this.persist()
  }
  async updateColumnWipLimit(id: string, wipLimit: number | null): Promise<void> {
    const c = this.data.columns.find((x) => x.id === id)
    if (c) c.wipLimit = wipLimit
    this.persist()
  }
  async updateColumnKind(id: string, kind: Column["kind"]): Promise<void> {
    const c = this.data.columns.find((x) => x.id === id)
    if (c) c.kind = kind
    this.persist()
  }

  // tasks
  async createTask(input: CreateTaskInput): Promise<Task> {
    const task: Task = {
      id: uid(),
      columnId: input.columnId,
      boardId: input.boardId,
      title: input.title,
      description: input.description ?? "",
      priority: input.priority ?? "medium",
      dueDate: input.dueDate ?? null,
      hasDueTime: input.hasDueTime ?? false,
      dueEnd: input.dueEnd ?? null,
      recurrence: input.recurrence ?? "none",
      recurrenceDays: input.recurrenceDays ?? [],
      recurrenceInterval: input.recurrenceInterval ?? 1,
      recurrenceEnd: input.recurrenceEnd ?? null,
      recurrenceCount: input.recurrenceCount ?? null,
      position: input.position,
      createdAt: new Date().toISOString(),
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
      focusSeconds: 0,
      labelIds: [],
      subtasks: [],
      dependencyIds: input.dependencyIds ?? [],
    }
    this.data.tasks.push(task)
    this.persist()
    return structuredClone(task)
  }
  async updateTask(id: string, input: UpdateTaskInput): Promise<void> {
    const t = this.data.tasks.find((t) => t.id === id)
    if (!t) return
    if (input.title !== undefined) t.title = input.title
    if (input.description !== undefined) t.description = input.description
    if (input.priority !== undefined) t.priority = input.priority
    if (input.dueDate !== undefined) t.dueDate = input.dueDate
    if (input.hasDueTime !== undefined) t.hasDueTime = input.hasDueTime
    if (input.dueEnd !== undefined) t.dueEnd = input.dueEnd
    if (input.recurrence !== undefined) t.recurrence = input.recurrence
    if (input.recurrenceDays !== undefined) t.recurrenceDays = input.recurrenceDays
    if (input.recurrenceInterval !== undefined) t.recurrenceInterval = input.recurrenceInterval
    if (input.recurrenceEnd !== undefined) t.recurrenceEnd = input.recurrenceEnd
    if (input.recurrenceCount !== undefined) t.recurrenceCount = input.recurrenceCount
    if (input.completedAt !== undefined) t.completedAt = input.completedAt
    if (input.archivedAt !== undefined) t.archivedAt = input.archivedAt
    if (input.deletedAt !== undefined) t.deletedAt = input.deletedAt
    if (input.focusSeconds !== undefined) t.focusSeconds = input.focusSeconds
    if (input.dependencyIds !== undefined) t.dependencyIds = input.dependencyIds
    this.persist()
  }
  async deleteTask(id: string): Promise<void> {
    this.data.tasks = this.data.tasks.filter((t) => t.id !== id)
    this.persist()
  }
  async saveTaskPositions(tasks: Task[]): Promise<void> {
    for (const moved of tasks) {
      const t = this.data.tasks.find((x) => x.id === moved.id)
      if (t) {
        t.columnId = moved.columnId
        t.position = moved.position
        t.boardId = moved.boardId
      }
    }
    this.persist()
  }

  // labels
  async createLabel(label: Label): Promise<void> {
    this.data.labels.push(label)
    this.persist()
  }
  async deleteLabel(id: string): Promise<void> {
    this.data.labels = this.data.labels.filter((l) => l.id !== id)
    for (const t of this.data.tasks) {
      t.labelIds = t.labelIds.filter((lid) => lid !== id)
    }
    this.persist()
  }
  async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
    const t = this.data.tasks.find((t) => t.id === taskId)
    if (t) t.labelIds = [...labelIds]
    this.persist()
  }

  // subtasks
  async createSubtask(subtask: Subtask): Promise<void> {
    const t = this.data.tasks.find((t) => t.id === subtask.taskId)
    if (t) t.subtasks.push(subtask)
    this.persist()
  }
  async createSubtasks(subtasks: Subtask[]): Promise<void> {
    for (const subtask of subtasks) {
      const t = this.data.tasks.find((t) => t.id === subtask.taskId)
      if (t) t.subtasks.push(subtask)
    }
    this.persist()
  }
  async updateSubtask(
    id: string,
    patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>,
  ): Promise<void> {
    for (const t of this.data.tasks) {
      const s = t.subtasks.find((s) => s.id === id)
      if (s) {
        if (patch.title !== undefined) s.title = patch.title
        if (patch.done !== undefined) s.done = patch.done
        if (patch.dueDate !== undefined) s.dueDate = patch.dueDate
        if (patch.position !== undefined) s.position = patch.position
        break
      }
    }
    this.persist()
  }
  async deleteSubtask(id: string): Promise<void> {
    for (const t of this.data.tasks) {
      t.subtasks = t.subtasks.filter((s) => s.id !== id)
    }
    this.persist()
  }

  // external calendars
  async saveCalendar(calendar: ExternalCalendar): Promise<void> {
    const idx = this.data.calendars.findIndex((c) => c.id === calendar.id)
    if (idx >= 0) this.data.calendars[idx] = calendar
    else this.data.calendars.push(calendar)
    this.persist()
  }
  async deleteCalendar(id: string): Promise<void> {
    this.data.calendars = this.data.calendars.filter((c) => c.id !== id)
    this.data.events = this.data.events.filter((e) => e.calendarId !== id)
    this.persist()
  }
  async replaceCalendarEvents(
    calendarId: string,
    events: CalendarEvent[],
  ): Promise<void> {
    this.data.events = [
      ...this.data.events.filter((e) => e.calendarId !== calendarId),
      ...events,
    ]
    this.persist()
  }

  // templates
  async createTemplate(template: Template): Promise<void> {
    this.data.templates.push(template)
    this.persist()
  }
  async deleteTemplate(id: string): Promise<void> {
    this.data.templates = this.data.templates.filter((t) => t.id !== id)
    this.persist()
  }

  // backup
  async replaceAll(snapshot: StorageSnapshot): Promise<void> {
    this.data = structuredClone(snapshot)
    this.persist()
  }
}
