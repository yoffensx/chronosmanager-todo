import type {
  Board,
  CalendarEvent,
  Column,
  ExternalCalendar,
  Label,
  Priority,
  Recurrence,
  Subtask,
  Task,
  Template,
} from "@/shared/lib/types"

/** Full snapshot of persisted data, returned on load. */
export interface StorageSnapshot {
  boards: Board[]
  columns: Column[]
  tasks: Task[]
  labels: Label[]
  calendars: ExternalCalendar[]
  events: CalendarEvent[]
  templates: Template[]
}

export interface CreateTaskInput {
  columnId: string
  boardId: string
  title: string
  description?: string
  priority?: Priority
  dueDate?: string | null
  hasDueTime?: boolean
  dueEnd?: string | null
  recurrence?: Recurrence
  recurrenceDays?: number[]
  recurrenceInterval?: number
  recurrenceEnd?: string | null
  recurrenceCount?: number | null
  position: number
  dependencyIds?: string[]
}

export interface UpdateTaskInput {
  title?: string
  description?: string
  priority?: Priority
  dueDate?: string | null
  hasDueTime?: boolean
  dueEnd?: string | null
  recurrence?: Recurrence
  recurrenceDays?: number[]
  recurrenceInterval?: number
  recurrenceEnd?: string | null
  recurrenceCount?: number | null
  completedAt?: string | null
  archivedAt?: string | null
  deletedAt?: string | null
  focusSeconds?: number
  dependencyIds?: string[]
}

/**
 * Storage abstraction. Two implementations exist:
 *  - Tauri SQL (native desktop runtime, persistent SQLite file)
 *  - Web fallback (browser / v0 preview, localStorage)
 *  - Supabase Sync
 *  - Cloudflare D1 Sync
 */
export interface Storage {
  type?: string
  init(): Promise<void>
  load(): Promise<StorageSnapshot>

  // boards
  createBoard(board: Board): Promise<void>
  renameBoard(id: string, name: string): Promise<void>
  updateBoardColor(id: string, color: string): Promise<void>
  /** Архивация/восстановление доски: ISO-момент или null. */
  setBoardArchived(id: string, archivedAt: string | null): Promise<void>
  /** Кластеризация досок: имя группы или null (без группы). */
  setBoardGroup(id: string, groupName: string | null): Promise<void>
  deleteBoard(id: string): Promise<void>
  reorderBoards(boards: Board[]): Promise<void>

  // columns
  createColumn(column: Column): Promise<void>
  createColumns(columns: Column[]): Promise<void>
  renameColumn(id: string, name: string): Promise<void>
  deleteColumn(id: string): Promise<void>
  reorderColumns(columns: Column[]): Promise<void>
  updateColumnWipLimit(id: string, wipLimit: number | null): Promise<void>
  /** Назначить колонке семантическую роль kind (ADR-0006); null — custom-колонка. */
  updateColumnKind(id: string, kind: Column["kind"]): Promise<void>

  // tasks
  createTask(input: CreateTaskInput): Promise<Task>
  updateTask(id: string, input: UpdateTaskInput): Promise<void>
  deleteTask(id: string): Promise<void>
  /** Persist new column + position for a set of moved/reordered tasks. */
  saveTaskPositions(tasks: Task[]): Promise<void>

  // labels
  createLabel(label: Label): Promise<void>
  deleteLabel(id: string): Promise<void>
  setTaskLabels(taskId: string, labelIds: string[]): Promise<void>

  // subtasks
  createSubtask(subtask: Subtask): Promise<void>
  createSubtasks(subtasks: Subtask[]): Promise<void>
  updateSubtask(
    id: string,
    patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>,
  ): Promise<void>
  deleteSubtask(id: string): Promise<void>
  /**
   * Реордер позиций подзадач одной пачкой (одна транзакция вместо N вызовов
   * updateSubtask). Опционален: бэкенды без батч-записи используют fallback
   * из N updateSubtask.
   */
  saveSubtaskPositions?(items: { id: string; position: number }[]): Promise<void>

  // external calendars
  saveCalendar(calendar: ExternalCalendar): Promise<void>
  deleteCalendar(id: string): Promise<void>
  /** Atomically replace all events belonging to a calendar (full re-sync). */
  replaceCalendarEvents(calendarId: string, events: CalendarEvent[]): Promise<void>

  // templates
  createTemplate(template: Template): Promise<void>
  deleteTemplate(id: string): Promise<void>

  // backup
  /** Replace the entire dataset with the given snapshot (used by JSON import). */
  replaceAll(snapshot: StorageSnapshot): Promise<void>
}
