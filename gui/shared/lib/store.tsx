import { useEffect, type ReactNode } from "react"
import { create } from "zustand"
import {
  BOARD_COLORS,
  CALENDAR_COLORS,
  type Board,
  type CalendarEvent,
  type Column,
  type ExternalCalendar,
  type Label,
  type Priority,
  type Recurrence,
  type BoardTemplatePayload,
  type Subtask,
  type Task,
  type TaskTemplatePayload,
  type Template,
} from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { getDefaultColumnNames, translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { getStorage, type Storage, isElectron, isTauri } from "@/shared/storage"
import { fetchICS, parseICS } from "@/shared/lib/ics"
import { googleSignIn, pullGoogleEvents } from "@/shared/lib/google"
import { guard, reportError } from "@/shared/lib/errors"
import { computeNextDue } from "@/shared/lib/recurrence"
import { z } from "zod"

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
  /** Accumulate Pomodoro focus time (seconds) on a task. */
  addFocusTime: (id: string, seconds: number) => void
  moveTasks: (updated: Task[]) => void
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

// Internal store interface including storage handle and internal helper
interface PrivateStoreState extends StoreContextValue {
  storage: Storage | null
  importIcsCalendar: (
    name: string,
    source: "ics-file" | "ics-url",
    url: string | null,
    text: string,
  ) => Promise<number>
}

export const useStore = create<PrivateStoreState>((set, get) => {
  // Fire-and-forget persistence helper: on failure it reverts state and alerts.
  const persist = (op: () => Promise<unknown> | unknown, message?: string) => {
    const snapshot = {
      ready: get().ready,
      boards: get().boards,
      columns: get().columns,
      tasks: get().tasks,
      labels: get().labels,
      calendars: get().calendars,
      events: get().events,
      templates: get().templates,
      activeTasks: get().activeTasks,
    }
    guard(op, {
      rollback: () => set(snapshot),
      message,
    })
  }

  return {
    ready: false,
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
    activeTasks: [],
    storage: null,

    // Helper for loading calendars
    importIcsCalendar: async (name, source, url, text) => {
      const calendar: ExternalCalendar = {
        id: uid(),
        name,
        color: CALENDAR_COLORS[get().calendars.length % CALENDAR_COLORS.length],
        source,
        url,
        googleCalendarId: null,
        lastSyncedAt: new Date().toISOString(),
      }
      const events = parseICS(text, calendar.id)
      set((prev) => ({
        calendars: [...prev.calendars, calendar],
        events: [...prev.events, ...events],
      }))
      const s = get().storage!
      await s.saveCalendar(calendar)
      await s.replaceCalendarEvents(calendar.id, events)
      return events.length
    },

    // boards
    createBoard: async (name) => {
      const id = uid()
      const position = get().boards.length
      const color = BOARD_COLORS[position % BOARD_COLORS.length]
      const board: Board = {
        id,
        name,
        color,
        position,
        createdAt: new Date().toISOString(),
      }
      const cols: Column[] = getDefaultColumnNames().map((n, i) => ({
        id: uid(),
        boardId: id,
        name: n,
        position: i,
      }))
      set((prev) => ({
        boards: [...prev.boards, board],
        columns: [...prev.columns, ...cols],
      }))
      const s = get().storage!
      await s.createBoard(board)
      await s.createColumns(cols)
      return id
    },
    renameBoard: (id, name) => {
      set((prev) => ({
        boards: prev.boards.map((b) => (b.id === id ? { ...b, name } : b)),
      }))
      const s = get().storage!
      persist(() => s.renameBoard(id, name))
    },
    setBoardColor: (id, color) => {
      set((prev) => ({
        boards: prev.boards.map((b) => (b.id === id ? { ...b, color } : b)),
      }))
      const s = get().storage!
      persist(() => s.updateBoardColor(id, color))
    },
    deleteBoard: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.boardId !== id)
        return {
          boards: prev.boards.filter((b) => b.id !== id),
          columns: prev.columns.filter((c) => c.boardId !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteBoard(id))
    },
    reorderBoards: (updated) => {
      const byId = new Map(updated.map((b) => [b.id, b]))
      set((prev) => ({
        boards: prev.boards.map((b) => byId.get(b.id) ?? b),
      }))
      const s = get().storage!
      persist(() => s.reorderBoards(updated))
    },

    // columns
    addColumn: (boardId, name) => {
      const boardCols = get().columns.filter((c) => c.boardId === boardId)
      const col: Column = { id: uid(), boardId, name, position: boardCols.length }
      set((prev) => ({ columns: [...prev.columns, col] }))
      const s = get().storage!
      persist(() => s.createColumn(col))
    },
    renameColumn: (id, name) => {
      set((prev) => ({
        columns: prev.columns.map((c) => (c.id === id ? { ...c, name } : c)),
      }))
      const s = get().storage!
      persist(() => s.renameColumn(id, name))
    },
    deleteColumn: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.columnId !== id)
        return {
          columns: prev.columns.filter((c) => c.id !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteColumn(id))
    },
    reorderColumns: (updated) => {
      const byId = new Map(updated.map((c) => [c.id, c]))
      set((prev) => ({
        columns: prev.columns.map((c) => byId.get(c.id) ?? c),
      }))
      const s = get().storage!
      persist(() => s.reorderColumns(updated))
    },
    updateColumnWipLimit: (id, wipLimit) => {
      set((prev) => ({
        columns: prev.columns.map((c) => (c.id === id ? { ...c, wipLimit } : c)),
      }))
      const s = get().storage!
      persist(() => s.updateColumnWipLimit(id, wipLimit))
    },

    // templates
    saveTaskAsTemplate: async (taskId, name) => {
      const task = get().tasks.find((t) => t.id === taskId)
      if (!task) return
      const payload: TaskTemplatePayload = {
        title: task.title,
        description: task.description,
        priority: task.priority,
        recurrence: task.recurrence,
        labelIds: task.labelIds,
        subtaskTitles: task.subtasks
          .slice()
          .sort((a, b) => a.position - b.position)
          .map((st) => st.title),
      }
      const template: Template = {
        id: uid(),
        name,
        kind: "task",
        payload,
        createdAt: new Date().toISOString(),
      }
      set((prev) => ({ templates: [...prev.templates, template] }))
      const s = get().storage!
      await s.createTemplate(template)
    },
    saveBoardAsTemplate: async (boardId, name) => {
      const board = get().boards.find((b) => b.id === boardId)
      if (!board) return
      const cols = get().columns
        .filter((c) => c.boardId === boardId)
        .sort((a, b) => a.position - b.position)
      const payload: BoardTemplatePayload = {
        boardName: board.name,
        color: board.color,
        columns: cols.map((c) => ({
          name: c.name,
          tasks: get().tasks
            .filter((t) => t.columnId === c.id && !t.archivedAt && !t.deletedAt)
            .sort((a, b) => a.position - b.position)
            .map((t) => ({
              title: t.title,
              description: t.description,
              priority: t.priority,
              recurrence: t.recurrence,
              labelIds: t.labelIds,
              subtaskTitles: t.subtasks
                .slice()
                .sort((a, b) => a.position - b.position)
                .map((st) => st.title),
            })),
        })),
      }
      const template: Template = {
        id: uid(),
        name,
        kind: "board",
        payload,
        createdAt: new Date().toISOString(),
      }
      set((prev) => ({ templates: [...prev.templates, template] }))
      const s = get().storage!
      await s.createTemplate(template)
    },
    createTaskFromTemplate: async (templateId, columnId, boardId) => {
      const template = get().templates.find((t) => t.id === templateId)
      if (!template || template.kind !== "task") return
      const p = template.payload as TaskTemplatePayload
      const position = get().tasks.filter((t) => t.columnId === columnId).length
      const s = get().storage!
      const task = await s.createTask({
        columnId,
        boardId,
        title: p.title,
        description: p.description,
        priority: p.priority,
        recurrence: p.recurrence,
        position,
      })
      const labelIds = p.labelIds.filter((id) =>
        get().labels.some((l) => l.id === id),
      )
      if (labelIds.length > 0) await s.setTaskLabels(task.id, labelIds)
      const subtasks: Subtask[] = p.subtaskTitles.map((title, i) => ({
        id: uid(),
        taskId: task.id,
        title,
        done: false,
        position: i,
        dueDate: null,
      }))
      if (subtasks.length > 0) await s.createSubtasks(subtasks)
      set((prev) => {
        const tasks = [...prev.tasks, { ...task, labelIds, subtasks }]
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
    },
    createBoardFromTemplate: async (templateId) => {
      const template = get().templates.find((t) => t.id === templateId)
      if (!template || template.kind !== "board") return null
      const p = template.payload as BoardTemplatePayload
      const boardId = uid()
      const board: Board = {
        id: boardId,
        name: p.boardName,
        color: p.color,
        position: get().boards.length,
        createdAt: new Date().toISOString(),
      }
      const s = get().storage!
      await s.createBoard(board)

      const newColumns: Column[] = []
      const newTasks: Task[] = []

      for (let ci = 0; ci < p.columns.length; ci++) {
        const colPayload = p.columns[ci]
        const col: Column = {
          id: uid(),
          boardId,
          name: colPayload.name,
          position: ci,
        }
        newColumns.push(col)
      }

      if (newColumns.length > 0) {
        await s.createColumns(newColumns)
      }

      const taskPromises: Promise<
        Task & {
          labelIds: string[]
          tempSubtasks: { title: string; position: number }[]
        }
      >[] = []

      for (let ci = 0; ci < p.columns.length; ci++) {
        const colPayload = p.columns[ci]
        const col = newColumns[ci]

        for (let ti = 0; ti < colPayload.tasks.length; ti++) {
          const tp = colPayload.tasks[ti]
          const labelIds = tp.labelIds.filter((id) =>
            get().labels.some((l) => l.id === id),
          )

          const taskPromise = (async () => {
            const task = await s.createTask({
              columnId: col.id,
              boardId,
              title: tp.title,
              description: tp.description,
              priority: tp.priority,
              recurrence: tp.recurrence,
              position: ti,
            })
            if (labelIds.length > 0) {
              await s.setTaskLabels(task.id, labelIds)
            }
            return {
              ...task,
              labelIds,
              tempSubtasks: tp.subtaskTitles.map((title, i) => ({
                title,
                position: i,
              })),
            }
          })()
          taskPromises.push(taskPromise)
        }
      }

      const createdTasksWithTemps = await Promise.all(taskPromises)

      const allSubtasks: Subtask[] = []
      for (const t of createdTasksWithTemps) {
        for (const stTemp of t.tempSubtasks) {
          allSubtasks.push({
            id: uid(),
            taskId: t.id,
            title: stTemp.title,
            done: false,
            position: stTemp.position,
            dueDate: null,
          })
        }
      }

      if (allSubtasks.length > 0) {
        await s.createSubtasks(allSubtasks)
      }

      for (const t of createdTasksWithTemps) {
        const subtasks = allSubtasks.filter((st) => st.taskId === t.id)
        const { tempSubtasks, ...cleanTask } = t
        newTasks.push({
          ...cleanTask,
          subtasks,
        })
      }

      set((prev) => {
        const tasks = [...prev.tasks, ...newTasks]
        return {
          boards: [...prev.boards, board],
          columns: [...prev.columns, ...newColumns],
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      return boardId
    },
    deleteTemplate: (id) => {
      set((prev) => ({
        templates: prev.templates.filter((t) => t.id !== id),
      }))
      const s = get().storage!
      persist(() => s.deleteTemplate(id))
    },

    // backup
    exportData: () => {
      const { ready: _, storage: __, ...data } = get()
      const exportable = {
        boards: data.boards,
        columns: data.columns,
        tasks: data.tasks,
        labels: data.labels,
        calendars: data.calendars,
        events: data.events,
        templates: data.templates,
      }
      return JSON.stringify(
        { app: "kanban-todo", version: 1, exportedAt: new Date().toISOString(), data: exportable },
        null,
        2,
      )
    },
    importData: async (json) => {
      let raw: any
      try {
        raw = JSON.parse(json)
      } catch {
        throw new Error(translate("errFileCorrupt", getStoredLocale()))
      }

      const boardSchema = z.object({
        id: z.string(),
        name: z.string(),
        color: z.string(),
        position: z.number(),
        createdAt: z.string(),
      })

      const columnSchema = z.object({
        id: z.string(),
        boardId: z.string(),
        name: z.string(),
        position: z.number(),
        wipLimit: z.union([z.number(), z.null()]).optional(),
      })

      const subtaskSchema = z.object({
        id: z.string(),
        taskId: z.string(),
        title: z.string(),
        done: z.boolean(),
        position: z.number(),
        dueDate: z.union([z.string(), z.null()]).optional(),
      })

      const taskSchema = z.object({
        id: z.string(),
        columnId: z.string(),
        boardId: z.string(),
        title: z.string(),
        description: z.string().optional(),
        priority: z.enum(["low", "medium", "high"]).optional(),
        dueDate: z.union([z.string(), z.null()]).optional(),
        hasDueTime: z.boolean().optional(),
        dueEnd: z.union([z.string(), z.null()]).optional(),
        recurrence: z.enum(["none", "daily", "weekly", "monthly"]).optional(),
        recurrenceDays: z.array(z.number()).optional(),
        recurrenceInterval: z.number().optional(),
        recurrenceEnd: z.union([z.string(), z.null()]).optional(),
        recurrenceCount: z.union([z.number(), z.null()]).optional(),
        position: z.number(),
        createdAt: z.string(),
        completedAt: z.union([z.string(), z.null()]).optional(),
        archivedAt: z.union([z.string(), z.null()]).optional(),
        deletedAt: z.union([z.string(), z.null()]).optional(),
        focusSeconds: z.number().optional(),
        labelIds: z.array(z.string()),
        subtasks: z.array(subtaskSchema),
        dependencyIds: z.array(z.string()).optional(),
      })

      const labelSchema = z.object({
        id: z.string(),
        name: z.string(),
        color: z.string(),
      })

      const calendarSchema = z.object({
        id: z.string(),
        name: z.string(),
        color: z.string(),
        source: z.enum(["ics-file", "ics-url", "google"]),
        url: z.union([z.string(), z.null()]).optional(),
        googleCalendarId: z.union([z.string(), z.null()]).optional(),
        lastSyncedAt: z.union([z.string(), z.null()]).optional(),
      })

      const eventSchema = z.object({
        id: z.string(),
        calendarId: z.string(),
        uid: z.string(),
        title: z.string(),
        description: z.string().optional(),
        start: z.string(),
        end: z.union([z.string(), z.null()]).optional(),
        allDay: z.boolean(),
      })

      const templateSchema = z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(["task", "board"]),
        payload: z.any(),
        createdAt: z.string(),
      })

      const backupSchema = z.object({
        app: z.literal("kanban-todo"),
        version: z.number(),
        exportedAt: z.string().optional(),
        data: z.object({
          boards: z.array(boardSchema).optional(),
          columns: z.array(columnSchema).optional(),
          tasks: z.array(taskSchema).optional(),
          labels: z.array(labelSchema).optional(),
          calendars: z.array(calendarSchema).optional(),
          events: z.array(eventSchema).optional(),
          templates: z.array(templateSchema).optional(),
        }),
      })

      const parsedResult = backupSchema.safeParse(raw)
      if (!parsedResult.success) {
        console.error("Backup validation failed:", parsedResult.error)
        throw new Error(translate("errNotBackup", getStoredLocale()))
      }

      const d = parsedResult.data.data
      const snapshot = {
        boards: d.boards ?? [],
        columns: d.columns ?? [],
        tasks: (d.tasks ?? []).map((t) => ({
          ...t,
          description: t.description ?? "",
          priority: t.priority ?? "medium",
          dueDate: t.dueDate ?? null,
          hasDueTime: t.hasDueTime ?? false,
          dueEnd: t.dueEnd ?? null,
          recurrence: t.recurrence ?? "none",
          recurrenceDays: t.recurrenceDays ?? [],
          recurrenceInterval: t.recurrenceInterval ?? 1,
          recurrenceEnd: t.recurrenceEnd ?? null,
          recurrenceCount: t.recurrenceCount ?? null,
          completedAt: t.completedAt ?? null,
          archivedAt: t.archivedAt ?? null,
          deletedAt: t.deletedAt ?? null,
          focusSeconds: t.focusSeconds ?? 0,
          dependencyIds: t.dependencyIds ?? [],
          subtasks: (t.subtasks ?? []).map((st) => ({
            ...st,
            dueDate: st.dueDate ?? null,
          })),
        })),
        labels: d.labels ?? [],
        calendars: (d.calendars ?? []).map((c) => ({
          ...c,
          url: c.url ?? null,
          googleCalendarId: c.googleCalendarId ?? null,
          lastSyncedAt: c.lastSyncedAt ?? null,
        })),
        events: (d.events ?? []).map((e) => ({
          ...e,
          description: e.description ?? "",
          end: e.end ?? null,
        })),
        templates: d.templates ?? [],
      }
      const s = get().storage!
      await s.replaceAll(snapshot)
      set({
        ready: true,
        ...snapshot,
        activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
      })
    },

    // tasks
    addTask: async ({ columnId, boardId, title, priority, dueDate, hasDueTime, recurrence, dependencyIds }) => {
      const position = get().tasks.filter((t) => t.columnId === columnId).length
      const s = get().storage!
      const task = await s.createTask({
        columnId,
        boardId,
        title,
        priority,
        dueDate,
        hasDueTime,
        recurrence,
        position,
        dependencyIds,
      })
      set((prev) => {
        const tasks = [...prev.tasks, task]
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
    },
    addFocusTime: (id, seconds) => {
      const task = get().tasks.find((t) => t.id === id)
      if (!task || seconds <= 0) return
      const focusSeconds = task.focusSeconds + seconds
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, focusSeconds } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { focusSeconds }))
    },
    updateTask: (id, patch) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, patch))
    },
    toggleTaskComplete: (id) => {
      const task = get().tasks.find((t) => t.id === id)
      if (!task) return
      const completedAt = task.completedAt ? null : new Date().toISOString()
      if (completedAt) {
        const blockers = (task.dependencyIds ?? []).map(depId => get().tasks.find(t => t.id === depId)).filter(t => t && !t.completedAt)
        if (blockers.length > 0) {
          reportError(translate("taskDependencyBlocked", getStoredLocale()))
          return
        }
      }
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, completedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { completedAt }))

      const next = completedAt && task ? computeNextDue(task) : null
      if (completedAt && task && next) {
        let nextEnd: string | null = null
        if (task.dueEnd && task.dueDate) {
          const deltaMs = next.getTime() - new Date(task.dueDate).getTime()
          nextEnd = new Date(new Date(task.dueEnd).getTime() + deltaMs).toISOString()
        }
        const nextCount = task.recurrenceCount != null ? task.recurrenceCount - 1 : null
        const position = get().tasks.filter((t) => t.columnId === task.columnId).length
        guard(
          () =>
            s
              .createTask({
                columnId: task.columnId,
                boardId: task.boardId,
                title: task.title,
                description: task.description,
                priority: task.priority,
                dueDate: next.toISOString(),
                hasDueTime: task.hasDueTime,
                dueEnd: nextEnd,
                recurrence: task.recurrence,
                recurrenceDays: task.recurrenceDays,
                recurrenceInterval: task.recurrenceInterval,
                recurrenceEnd: task.recurrenceEnd,
                recurrenceCount: nextCount,
                position,
              })
              .then(async (created) => {
                if (task.labelIds.length > 0) {
                  await s.setTaskLabels(created.id, task.labelIds)
                  created = { ...created, labelIds: [...task.labelIds] }
                }
                set((prev) => {
                  const tasks = [...prev.tasks, created]
                  return {
                    tasks,
                    activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
                  }
                })
              }),
          { message: translate("errCreateRecurring", getStoredLocale()) },
        )
      }
    },
    deleteTask: (id) => {
      const deletedAt = new Date().toISOString()
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { deletedAt }))
    },
    archiveTask: (id) => {
      const archivedAt = new Date().toISOString()
      set((prev) => {
        const tasks = prev.tasks.map((t) => (t.id === id ? { ...t, archivedAt } : t))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { archivedAt }))
    },
    restoreTask: (id) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === id ? { ...t, archivedAt: null, deletedAt: null } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateTask(id, { archivedAt: null, deletedAt: null }))
    },
    purgeTask: (id) => {
      set((prev) => {
        const tasks = prev.tasks.filter((t) => t.id !== id)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteTask(id))
    },
    moveTasks: (updated) => {
      const currentTasks = get().tasks
      const currentColumns = get().columns
      let movedTask: Task | null = null

      for (const t of updated) {
        const oldTask = currentTasks.find(ot => ot.id === t.id)
        if (oldTask && oldTask.columnId !== t.columnId) {
          movedTask = t
          break
        }
      }

      if (movedTask) {
        // Enforce blocker check
        const blockers = (movedTask.dependencyIds ?? []).map(depId => currentTasks.find(ct => ct.id === depId)).filter(ct => ct && !ct.completedAt)
        if (blockers.length > 0) {
          reportError(translate("taskDependencyBlocked", getStoredLocale()))
          return
        }

        // Enforce WIP limit check
        const destColumn = currentColumns.find((c) => c.id === movedTask!.columnId)
        if (destColumn && destColumn.wipLimit != null) {
          const count = currentTasks.filter(ct => ct.columnId === destColumn.id && ct.id !== movedTask!.id && !ct.archivedAt && !ct.deletedAt).length
          if (count >= destColumn.wipLimit) {
            reportError(translate("wipLimitBlockedMsg", getStoredLocale()))
            return
          }
        }
      }

      const byId = new Map(updated.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.saveTaskPositions(updated))
    },
    moveTasksLocally: (updated) => {
      const byId = new Map(updated.map((t) => [t.id, t]))
      set((prev) => {
        const tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
    },

    // labels
    createLabel: async (name, color) => {
      const label: Label = { id: uid(), name, color }
      set((prev) => ({ labels: [...prev.labels, label] }))
      const s = get().storage!
      await s.createLabel(label)
      return label.id
    },
    deleteLabel: (id) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          labelIds: t.labelIds.filter((lid) => lid !== id),
        }))
        return {
          labels: prev.labels.filter((l) => l.id !== id),
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteLabel(id))
    },
    setTaskLabels: (taskId, labelIds) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId ? { ...t, labelIds: [...labelIds] } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.setTaskLabels(taskId, labelIds))
    },

    // subtasks
    addSubtask: (taskId, title) => {
      const task = get().tasks.find((t) => t.id === taskId)
      const position = task ? task.subtasks.length : 0
      const subtask: Subtask = {
        id: uid(),
        taskId,
        title,
        done: false,
        position,
        dueDate: null,
      }
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId ? { ...t, subtasks: [...t.subtasks, subtask] } : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.createSubtask(subtask))
    },
    toggleSubtask: (subtaskId, done) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, done } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { done }))
    },
    updateSubtaskTitle: (subtaskId, title) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, title } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { title }))
    },
    setSubtaskDueDate: (subtaskId, dueDate) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.map((st) =>
            st.id === subtaskId ? { ...st, dueDate } : st,
          ),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.updateSubtask(subtaskId, { dueDate }))
    },
    reorderSubtasks: (taskId, orderedIds) => {
      const posById = new Map(orderedIds.map((id, i) => [id, i]))
      set((prev) => {
        const tasks = prev.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                subtasks: t.subtasks
                  .map((st) => ({
                    ...st,
                    position: posById.get(st.id) ?? st.position,
                  }))
                  .sort((a, b) => a.position - b.position),
              }
            : t,
        )
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() =>
        Promise.all(orderedIds.map((id, i) => s.updateSubtask(id, { position: i }))),
      )
    },
    promoteSubtask: async (subtaskId) => {
      const parent = get().tasks.find((t) =>
        t.subtasks.some((st) => st.id === subtaskId),
      )
      const subtask = parent?.subtasks.find((st) => st.id === subtaskId)
      if (!parent || !subtask) return

      const position = get().tasks.filter((t) => t.columnId === parent.columnId).length
      const s = get().storage!
      const created = await s.createTask({
        columnId: parent.columnId,
        boardId: parent.boardId,
        title: subtask.title,
        dueDate: subtask.dueDate,
        position,
      })
      set((prev) => {
        const tasks = [
          ...prev.tasks.map((t) =>
            t.id === parent.id
              ? { ...t, subtasks: t.subtasks.filter((st) => st.id !== subtaskId) }
              : t,
          ),
          created,
        ]
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      persist(() => s.deleteSubtask(subtaskId))
    },
    deleteSubtask: (subtaskId) => {
      set((prev) => {
        const tasks = prev.tasks.map((t) => ({
          ...t,
          subtasks: t.subtasks.filter((st) => st.id !== subtaskId),
        }))
        return {
          tasks,
          activeTasks: tasks.filter((t) => !t.archivedAt && !t.deletedAt),
        }
      })
      const s = get().storage!
      persist(() => s.deleteSubtask(subtaskId))
    },

    // external calendars
    importIcsText: (name, text) => get().importIcsCalendar(name, "ics-file", null, text),
    addIcsUrlCalendar: async (name, url) => {
      const text = await fetchICS(url)
      return get().importIcsCalendar(name, "ics-url", url, text)
    },
    connectGoogleCalendar: async () => {
      const token = await googleSignIn()
      const existing = get().calendars.find((c) => c.source === "google")
      const calendar: ExternalCalendar = existing ?? {
        id: uid(),
        name: "Google Календарь",
        color: CALENDAR_COLORS[get().calendars.length % CALENDAR_COLORS.length],
        source: "google",
        url: null,
        googleCalendarId: "primary",
        lastSyncedAt: null,
      }
      const events = await pullGoogleEvents(token, "primary", calendar.id)
      const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
      set((prev) => ({
        calendars: existing
          ? prev.calendars.map((c) => (c.id === calendar.id ? updatedCalendar : c))
          : [...prev.calendars, updatedCalendar],
        events: [...prev.events.filter((e) => e.calendarId !== calendar.id), ...events],
      }))
      const s = get().storage!
      await s.saveCalendar(updatedCalendar)
      await s.replaceCalendarEvents(calendar.id, events)
      return events.length
    },
    resyncCalendar: async (id) => {
      const calendar = get().calendars.find((c) => c.id === id)
      if (!calendar) return 0
      let events: CalendarEvent[]
      if (calendar.source === "ics-url" && calendar.url) {
        const text = await fetchICS(calendar.url)
        events = parseICS(text, calendar.id)
      } else if (calendar.source === "google") {
        const token = await googleSignIn()
        events = await pullGoogleEvents(token, calendar.googleCalendarId ?? "primary", calendar.id)
      } else {
        return 0
      }
      const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
      set((prev) => ({
        calendars: prev.calendars.map((c) => (c.id === id ? updatedCalendar : c)),
        events: [...prev.events.filter((e) => e.calendarId !== id), ...events],
      }))
      const s = get().storage!
      await s.saveCalendar(updatedCalendar)
      await s.replaceCalendarEvents(id, events)
      return events.length
    },
    removeCalendar: (id) => {
      set((prev) => ({
        calendars: prev.calendars.filter((c) => c.id !== id),
        events: prev.events.filter((e) => e.calendarId !== id),
      }))
      const s = get().storage!
      persist(() => s.deleteCalendar(id))
    },
  }
})

