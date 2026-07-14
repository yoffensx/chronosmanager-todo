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
} from "@/lib/types"
import { uid } from "@/lib/utils"
import { getDefaultColumnNames, translate } from "@/lib/i18n"
import { getStoredLocale } from "@/lib/theme"
import { getStorage, type Storage, isElectron, isTauri } from "@/lib/storage"
import { fetchICS, parseICS } from "@/lib/ics"
import { googleSignIn, pullGoogleEvents } from "@/lib/google"
import { guard, reportError } from "@/lib/errors"
import { computeNextDue } from "@/lib/recurrence"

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
  // tasks
  addTask: (args: {
    columnId: string
    boardId: string
    title: string
    priority?: Priority
    dueDate?: string | null
    hasDueTime?: boolean
    recurrence?: Recurrence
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
      await Promise.all(cols.map((c) => s.createColumn(c)))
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
      for (const st of subtasks) await s.createSubtask(st)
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
        await s.createColumn(col)
        newColumns.push(col)

        for (let ti = 0; ti < colPayload.tasks.length; ti++) {
          const tp = colPayload.tasks[ti]
          const task = await s.createTask({
            columnId: col.id,
            boardId,
            title: tp.title,
            description: tp.description,
            priority: tp.priority,
            recurrence: tp.recurrence,
            position: ti,
          })
          const labelIds = tp.labelIds.filter((id) =>
            get().labels.some((l) => l.id === id),
          )
          if (labelIds.length > 0) await s.setTaskLabels(task.id, labelIds)
          const subtasks: Subtask[] = tp.subtaskTitles.map((title, i) => ({
            id: uid(),
            taskId: task.id,
            title,
            done: false,
            position: i,
            dueDate: null,
          }))
          for (const st of subtasks) await s.createSubtask(st)
          newTasks.push({ ...task, labelIds, subtasks })
        }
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
      let parsed: { app?: string; data?: Partial<StoreState> }
      try {
        parsed = JSON.parse(json)
      } catch {
        throw new Error(translate("errFileCorrupt", getStoredLocale()))
      }
      if (!parsed || typeof parsed !== "object") {
        throw new Error(translate("errNotBackup", getStoredLocale()))
      }
      if (parsed.app !== "kanban-todo" || !parsed.data || typeof parsed.data !== "object") {
        throw new Error(translate("errNotBackup", getStoredLocale()))
      }
      const d = parsed.data
      const collections: (keyof StoreState)[] = [
        "boards",
        "columns",
        "tasks",
        "labels",
        "calendars",
        "events",
        "templates",
      ]
      for (const key of collections) {
        if (d[key] !== undefined && !Array.isArray(d[key])) {
          throw new Error(`${translate("errBackupFieldCorrupt", getStoredLocale())}: ${key}`)
        }
      }
      const snapshot = {
        boards: d.boards ?? [],
        columns: d.columns ?? [],
        tasks: (d.tasks ?? []).map((t) => ({
          ...t,
          hasDueTime: t.hasDueTime ?? false,
          recurrence: t.recurrence ?? "none",
          archivedAt: t.archivedAt ?? null,
          deletedAt: t.deletedAt ?? null,
          focusSeconds: t.focusSeconds ?? 0,
          subtasks: (t.subtasks ?? []).map((st) => ({
            ...st,
            dueDate: st.dueDate ?? null,
          })),
        })),
        labels: d.labels ?? [],
        calendars: d.calendars ?? [],
        events: d.events ?? [],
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
    addTask: async ({ columnId, boardId, title, priority, dueDate, hasDueTime, recurrence }) => {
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
      const completedAt = task?.completedAt ? null : new Date().toISOString()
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
      if (realtimeChannel) {
        realtimeChannel.unsubscribe()
        realtimeChannel = null
      }
      if (pollInterval) {
        clearInterval(pollInterval)
        pollInterval = null
      }
      import("@/lib/supabase").then(({ supabase, supabaseConfigured }) => {
        if (!supabaseConfigured || !mounted) return
        if (s.constructor.name !== "SupabaseSyncStorage" && s.type !== "supabase") return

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
              const { ElectronSqlStorage } = await import("@/lib/storage/electron-sql")
              fallbackStore = new ElectronSqlStorage()
            } else if (isTauri()) {
              const { TauriSqlStorage } = await import("@/lib/storage/tauri-sql")
              fallbackStore = new TauriSqlStorage()
            } else {
              const { WebFallbackStorage } = await import("@/lib/storage/web-fallback")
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

    import("@/lib/supabase")
      .then(({ supabase }) => {
        if (!mounted) return
        const { data: listener } = supabase.auth.onAuthStateChange(() => {
          if (!mounted) return
          useStore.setState({ ready: false })
          loadStorage(true)
        })
        unsubscribe = () => listener.subscription.unsubscribe()
      })
      .catch((err) => reportError(translate("errInitSync", getStoredLocale()), err))

    return () => {
      mounted = false
      unsubscribe?.()
      realtimeChannel?.unsubscribe()
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [])

  return <>{children}</>
}
