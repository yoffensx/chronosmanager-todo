import type {
  Board,
  CalendarEvent,
  CalendarSource,
  Column,
  ExternalCalendar,
  Label,
  Priority,
  Recurrence,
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

interface BoardRow {
  id: string
  name: string
  color: string
  position: number
  created_at: string
}
interface ColumnRow {
  id: string
  board_id: string
  name: string
  position: number
  wip_limit?: number | null
}
interface TaskRow {
  id: string
  column_id: string
  board_id: string
  title: string
  description: string
  priority: Priority
  due_date: string | null
  has_due_time: number
  due_end: string | null
  recurrence: Recurrence
  recurrence_days: string | null
  recurrence_interval: number | null
  recurrence_end: string | null
  recurrence_count: number | null
  position: number
  created_at: string
  completed_at: string | null
  archived_at: string | null
  deleted_at: string | null
  focus_seconds: number
  dependency_ids?: string | null
}

function parseWeekdays(raw: string | null | undefined): number[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? (v as number[]) : []
  } catch {
    return []
  }
}

function parseJSON(raw: string | null | undefined): any[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

// Ожидаемый отказ ALTER-шима — «колонка уже есть». Любая другая ошибка означает
// реальную проблему схемы; глушить её нельзя, поэтому пробрасываем дальше.
function ignoreDuplicateColumn(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err)
  if (!/duplicate column name/i.test(msg)) throw err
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
  done: number
  position: number
  due_date: string | null
}
interface TemplateRow {
  id: string
  name: string
  kind: "task" | "board"
  payload: string
  created_at: string
}
interface CalendarRow {
  id: string
  name: string
  color: string
  source: CalendarSource
  url: string | null
  google_calendar_id: string | null
  last_synced_at: string | null
}
interface EventRow {
  id: string
  calendar_id: string
  uid: string
  title: string
  description: string
  start: string
  end: string | null
  all_day: number
}

export class ElectronSqlStorage implements Storage {
  private get api() {
    if (!window.electronAPI) {
      throw new Error("Electron API is not available on window. Make sure preload is working.")
    }
    return window.electronAPI
  }

