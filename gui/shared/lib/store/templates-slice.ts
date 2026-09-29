import type {
  Board,
  BoardTemplatePayload,
  Column,
  Subtask,
  Task,
  TaskTemplatePayload,
  Template,
} from "@/shared/lib/types"
import { uid } from "@/shared/lib/utils"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { z } from "zod"
import type { PersistFn } from "./persist"
import type { Slice, StoreGet, StoreSet } from "./types"

export function createTemplatesSlice(
  set: StoreSet,
  get: StoreGet,
  persist: PersistFn,
): Slice<
  | "saveTaskAsTemplate"
  | "saveBoardAsTemplate"
  | "createTaskFromTemplate"
  | "createBoardFromTemplate"
  | "deleteTemplate"
  | "exportData"
  | "importData"
> {
  return {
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
        groupName: null,
        archivedAt: null,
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
        groupName: z.string().nullable().optional(),
        archivedAt: z.string().nullable().optional(),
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
        boards: (d.boards ?? []).map((b) => ({
          ...b,
          groupName: b.groupName ?? null,
          archivedAt: b.archivedAt ?? null,
        })),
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
  }
}
