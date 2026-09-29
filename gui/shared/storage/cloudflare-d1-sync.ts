import type {
  Board,
  Column,
  ExternalCalendar,
  CalendarEvent,
  Label,
  Priority,
  Recurrence,
  Subtask,
  Task,
  Template,
} from "@/shared/lib/types"
import type {
  CreateTaskInput,
  Storage,
  StorageSnapshot,
  UpdateTaskInput,
} from "./types"
import { uid } from "@/shared/lib/utils"
import { getSupabase, getCurrentUserId } from "@/features/auth/lib/supabase"

// [ignoring loop detection]

interface AuxData {
  calendars: ExternalCalendar[]
  events: CalendarEvent[]
  templates: Template[]
}

function auxKey(uid: string): string {
  return `kanban-todo:d1-aux:${uid}`
}

function loadAux(uid: string): AuxData {
  const empty: AuxData = { calendars: [], events: [], templates: [] }
  if (!uid || typeof localStorage === "undefined") return empty
  try {
    const raw = localStorage.getItem(auxKey(uid))
    if (!raw) return empty
    const p = JSON.parse(raw) as Partial<AuxData>
    return {
      calendars: p.calendars ?? [],
      events: p.events ?? [],
      templates: p.templates ?? [],
    }
  } catch {
    return empty
  }
}

function saveAux(uid: string, data: AuxData): void {
  if (!uid || typeof localStorage === "undefined") return
  localStorage.setItem(auxKey(uid), JSON.stringify(data))
}

function userId(): string {
  return getCurrentUserId() ?? "00000000-0000-0000-0000-000000000000"
}

// JSON-массив из текстовой колонки D1; повреждённые данные не должны ронять load().
function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

interface D1Result<T = unknown> {
  success: boolean
  results?: T[]
  error?: string
  errors?: unknown
  messages?: unknown
}

interface BoardRow {
  id: string
  name: string
  color: string
  position: number
  created_at: string
  archived_at?: string | null
  group_name?: string | null
}

interface ColumnRow {
  id: string
  board_id: string
  name: string
  position: number
  wip_limit?: number | null
  kind?: string | null
}

interface TaskRow {
  id: string
  column_id: string
  board_id: string
  title: string
  description?: string | null
  priority?: string | null
  due_date?: string | null
  has_due_time: number
  due_end?: string | null
  recurrence?: string | null
  recurrence_days?: string | null
  recurrence_interval?: number | null
  recurrence_end?: string | null
  recurrence_count?: number | null
  position: number
  created_at: string
  completed_at?: string | null
  archived_at?: string | null
  deleted_at?: string | null
  focus_seconds?: number | null
  dependency_ids?: string | null
}

interface LabelRow {
  id: string
  name: string
  color: string
}

interface TaskLabelRow {
  task_id: string
  label_id: string
}

interface SubtaskRow {
  id: string
  task_id: string
  title: string
  completed: number
  position: number
  due_date?: string | null
}

export class CloudflareD1SyncStorage implements Storage {
  private async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    const supabase = await getSupabase()
    const { data, error } = await supabase.functions.invoke("cloudflare-d1-proxy", {
      body: { sql, params },
    })

    if (error) {
      throw new Error(`D1 query failed: ${error.message}`)
    }
    if (data.error) {
      throw new Error(`D1 query failed: ${data.error}`)
    }
    if (!data.success) {
      throw new Error(`D1 query returned error: ${JSON.stringify(data.errors)}`)
    }

    const result = data.result?.[0] as D1Result<T> | undefined
    if (result && !result.success) {
      throw new Error(`D1 query execution error: ${JSON.stringify(result.errors || result.messages)}`)
    }