  async init(): Promise<void> {
    await this.api.dbLoad("todo.db")
    // Additive migration: add columns if they don't exist
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN due_end TEXT")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN recurrence_days TEXT NOT NULL DEFAULT '[]'")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN recurrence_interval INTEGER NOT NULL DEFAULT 1")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN recurrence_end TEXT")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN recurrence_count INTEGER")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE columns ADD COLUMN wip_limit INTEGER")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    try {
      await this.api.dbExecute("ALTER TABLE tasks ADD COLUMN dependency_ids TEXT")
    } catch (err) {
      ignoreDuplicateColumn(err)
    }
    // Seed on first run (no boards yet).
    const boards = await this.api.dbSelect<BoardRow[]>("SELECT id FROM boards LIMIT 1")
    if (boards.length === 0) {
      await this.seed()
    }
  }

  private async tx(work: () => Promise<void>): Promise<void> {
    await this.api.dbExecute("BEGIN")
    try {
      await work()
      await this.api.dbExecute("COMMIT")
    } catch (e) {
      try {
        await this.api.dbExecute("ROLLBACK")
      } catch {
        // ignore rollback failure
      }
      throw e
    }
  }

  private async seed(): Promise<void> {
    const snapshot = buildSeed()
    await this.tx(async () => {
      for (const b of snapshot.boards) await this.createBoard(b)
      for (const c of snapshot.columns) await this.createColumn(c)
      for (const l of snapshot.labels) await this.createLabel(l)
      for (const t of snapshot.tasks) {
        await this.api.dbExecute(
          `INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, position, created_at, completed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            t.id,
            t.columnId,
            t.boardId,
            t.title,
            t.description,
            t.priority,
            t.dueDate,
            t.position,
            t.createdAt,
            t.completedAt,
          ],
        )
        for (const lid of t.labelIds) {
          await this.api.dbExecute(
            "INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
            [t.id, lid],
          )
        }
        for (const s of t.subtasks) {
          await this.createSubtask(s)
        }
      }
    })
  }

  async load(): Promise<StorageSnapshot> {
    const [
      boardRows,
      columnRows,
      taskRows,
      labelRows,
      taskLabelRows,
      subtaskRows,
      calendarRows,
      eventRows,
      templateRows,
    ] = await Promise.all([
      this.api.dbSelect<BoardRow[]>("SELECT * FROM boards ORDER BY position"),
      this.api.dbSelect<ColumnRow[]>("SELECT * FROM columns ORDER BY position"),
      this.api.dbSelect<TaskRow[]>("SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY position"),
      this.api.dbSelect<LabelRow[]>("SELECT * FROM labels"),
      this.api.dbSelect<TaskLabelRow[]>("SELECT * FROM task_labels"),
      this.api.dbSelect<SubtaskRow[]>("SELECT * FROM subtasks ORDER BY position"),
      this.api.dbSelect<CalendarRow[]>("SELECT * FROM calendars"),
      this.api.dbSelect<EventRow[]>('SELECT id, calendar_id, uid, title, description, start, "end", all_day FROM calendar_events'),
      this.api.dbSelect<TemplateRow[]>("SELECT * FROM templates ORDER BY created_at"),
    ])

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
        done: s.done === 1,
        position: s.position,
        dueDate: s.due_date,
      })
      subtasksByTask.set(s.task_id, arr)
    }

    return {
      boards: boardRows.map((b) => ({
        id: b.id,
        name: b.name,
        color: b.color,
        position: b.position,
        createdAt: b.created_at,
      })),
      columns: columnRows.map((c) => ({
        id: c.id,
        boardId: c.board_id,
        name: c.name,
        position: c.position,
        wipLimit: c.wip_limit !== undefined ? c.wip_limit : null,
      })),
      tasks: taskRows.map((t) => ({
        id: t.id,
        columnId: t.column_id,
        boardId: t.board_id,
        title: t.title,
        description: t.description,
        priority: t.priority,
        dueDate: t.due_date,
        hasDueTime: t.has_due_time === 1,
        dueEnd: t.due_end ?? null,
        recurrence: t.recurrence ?? "none",
        recurrenceDays: parseWeekdays(t.recurrence_days),
        recurrenceInterval: t.recurrence_interval ?? 1,
        recurrenceEnd: t.recurrence_end ?? null,
        recurrenceCount: t.recurrence_count ?? null,
        position: t.position,
        createdAt: t.created_at,
        completedAt: t.completed_at,
        archivedAt: t.archived_at,
        deletedAt: t.deleted_at,
        focusSeconds: t.focus_seconds ?? 0,
        labelIds: labelsByTask.get(t.id) ?? [],
        subtasks: subtasksByTask.get(t.id) ?? [],
        dependencyIds: t.dependency_ids ? parseJSON(t.dependency_ids) : [],
      })),
      labels: labelRows.map((l) => ({ id: l.id, name: l.name, color: l.color })),
      calendars: calendarRows.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        source: c.source,
        url: c.url,
        googleCalendarId: c.google_calendar_id,
        lastSyncedAt: c.last_synced_at,
      })),
      events: eventRows.map((e) => ({
        id: e.id,
        calendarId: e.calendar_id,
        uid: e.uid,
        title: e.title,
        description: e.description,
        start: e.start,
        end: e.end,
        allDay: e.all_day === 1,
      })),
      templates: templateRows.map((t) => ({
        id: t.id,
        name: t.name,
        kind: t.kind,
        payload: JSON.parse(t.payload),
        createdAt: t.created_at,
      })),
    }
  }

  // boards
  async createBoard(board: Board): Promise<void> {
    await this.api.dbExecute(
      "INSERT INTO boards (id, name, color, position, created_at) VALUES ($1,$2,$3,$4,$5)",
      [board.id, board.name, board.color, board.position, board.createdAt],
    )
  }
  async renameBoard(id: string, name: string): Promise<void> {
    await this.api.dbExecute("UPDATE boards SET name = $1 WHERE id = $2", [name, id])
  }
  async updateBoardColor(id: string, color: string): Promise<void> {
    await this.api.dbExecute("UPDATE boards SET color = $1 WHERE id = $2", [color, id])
  }
  async deleteBoard(id: string): Promise<void> {
    await this.tx(async () => {
      await this.api.dbExecute("DELETE FROM tasks WHERE board_id = $1", [id])
      await this.api.dbExecute("DELETE FROM columns WHERE board_id = $1", [id])
      await this.api.dbExecute("DELETE FROM boards WHERE id = $1", [id])
    })
  }
  async reorderBoards(boards: Board[]): Promise<void> {
    await this.tx(async () => {
      for (const b of boards) {
        await this.api.dbExecute("UPDATE boards SET position = $1 WHERE id = $2", [
          b.position,
          b.id,
        ])
      }
    })
  }

  // columns
  async createColumn(column: Column): Promise<void> {
    await this.api.dbExecute(
      "INSERT INTO columns (id, board_id, name, position, wip_limit) VALUES ($1,$2,$3,$4,$5)",
      [column.id, column.boardId, column.name, column.position, column.wipLimit ?? null],
    )
  }
  async createColumns(columns: Column[]): Promise<void> {
    await this.tx(async () => {
      for (const column of columns) {
        await this.api.dbExecute(
          "INSERT INTO columns (id, board_id, name, position, wip_limit) VALUES ($1,$2,$3,$4,$5)",
          [column.id, column.boardId, column.name, column.position, column.wipLimit ?? null],
        )
      }
    })
  }
  async renameColumn(id: string, name: string): Promise<void> {
    await this.api.dbExecute("UPDATE columns SET name = $1 WHERE id = $2", [name, id])
  }
  async deleteColumn(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM columns WHERE id = $1", [id])
  }
  async reorderColumns(columns: Column[]): Promise<void> {
    await this.tx(async () => {
      for (const c of columns) {
        await this.api.dbExecute("UPDATE columns SET position = $1 WHERE id = $2", [
          c.position,
          c.id,
        ])
      }
    })
  }
  async updateColumnWipLimit(id: string, wipLimit: number | null): Promise<void> {
    await this.api.dbExecute("UPDATE columns SET wip_limit = $1 WHERE id = $2", [wipLimit, id])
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
    await this.api.dbExecute(
      `INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, has_due_time, due_end, recurrence, recurrence_days, recurrence_interval, recurrence_end, recurrence_count, position, created_at, completed_at, dependency_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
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
        JSON.stringify(task.dependencyIds ?? []),
      ],
    )
    return task
  }
  async updateTask(id: string, input: UpdateTaskInput): Promise<void> {
    const fields: string[] = []
    const values: unknown[] = []
    let i = 1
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
        fields.push(`${col} = $${i++}`)
        values.push(v)
      }
    }
    if (fields.length === 0) return
    values.push(id)
    await this.api.dbExecute(
      `UPDATE tasks SET ${fields.join(", ")} WHERE id = $${i}`,
      values,
    )
  }
  async deleteTask(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM tasks WHERE id = $1", [id])
  }
  async saveTaskPositions(tasks: Task[]): Promise<void> {
    await this.tx(async () => {
      for (const t of tasks) {
        await this.api.dbExecute(
          "UPDATE tasks SET column_id = $1, position = $2 WHERE id = $3",
          [t.columnId, t.position, t.id],
        )
      }
    })
  }

  // labels
  async createLabel(label: Label): Promise<void> {
    await this.api.dbExecute(
      "INSERT INTO labels (id, name, color) VALUES ($1,$2,$3)",
      [label.id, label.name, label.color],
    )
  }
  async deleteLabel(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM labels WHERE id = $1", [id])
  }
  async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
    await this.tx(async () => {
      await this.api.dbExecute("DELETE FROM task_labels WHERE task_id = $1", [taskId])
      for (const lid of labelIds) {
        await this.api.dbExecute(
          "INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
          [taskId, lid],
        )
      }
    })
  }

  // subtasks
  async createSubtask(subtask: Subtask): Promise<void> {
    await this.api.dbExecute(
      "INSERT INTO subtasks (id, task_id, title, done, position, due_date) VALUES ($1,$2,$3,$4,$5,$6)",
      [
        subtask.id,
        subtask.taskId,
        subtask.title,
        subtask.done ? 1 : 0,
        subtask.position,
        subtask.dueDate,
      ],
    )
  }
  async createSubtasks(subtasks: Subtask[]): Promise<void> {
    await this.tx(async () => {
      for (const subtask of subtasks) {
        await this.api.dbExecute(
          "INSERT INTO subtasks (id, task_id, title, done, position, due_date) VALUES ($1,$2,$3,$4,$5,$6)",
          [
            subtask.id,
            subtask.taskId,
            subtask.title,
            subtask.done ? 1 : 0,
            subtask.position,
            subtask.dueDate,
          ],
        )
      }
    })
  }
  async updateSubtask(
    id: string,
    patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>,
  ): Promise<void> {
    if (patch.title !== undefined) {
      await this.api.dbExecute("UPDATE subtasks SET title = $1 WHERE id = $2", [
        patch.title,
        id,
      ])
    }
    if (patch.done !== undefined) {
      await this.api.dbExecute("UPDATE subtasks SET done = $1 WHERE id = $2", [
        patch.done ? 1 : 0,
        id,
      ])
    }
    if (patch.dueDate !== undefined) {
      await this.api.dbExecute("UPDATE subtasks SET due_date = $1 WHERE id = $2", [
        patch.dueDate,
        id,
      ])
    }
    if (patch.position !== undefined) {
      await this.api.dbExecute("UPDATE subtasks SET position = $1 WHERE id = $2", [
        patch.position,
        id,
      ])
    }
  }
  async deleteSubtask(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM subtasks WHERE id = $1", [id])
  }

  // external calendars
  async saveCalendar(calendar: ExternalCalendar): Promise<void> {
    await this.api.dbExecute(
      `INSERT INTO calendars (id, name, color, source, url, google_calendar_id, last_synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         color = excluded.color,
         source = excluded.source,
         url = excluded.url,
         google_calendar_id = excluded.google_calendar_id,
         last_synced_at = excluded.last_synced_at`,
      [
        calendar.id,
        calendar.name,
        calendar.color,
        calendar.source,
        calendar.url,
        calendar.googleCalendarId,
        calendar.lastSyncedAt,
      ],
    )
  }
  async deleteCalendar(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM calendar_events WHERE calendar_id = $1", [id])
    await this.api.dbExecute("DELETE FROM calendars WHERE id = $1", [id])
  }
  async replaceCalendarEvents(
    calendarId: string,
    events: CalendarEvent[],
  ): Promise<void> {
    await this.tx(async () => {
      await this.api.dbExecute("DELETE FROM calendar_events WHERE calendar_id = $1", [
        calendarId,
      ])
      for (const e of events) {
        await this.api.dbExecute(
          `INSERT INTO calendar_events (id, calendar_id, uid, title, description, start, "end", all_day)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [e.id, e.calendarId, e.uid, e.title, e.description, e.start, e.end, e.allDay ? 1 : 0],
        )
      }
    })
  }

  // templates
  async createTemplate(template: Template): Promise<void> {
    await this.api.dbExecute(
      "INSERT INTO templates (id, name, kind, payload, created_at) VALUES ($1,$2,$3,$4,$5)",
      [
        template.id,
        template.name,
        template.kind,
        JSON.stringify(template.payload),
        template.createdAt,
      ],
    )
  }
  async deleteTemplate(id: string): Promise<void> {
    await this.api.dbExecute("DELETE FROM templates WHERE id = $1", [id])
  }

  // backup
  async replaceAll(snapshot: StorageSnapshot): Promise<void> {
    await this.tx(async () => {
      for (const table of [
        "task_labels",
        "subtasks",
        "tasks",
        "columns",
        "boards",
        "labels",
        "calendar_events",
        "calendars",
        "templates",
      ]) {
        await this.api.dbExecute(`DELETE FROM ${table}`)
      }

      for (const b of snapshot.boards) {
        await this.api.dbExecute(
          "INSERT INTO boards (id, name, color, position, created_at) VALUES ($1,$2,$3,$4,$5)",
          [b.id, b.name, b.color, b.position, b.createdAt],
        )
      }
      for (const c of snapshot.columns) {
        await this.api.dbExecute(
          "INSERT INTO columns (id, board_id, name, position) VALUES ($1,$2,$3,$4)",
          [c.id, c.boardId, c.name, c.position],
        )
      }
      for (const l of snapshot.labels) {
        await this.api.dbExecute(
          "INSERT INTO labels (id, name, color) VALUES ($1,$2,$3)",
          [l.id, l.name, l.color],
        )
      }
      for (const t of snapshot.tasks) {
        await this.api.dbExecute(
          `INSERT INTO tasks (id, column_id, board_id, title, description, priority, due_date, has_due_time, due_end, recurrence, recurrence_days, recurrence_interval, recurrence_end, recurrence_count, position, created_at, completed_at, archived_at, deleted_at, focus_seconds)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
          [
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
            t.archivedAt,
            t.deletedAt,
            t.focusSeconds,
          ],
        )
        for (const lid of t.labelIds) {
          await this.api.dbExecute(
            "INSERT INTO task_labels (task_id, label_id) VALUES ($1,$2)",
            [t.id, lid],
          )
        }
        for (const st of t.subtasks) {
          await this.api.dbExecute(
            "INSERT INTO subtasks (id, task_id, title, done, position, due_date) VALUES ($1,$2,$3,$4,$5,$6)",
            [st.id, st.taskId, st.title, st.done ? 1 : 0, st.position, st.dueDate],
          )
        }
      }
      for (const c of snapshot.calendars) {
        await this.saveCalendar(c)
      }
      for (const e of snapshot.events) {
        await this.api.dbExecute(
          `INSERT INTO calendar_events (id, calendar_id, uid, title, description, start, "end", all_day)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [e.id, e.calendarId, e.uid, e.title, e.description, e.start, e.end, e.allDay ? 1 : 0],
        )
      }
      for (const t of snapshot.templates) {
        await this.createTemplate(t)
      }
    })
  }
}
