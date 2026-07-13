import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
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
import { getStorage, type Storage } from "@/lib/storage"
import { fetchICS, parseICS } from "@/lib/ics"
import { googleSignIn, pullGoogleEvents } from "@/lib/google"
import { guard, reportError } from "@/lib/errors"
import { computeNextDue } from "@/lib/recurrence"

interface StoreState {
  ready: boolean
  boards: Board[]
  columns: Column[]
  tasks: Task[]
  labels: Label[]
  calendars: ExternalCalendar[]
  events: CalendarEvent[]
  templates: Template[]
}

interface StoreContextValue extends StoreState {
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

const StoreContext = createContext<StoreContextValue | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoreState>({
    ready: false,
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
  })
  const [storage, setStorage] = useState<Storage | null>(null)

  // Always-current snapshot of state, used for reliable rollback on failed
  // persistence without adding `state` to every callback's dependency list.
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  }, [state])

  useEffect(() => {
    let mounted = true
    let unsubscribe: (() => void) | undefined

    const loadStorage = (forceReset = false) => {
      getStorage(forceReset)
        .then(async (s) => {
          const snapshot = await s.load()
          if (!mounted) return
          setStorage(s)
          setState({ ready: true, ...snapshot })
        })
        .catch((err) => {
          if (!mounted) return
          // Never leave the app stuck on the loading spinner.
          setState((prev) => ({ ...prev, ready: true }))
          reportError(translate("errLoadData", getStoredLocale()), err)
        })
    }

    // Initial load.
    loadStorage(false)

    // Re-run whenever the Supabase auth state changes (login/logout).
    // Imported lazily to avoid circular deps.
    import("@/lib/supabase")
      .then(({ supabase }) => {
        if (!mounted) return
        const { data: listener } = supabase.auth.onAuthStateChange(() => {
          if (!mounted) return
          setState((prev) => ({ ...prev, ready: false }))
          loadStorage(true)
        })
        // Register the real cleanup so the listener is actually torn down.
        unsubscribe = () => listener.subscription.unsubscribe()
      })
      .catch((err) => reportError(translate("errInitSync", getStoredLocale()), err))

    return () => {
      mounted = false
      unsubscribe?.()
    }
  }, [])

  const value = useMemo<StoreContextValue>(() => {
    const s = () => storage!

    // Fire-and-forget persistence that can't crash the app: on failure it
    // reverts the optimistic UI change and shows an error toast.
    const persist = (
      op: () => Promise<unknown> | unknown,
      message?: string,
    ) => {
      const snapshot = stateRef.current
      guard(op, { rollback: () => setState(snapshot), message })
    }

    // Shared ICS import used by both file- and URL-based calendars.
    const importIcsCalendar = async (
      name: string,
      source: "ics-file" | "ics-url",
      url: string | null,
      text: string,
    ): Promise<number> => {
      const calendar: ExternalCalendar = {
        id: uid(),
        name,
        color: CALENDAR_COLORS[state.calendars.length % CALENDAR_COLORS.length],
        source,
        url,
        googleCalendarId: null,
        lastSyncedAt: new Date().toISOString(),
      }
      const events = parseICS(text, calendar.id)
      setState((prev) => ({
        ...prev,
        calendars: [...prev.calendars, calendar],
        events: [...prev.events, ...events],
      }))
      await s().saveCalendar(calendar)
      await s().replaceCalendarEvents(calendar.id, events)
      return events.length
    }

    return {
      ...state,
      activeTasks: state.tasks.filter((t) => !t.archivedAt && !t.deletedAt),

      // boards
      createBoard: async (name) => {
        const id = uid()
        const position = state.boards.length
        const color = BOARD_COLORS[position % BOARD_COLORS.length]
        const board: Board = {
          id,
          name,
          color,
          position,
          createdAt: new Date().toISOString(),
        }
        const cols: Column[] = getDefaultColumnNames().map(
          (n, i) => ({ id: uid(), boardId: id, name: n, position: i }),
        )
        setState((prev) => ({
          ...prev,
          boards: [...prev.boards, board],
          columns: [...prev.columns, ...cols],
        }))
        await s().createBoard(board)
        await Promise.all(cols.map((c) => s().createColumn(c)))
        return id
      },
      renameBoard: (id, name) => {
        setState((prev) => ({
          ...prev,
          boards: prev.boards.map((b) => (b.id === id ? { ...b, name } : b)),
        }))
        persist(() => s().renameBoard(id, name))
      },
      setBoardColor: (id, color) => {
        setState((prev) => ({
          ...prev,
          boards: prev.boards.map((b) => (b.id === id ? { ...b, color } : b)),
        }))
        persist(() => s().updateBoardColor(id, color))
      },
      deleteBoard: (id) => {
        setState((prev) => ({
          ...prev,
          boards: prev.boards.filter((b) => b.id !== id),
          columns: prev.columns.filter((c) => c.boardId !== id),
          // Tasks carry boardId directly — O(n) instead of O(n·m) includes().
          tasks: prev.tasks.filter((t) => t.boardId !== id),
        }))
        persist(() => s().deleteBoard(id))
      },
      reorderBoards: (updated) => {
        const byId = new Map(updated.map((b) => [b.id, b]))
        setState((prev) => ({
          ...prev,
          boards: prev.boards.map((b) => byId.get(b.id) ?? b),
        }))
        persist(() => s().reorderBoards(updated))
      },

      // columns
      addColumn: (boardId, name) => {
        const boardCols = state.columns.filter((c) => c.boardId === boardId)
        const col: Column = { id: uid(), boardId, name, position: boardCols.length }
        setState((prev) => ({ ...prev, columns: [...prev.columns, col] }))
        persist(() => s().createColumn(col))
      },
      renameColumn: (id, name) => {
        setState((prev) => ({
          ...prev,
          columns: prev.columns.map((c) => (c.id === id ? { ...c, name } : c)),
        }))
        persist(() => s().renameColumn(id, name))
      },
      deleteColumn: (id) => {
        setState((prev) => ({
          ...prev,
          columns: prev.columns.filter((c) => c.id !== id),
          tasks: prev.tasks.filter((t) => t.columnId !== id),
        }))
        persist(() => s().deleteColumn(id))
      },
      reorderColumns: (updated) => {
        const byId = new Map(updated.map((c) => [c.id, c]))
        setState((prev) => ({
          ...prev,
          columns: prev.columns.map((c) => byId.get(c.id) ?? c),
        }))
        persist(() => s().reorderColumns(updated))
      },

      // templates
      saveTaskAsTemplate: async (taskId, name) => {
        const task = state.tasks.find((t) => t.id === taskId)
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
        setState((prev) => ({ ...prev, templates: [...prev.templates, template] }))
        await s().createTemplate(template)
      },
      saveBoardAsTemplate: async (boardId, name) => {
        const board = state.boards.find((b) => b.id === boardId)
        if (!board) return
        const cols = state.columns
          .filter((c) => c.boardId === boardId)
          .sort((a, b) => a.position - b.position)
        const payload: BoardTemplatePayload = {
          boardName: board.name,
          color: board.color,
          columns: cols.map((c) => ({
            name: c.name,
            tasks: state.tasks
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
        setState((prev) => ({ ...prev, templates: [...prev.templates, template] }))
        await s().createTemplate(template)
      },
      createTaskFromTemplate: async (templateId, columnId, boardId) => {
        const template = state.templates.find((t) => t.id === templateId)
        if (!template || template.kind !== "task") return
        const p = template.payload as TaskTemplatePayload
        const position = state.tasks.filter((t) => t.columnId === columnId).length
        const task = await s().createTask({
          columnId,
          boardId,
          title: p.title,
          description: p.description,
          priority: p.priority,
          recurrence: p.recurrence,
          position,
        })
        // Only keep labels that still exist.
        const labelIds = p.labelIds.filter((id) =>
          state.labels.some((l) => l.id === id),
        )
        if (labelIds.length > 0) await s().setTaskLabels(task.id, labelIds)
        const subtasks: Subtask[] = p.subtaskTitles.map((title, i) => ({
          id: uid(),
          taskId: task.id,
          title,
          done: false,
          position: i,
          dueDate: null,
        }))
        for (const st of subtasks) await s().createSubtask(st)
        setState((prev) => ({
          ...prev,
          tasks: [...prev.tasks, { ...task, labelIds, subtasks }],
        }))
      },
      createBoardFromTemplate: async (templateId) => {
        const template = state.templates.find((t) => t.id === templateId)
        if (!template || template.kind !== "board") return null
        const p = template.payload as BoardTemplatePayload
        const boardId = uid()
        const board: Board = {
          id: boardId,
          name: p.boardName,
          color: p.color,
          position: state.boards.length,
          createdAt: new Date().toISOString(),
        }
        await s().createBoard(board)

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
          await s().createColumn(col)
          newColumns.push(col)

          for (let ti = 0; ti < colPayload.tasks.length; ti++) {
            const tp = colPayload.tasks[ti]
            const task = await s().createTask({
              columnId: col.id,
              boardId,
              title: tp.title,
              description: tp.description,
              priority: tp.priority,
              recurrence: tp.recurrence,
              position: ti,
            })
            const labelIds = tp.labelIds.filter((id) =>
              state.labels.some((l) => l.id === id),
            )
            if (labelIds.length > 0) await s().setTaskLabels(task.id, labelIds)
            const subtasks: Subtask[] = tp.subtaskTitles.map((title, i) => ({
              id: uid(),
              taskId: task.id,
              title,
              done: false,
              position: i,
              dueDate: null,
            }))
            for (const st of subtasks) await s().createSubtask(st)
            newTasks.push({ ...task, labelIds, subtasks })
          }
        }
        setState((prev) => ({
          ...prev,
          boards: [...prev.boards, board],
          columns: [...prev.columns, ...newColumns],
          tasks: [...prev.tasks, ...newTasks],
        }))
        return boardId
      },
      deleteTemplate: (id) => {
        setState((prev) => ({
          ...prev,
          templates: prev.templates.filter((t) => t.id !== id),
        }))
        persist(() => s().deleteTemplate(id))
      },

      // backup
      exportData: () => {
        const { ready: _ready, ...data } = state
        return JSON.stringify(
          { app: "kanban-todo", version: 1, exportedAt: new Date().toISOString(), data },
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
        // Any present collection must be an array — reject malformed backups
        // before they reach the database.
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
        await s().replaceAll(snapshot)
        setState({ ready: true, ...snapshot })
      },

      // tasks
      addTask: async ({ columnId, boardId, title, priority, dueDate, hasDueTime, recurrence }) => {
        const position = state.tasks.filter((t) => t.columnId === columnId).length
        const task = await s().createTask({
          columnId,
          boardId,
          title,
          priority,
          dueDate,
          hasDueTime,
          recurrence,
          position,
        })
        setState((prev) => ({ ...prev, tasks: [...prev.tasks, task] }))
      },
      addFocusTime: (id, seconds) => {
        const task = state.tasks.find((t) => t.id === id)
        if (!task || seconds <= 0) return
        const focusSeconds = task.focusSeconds + seconds
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, focusSeconds } : t)),
        }))
        persist(() => s().updateTask(id, { focusSeconds }))
      },
      updateTask: (id, patch) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        }))
        persist(() => s().updateTask(id, patch))
      },
      toggleTaskComplete: (id) => {
        const task = state.tasks.find((t) => t.id === id)
        const completedAt = task?.completedAt ? null : new Date().toISOString()
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, completedAt } : t)),
        }))
        persist(() => s().updateTask(id, { completedAt }))

        // Recurring task: when completed, spawn the next occurrence (if the series
        // hasn't ended by end-date or repetition count).
        const next = completedAt && task ? computeNextDue(task) : null
        if (completedAt && task && next) {
          let nextEnd: string | null = null
          if (task.dueEnd && task.dueDate) {
            const deltaMs = next.getTime() - new Date(task.dueDate).getTime()
            nextEnd = new Date(new Date(task.dueEnd).getTime() + deltaMs).toISOString()
          }
          // Decrement the remaining-occurrences cap for the spawned copy.
          const nextCount = task.recurrenceCount != null ? task.recurrenceCount - 1 : null
          const position = state.tasks.filter((t) => t.columnId === task.columnId).length
          guard(
            () =>
              s()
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
                    await s().setTaskLabels(created.id, task.labelIds)
                    created = { ...created, labelIds: [...task.labelIds] }
                  }
                  setState((prev) => ({ ...prev, tasks: [...prev.tasks, created] }))
                }),
            { message: translate("errCreateRecurring", getStoredLocale()) },
          )
        }
      },
      deleteTask: (id) => {
        // Soft delete: move to trash.
        const deletedAt = new Date().toISOString()
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt } : t)),
        }))
        persist(() => s().updateTask(id, { deletedAt }))
      },
      archiveTask: (id) => {
        const archivedAt = new Date().toISOString()
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, archivedAt } : t)),
        }))
        persist(() => s().updateTask(id, { archivedAt }))
      },
      restoreTask: (id) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === id ? { ...t, archivedAt: null, deletedAt: null } : t,
          ),
        }))
        persist(() => s().updateTask(id, { archivedAt: null, deletedAt: null }))
      },
      purgeTask: (id) => {
        setState((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== id) }))
        persist(() => s().deleteTask(id))
      },
      moveTasks: (updated) => {
        const byId = new Map(updated.map((t) => [t.id, t]))
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => byId.get(t.id) ?? t),
        }))
        persist(() => s().saveTaskPositions(updated))
      },

      // labels
      createLabel: async (name, color) => {
        const label: Label = { id: uid(), name, color }
        setState((prev) => ({ ...prev, labels: [...prev.labels, label] }))
        await s().createLabel(label)
        return label.id
      },
      deleteLabel: (id) => {
        setState((prev) => ({
          ...prev,
          labels: prev.labels.filter((l) => l.id !== id),
          tasks: prev.tasks.map((t) => ({
            ...t,
            labelIds: t.labelIds.filter((lid) => lid !== id),
          })),
        }))
        persist(() => s().deleteLabel(id))
      },
      setTaskLabels: (taskId, labelIds) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId ? { ...t, labelIds: [...labelIds] } : t,
          ),
        }))
        persist(() => s().setTaskLabels(taskId, labelIds))
      },

      // subtasks
      addSubtask: (taskId, title) => {
        const task = state.tasks.find((t) => t.id === taskId)
        const position = task ? task.subtasks.length : 0
        const subtask: Subtask = {
          id: uid(),
          taskId,
          title,
          done: false,
          position,
          dueDate: null,
        }
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId ? { ...t, subtasks: [...t.subtasks, subtask] } : t,
          ),
        }))
        persist(() => s().createSubtask(subtask))
      },
      toggleSubtask: (subtaskId, done) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => ({
            ...t,
            subtasks: t.subtasks.map((st) =>
              st.id === subtaskId ? { ...st, done } : st,
            ),
          })),
        }))
        persist(() => s().updateSubtask(subtaskId, { done }))
      },
      updateSubtaskTitle: (subtaskId, title) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => ({
            ...t,
            subtasks: t.subtasks.map((st) =>
              st.id === subtaskId ? { ...st, title } : st,
            ),
          })),
        }))
        persist(() => s().updateSubtask(subtaskId, { title }))
      },
      setSubtaskDueDate: (subtaskId, dueDate) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => ({
            ...t,
            subtasks: t.subtasks.map((st) =>
              st.id === subtaskId ? { ...st, dueDate } : st,
            ),
          })),
        }))
        persist(() => s().updateSubtask(subtaskId, { dueDate }))
      },
      reorderSubtasks: (taskId, orderedIds) => {
        // O(1) lookups instead of O(n²) indexOf-in-map.
        const posById = new Map(orderedIds.map((id, i) => [id, i]))
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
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
          ),
        }))
        persist(() =>
          Promise.all(orderedIds.map((id, i) => s().updateSubtask(id, { position: i }))),
        )
      },
      promoteSubtask: async (subtaskId) => {
        const parent = state.tasks.find((t) =>
          t.subtasks.some((st) => st.id === subtaskId),
        )
        const subtask = parent?.subtasks.find((st) => st.id === subtaskId)
        if (!parent || !subtask) return

        const position = state.tasks.filter(
          (t) => t.columnId === parent.columnId,
        ).length
        const created = await s().createTask({
          columnId: parent.columnId,
          boardId: parent.boardId,
          title: subtask.title,
          dueDate: subtask.dueDate,
          position,
        })
        setState((prev) => ({
          ...prev,
          tasks: [
            ...prev.tasks.map((t) =>
              t.id === parent.id
                ? { ...t, subtasks: t.subtasks.filter((st) => st.id !== subtaskId) }
                : t,
            ),
            created,
          ],
        }))
        persist(() => s().deleteSubtask(subtaskId))
      },
      deleteSubtask: (subtaskId) => {
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => ({
            ...t,
            subtasks: t.subtasks.filter((st) => st.id !== subtaskId),
          })),
        }))
        persist(() => s().deleteSubtask(subtaskId))
      },

      // external calendars
      importIcsText: (name, text) => importIcsCalendar(name, "ics-file", null, text),
      addIcsUrlCalendar: async (name, url) => {
        const text = await fetchICS(url)
        return importIcsCalendar(name, "ics-url", url, text)
      },
      connectGoogleCalendar: async () => {
        const token = await googleSignIn()
        const existing = state.calendars.find((c) => c.source === "google")
        const calendar: ExternalCalendar = existing ?? {
          id: uid(),
          name: "Google Календарь",
          color: CALENDAR_COLORS[state.calendars.length % CALENDAR_COLORS.length],
          source: "google",
          url: null,
          googleCalendarId: "primary",
          lastSyncedAt: null,
        }
        const events = await pullGoogleEvents(token, "primary", calendar.id)
        const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
        setState((prev) => ({
          ...prev,
          calendars: existing
            ? prev.calendars.map((c) => (c.id === calendar.id ? updatedCalendar : c))
            : [...prev.calendars, updatedCalendar],
          events: [
            ...prev.events.filter((e) => e.calendarId !== calendar.id),
            ...events,
          ],
        }))
        await s().saveCalendar(updatedCalendar)
        await s().replaceCalendarEvents(calendar.id, events)
        return events.length
      },
      resyncCalendar: async (id) => {
        const calendar = state.calendars.find((c) => c.id === id)
        if (!calendar) return 0
        let events: CalendarEvent[]
        if (calendar.source === "ics-url" && calendar.url) {
          const text = await fetchICS(calendar.url)
          events = parseICS(text, calendar.id)
        } else if (calendar.source === "google") {
          const token = await googleSignIn()
          events = await pullGoogleEvents(token, calendar.googleCalendarId ?? "primary", calendar.id)
        } else {
          return 0 // ics-file calendars are re-imported manually
        }
        const updatedCalendar = { ...calendar, lastSyncedAt: new Date().toISOString() }
        setState((prev) => ({
          ...prev,
          calendars: prev.calendars.map((c) => (c.id === id ? updatedCalendar : c)),
          events: [...prev.events.filter((e) => e.calendarId !== id), ...events],
        }))
        await s().saveCalendar(updatedCalendar)
        await s().replaceCalendarEvents(id, events)
        return events.length
      },
      removeCalendar: (id) => {
        setState((prev) => ({
          ...prev,
          calendars: prev.calendars.filter((c) => c.id !== id),
          events: prev.events.filter((e) => e.calendarId !== id),
        }))
        persist(() => s().deleteCalendar(id))
      },
    }
  }, [state, storage])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error("useStore must be used within StoreProvider")
  return ctx
}
