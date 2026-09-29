export type Priority = "low" | "medium" | "high"

/** Семантическая роль колонки (ADR-0006); null — custom-колонка пользователя. */
export type ColumnKind = "todo" | "ready" | "in_progress" | "blocked" | "done"

export interface Board {
  id: string
  name: string
  color: string
  position: number
  createdAt: string
  /** Кластер/группа досок в сайдбаре; null — доска без группы. */
  groupName: string | null
  /** Момент архивации доски (ISO); null — доска активна. */
  archivedAt: string | null
}

export interface Column {
  id: string
  boardId: string
  name: string
  position: number
  wipLimit?: number | null
  kind?: ColumnKind | null
}

export interface Label {
  id: string
  name: string
  color: string
}

export interface Subtask {
  id: string
  taskId: string
  title: string
  done: boolean
  position: number
  /** Optional deadline (ISO date), independent from the parent task. */
  dueDate: string | null
}

export type Recurrence = "none" | "daily" | "weekly" | "monthly"

export interface Task {
  id: string
  columnId: string
  boardId: string
  title: string
  description: string
  priority: Priority
  /** ISO datetime. When hasDueTime is false, the time part is a placeholder (12:00). Acts as the START of a timed deadline. */
  dueDate: string | null
  /** True when the user explicitly set a time (hours/minutes) for the deadline. */
  hasDueTime: boolean
  /** Optional END of a timed deadline (ISO datetime) forming a "from–to" range on the same day. */
  dueEnd: string | null
  recurrence: Recurrence
  /** For weekly recurrence: which weekdays it repeats on, as JS getDay() values (0=Sun … 6=Sat). Empty = every 7 days from dueDate. */
  recurrenceDays: number[]
  /** Repeat every N units (days/weeks/months). Minimum 1. */
  recurrenceInterval: number
  /** Optional end date ("yyyy-MM-dd"): no occurrences are created after this day. */
  recurrenceEnd: string | null
  /** Optional cap: remaining occurrences including the current one. null = unlimited. */
  recurrenceCount: number | null
  position: number
  createdAt: string
  completedAt: string | null
  archivedAt: string | null
  deletedAt: string | null
  /** Total focused time accumulated via the Pomodoro timer, in seconds. */
  focusSeconds: number
  labelIds: string[]
  subtasks: Subtask[]
  dependencyIds?: string[]
}

/** Задача в активной работе: не архивирована и не удалена (мягкое удаление). */
export function isActiveTask(t: Pick<Task, "archivedAt" | "deletedAt">): boolean {
  return !t.archivedAt && !t.deletedAt
}

/** Snapshot of a task saved as a reusable template. */
export interface TaskTemplatePayload {
  title: string
  description: string
  priority: Priority
  recurrence: Recurrence
  labelIds: string[]
  subtaskTitles: string[]
}

/** Snapshot of a board (columns + template tasks) saved as a reusable template. */
export interface BoardTemplatePayload {
  boardName: string
  color: string
  columns: { name: string; tasks: TaskTemplatePayload[] }[]
}

export interface Template {
  id: string
  name: string
  kind: "task" | "board"
  payload: TaskTemplatePayload | BoardTemplatePayload
  createdAt: string
}

/** External calendar source connected via ICS or Google. */
export type CalendarSource = "ics-file" | "ics-url" | "google"

export interface ExternalCalendar {
  id: string
  name: string
  color: string
  source: CalendarSource
  /** ICS subscription URL (for source = "ics-url"). */
  url: string | null
  /** Google Calendar id, e.g. "primary" (for source = "google"). */
  googleCalendarId: string | null
  lastSyncedAt: string | null
}

/** Read-only event imported from an external calendar. */
export interface CalendarEvent {
  id: string
  calendarId: string
  /** Stable UID from the source (ICS UID / Google event id). */
  uid: string
  title: string
  description: string
  /** ISO start datetime (or date for all-day). */
  start: string
  end: string | null
  allDay: boolean
}

export const CALENDAR_COLORS = ["#4c9aff", "#30a46c", "#a78bfa", "#f5a623", "#e5484d"]

export const PRIORITY_ORDER: Record<Priority, number> = {
  high: 0,
  medium: 1,
  low: 2,
}

export const LABEL_COLORS = [
  "#ff6b1a",
  "#e5484d",
  "#f5a623",
  "#30a46c",
  "#4c9aff",
  "#a78bfa",
  "#9ca3af",
]

export const BOARD_COLORS = [
  "#ff6b1a",
  "#e5484d",
  "#f5a623",
  "#30a46c",
  "#4c9aff",
  "#a78bfa",
]
