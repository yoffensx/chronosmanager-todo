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
import type { Storage } from "@/shared/storage"

export interface StoreState {
  ready: boolean
  boards: Board[]
  columns: Column[]
  tasks: Task[]
  labels: Label[]
  calendars: ExternalCalendar[]
  events: CalendarEvent[]
  templates: Template[]
}

export interface StoreContextValue extends StoreState {
  /** Tasks excluding archived and trashed — what boards/calendar should show. */
  activeTasks: Task[]
  // boards
  createBoard: (name: string) => Promise<string>
  renameBoard: (id: string, name: string) => void
  setBoardColor: (id: string, color: string) => void
  /** Archive (true) or restore (false) a board — sidebar АКТИВ/АРХИВ tabs. */
  setBoardArchived: (id: string, archived: boolean) => void
  /** Assign a board to a cluster/group (null = no group). */
  setBoardGroup: (id: string, groupName: string | null) => void
  deleteBoard: (id: string) => void
  /** Persist a new top-to-bottom order for the boards. */
  reorderBoards: (boards: Board[]) => void
  // columns
  addColumn: (boardId: string, name: string) => void
  renameColumn: (id: string, name: string) => void
  deleteColumn: (id: string) => void
  /** Persist a new left-to-right order for the given board's columns. */
  reorderColumns: (columns: Column[]) => void
  updateColumnWipLimit: (id: string, wipLimit: number | null) => void
  /** Назначить колонке семантическую роль kind (ADR-0006); null — custom-колонка. */
  updateColumnKind: (id: string, kind: Column["kind"]) => void
  // tasks
  addTask: (args: {
    columnId: string
    boardId: string
    title: string
    priority?: Priority
    dueDate?: string | null
    hasDueTime?: boolean
    recurrence?: Recurrence
    dependencyIds?: string[]
  }) => Promise<void>
  updateTask: (
    id: string,
    patch: Partial<
      Pick<
        Task,
        | "title"
        | "description"
        | "priority"
        | "dueDate"
        | "hasDueTime"
        | "dueEnd"
        | "recurrence"
        | "recurrenceDays"
        | "recurrenceInterval"
        | "recurrenceEnd"
        | "recurrenceCount"
        | "dependencyIds"
      >
    >,
  ) => void
  toggleTaskComplete: (id: string) => void
  deleteTask: (id: string) => void
  archiveTask: (id: string) => void
  restoreTask: (id: string) => void
  /** Permanently remove a task from the trash. */
  purgeTask: (id: string) => void
  /**
   * Авто-архив: завершённые задачи в done-kind колонках сверх последних
   * DONE_KEEP_VISIBLE на доску получают archivedAt (см. shared/lib/archive.ts).
   */
  autoArchiveStaleDone: () => void
  /** Accumulate Pomodoro focus time (seconds) on a task. */
  addFocusTime: (id: string, seconds: number) => void
  moveTasks: (updated: Task[], sourceState?: MoveSourceState) => void
  moveTasksLocally: (updated: Task[]) => void
  // labels
  createLabel: (name: string, color: string) => Promise<string>
  deleteLabel: (id: string) => void
  setTaskLabels: (taskId: string, labelIds: string[]) => void
  // subtasks
  addSubtask: (taskId: string, title: string) => Promise<void> | void
  toggleSubtask: (subtaskId: string, done: boolean) => void
  updateSubtaskTitle: (subtaskId: string, title: string) => void
  setSubtaskDueDate: (subtaskId: string, dueDate: string | null) => void
  /** Reorder subtasks of a task by the given ordered id list. */
  reorderSubtasks: (taskId: string, orderedIds: string[]) => void
  /** Convert a subtask into a standalone task in the same column as its parent. */
  promoteSubtask: (subtaskId: string) => Promise<void>
  deleteSubtask: (subtaskId: string) => void
  // external calendars
  importIcsText: (name: string, text: string) => Promise<number>
  addIcsUrlCalendar: (name: string, url: string) => Promise<number>
  connectGoogleCalendar: () => Promise<number>
  resyncCalendar: (id: string) => Promise<number>
  removeCalendar: (id: string) => void
  // templates
  /** Save an existing task (with labels/subtasks) as a reusable template. */
  saveTaskAsTemplate: (taskId: string, name: string) => Promise<void>
  /** Save an existing board (columns + tasks) as a reusable template. */
  saveBoardAsTemplate: (boardId: string, name: string) => Promise<void>
  /** Create a new task in a column from a task template. */
  createTaskFromTemplate: (templateId: string, columnId: string, boardId: string) => Promise<void>
  /** Create a whole new board from a board template. Returns new board id. */
  createBoardFromTemplate: (templateId: string) => Promise<string | null>
  deleteTemplate: (id: string) => void
  // backup
  /** Serialize the full dataset to a JSON string for download. */
  exportData: () => string
  /** Replace all data from a JSON backup string. Throws on invalid input. */
  importData: (json: string) => Promise<void>
}

/**
 * Снимок источника переноса на старте drag (id → колонка и факт завершённости).
 * Нужен потому, что drag-превью (moveTasksLocally) успевает поменять columnId
 * в сторе до финального drop — решение о kind-переходе принимается по снимку,
 * а не по уже изменённому живому состоянию.
 */
export type MoveSourceState = Map<string, Pick<Task, "columnId" | "completedAt">>

// Internal store interface including storage handle and internal helper
export interface PrivateStoreState extends StoreContextValue {  storage: Storage | null
  importIcsCalendar: (
    name: string,
    source: "ics-file" | "ics-url",
    url: string | null,
    text: string,
  ) => Promise<number>
}

export type StoreSet = (
  partial:
    | Partial<PrivateStoreState>
    | ((prev: PrivateStoreState) => Partial<PrivateStoreState>),
) => void
export type StoreGet = () => PrivateStoreState

/** Точный тип слайса: набор ключей состояния, которые слайс предоставляет. */
export type Slice<K extends keyof PrivateStoreState> = Pick<PrivateStoreState, K>
