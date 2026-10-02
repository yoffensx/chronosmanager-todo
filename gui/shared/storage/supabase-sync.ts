/**
 * SupabaseSyncStorage — implements the Storage interface against Supabase Postgres.
 * Uses the singleton `supabase` client (anon key + RLS). Every query is automatically
 * scoped to the logged-in user via RLS policies (auth.uid() = user_id).
 */
import { getSupabase, getCurrentUserId, requireUserId } from "@/features/auth/lib/supabase"
import type { SupabaseClient } from "@supabase/supabase-js"
import type {
  Board,
  CalendarSource,
  Column,
  ExternalCalendar,
  CalendarEvent,
  Label,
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

// Клиент биндится лениво (dynamic import supabase-js в getSupabase). Модуль
// грузится динамически уже после того, как getStorage() убедился в наличии
// Supabase-сессии, а init() гарантированно дождётся клиента до первого
// обращения к любому методу — это контракт Storage (см. store.tsx).
let supabase!: SupabaseClient

// ── helpers ─────────────────────────────────────────────────────────────────

function assert(data: unknown, error: { message: string } | null, ctx: string) {
  if (error) throw new Error(`[supabase:${ctx}] ${error.message}`)
  return data
}

/** Throw if a write returned an error so callers (persist/guard) can react. */
function check(error: { message: string } | null, ctx: string) {
  if (error) throw new Error(`[supabase:${ctx}] ${error.message}`)
}

/** Current user id from the public auth API (no private field access). */
function userId(): string {
  return getCurrentUserId() ?? ""
}

// ── device-local aux store ───────────────────────────────────────────────────
// Calendars, calendar events and templates are not yet backed by Supabase
// tables. Instead of silently dropping them (which lost data on reload), we
// persist them per-user in localStorage so they survive restarts. This is
// device-local, not cross-device synced — documented as a known limitation.

interface AuxData {
  calendars: ExternalCalendar[]
  events: CalendarEvent[]
  templates: Template[]
}

function auxKey(uid: string): string {
  return `kanban-todo:aux:${uid}`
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

// ── row ↔ domain mappers ─────────────────────────────────────────────────────

function rowToBoard(r: Record<string, unknown>): Board {
  return {
    id: r.id as string,
    name: r.name as string,
    color: r.color as string,
    position: r.position as number,
    createdAt: r.created_at as string,
    groupName: (r.group_name as string | null) ?? null,
    archivedAt: (r.archived_at as string | null) ?? null,
  }
}

function rowToColumn(r: Record<string, unknown>): Column {
  return {
    id: r.id as string,
    boardId: r.board_id as string,
    name: r.name as string,
    position: r.position as number,
    wipLimit: (r.wip_limit as number | null) ?? null,
    kind: (r.kind as Column["kind"]) ?? null,
  }
}

function rowToLabel(r: Record<string, unknown>): Label {
  return {
    id: r.id as string,
    name: r.name as string,
    color: r.color as string,
  }
}

function rowToSubtask(r: Record<string, unknown>): Subtask {
  return {
    id: r.id as string,
    taskId: r.task_id as string,
    title: r.title as string,
    done: Boolean(r.completed ?? r.done),
    position: (r.position as number) ?? 0,
    dueDate: (r.due_date as string | null) ?? null,
  }
}

function rowToCalendar(r: Record<string, unknown>): ExternalCalendar {
  return {
    id: r.id as string,
    name: r.name as string,
    color: (r.color as string) ?? "#6366f1",
    source: (r.source as CalendarSource) ?? "ics-url",
    url: (r.url as string | null) ?? null,
    googleCalendarId: (r.google_calendar_id as string | null) ?? null,
    lastSyncedAt: (r.last_synced_at as string | null) ?? null,
  }
}

function rowToCalendarEvent(r: Record<string, unknown>): CalendarEvent {
  return {
    id: r.id as string,
    calendarId: r.calendar_id as string,
    uid: (r.uid as string) ?? (r.id as string),
    title: r.title as string,
    description: (r.description as string | null) ?? "",
    start: (r.start as string) ?? (r.start_time as string),
    end: (r.end as string | null) ?? (r.end_time as string | null) ?? null,
    allDay: Boolean(r.all_day),
  }
}

function rowToTemplate(r: Record<string, unknown>): Template {
  return {
    id: r.id as string,
    name: r.name as string,
    kind: (r.kind as "task" | "board") ?? "task",
    payload: r.payload as any,
    createdAt: (r.created_at as string | null) ?? new Date().toISOString(),
  }
}

function rowToTask(
  r: Record<string, unknown>,
  labelIds: string[],
  subtasks: Subtask[],
): Task {
  return {
    id: r.id as string,
    columnId: r.column_id as string,
    boardId: r.board_id as string,
    title: r.title as string,
    description: (r.description as string | null) ?? "",
    priority: ((r.priority as string) === "none" || !r.priority
      ? "low"
      : (r.priority as Task["priority"])),
    dueDate: (r.due_date as string | null) ?? null,
    hasDueTime: (r.has_due_time as boolean | null) ?? false,
    dueEnd: (r.due_end as string | null) ?? null,
    recurrence: ((r.recurrence as Recurrence | null) ?? "none"),
    recurrenceDays: Array.isArray(r.recurrence_days) ? (r.recurrence_days as number[]) : [],
    recurrenceInterval: (r.recurrence_interval as number | null) ?? 1,
    recurrenceEnd: (r.recurrence_end as string | null) ?? null,
    recurrenceCount: (r.recurrence_count as number | null) ?? null,
    position: r.position as number,
    createdAt: r.created_at as string,
    completedAt: (r.completed_at as string | null) ?? null,
    archivedAt: (r.archived_at as string | null) ?? null,
    deletedAt: (r.deleted_at as string | null) ?? null,
    focusSeconds: (r.focus_seconds as number | null) ?? 0,
    labelIds,
    subtasks,
    dependencyIds: Array.isArray(r.dependency_ids) ? (r.dependency_ids as string[]) : [],
  }
}

// ── SupabaseSyncStorage ──────────────────────────────────────────────────────

export class SupabaseSyncStorage implements Storage {
  type = "supabase"

  async init(): Promise<void> {
    // Bind the lazy client before any query method can run.
    supabase = await getSupabase()
    // Warm the cached user id so subsequent synchronous userId() calls succeed.
    try {
      await requireUserId()
    } catch {
      // Not signed in yet; load() will resolve the session on demand.
    }
  }

  async load(): Promise<StorageSnapshot> {
    // Resolve the session properly instead of relying on a maybe-empty cache,
    // so a slow session restore doesn't silently return an empty dataset.
    let uid_val: string
    try {
      uid_val = await requireUserId()
    } catch {
      return emptySnapshot()
    }
    const aux = loadAux(uid_val)

    const [
      boards,
      columns,
      labels,
      tasks,
      taskLabels,
      subtasks,
      dbCalendars,
      dbEvents,
      dbTemplates,
    ] = await Promise.all([
      supabase.from("boards").select("*").order("position"),
      supabase.from("columns").select("*").order("position"),
      supabase.from("labels").select("*"),
      supabase.from("tasks").select("*").is("deleted_at", null).order("position"),
      supabase.from("task_labels").select("task_id, label_id"),
      supabase.from("subtasks").select("*").order("position"),
      supabase.from("calendars").select("*"),
      supabase.from("calendar_events").select("*"),
      supabase.from("templates").select("*"),
    ])

    assert(boards.data, boards.error, "load:boards")
    assert(columns.data, columns.error, "load:columns")
    assert(labels.data, labels.error, "load:labels")
    assert(tasks.data, tasks.error, "load:tasks")
    assert(taskLabels.data, taskLabels.error, "load:task_labels")
    assert(subtasks.data, subtasks.error, "load:subtasks")

    const labelsByTask = new Map<string, string[]>()
    for (const tl of taskLabels.data!) {
      const r = tl as { task_id: string; label_id: string }
      if (!labelsByTask.has(r.task_id)) labelsByTask.set(r.task_id, [])
      labelsByTask.get(r.task_id)!.push(r.label_id)
    }

    const subtasksByTask = new Map<string, Subtask[]>()
    for (const st of subtasks.data!) {
      const r = st as Record<string, unknown>
      const taskId = r.task_id as string
      if (!subtasksByTask.has(taskId)) subtasksByTask.set(taskId, [])
      subtasksByTask.get(taskId)!.push(rowToSubtask(r))
    }

    const calendars =
      !dbCalendars.error && dbCalendars.data && dbCalendars.data.length > 0
        ? (dbCalendars.data as Record<string, unknown>[]).map(rowToCalendar)
        : aux.calendars

    const events =
      !dbEvents.error && dbEvents.data && dbEvents.data.length > 0
        ? (dbEvents.data as Record<string, unknown>[]).map(rowToCalendarEvent)
        : aux.events

    const templates =
      !dbTemplates.error && dbTemplates.data && dbTemplates.data.length > 0
        ? (dbTemplates.data as Record<string, unknown>[]).map(rowToTemplate)
        : aux.templates

    return {
      boards: (boards.data! as Record<string, unknown>[]).map(rowToBoard),
      columns: (columns.data! as Record<string, unknown>[]).map(rowToColumn),
      labels: (labels.data! as Record<string, unknown>[]).map(rowToLabel),
      tasks: (tasks.data! as Record<string, unknown>[]).map((r) =>
        rowToTask(
          r,
          labelsByTask.get(r.id as string) ?? [],
          subtasksByTask.get(r.id as string) ?? [],
        ),
      ),
      calendars,
      events,
      templates,
    }
  }

  // ── boards ─────────────────────────────────────────────────────────────────

  async createBoard(board: Board): Promise<void> {
    const { error } = await supabase.from("boards").insert({
      id: board.id,
      user_id: userId(),
      name: board.name,
      color: board.color,
      position: board.position,
      created_at: board.createdAt,
      group_name: board.groupName ?? null,
      archived_at: board.archivedAt ?? null,
    })
    check(error, "createBoard")
  }

  async renameBoard(id: string, name: string): Promise<void> {
    const { error } = await supabase.from("boards").update({ name }).eq("id", id)
    check(error, "renameBoard")
  }

  async updateBoardColor(id: string, color: string): Promise<void> {
    const { error } = await supabase.from("boards").update({ color }).eq("id", id)
    check(error, "updateBoardColor")
  }

  async setBoardArchived(id: string, archivedAt: string | null): Promise<void> {
    const { error } = await supabase.from("boards").update({ archived_at: archivedAt }).eq("id", id)
    check(error, "setBoardArchived")
  }

  async setBoardGroup(id: string, groupName: string | null): Promise<void> {
    const { error } = await supabase.from("boards").update({ group_name: groupName }).eq("id", id)
    check(error, "setBoardGroup")
  }

  async deleteBoard(id: string): Promise<void> {
    const [tasksRes, colsRes, boardRes] = await Promise.all([
      supabase.from("tasks").delete().eq("board_id", id),
      supabase.from("columns").delete().eq("board_id", id),
      supabase.from("boards").delete().eq("id", id),
    ])
    check(tasksRes.error, "deleteBoard (tasks)")
    check(colsRes.error, "deleteBoard (columns)")
    check(boardRes.error, "deleteBoard")
  }

  async reorderBoards(boards: Board[]): Promise<void> {
    const results = await Promise.all(
      boards.map((b) =>
        supabase.from("boards").update({ position: b.position }).eq("id", b.id),
      ),
    )
    for (const r of results) check(r.error, "reorderBoards")
  }

  // ── columns ────────────────────────────────────────────────────────────────

  async createColumn(column: Column): Promise<void> {
    const { error } = await supabase.from("columns").insert({
      id: column.id,
      board_id: column.boardId,
      user_id: userId(),
      name: column.name,
      position: column.position,
      wip_limit: column.wipLimit ?? null,
      kind: column.kind ?? null,
    })
    check(error, "createColumn")
  }
  async createColumns(columns: Column[]): Promise<void> {
    if (columns.length === 0) return
    const { error } = await supabase.from("columns").insert(
      columns.map((c) => ({
        id: c.id,
        board_id: c.boardId,
        user_id: userId(),
        name: c.name,
        position: c.position,
        wip_limit: c.wipLimit ?? null,
        kind: c.kind ?? null,
      }))
    )
    check(error, "createColumns")
  }

  async renameColumn(id: string, name: string): Promise<void> {
    const { error } = await supabase.from("columns").update({ name }).eq("id", id)
    check(error, "renameColumn")
  }

  async deleteColumn(id: string): Promise<void> {
    const { error } = await supabase.from("columns").delete().eq("id", id)
    check(error, "deleteColumn")
  }

  async reorderColumns(columns: Column[]): Promise<void> {
    const results = await Promise.all(
      columns.map((c) =>
        supabase.from("columns").update({ position: c.position }).eq("id", c.id),
      ),
    )
    for (const r of results) check(r.error, "reorderColumns")
  }

  async updateColumnWipLimit(id: string, wipLimit: number | null): Promise<void> {
    const { error } = await supabase.from("columns").update({ wip_limit: wipLimit }).eq("id", id)
    check(error, "updateColumnWipLimit")
  }

  async updateColumnKind(id: string, kind: Column["kind"]): Promise<void> {
    const { error } = await supabase.from("columns").update({ kind: kind ?? null }).eq("id", id)
    check(error, "updateColumnKind")
  }

  // ── tasks ─────────────────────────────────────────────────────────────────���

  async createTask(input: CreateTaskInput): Promise<Task> {
    const id = uid()
    const now = new Date().toISOString()
    const { error } = await supabase.from("tasks").insert({
      id,
      column_id: input.columnId,
      board_id: input.boardId,
      user_id: userId(),
      title: input.title,
      description: input.description ?? "",
      position: input.position,
      priority: input.priority ?? "medium",
      due_date: input.dueDate ?? null,
      has_due_time: input.hasDueTime ?? false,
      due_end: input.dueEnd ?? null,
      recurrence: input.recurrence ?? "none",
      recurrence_days: input.recurrenceDays ?? [],
      recurrence_interval: input.recurrenceInterval ?? 1,
      recurrence_end: input.recurrenceEnd ?? null,
      recurrence_count: input.recurrenceCount ?? null,
      completed_at: null,
      archived_at: null,
      deleted_at: null,
      created_at: now,
      dependency_ids: input.dependencyIds ?? [],
    })
    check(error, "createTask")
    return {
      id,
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
      createdAt: now,
      completedAt: null,
      archivedAt: null,
      deletedAt: null,
      focusSeconds: 0,
      labelIds: [],
      subtasks: [],
      dependencyIds: input.dependencyIds ?? [],
    }
  }

  async updateTask(id: string, patch: UpdateTaskInput): Promise<void> {
    const row: Record<string, unknown> = {}
    if (patch.title !== undefined) row.title = patch.title
    if (patch.description !== undefined) row.description = patch.description
    if (patch.priority !== undefined) row.priority = patch.priority
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate
    if (patch.hasDueTime !== undefined) row.has_due_time = patch.hasDueTime
    if (patch.dueEnd !== undefined) row.due_end = patch.dueEnd
    if (patch.recurrence !== undefined) row.recurrence = patch.recurrence
    if (patch.recurrenceDays !== undefined) row.recurrence_days = patch.recurrenceDays
    if (patch.recurrenceInterval !== undefined) row.recurrence_interval = patch.recurrenceInterval
    if (patch.recurrenceEnd !== undefined) row.recurrence_end = patch.recurrenceEnd
    if (patch.recurrenceCount !== undefined) row.recurrence_count = patch.recurrenceCount
    if (patch.completedAt !== undefined) row.completed_at = patch.completedAt
    if (patch.archivedAt !== undefined) row.archived_at = patch.archivedAt
    if (patch.deletedAt !== undefined) row.deleted_at = patch.deletedAt
    if (patch.focusSeconds !== undefined) row.focus_seconds = patch.focusSeconds
    if (patch.dependencyIds !== undefined) row.dependency_ids = patch.dependencyIds
    if (Object.keys(row).length === 0) return
    const { error } = await supabase.from("tasks").update(row).eq("id", id)
    check(error, "updateTask")
  }

  async deleteTask(id: string): Promise<void> {
    const { error } = await supabase.from("tasks").delete().eq("id", id)
    check(error, "deleteTask")
  }

  async saveTaskPositions(tasks: Task[]): Promise<void> {
    const results = await Promise.all(
      tasks.map((t) =>
        supabase
          .from("tasks")
          .update({ column_id: t.columnId, position: t.position, board_id: t.boardId })
          .eq("id", t.id),
      ),
    )
    for (const r of results) check(r.error, "saveTaskPositions")
  }

  // ── labels ─────────────────────────────────────────────────────────────────

  async createLabel(label: Label & { boardId?: string }): Promise<void> {
    const { error } = await supabase.from("labels").insert({
      id: label.id,
      // Labels are board-agnostic in the UI; store with a sentinel board_id
      board_id: label.boardId ?? "global",
      user_id: userId(),
      name: label.name,
      color: label.color,
    })
    check(error, "createLabel")
  }

  async deleteLabel(id: string): Promise<void> {
    const { error } = await supabase.from("labels").delete().eq("id", id)
    check(error, "deleteLabel")
  }

  async setTaskLabels(taskId: string, labelIds: string[]): Promise<void> {
    const { error } = await supabase.rpc("sync_task_labels", {
      p_task_id: taskId,
      p_label_ids: labelIds,
    })
    check(error, "setTaskLabels")
  }

  // ── subtasks ───────────────────────────────────────────────────────────────

  async createSubtask(subtask: Subtask): Promise<void> {
    const { error } = await supabase.from("subtasks").insert({
      id: subtask.id,
      task_id: subtask.taskId,
      user_id: userId(),
      title: subtask.title,
      completed: subtask.done,
      done: subtask.done,
      position: subtask.position,
      due_date: subtask.dueDate ?? null,
    })
    check(error, "createSubtask")
  }
  async createSubtasks(subtasks: Subtask[]): Promise<void> {
    if (subtasks.length === 0) return
    const { error } = await supabase.from("subtasks").insert(
      subtasks.map((st) => ({
        id: st.id,
        task_id: st.taskId,
        user_id: userId(),
        title: st.title,
        completed: st.done,
        done: st.done,
        position: st.position,
        due_date: st.dueDate ?? null,
      }))
    )
    check(error, "createSubtasks")
  }

  async updateSubtask(
    id: string,
    patch: Partial<Pick<Subtask, "title" | "done" | "dueDate" | "position">>,
  ): Promise<void> {
    const row: Record<string, unknown> = {}
    if (patch.title !== undefined) row.title = patch.title
    if (patch.done !== undefined) {
      row.completed = patch.done
      row.done = patch.done
    }
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate
    if (patch.position !== undefined) row.position = patch.position
    if (Object.keys(row).length === 0) return
    const { error } = await supabase.from("subtasks").update(row).eq("id", id)
    check(error, "updateSubtask")
  }

  async deleteSubtask(id: string): Promise<void> {
    const { error } = await supabase.from("subtasks").delete().eq("id", id)
    check(error, "deleteSubtask")
  }

  // ── calendars / events / templates ─────────────────────────────────────────

  async saveCalendar(cal: ExternalCalendar): Promise<void> {
    const uid = userId()
    if (!uid) return
    const aux = loadAux(uid)
    const idx = aux.calendars.findIndex((c) => c.id === cal.id)
    if (idx >= 0) aux.calendars[idx] = cal
    else aux.calendars.push(cal)
    saveAux(uid, aux)

    try {
      await supabase.from("calendars").upsert({
        id: cal.id,
        user_id: uid,
        name: cal.name,
        color: cal.color,
        source: cal.source,
        url: cal.url ?? null,
        google_calendar_id: cal.googleCalendarId ?? null,
        last_synced_at: cal.lastSyncedAt ?? null,
      })
    } catch {
      // Non-blocking fallback to aux
    }
  }

  async deleteCalendar(id: string): Promise<void> {
    const uid = userId()
    if (!uid) return
    const aux = loadAux(uid)
    aux.calendars = aux.calendars.filter((c) => c.id !== id)
    aux.events = aux.events.filter((e) => e.calendarId !== id)
    saveAux(uid, aux)

    try {
      await supabase.from("calendars").delete().eq("id", id)
    } catch {
      // Non-blocking fallback to aux
    }
  }

  async replaceCalendarEvents(
    calendarId: string,
    events: CalendarEvent[],
  ): Promise<void> {
    const uid = userId()
    if (!uid) return
    const aux = loadAux(uid)
    aux.events = [
      ...aux.events.filter((e) => e.calendarId !== calendarId),
      ...events,
    ]
    saveAux(uid, aux)

    try {
      await supabase.from("calendar_events").delete().eq("calendar_id", calendarId)
      if (events.length > 0) {
        await supabase.from("calendar_events").insert(
          events.map((e) => ({
            id: e.id,
            user_id: uid,
            calendar_id: calendarId,
            uid: e.uid,
            title: e.title,
            description: e.description ?? "",
            start: e.start,
            end: e.end ?? null,
            all_day: e.allDay ?? false,
          })),
        )
      }
    } catch {
      // Non-blocking fallback to aux
    }
  }

  async createTemplate(template: Template): Promise<void> {
    const uid = userId()
    if (!uid) return
    const aux = loadAux(uid)
    aux.templates.push(template)
    saveAux(uid, aux)

    try {
      await supabase.from("templates").insert({
        id: template.id,
        user_id: uid,
        name: template.name,
        kind: template.kind,
        payload: template.payload,
      })
    } catch {
      // Non-blocking fallback to aux
    }
  }

  async deleteTemplate(id: string): Promise<void> {
    const uid = userId()
    if (!uid) return
    const aux = loadAux(uid)
    aux.templates = aux.templates.filter((t) => t.id !== id)
    saveAux(uid, aux)

    try {
      await supabase.from("templates").delete().eq("id", id)
    } catch {
      // Non-blocking fallback to aux
    }
  }

  // ── backup ─────────────────────────────────────────────────────────────────

  async replaceAll(snapshot: StorageSnapshot): Promise<void> {
    const uid_val = userId()
    if (!uid_val) return

    // Clear existing data for this user. Boards cascade to columns/tasks/
    // subtasks/task_labels, but labels use a sentinel board_id ("global") and
    // must be cleared explicitly or they'd duplicate on every import.
    const delBoards = await supabase.from("boards").delete().eq("user_id", uid_val)
    check(delBoards.error, "replaceAll:clearBoards")
    const delLabels = await supabase.from("labels").delete().eq("user_id", uid_val)
    check(delLabels.error, "replaceAll:clearLabels")

    // Re-insert everything as batched inserts (one request per table instead
    // of one per row), PRESERVING original ids so task↔label links and
    // subtasks (which reference task ids) stay intact.
    if (snapshot.boards.length > 0) {
      const { error } = await supabase.from("boards").insert(
        snapshot.boards.map((b) => ({
          id: b.id,
          user_id: uid_val,
          name: b.name,
          color: b.color,
          position: b.position,
          created_at: b.createdAt,
          group_name: b.groupName ?? null,
          archived_at: b.archivedAt ?? null,
        })),
      )
      check(error, "replaceAll:boards")
    }
    if (snapshot.columns.length > 0) {
      const { error } = await supabase.from("columns").insert(
        snapshot.columns.map((c) => ({
          id: c.id,
          board_id: c.boardId,
          user_id: uid_val,
          name: c.name,
          position: c.position,
          wip_limit: c.wipLimit ?? null,
          kind: c.kind ?? null,
        })),
      )
      check(error, "replaceAll:columns")
    }
    if (snapshot.labels.length > 0) {
      const { error } = await supabase.from("labels").insert(
        snapshot.labels.map((l) => ({
          id: l.id,
          board_id: "global",
          user_id: uid_val,
          name: l.name,
          color: l.color,
        })),
      )
      check(error, "replaceAll:labels")
    }
    if (snapshot.tasks.length > 0) {
      const { error } = await supabase.from("tasks").insert(
        snapshot.tasks.map((t) => ({
          id: t.id,
          column_id: t.columnId,
          board_id: t.boardId,
          user_id: uid_val,
          title: t.title,
          description: t.description,
          position: t.position,
          priority: t.priority,
          due_date: t.dueDate,
          has_due_time: t.hasDueTime,
          due_end: t.dueEnd,
          recurrence: t.recurrence,
          recurrence_days: t.recurrenceDays ?? [],
          recurrence_interval: t.recurrenceInterval ?? 1,
          recurrence_end: t.recurrenceEnd ?? null,
          recurrence_count: t.recurrenceCount ?? null,
          focus_seconds: t.focusSeconds ?? 0,
          completed_at: t.completedAt,
          archived_at: t.archivedAt,
          deleted_at: t.deletedAt,
          created_at: t.createdAt,
          dependency_ids: t.dependencyIds ?? [],
        })),
      )
      check(error, "replaceAll:tasks")

      const labelExists = new Set(snapshot.labels.map((l) => l.id))
      const taskLabelRows = snapshot.tasks.flatMap((t) =>
        t.labelIds
          .filter((lid) => labelExists.has(lid))
          .map((lid) => ({ task_id: t.id, label_id: lid })),
      )
      if (taskLabelRows.length > 0) {
        const { error: tlError } = await supabase.from("task_labels").insert(taskLabelRows)
        check(tlError, "replaceAll:taskLabels")
      }

      const subtaskRows = snapshot.tasks.flatMap((t) =>
        t.subtasks.map((st) => ({
          id: st.id,
          task_id: t.id,
          user_id: uid_val,
          title: st.title,
          completed: st.done,
          position: st.position,
        })),
      )
      if (subtaskRows.length > 0) {
        const { error: stError } = await supabase.from("subtasks").insert(subtaskRows)
        check(stError, "replaceAll:subtasks")
      }
    }
  }
}

function emptySnapshot(): StorageSnapshot {
  return {
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
  }
}