export function StoreProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    let mounted = true
    let unsubscribe: (() => void) | undefined
    let realtimeChannel: any = null
    let pollInterval: any = null

    const setupRealtime = (s: Storage) => {
      if (pollInterval) {
        clearInterval(pollInterval)
        pollInterval = null
      }
      import("@/features/auth/lib/supabase").then(({ supabase, supabaseConfigured }) => {
        if (!supabaseConfigured || !mounted) return
        if (s.constructor.name !== "SupabaseSyncStorage" && s.type !== "supabase") return

        if (realtimeChannel) {
          console.info("[Realtime] Removing existing subscription...")
          supabase.removeChannel(realtimeChannel)
          realtimeChannel = null
        }

        console.info("[Realtime] Subscribing to Supabase table changes...")
        realtimeChannel = supabase
          .channel("supabase-realtime-sync")
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "tasks" },
            async (payload) => {
              console.log("[Realtime] Tasks change detected:", payload)
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({
                  ...snapshot,
                  activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
                })
              } catch (e) {
                console.error("[Realtime] Failed to reload tasks on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "boards" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload boards on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "columns" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload columns on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "labels" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload labels on change:", e)
              }
            }
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "subtasks" },
            async () => {
              try {
                const snapshot = await s.load()
                if (!mounted) return
                useStore.setState({ ...snapshot })
              } catch (e) {
                console.error("[Realtime] Failed to reload subtasks on change:", e)
              }
            }
          )
          .subscribe()

        pollInterval = setInterval(async () => {
          try {
            const snapshot = await s.load()
            if (!mounted) return
            const currentState = useStore.getState()
            
            const tasksChanged = JSON.stringify(snapshot.tasks) !== JSON.stringify(currentState.tasks)
            const boardsChanged = JSON.stringify(snapshot.boards) !== JSON.stringify(currentState.boards)
            const columnsChanged = JSON.stringify(snapshot.columns) !== JSON.stringify(currentState.columns)
            const labelsChanged = JSON.stringify(snapshot.labels) !== JSON.stringify(currentState.labels)
            
            if (tasksChanged || boardsChanged || columnsChanged || labelsChanged) {
              console.log("[Polling] Changes detected, updating store state")
              useStore.setState({
                ...snapshot,
                activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
              })
            }
          } catch (e) {
            console.error("[Polling] Failed to reload Supabase data:", e)
          }
        }, 3000)
      })
    }

    const loadStorage = (forceReset = false) => {
      getStorage(forceReset)
        .then(async (s) => {
          const snapshot = await s.load()
          if (!mounted) return
          useStore.setState({
            storage: s,
            ready: true,
            ...snapshot,
            activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
          })
          setupRealtime(s)
        })
        .catch(async (err) => {
          if (!mounted) return
          console.error("Failed to load preferred storage, falling back to local database:", err)
          reportError(translate("errLoadData", getStoredLocale()), err)

          try {
            let fallbackStore: Storage
            if (isElectron()) {
              const { ElectronSqlStorage } = await import("@/shared/storage/electron-sql")
              fallbackStore = new ElectronSqlStorage()
            } else if (isTauri()) {
              const { TauriSqlStorage } = await import("@/shared/storage/tauri-sql")
              fallbackStore = new TauriSqlStorage()
            } else {
              const { WebFallbackStorage } = await import("@/shared/storage/web-fallback")
              fallbackStore = new WebFallbackStorage()
            }

            await fallbackStore.init()
            const snapshot = await fallbackStore.load()

            if (!mounted) return
            useStore.setState({
              storage: fallbackStore,
              ready: true,
              ...snapshot,
              activeTasks: snapshot.tasks.filter((t) => !t.archivedAt && !t.deletedAt),
            })
          } catch (fallbackErr) {
            console.error("Critical: Fallback storage failed as well", fallbackErr)
            if (mounted) {
              useStore.setState({ ready: true })
            }
          }
        })
    }

    loadStorage(false)

    import("@/features/auth/lib/supabase")
      .then(({ supabase, supabaseConfigured, getCurrentUserId }) => {
        if (!mounted) return

        const envUserId = import.meta.env.VITE_SUPABASE_USER_ID as string | undefined
        if (envUserId) {
          console.info("[Store] Static user ID configured. Bypassing auth events.")
          return
        }

        let lastUserId: string | null = getCurrentUserId()

        const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
          if (!mounted) return
          const currentId = session?.user?.id ?? null
          if (currentId !== lastUserId) {
            console.log(`[Store] Auth state changed (${event}): ${lastUserId} -> ${currentId}. Reloading storage.`)
            lastUserId = currentId
            useStore.setState({ ready: false })
            loadStorage(true)
          }
        })
        unsubscribe = () => listener.subscription.unsubscribe()
      })
      .catch((err) => reportError(translate("errInitSync", getStoredLocale()), err))

    return () => {
      mounted = false
      unsubscribe?.()
      if (realtimeChannel) {
        import("@/features/auth/lib/supabase").then(({ supabase }) => {
          supabase.removeChannel(realtimeChannel)
        })
      }
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [])

  return <>{children}</>
}