    return result?.results || []
  }

  private async batch(queries: { sql: string; params: unknown[] }[]): Promise<D1Result<unknown>[]> {
    if (queries.length === 0) return []

    const supabase = await getSupabase()
    const { data, error } = await supabase.functions.invoke("cloudflare-d1-proxy", {
      body: queries,
    })

    if (error) {
      throw new Error(`D1 batch failed: ${error.message}`)
    }
    if (data.error) {
      throw new Error(`D1 batch failed: ${data.error}`)
    }
    if (!data.success) {
      throw new Error(`D1 batch returned error: ${JSON.stringify(data.errors)}`)
    }

    return (data.result || []) as D1Result<unknown>[]
  }

  async init(): Promise<void> {
    // No direct credentials configuration check needed as it runs behind server proxy.
  }

  async load(): Promise<StorageSnapshot> {
    const results = await this.batch([
      { sql: "SELECT * FROM boards WHERE user_id = ? ORDER BY position", params: [userId()] },
      { sql: "SELECT * FROM columns WHERE user_id = ? ORDER BY position", params: [userId()] },
      { sql: "SELECT * FROM tasks WHERE user_id = ? ORDER BY position", params: [userId()] },
      { sql: "SELECT * FROM labels WHERE user_id = ?", params: [userId()] },
      {
        sql: "SELECT tl.* FROM task_labels tl JOIN tasks t ON tl.task_id = t.id WHERE t.user_id = ?",
        params: [userId()],
      },
      { sql: "SELECT * FROM subtasks WHERE user_id = ? ORDER BY position", params: [userId()] },
    ])

    const boardRows = (results[0]?.results || []) as BoardRow[]
    const columnRows = (results[1]?.results || []) as ColumnRow[]
    const taskRows = (results[2]?.results || []) as TaskRow[]
    const labelRows = (results[3]?.results || []) as LabelRow[]
    const taskLabelRows = (results[4]?.results || []) as TaskLabelRow[]
    const subtaskRows = (results[5]?.results || []) as SubtaskRow[]

    const labelsByTask = new Map<string, string[]>()
    for (const tl of taskLabelRows) {
      const arr = labelsByTask.get(tl.task_id) ?? []
      arr.push(tl.label_id)
      labelsByTask.set(tl.task_id, arr)
    }

    const subtasksByTask = new Map<string, Subtask[]>()
    for (const s of subtaskRows) {
      const arr = subtasksByTask.get(s.task_id) ?? []
      arr.push({
        id: s.id,
        taskId: s.task_id,
        title: s.title,
        done: s.completed === 1,
        position: s.position,
        dueDate: s.due_date ?? null,
      })
      subtasksByTask.set(s.task_id, arr)
    }

    const aux = loadAux(userId())

    return {
      boards: boardRows.map((b) => ({
        id: b.id,
        name: b.name,
        color: b.color,
        position: b.position,
        createdAt: b.created_at,
        groupName: b.group_name ?? null,
        archivedAt: b.archived_at ?? null,
      })),
      columns: columnRows.map((c) => ({
        id: c.id,
        boardId: c.board_id,
        name: c.name,
        position: c.position,
        wipLimit: c.wip_limit !== undefined ? c.wip_limit : null,
        kind: (c.kind ?? null) as Column["kind"],
      })),
      tasks: taskRows.map((t) => ({
        id: t.id,
        columnId: t.column_id,
        boardId: t.board_id,
        title: t.title,
        description: t.description ?? "",
        priority: (t.priority || "medium") as Priority,
        dueDate: t.due_date || null,
        hasDueTime: t.has_due_time === 1,
        dueEnd: t.due_end || null,
        recurrence: (t.recurrence || "none") as Recurrence,
        recurrenceDays: parseJsonArray<number>(t.recurrence_days),
        recurrenceInterval: t.recurrence_interval ?? 1,
        recurrenceEnd: t.recurrence_end || null,
        recurrenceCount: t.recurrence_count ?? null,
        position: t.position,
        createdAt: t.created_at,
        completedAt: t.completed_at || null,
        archivedAt: t.archived_at || null,
        deletedAt: t.deleted_at || null,
        focusSeconds: t.focus_seconds ?? 0,
        labelIds: labelsByTask.get(t.id) ?? [],
        subtasks: subtasksByTask.get(t.id) ?? [],
        dependencyIds: parseJsonArray(t.dependency_ids),
      })),
      labels: labelRows.map((l) => ({
        id: l.id,
        name: l.name,
        color: l.color,
      })),
      calendars: aux.calendars,
      events: aux.events,
      templates: aux.templates,
    }
  }

  // boards
  async createBoard(board: Board): Promise<void> {
    await this.query(
      "INSERT INTO boards (id, name, color, position, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [board.id, board.name, board.color, board.position, userId(), board.createdAt]
    )
  }

  async renameBoard(id: string, name: string): Promise<void> {
    await this.query("UPDATE boards SET name = ? WHERE id = ? AND user_id = ?", [name, id, userId()])
  }

  async setBoardArchived(id: string, archivedAt: string | null): Promise<void> {
    await this.query("UPDATE boards SET archived_at = ? WHERE id = ? AND user_id = ?", [archivedAt, id, userId()])
  }

  async setBoardGroup(id: string, groupName: string | null): Promise<void> {
    await this.query("UPDATE boards SET group_name = ? WHERE id = ? AND user_id = ?", [groupName, id, userId()])
  }

  async updateBoardColor(id: string, color: string): Promise<void> {
    await this.query("UPDATE boards SET color = ? WHERE id = ? AND user_id = ?", [color, id, userId()])
  }

  async deleteBoard(id: string): Promise<void> {
    await this.batch([
      { sql: "DELETE FROM boards WHERE id = ? AND user_id = ?", params: [id, userId()] },
      { sql: "DELETE FROM columns WHERE board_id = ? AND user_id = ?", params: [id, userId()] },
      { sql: "DELETE FROM tasks WHERE board_id = ? AND user_id = ?", params: [id, userId()] },
    ])
  }

  async reorderBoards(boards: Board[]): Promise<void> {
    const queries = boards.map((b) => ({
      sql: "UPDATE boards SET position = ? WHERE id = ? AND user_id = ?",
      params: [b.position, b.id, userId()],
    }))
    await this.batch(queries)
  }

  // columns
  async createColumn(column: Column): Promise<void> {
    await this.query(
      "INSERT INTO columns (id, board_id, name, position, user_id, wip_limit, kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [column.id, column.boardId, column.name, column.position, userId(), column.wipLimit ?? null, column.kind ?? null]
    )
  }
  async createColumns(columns: Column[]): Promise<void> {
    if (columns.length === 0) return
    const queries = columns.map((col) => ({
      sql: "INSERT INTO columns (id, board_id, name, position, user_id, wip_limit, kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [col.id, col.boardId, col.name, col.position, userId(), col.wipLimit ?? null, col.kind ?? null]
    }))
    await this.batch(queries)
  }

  async renameColumn(id: string, name: string): Promise<void> {
    await this.query("UPDATE columns SET name = ? WHERE id = ? AND user_id = ?", [name, id, userId()])
  }

  async deleteColumn(id: string): Promise<void> {
    await this.batch([
      { sql: "DELETE FROM columns WHERE id = ? AND user_id = ?", params: [id, userId()] },
      { sql: "DELETE FROM tasks WHERE column_id = ? AND user_id = ?", params: [id, userId()] },
    ])
  }

  async reorderColumns(columns: Column[]): Promise<void> {
    const queries = columns.map((c) => ({
      sql: "UPDATE columns SET position = ? WHERE id = ? AND user_id = ?",
      params: [c.position, c.id, userId()],
    }))
    await this.batch(queries)
  }

  async updateColumnWipLimit(id: string, wipLimit: number | null): Promise<void> {
    await this.query("UPDATE columns SET wip_limit = ? WHERE id = ? AND user_id = ?", [wipLimit, id, userId()])
  }

  async updateColumnKind(id: string, kind: Column["kind"]): Promise<void> {
    await this.query("UPDATE columns SET kind = ? WHERE id = ? AND user_id = ?", [kind ?? null, id, userId()])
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

    await this.query(
      `INSERT INTO tasks (
        id, column_id, board_id, title, description, priority, due_date,
        has_due_time, due_end, recurrence, recurrence_days, recurrence_interval,
        recurrence_end, recurrence_count, position, created_at, completed_at, user_id, dependency_ids
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id,
        task.columnId,
        task.boardId,
        task.title,
        task.description,
        task.priority,
        task.dueDate,
        task.hasDueTime ? 1 : 0,
        task.dueEnd,
        task.recurrence,
        JSON.stringify(task.recurrenceDays ?? []),
        task.recurrenceInterval,
        task.recurrenceEnd,
        task.recurrenceCount,
        task.position,
        task.createdAt,
        task.completedAt,
        userId(),
        JSON.stringify(task.dependencyIds ?? []),
      ]
    )
    return task
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<void> {
    const fields: string[] = []
    const values: unknown[] = []
    const map: Record<string, string> = {
      title: "title",
      description: "description",
      priority: "priority",
      dueDate: "due_date",
      hasDueTime: "has_due_time",
      dueEnd: "due_end",
      recurrence: "recurrence",
      recurrenceDays: "recurrence_days",
      recurrenceInterval: "recurrence_interval",
      recurrenceEnd: "recurrence_end",
      recurrenceCount: "recurrence_count",
      completedAt: "completed_at",
      archivedAt: "archived_at",
      deletedAt: "deleted_at",
      focusSeconds: "focus_seconds",
      dependencyIds: "dependency_ids",
    }

    for (const [key, col] of Object.entries(map)) {
      let v = (input as Record<string, unknown>)[key]
      if (v !== undefined) {
        if (key === "hasDueTime") v = v ? 1 : 0
        if (key === "recurrenceDays") v = JSON.stringify(v ?? [])
        if (key === "dependencyIds") v = JSON.stringify(v ?? [])
        fields.push(`${col} = ?`)
        values.push(v)
      }
    }

    if (fields.length === 0) return
    values.push(id)
    values.push(userId())

    await this.query(
      `UPDATE tasks SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`,
      values
    )
  }

  async deleteTask(id: string): Promise<void> {
    await this.batch([
      { sql: "DELETE FROM tasks WHERE id = ? AND user_id = ?", params: [id, userId()] },
      { sql: "DELETE FROM subtasks WHERE task_id = ? AND user_id = ?", params: [id, userId()] },
      {
        sql: "DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE id = ? AND user_id = ?)",
        params: [id, userId()],
      },
    ])
  }

  async saveTaskPositions(tasks: Task[]): Promise<void> {
    const queries = tasks.map((t) => ({
      sql: "UPDATE tasks SET column_id = ?, position = ?, board_id = ? WHERE id = ? AND user_id = ?",
      params: [t.columnId, t.position, t.boardId, t.id, userId()],
    }))
    await this.batch(queries)
  }

  // labels
  async createLabel(label: Label): Promise<void> {
    await this.query(
      "INSERT INTO labels (id, name, color, board_id, user_id) VALUES (?, ?, ?, ?, ?)",
      [label.id, label.name, label.color, "global", userId()]
    )
  }

  async deleteLabel(id: string): Promise<void> {
    await this.batch([
      { sql: "DELETE FROM labels WHERE id = ? AND user_id = ?", params: [id, userId()] },
      {
        sql: "DELETE FROM task_labels WHERE label_id IN (SELECT id FROM labels WHERE id = ? AND user_id = ?)",
        params: [id, userId()],
      },
    ])
  }

  async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
    const queries = [
      {
        sql: "DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE id = ? AND user_id = ?)",
        params: [taskId, userId()],
      },
      ...labelIds.map((lid) => ({
        sql: "INSERT INTO task_labels (task_id, label_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND user_id = ?)",
        params: [taskId, lid, taskId, userId()],
      })),
    ]
    await this.batch(queries)
  }

  // subtasks
  async createSubtask(subtask: Subtask): Promise<void> {
    await this.query(
      "INSERT INTO subtasks (id, task_id, title, completed, position, due_date, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        subtask.id,
        subtask.taskId,
        subtask.title,
        subtask.done ? 1 : 0,
        subtask.position,
        subtask.dueDate ?? null,
        userId(),
      ]
    )
  }
  async createSubtasks(subtasks: Subtask[]): Promise<void> {
    if (subtasks.length === 0) return
    const queries = subtasks.map((st) => ({
      sql: "INSERT INTO subtasks (id, task_id, title, completed, position, due_date, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [
        st.id,
        st.taskId,
        st.title,
        st.done ? 1 : 0,
        st.position,
        st.dueDate ?? null,
        userId(),
      ]
    }))
    await this.batch(queries)
  }

  async updateSubtask(
    id: string,
    patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>
  ): Promise<void> {
    const fields: string[] = []
    const values: unknown[] = []

    if (patch.title !== undefined) {
      fields.push("title = ?")
      values.push(patch.title)
    }
    if (patch.done !== undefined) {
      fields.push("completed = ?")
      values.push(patch.done ? 1 : 0)
    }
    if (patch.dueDate !== undefined) {
      fields.push("due_date = ?")
      values.push(patch.dueDate ?? null)
    }
    if (patch.position !== undefined) {
      fields.push("position = ?")
      values.push(patch.position)
    }

    if (fields.length === 0) return
    values.push(id)
    values.push(userId())

    await this.query(
      `UPDATE subtasks SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`,
      values
    )
  }

  async deleteSubtask(id: string): Promise<void> {
    await this.query("DELETE FROM subtasks WHERE id = ? AND user_id = ?", [id, userId()])
  }

  // local aux storage
  async saveCalendar(calendar: ExternalCalendar): Promise<void> {
    const aux = loadAux(userId())
    aux.calendars = aux.calendars.filter((c) => c.id !== calendar.id)
    aux.calendars.push(calendar)
    saveAux(userId(), aux)
  }

  async deleteCalendar(id: string): Promise<void> {
    const aux = loadAux(userId())
    aux.calendars = aux.calendars.filter((c) => c.id !== id)
    aux.events = aux.events.filter((e) => e.calendarId !== id)
    saveAux(userId(), aux)
  }

  async replaceCalendarEvents(calendarId: string, events: CalendarEvent[]): Promise<void> {
    const aux = loadAux(userId())
    aux.events = aux.events.filter((e) => e.calendarId !== calendarId)
    aux.events.push(...events)
    saveAux(userId(), aux)
  }

  async createTemplate(template: Template): Promise<void> {
    const aux = loadAux(userId())
    aux.templates = aux.templates.filter((t) => t.id !== template.id)
    aux.templates.push(template)
    saveAux(userId(), aux)
  }

  async deleteTemplate(id: string): Promise<void> {
    const aux = loadAux(userId())
    aux.templates = aux.templates.filter((t) => t.id !== id)
    saveAux(userId(), aux)
  }

  // replaceAll
  async replaceAll(snapshot: StorageSnapshot): Promise<void> {
    const uid_val = userId()

    const queries: { sql: string; params: unknown[] }[] = [
      { sql: "DELETE FROM boards WHERE user_id = ?", params: [uid_val] },
      { sql: "DELETE FROM columns WHERE user_id = ?", params: [uid_val] },
      { sql: "DELETE FROM tasks WHERE user_id = ?", params: [uid_val] },
      { sql: "DELETE FROM subtasks WHERE user_id = ?", params: [uid_val] },
      { sql: "DELETE FROM labels WHERE user_id = ?", params: [uid_val] },
      {
        sql: "DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE user_id = ?)",
        params: [uid_val],
      },
    ]

    for (const b of snapshot.boards) {
      queries.push({
        sql: "INSERT INTO boards (id, name, color, position, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        params: [b.id, b.name, b.color, b.position, uid_val, b.createdAt],
      })
    }

    for (const c of snapshot.columns) {
      queries.push({
        sql: "INSERT INTO columns (id, board_id, name, position, user_id, wip_limit, kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params: [c.id, c.boardId, c.name, c.position, uid_val, c.wipLimit ?? null, c.kind ?? null],
      })
    }

    for (const t of snapshot.tasks) {
      queries.push({
        sql: `INSERT INTO tasks (
          id, column_id, board_id, title, description, priority, due_date,
          has_due_time, due_end, recurrence, recurrence_days, recurrence_interval,
          recurrence_end, recurrence_count, position, created_at, completed_at, user_id, dependency_ids
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          t.id,
          t.columnId,
          t.boardId,
          t.title,
          t.description,
          t.priority,
          t.dueDate,
          t.hasDueTime ? 1 : 0,
          t.dueEnd,
          t.recurrence,
          JSON.stringify(t.recurrenceDays ?? []),
          t.recurrenceInterval,
          t.recurrenceEnd,
          t.recurrenceCount,
          t.position,
          t.createdAt,
          t.completedAt,
          uid_val,
          JSON.stringify(t.dependencyIds ?? []),
        ],
      })

      for (const lid of t.labelIds) {
        queries.push({
          sql: "INSERT INTO task_labels (task_id, label_id) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ? AND user_id = ?)",
          params: [t.id, lid, t.id, uid_val],
        })
      }

      for (const s of t.subtasks) {
        queries.push({
          sql: "INSERT INTO subtasks (id, task_id, title, completed, position, due_date, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
          params: [
            s.id,
            s.taskId,
            s.title,
            s.done ? 1 : 0,
            s.position,
            s.dueDate ?? null,
            uid_val,
          ],
        })
      }
    }

    for (const l of snapshot.labels) {
      queries.push({
        sql: "INSERT INTO labels (id, name, color, board_id, user_id) VALUES (?, ?, ?, ?, ?)",
        params: [l.id, l.name, l.color, "global", uid_val],
      })
    }

    await this.batch(queries)

    const aux: AuxData = {
      calendars: snapshot.calendars,
      events: snapshot.events,
      templates: snapshot.templates,
    }
    saveAux(uid_val, aux)
  }
}
