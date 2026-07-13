// deno-lint-ignore-file no-explicit-any
/**
 * agent-api — AI-friendly REST API over the Kanban/Todo data model.
 *
 * Deployed as a Supabase Edge Function at:
 *   {SUPABASE_URL}/functions/v1/agent-api
 *
 * Designed to be driven by an EXTERNAL AI agent (e.g. a Telegram bot that turns
 * natural-language messages into API calls). The API is self-describing so an
 * LLM can discover its capabilities:
 *   GET /            → machine-readable manifest (enums, endpoints, examples)
 *   GET /openapi.json → OpenAPI 3.1 spec for tool-calling models
 *
 * Auth: send `Authorization: Bearer <token>` where <token> is a personal token
 * created in the app (Settings → API for AI agents). Tokens are stored hashed
 * (SHA-256); this function hashes the incoming token and resolves the owner.
 *
 * AI ergonomics:
 *   - Reference boards/columns/labels BY NAME (no UUIDs required).
 *   - Missing labels are auto-created; a missing board/column falls back to the
 *     first board / first column.
 *   - Flexible due dates: "today", "tomorrow", "+2d", "next monday", ISO.
 *   - Priority synonyms: "urgent"/"срочно"/"1" → "high", etc.
 *   - Uniform envelope: { ok: true, data } or { ok: false, error }.
 */
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4"
import { MANIFEST, buildOpenApi } from "./manifest.ts"

// ── env ──────────────────────────────────────────────────────────────────────

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? ""
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""

// ── http helpers ───────────────────────────────────────────────────────────��─

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key",
  "Access-Control-Max-Age": "86400",
}

/**
 * Run a best-effort side task (usage stamps, idempotency writes) without
 * blocking the response. Uses EdgeRuntime.waitUntil so the promise is allowed
 * to finish after we return instead of being killed when the isolate freezes.
 */
function background(task: Promise<unknown>): void {
  const p = Promise.resolve(task).catch(() => {})
  try {
    // @ts-ignore — EdgeRuntime is provided by the Supabase Edge runtime.
    if (typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime.waitUntil === "function") {
      // @ts-ignore
      EdgeRuntime.waitUntil(p)
    }
  } catch {
    // Ignore: falls back to a plain floating promise.
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  })
}

function ok(data: unknown, status = 200): Response {
  return json({ ok: true, data }, status)
}

/** Structured error with an optional machine-readable code and hint for the AI. */
function fail(status: number, message: string, extra?: Record<string, unknown>): Response {
  return json({ ok: false, error: { status, message, ...extra } }, status)
}

// ── auth ──────────────────────────────────────────────────────────────────────

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** Resolve a token string to its owner + hash, or null. Stamps last_used_at. */
async function resolveToken(
  admin: SupabaseClient,
  token: string,
): Promise<{ userId: string; tokenHash: string } | null> {
  const clean = token.trim()
  if (!clean) return null
  const hash = await sha256Hex(clean)
  const { data, error } = await admin
    .from("api_tokens")
    .select("user_id")
    .eq("token_hash", hash)
    .maybeSingle()
  if (error || !data) return null
  // Best-effort usage stamp; kept alive past the response via waitUntil.
  background(
    admin.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("token_hash", hash),
  )
  return { userId: data.user_id as string, tokenHash: hash }
}

/** Resolve the token owner from the Authorization header. */
async function authenticate(
  admin: SupabaseClient,
  req: Request,
): Promise<{ userId: string; tokenHash: string } | null> {
  const header = req.headers.get("Authorization") ?? req.headers.get("authorization") ?? ""
  const token = header.replace(/^Bearer\s+/i, "").trim()
  if (!token) return null
  return resolveToken(admin, token)
}

// ── value normalizers (the "AI-friendly" bits) ─────────────────────────────────

const PRIORITY_ALIASES: Record<string, "low" | "medium" | "high"> = {
  low: "low", l: "low", "3": "low", низкий: "low", низкая: "low",
  medium: "medium", med: "medium", normal: "medium", m: "medium", "2": "medium", средний: "medium", средняя: "medium", обычный: "medium",
  high: "high", urgent: "high", important: "high", h: "high", "1": "high", высокий: "high", высокая: "high", срочно: "high", срочный: "high", важно: "high", важный: "high",
}

function normalizePriority(v: unknown): "low" | "medium" | "high" | undefined {
  if (typeof v !== "string") return undefined
  return PRIORITY_ALIASES[v.trim().toLowerCase()]
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, воскресенье: 0, вс: 0,
  monday: 1, mon: 1, понедельник: 1, пн: 1,
  tuesday: 2, tue: 2, вторник: 2, вт: 2,
  wednesday: 3, wed: 3, среда: 3, ср: 3,
  thursday: 4, thu: 4, четверг: 4, чт: 4,
  friday: 5, fri: 5, пятница: 5, пт: 5,
  saturday: 6, sat: 6, суббота: 6, сб: 6,
}

/**
 * Parse a flexible due-date expression into { iso, hasTime }.
 * Accepts ISO strings, "today"/"tomorrow" (+ RU), "+Nd"/"+Nw", "in N days",
 * "next <weekday>". Date-only inputs anchor to 12:00 UTC (noon placeholder,
 * matching the app convention). Returns null when unparseable.
 */
function parseDue(input: unknown): { iso: string; hasTime: boolean } | null {
  if (input == null || input === "") return null
  if (typeof input !== "string") return null
  const raw = input.trim()
  const lower = raw.toLowerCase()

  // Native ISO / Date-parseable string with an explicit time component.
  const hasTimePart = /\d{1,2}:\d{2}/.test(raw)
  const direct = new Date(raw)
  if (!isNaN(direct.getTime()) && /\d{4}-\d{2}-\d{2}/.test(raw)) {
    if (!hasTimePart) direct.setUTCHours(12, 0, 0, 0)
    return { iso: direct.toISOString(), hasTime: hasTimePart }
  }

  const now = new Date()
  const atNoon = (d: Date) => {
    d.setUTCHours(12, 0, 0, 0)
    return d
  }

  if (lower === "today" || lower === "сегодня") {
    return { iso: atNoon(new Date(now)).toISOString(), hasTime: false }
  }
  if (lower === "tomorrow" || lower === "завтра") {
    const d = new Date(now)
    d.setUTCDate(d.getUTCDate() + 1)
    return { iso: atNoon(d).toISOString(), hasTime: false }
  }
  if (lower === "overmorrow" || lower === "послезавтра") {
    const d = new Date(now)
    d.setUTCDate(d.getUTCDate() + 2)
    return { iso: atNoon(d).toISOString(), hasTime: false }
  }

  // "+Nd" / "+Nw" / "+Nh"
  const rel = lower.match(/^\+?\s*(\d+)\s*(d|day|days|дн|w|week|weeks|нед|h|hour|hours|ч)$/)
  if (rel) {
    const n = parseInt(rel[1], 10)
    const unit = rel[2]
    const d = new Date(now)
    if (unit.startsWith("h") || unit === "ч") {
      d.setUTCHours(d.getUTCHours() + n)
      return { iso: d.toISOString(), hasTime: true }
    }
    if (unit.startsWith("w") || unit === "нед") d.setUTCDate(d.getUTCDate() + n * 7)
    else d.setUTCDate(d.getUTCDate() + n)
    return { iso: atNoon(d).toISOString(), hasTime: false }
  }

  // "in N days"
  const inDays = lower.match(/^in\s+(\d+)\s+(day|days|week|weeks)$/)
  if (inDays) {
    const n = parseInt(inDays[1], 10)
    const d = new Date(now)
    d.setUTCDate(d.getUTCDate() + (inDays[2].startsWith("week") ? n * 7 : n))
    return { iso: atNoon(d).toISOString(), hasTime: false }
  }

  // "next <weekday>" or bare "<weekday>"
  const nextMatch = lower.match(/^(?:next\s+|следующ\w*\s+)?([a-zа-я]+)$/)
  if (nextMatch && nextMatch[1] in WEEKDAYS) {
    const target = WEEKDAYS[nextMatch[1]]
    const d = new Date(now)
    let delta = (target - d.getUTCDay() + 7) % 7
    if (delta === 0) delta = 7 // always the upcoming one
    d.setUTCDate(d.getUTCDate() + delta)
    return { iso: atNoon(d).toISOString(), hasTime: false }
  }

  return null
}

// ── recurrence (repeat) parsing ────────────────────────────────────────────────

const RECURRENCE_ALIASES: Record<string, "none" | "daily" | "weekly" | "monthly"> = {
  none: "none", never: "none", "": "none", нет: "none", никогда: "none",
  daily: "daily", day: "daily", everyday: "daily", "every day": "daily", ежедневно: "daily", "каждый день": "daily",
  weekly: "weekly", week: "weekly", "every week": "weekly", еже��едельно: "weekly", "каждую неделю": "weekly",
  monthly: "monthly", month: "monthly", "every month": "monthly", ежемесячно: "monthly", "каждый месяц": "monthly",
}

interface ParsedRecurrence {
  recurrence: "none" | "daily" | "weekly" | "monthly"
  days: number[]
  interval: number
  end: string | null
  count: number | null
}

/**
 * Parse a flexible repeat spec. Accepts a plain string ("daily", "еженедельно")
 * or an object: { freq, interval?, days?, end?, count? } where days are weekday
 * names/numbers. Returns null when the input is unrecognizable.
 */
function parseRecurrence(input: unknown): ParsedRecurrence | null {
  if (input == null) return null
  if (typeof input === "string") {
    const freq = RECURRENCE_ALIASES[input.trim().toLowerCase()]
    if (!freq) return null
    return { recurrence: freq, days: [], interval: 1, end: null, count: null }
  }
  if (typeof input !== "object") return null
  const obj = input as Record<string, unknown>
  const freqRaw = (obj.freq ?? obj.frequency ?? obj.recurrence ?? obj.repeat)?.toString().trim().toLowerCase() ?? ""
  const freq = RECURRENCE_ALIASES[freqRaw]
  if (!freq) return null

  const days: number[] = []
  const rawDays = obj.days ?? obj.weekdays ?? obj.on
  const list = Array.isArray(rawDays) ? rawDays : typeof rawDays === "string" ? rawDays.split(",") : []
  for (const d of list) {
    if (typeof d === "number" && d >= 0 && d <= 6) days.push(d)
    else if (typeof d === "string") {
      const n = WEEKDAYS[d.trim().toLowerCase()]
      if (n !== undefined) days.push(n)
      else if (/^[0-6]$/.test(d.trim())) days.push(parseInt(d.trim(), 10))
    }
  }

  const interval = Math.max(1, Math.min(99, parseInt(String(obj.interval ?? obj.every ?? 1), 10) || 1))
  const endParsed = obj.end != null && obj.end !== "" ? parseDue(obj.end) : null
  const countRaw = obj.count ?? obj.times ?? null
  const count = countRaw != null ? Math.max(1, Math.min(365, parseInt(String(countRaw), 10) || 1)) : null

  return { recurrence: freq, days: [...new Set(days)].sort((a, b) => a - b), interval, end: endParsed?.iso ?? null, count }
}

// ── data access (all scoped to userId) ─────────────────────────────────────────

function uid(): string {
  return crypto.randomUUID()
}

const LABEL_COLORS = ["#ff6b1a", "#e5484d", "#f5a623", "#30a46c", "#4c9aff", "#a78bfa", "#9ca3af"]

interface Ctx {
  admin: SupabaseClient
  userId: string
}

async function getBoards(ctx: Ctx) {
  const { data, error } = await ctx.admin
    .from("boards")
    .select("id, name, color, position, created_at")
    .eq("user_id", ctx.userId)
    .order("position")
  if (error) throw new Error(error.message)
  return data ?? []
}

async function getColumns(ctx: Ctx) {
  const { data, error } = await ctx.admin
    .from("columns")
    .select("id, board_id, name, position")
    .eq("user_id", ctx.userId)
    .order("position")
  if (error) throw new Error(error.message)
  return data ?? []
}

async function getLabels(ctx: Ctx) {
  const { data, error } = await ctx.admin
    .from("labels")
    .select("id, name, color")
    .eq("user_id", ctx.userId)
  if (error) throw new Error(error.message)
  return data ?? []
}

/** Resolve (or create) a label id by name, case-insensitive. */
async function resolveLabelId(ctx: Ctx, name: string, existing: any[]): Promise<string> {
  const trimmed = name.trim()
  const found = existing.find((l) => (l.name as string).toLowerCase() === trimmed.toLowerCase())
  if (found) return found.id as string
  const id = uid()
  const color = LABEL_COLORS[existing.length % LABEL_COLORS.length]
  const { error } = await ctx.admin.from("labels").insert({
    id,
    board_id: "global",
    user_id: ctx.userId,
    name: trimmed,
    color,
  })
  if (error) throw new Error(error.message)
  existing.push({ id, name: trimmed, color })
  return id
}

/** Optional id→name lookups so responses carry human-readable names. */
interface NameMaps {
  boardName?: Map<string, string>
  columnName?: Map<string, string>
}

/** Shape a task row + relations into the API response object. */
function shapeTask(row: any, labelNames: string[], subtasks: any[], names?: NameMaps) {
  const recurrence = (row.recurrence as string | null) ?? "none"
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    priority: row.priority ?? "low",
    boardId: row.board_id,
    boardName: names?.boardName?.get(row.board_id) ?? null,
    columnId: row.column_id,
    columnName: names?.columnName?.get(row.column_id) ?? null,
    dueDate: row.due_date ?? null,
    hasDueTime: !!row.has_due_time,
    dueEnd: row.due_end ?? null,
    completed: !!row.completed_at,
    completedAt: row.completed_at ?? null,
    archived: !!row.archived_at,
    createdAt: row.created_at,
    labels: labelNames,
    subtasks: subtasks.map((s) => ({ id: s.id, title: s.title, done: !!s.completed })),
    repeat:
      recurrence === "none"
        ? null
        : {
            freq: recurrence,
            interval: (row.recurrence_interval as number | null) ?? 1,
            days: Array.isArray(row.recurrence_days) ? row.recurrence_days : [],
            end: (row.recurrence_end as string | null) ?? null,
            count: (row.recurrence_count as number | null) ?? null,
          },
  }
}

/** Build id→name maps from boards/columns lists. */
function nameMaps(boards: any[], columns: any[]): NameMaps {
  return {
    boardName: new Map(boards.map((b: any) => [b.id as string, b.name as string])),
    columnName: new Map(columns.map((c: any) => [c.id as string, c.name as string])),
  }
}

// ── endpoint handlers ───────────────────────────────────────────────────────────

async function handleListTasks(ctx: Ctx, url: URL): Promise<Response> {
  const status = (url.searchParams.get("status") ?? "active").toLowerCase()
  const q = url.searchParams.get("q")?.trim().toLowerCase() ?? ""
  const boardName = url.searchParams.get("board")?.trim().toLowerCase() ?? ""
  const labelName = url.searchParams.get("label")?.trim().toLowerCase() ?? ""
  const priority = normalizePriority(url.searchParams.get("priority"))
  const due = url.searchParams.get("due")?.trim().toLowerCase() ?? ""
  const sort = (url.searchParams.get("sort") ?? "position").trim().toLowerCase()
  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") ?? "100", 10) || 100, 1), 500)
  // Opaque cursor is just a base64-encoded offset into the (filtered, sorted) set.
  let offset = 0
  const cursor = url.searchParams.get("cursor")
  if (cursor) {
    try {
      const decoded = parseInt(atob(cursor), 10)
      if (!isNaN(decoded) && decoded >= 0) offset = decoded
    } catch {
      return fail(400, "Invalid cursor.", { code: "invalid_cursor" })
    }
  }

  const [boards, columns, labels] = await Promise.all([getBoards(ctx), getColumns(ctx), getLabels(ctx)])

  let query = ctx.admin
    .from("tasks")
    .select("*")
    .eq("user_id", ctx.userId)
    .is("deleted_at", null)
    .order("position")

  if (status === "active") query = query.is("completed_at", null).is("archived_at", null)
  else if (status === "completed") query = query.not("completed_at", "is", null)
  else if (status === "archived") query = query.not("archived_at", "is", null)
  // status === "all" → no extra filter

  if (priority) query = query.eq("priority", priority)

  if (boardName) {
    const b = boards.find((x: any) => (x.name as string).toLowerCase() === boardName)
    if (b) query = query.eq("board_id", b.id)
    else return ok({ items: [], nextCursor: null, total: 0 }) // unknown board → empty result
  }

  // Fetch a generous cap; final sorting/pagination happens in memory so that
  // free-text/label/due filters (applied below) paginate correctly.
  const { data, error } = await query.limit(1000)
  if (error) return fail(500, error.message, { code: "server_error" })
  let rows = data ?? []

  if (q) {
    rows = rows.filter(
      (r: any) =>
        (r.title as string)?.toLowerCase().includes(q) ||
        (r.description as string)?.toLowerCase().includes(q),
    )
  }

  if (due) {
    const now = new Date()
    const endOfToday = new Date(now); endOfToday.setUTCHours(23, 59, 59, 999)
    const endOfWeek = new Date(now); endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 7)
    rows = rows.filter((r: any) => {
      if (!r.due_date) return false
      const d = new Date(r.due_date)
      if (due === "overdue") return d < now && !r.completed_at
      if (due === "today") return d <= endOfToday
      if (due === "week") return d <= endOfWeek
      return true
    })
  }

  const labelNameById = new Map(labels.map((l: any) => [l.id, l.name]))

  // Label filter needs a task→label check before we paginate. Fetch only the
  // (task_id, label_id) pairs for the matched set and keep tasks that carry a
  // label whose name matches — cheaper than hydrating every task's full labels.
  if (labelName) {
    const matchIds = new Set(
      labels.filter((l: any) => (l.name as string).toLowerCase() === labelName).map((l: any) => l.id),
    )
    if (matchIds.size === 0) return ok({ items: [], nextCursor: null, total: 0 })
    const allIds = rows.map((r: any) => r.id)
    let withLabel = new Set<string>()
    if (allIds.length) {
      const { data: tlAll, error: tlErr } = await ctx.admin
        .from("task_labels")
        .select("task_id, label_id")
        .in("task_id", allIds)
      if (tlErr) return fail(500, tlErr.message, { code: "server_error" })
      withLabel = new Set(
        (tlAll ?? []).filter((r: any) => matchIds.has(r.label_id)).map((r: any) => r.task_id as string),
      )
    }
    rows = rows.filter((r: any) => withLabel.has(r.id))
  }

  // Sort the raw rows (before pagination) so relation hydration only touches
  // the returned page rather than the whole result set.
  const priorityRank: Record<string, number> = { high: 0, medium: 1, low: 2 }
  if (sort === "due") {
    rows.sort((a: any, b: any) => {
      if (!a.due_date && !b.due_date) return 0
      if (!a.due_date) return 1
      if (!b.due_date) return -1
      return a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0
    })
  } else if (sort === "priority") {
    rows.sort((a: any, b: any) => (priorityRank[a.priority] ?? 3) - (priorityRank[b.priority] ?? 3))
  } else if (sort === "created") {
    rows.sort((a: any, b: any) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
  }
  // sort === "position" → keep DB order (already by position)

  const total = rows.length
  const pageRows = rows.slice(offset, offset + limit)
  const pageIds = pageRows.map((r: any) => r.id)

  // Hydrate labels + subtasks for the current page only.
  const [tl, st] = await Promise.all([
    pageIds.length
      ? ctx.admin.from("task_labels").select("task_id, label_id").in("task_id", pageIds)
      : Promise.resolve({ data: [] as any[] }),
    pageIds.length
      ? ctx.admin.from("subtasks").select("id, task_id, title, completed, position").in("task_id", pageIds).order("position")
      : Promise.resolve({ data: [] as any[] }),
  ])
  const labelsByTask = new Map<string, string[]>()
  for (const r of (tl.data ?? []) as any[]) {
    const arr = labelsByTask.get(r.task_id) ?? []
    const nm = labelNameById.get(r.label_id)
    if (nm) arr.push(nm)
    labelsByTask.set(r.task_id, arr)
  }
  const subsByTask = new Map<string, any[]>()
  for (const s of (st.data ?? []) as any[]) {
    const arr = subsByTask.get(s.task_id) ?? []
    arr.push(s)
    subsByTask.set(s.task_id, arr)
  }

  const maps = nameMaps(boards, columns)
  const items = pageRows.map((r: any) =>
    shapeTask(r, labelsByTask.get(r.id) ?? [], subsByTask.get(r.id) ?? [], maps),
  )

  const nextOffset = offset + limit
  const nextCursor = nextOffset < total ? btoa(String(nextOffset)) : null

  return ok({ items, nextCursor, total })
}

async function handleGetTask(ctx: Ctx, id: string): Promise<Response> {
  const { data, error } = await ctx.admin
    .from("tasks")
    .select("*")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle()
  if (error) return fail(500, error.message, { code: "server_error" })
  if (!data) return fail(404, `Task ${id} not found`, { code: "task_not_found" })

  const [labels, boards, columns, tl, st] = await Promise.all([
    getLabels(ctx),
    getBoards(ctx),
    getColumns(ctx),
    ctx.admin.from("task_labels").select("label_id").eq("task_id", id),
    ctx.admin.from("subtasks").select("id, title, completed, position").eq("task_id", id).order("position"),
  ])
  const labelNameById = new Map(labels.map((l: any) => [l.id, l.name]))
  const labelNames = ((tl.data ?? []) as any[])
    .map((r) => labelNameById.get(r.label_id))
    .filter(Boolean) as string[]
  return ok(shapeTask(data, labelNames, (st.data ?? []) as any[], nameMaps(boards, columns)))
}

/** Preloaded lookups shared across a batch so we don't refetch per item. */
interface CreateCache {
  boards: any[]
  columns: any[]
  labels: any[]
}

async function handleCreateTask(ctx: Ctx, body: any, pre?: CreateCache): Promise<Response> {
  const title = typeof body?.title === "string" ? body.title.trim() : ""
  if (!title) return fail(400, "Field 'title' is required", { code: "validation_error", field: "title" })

  const boards = pre?.boards ?? (await getBoards(ctx))
  if (boards.length === 0) return fail(409, "No boards exist yet. Create a board first (POST /boards).", { code: "no_boards" })

  // Resolve board (by name or id, default = first board).
  let board = boards[0]
  const boardRef = (body.board ?? body.boardName ?? body.boardId)?.toString().trim()
  if (boardRef) {
    const match = boards.find(
      (b: any) => b.id === boardRef || (b.name as string).toLowerCase() === boardRef.toLowerCase(),
    )
    if (match) board = match
  }

  // Resolve column (by name or id, default = first column of the board).
  const allColumns = pre?.columns ?? (await getColumns(ctx))
  const columns = allColumns.filter((c: any) => c.board_id === board.id)
  if (columns.length === 0) return fail(409, `Board "${board.name}" has no columns.`, { code: "no_columns" })
  let column = columns[0]
  const colRef = (body.column ?? body.columnName ?? body.columnId ?? body.status)?.toString().trim()
  if (colRef) {
    const match = columns.find(
      (c: any) => c.id === colRef || (c.name as string).toLowerCase() === colRef.toLowerCase(),
    )
    if (match) column = match
  }

  // Position = end of the target column.
  const { data: last } = await ctx.admin
    .from("tasks")
    .select("position")
    .eq("user_id", ctx.userId)
    .eq("column_id", column.id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle()
  const position = ((last?.position as number) ?? -1) + 1

  const parsedDue = parseDue(body.due ?? body.dueDate ?? body.deadline)
  const priority = normalizePriority(body.priority) ?? "low"
  const repeat = parseRecurrence(body.repeat ?? body.recurrence)
  const id = uid()
  const now = new Date().toISOString()

  const { error } = await ctx.admin.from("tasks").insert({
    id,
    column_id: column.id,
    board_id: board.id,
    user_id: ctx.userId,
    title,
    description: typeof body.description === "string" ? body.description : "",
    position,
    priority,
    due_date: parsedDue?.iso ?? null,
    has_due_time: parsedDue?.hasTime ?? false,
    recurrence: repeat?.recurrence ?? "none",
    recurrence_days: repeat?.days ?? [],
    recurrence_interval: repeat?.interval ?? 1,
    recurrence_end: repeat?.end ?? null,
    recurrence_count: repeat?.count ?? null,
    completed_at: body.completed === true ? now : null,
    created_at: now,
  })
  if (error) return fail(500, error.message, { code: "server_error" })

  // Labels (by name, auto-created).
  const labelInput: string[] = Array.isArray(body.labels)
    ? body.labels
    : typeof body.labels === "string"
      ? body.labels.split(",")
      : []
  if (labelInput.length) {
    const existing = pre?.labels ?? (await getLabels(ctx))
    const labelIds: string[] = []
    for (const name of labelInput) {
      if (typeof name === "string" && name.trim()) {
        labelIds.push(await resolveLabelId(ctx, name, existing))
      }
    }
    if (labelIds.length) {
      await ctx.admin.from("task_labels").insert(labelIds.map((lid) => ({ task_id: id, label_id: lid })))
    }
  }

  // Subtasks (array of strings, or {title}).
  const subInput: any[] = Array.isArray(body.subtasks) ? body.subtasks : []
  if (subInput.length) {
    const rows = subInput
      .map((s, i) => {
        const t = typeof s === "string" ? s : s?.title
        return typeof t === "string" && t.trim()
          ? { id: uid(), task_id: id, user_id: ctx.userId, title: t.trim(), completed: false, position: i }
          : null
      })
      .filter(Boolean)
    if (rows.length) await ctx.admin.from("subtasks").insert(rows as any[])
  }

  return handleGetTask(ctx, id)
}

async function handleUpdateTask(ctx: Ctx, id: string, body: any): Promise<Response> {
  const { data: existing, error: exErr } = await ctx.admin
    .from("tasks")
    .select("id, board_id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle()
  if (exErr) return fail(500, exErr.message, { code: "server_error" })
  if (!existing) return fail(404, `Task ${id} not found`, { code: "task_not_found" })

  const row: Record<string, unknown> = {}
  if (typeof body.title === "string") row.title = body.title.trim()
  if (typeof body.description === "string") row.description = body.description
  const priority = normalizePriority(body.priority)
  if (priority) row.priority = priority
  if ("due" in body || "dueDate" in body || "deadline" in body) {
    const raw = body.due ?? body.dueDate ?? body.deadline
    if (raw === null || raw === "") {
      row.due_date = null
      row.has_due_time = false
    } else {
      const parsed = parseDue(raw)
      if (!parsed) return fail(400, `Could not parse due date: ${JSON.stringify(raw)}`, { code: "invalid_due", field: "due" })
      row.due_date = parsed.iso
      row.has_due_time = parsed.hasTime
    }
  }
  const nowIso = new Date().toISOString()
  if (body.complete === true || body.completed === true) row.completed_at = nowIso
  if (body.complete === false || body.completed === false) row.completed_at = null
  if (body.archive === true || body.archived === true) row.archived_at = nowIso
  if (body.archive === false || body.archived === false) row.archived_at = null

  // Recurrence: "repeat" (or "recurrence") accepts a string, an object, or null to stop repeating.
  if ("repeat" in body || "recurrence" in body) {
    const raw = body.repeat ?? body.recurrence
    if (raw === null || raw === "" || raw === "none") {
      row.recurrence = "none"
      row.recurrence_days = []
      row.recurrence_interval = 1
      row.recurrence_end = null
      row.recurrence_count = null
    } else {
      const rep = parseRecurrence(raw)
      if (!rep) {
        return fail(400, `Could not parse repeat spec: ${JSON.stringify(raw)}`, {
          code: "invalid_repeat",
          field: "repeat",
          hint: 'Use "daily"|"weekly"|"monthly" or { freq, interval?, days?, end?, count? }.',
        })
      }
      row.recurrence = rep.recurrence
      row.recurrence_days = rep.days
      row.recurrence_interval = rep.interval
      row.recurrence_end = rep.end
      row.recurrence_count = rep.count
    }
  }

  // Move to a different column by name/id.
  const colRef = (body.column ?? body.columnName ?? body.columnId ?? body.status)?.toString().trim()
  if (colRef) {
    const columns = (await getColumns(ctx)).filter((c: any) => c.board_id === existing.board_id)
    const match = columns.find(
      (c: any) => c.id === colRef || (c.name as string).toLowerCase() === colRef.toLowerCase(),
    )
    if (match) row.column_id = match.id
  }

  if (Object.keys(row).length > 0) {
    const { error } = await ctx.admin.from("tasks").update(row).eq("id", id).eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  }

  // Subtask operations. Each targets subtasks by id OR case-insensitive title match.
  //   addSubtasks:      string[] → append new subtasks
  //   completeSubtasks: string[] → mark matching subtasks done ("*" or "all" = all)
  //   reopenSubtasks:   string[] → mark matching subtasks not-done
  //   removeSubtasks:   string[] → delete matching subtasks
  const subOps = ["addSubtasks", "completeSubtasks", "reopenSubtasks", "removeSubtasks"].some((k) => k in body)
  if (subOps) {
    const { data: subs } = await ctx.admin
      .from("subtasks")
      .select("id, title, completed, position")
      .eq("task_id", id)
      .order("position")
    const existing = (subs ?? []) as any[]

    const matchTargets = (input: unknown): any[] => {
      const list = Array.isArray(input) ? input : typeof input === "string" ? [input] : []
      const wantAll = list.some((v) => typeof v === "string" && ["*", "all", "все"].includes(v.trim().toLowerCase()))
      if (wantAll) return existing
      const keys = list.filter((v): v is string => typeof v === "string" && !!v.trim())
      return existing.filter((s) =>
        keys.some((k) => s.id === k || (s.title as string).toLowerCase().includes(k.trim().toLowerCase())),
      )
    }

    if (Array.isArray(body.addSubtasks) && body.addSubtasks.length) {
      const startPos = existing.length
      const rows = body.addSubtasks
        .map((s: any, i: number) => {
          const t = typeof s === "string" ? s : s?.title
          return typeof t === "string" && t.trim()
            ? { id: uid(), task_id: id, user_id: ctx.userId, title: t.trim(), completed: false, position: startPos + i }
            : null
        })
        .filter(Boolean)
      if (rows.length) await ctx.admin.from("subtasks").insert(rows as any[])
    }

    const done = matchTargets(body.completeSubtasks)
    if (done.length) {
      await ctx.admin.from("subtasks").update({ completed: true }).in("id", done.map((s) => s.id))
    }
    const reopen = matchTargets(body.reopenSubtasks)
    if (reopen.length) {
      await ctx.admin.from("subtasks").update({ completed: false }).in("id", reopen.map((s) => s.id))
    }
    const remove = matchTargets(body.removeSubtasks)
    if (remove.length) {
      await ctx.admin.from("subtasks").delete().in("id", remove.map((s) => s.id))
    }
  }

  // Replace labels if provided.
  if ("labels" in body) {
    const labelInput: string[] = Array.isArray(body.labels)
      ? body.labels
      : typeof body.labels === "string"
        ? body.labels.split(",")
        : []
    await ctx.admin.from("task_labels").delete().eq("task_id", id)
    if (labelInput.length) {
      const existingLabels = await getLabels(ctx)
      const ids: string[] = []
      for (const name of labelInput) {
        if (typeof name === "string" && name.trim()) ids.push(await resolveLabelId(ctx, name, existingLabels))
      }
      if (ids.length) await ctx.admin.from("task_labels").insert(ids.map((lid) => ({ task_id: id, label_id: lid })))
    }
  }

  return handleGetTask(ctx, id)
}

async function handleDeleteTask(ctx: Ctx, id: string, url: URL): Promise<Response> {
  const hard = url.searchParams.get("hard") === "true"
  const { data: existing } = await ctx.admin
    .from("tasks")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Task ${id} not found`, { code: "task_not_found" })

  if (hard) {
    const { error } = await ctx.admin.from("tasks").delete().eq("id", id).eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  } else {
    const { error } = await ctx.admin
      .from("tasks")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  }
  return ok({ id, deleted: true, hard })
}

async function handleListBoards(ctx: Ctx): Promise<Response> {
  const [boards, columns, labels] = await Promise.all([getBoards(ctx), getColumns(ctx), getLabels(ctx)])
  const shaped = boards.map((b: any) => ({
    id: b.id,
    name: b.name,
    color: b.color,
    columns: columns
      .filter((c: any) => c.board_id === b.id)
      .map((c: any) => ({ id: c.id, name: c.name })),
  }))
  return ok({ boards: shaped, labels: labels.map((l: any) => l.name) })
}

async function handleCreateBoard(ctx: Ctx, body: any): Promise<Response> {
  const name = typeof body?.name === "string" ? body.name.trim() : ""
  if (!name) return fail(400, "Field 'name' is required", { code: "validation_error", field: "name" })

  const boards = await getBoards(ctx)
  const id = uid()
  const color = typeof body.color === "string" ? body.color : "#ff6b1a"
  const { error } = await ctx.admin.from("boards").insert({
    id,
    user_id: ctx.userId,
    name,
    color,
    position: boards.length,
    created_at: new Date().toISOString(),
  })
  if (error) return fail(500, error.message, { code: "server_error" })

  const requested = Array.isArray(body.columns)
    ? body.columns.filter((c: unknown) => typeof c === "string" && (c as string).trim())
    : []
  const colNames: string[] = requested.length ? requested : ["To Do", "Doing", "Done"]
  const cols = colNames.map((cn: string, i: number) => ({
    id: uid(),
    board_id: id,
    user_id: ctx.userId,
    name: cn.trim(),
    position: i,
  }))
  const { error: colErr } = await ctx.admin.from("columns").insert(cols)
  if (colErr) return fail(500, colErr.message, { code: "server_error" })

  return ok({ id, name, color, columns: cols.map((c) => ({ id: c.id, name: c.name })) }, 201)
}

async function handleUpdateBoard(ctx: Ctx, id: string, body: any): Promise<Response> {
  const { data: existing } = await ctx.admin
    .from("boards")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Board ${id} not found`, { code: "board_not_found" })

  const row: Record<string, unknown> = {}
  if (typeof body.name === "string" && body.name.trim()) row.name = body.name.trim()
  if (typeof body.color === "string" && body.color.trim()) row.color = body.color.trim()
  if (Object.keys(row).length) {
    const { error } = await ctx.admin.from("boards").update(row).eq("id", id).eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  }
  return handleListBoards(ctx)
}

async function handleDeleteBoard(ctx: Ctx, id: string): Promise<Response> {
  const { data: existing } = await ctx.admin
    .from("boards")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Board ${id} not found`, { code: "board_not_found" })

  // Clean up children (tasks + their subtasks/labels, then columns) before the board.
  const { data: taskRows } = await ctx.admin
    .from("tasks")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("board_id", id)
  const taskIds = ((taskRows ?? []) as any[]).map((t) => t.id)
  if (taskIds.length) {
    await ctx.admin.from("task_labels").delete().in("task_id", taskIds)
    await ctx.admin.from("subtasks").delete().in("task_id", taskIds)
    await ctx.admin.from("tasks").delete().in("id", taskIds).eq("user_id", ctx.userId)
  }
  await ctx.admin.from("columns").delete().eq("board_id", id).eq("user_id", ctx.userId)
  const { error } = await ctx.admin.from("boards").delete().eq("id", id).eq("user_id", ctx.userId)
  if (error) return fail(500, error.message, { code: "server_error" })
  return ok({ id, deleted: true, tasksRemoved: taskIds.length })
}

// ── labels ──────────────────────────────────────────────────────────────────────

async function handleListLabels(ctx: Ctx): Promise<Response> {
  const labels = await getLabels(ctx)
  return ok({ labels: labels.map((l: any) => ({ id: l.id, name: l.name, color: l.color })) })
}

async function handleCreateLabel(ctx: Ctx, body: any): Promise<Response> {
  const name = typeof body?.name === "string" ? body.name.trim() : ""
  if (!name) return fail(400, "Field 'name' is required", { code: "validation_error", field: "name" })
  const existing = await getLabels(ctx)
  // Idempotent by name: return the existing label instead of creating a duplicate.
  const dup = existing.find((l: any) => (l.name as string).toLowerCase() === name.toLowerCase())
  if (dup) return ok({ id: dup.id, name: dup.name, color: dup.color })
  const id = uid()
  const color =
    typeof body.color === "string" && body.color.trim()
      ? body.color.trim()
      : LABEL_COLORS[existing.length % LABEL_COLORS.length]
  const { error } = await ctx.admin
    .from("labels")
    .insert({ id, board_id: "global", user_id: ctx.userId, name, color })
  if (error) return fail(500, error.message, { code: "server_error" })
  return ok({ id, name, color }, 201)
}

async function handleUpdateLabel(ctx: Ctx, id: string, body: any): Promise<Response> {
  const { data: existing } = await ctx.admin
    .from("labels")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Label ${id} not found`, { code: "label_not_found" })

  const row: Record<string, unknown> = {}
  if (typeof body.name === "string" && body.name.trim()) row.name = body.name.trim()
  if (typeof body.color === "string" && body.color.trim()) row.color = body.color.trim()
  if (Object.keys(row).length) {
    const { error } = await ctx.admin.from("labels").update(row).eq("id", id).eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  }
  const labels = await getLabels(ctx)
  const l = labels.find((x: any) => x.id === id)
  return ok(l ? { id: l.id, name: l.name, color: l.color } : { id })
}

async function handleDeleteLabel(ctx: Ctx, id: string): Promise<Response> {
  const { data: existing } = await ctx.admin
    .from("labels")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Label ${id} not found`, { code: "label_not_found" })
  // Detach from every task first, then remove the label itself.
  await ctx.admin.from("task_labels").delete().eq("label_id", id)
  const { error } = await ctx.admin.from("labels").delete().eq("id", id).eq("user_id", ctx.userId)
  if (error) return fail(500, error.message, { code: "server_error" })
  return ok({ id, deleted: true })
}

// ── restore (undo soft delete) ────────────────────────────────────────────────────

async function handleRestoreTask(ctx: Ctx, id: string): Promise<Response> {
  const { data: existing } = await ctx.admin
    .from("tasks")
    .select("id, deleted_at")
    .eq("user_id", ctx.userId)
    .eq("id", id)
    .maybeSingle()
  if (!existing) return fail(404, `Task ${id} not found`, { code: "task_not_found" })
  if (existing.deleted_at) {
    const { error } = await ctx.admin
      .from("tasks")
      .update({ deleted_at: null })
      .eq("id", id)
      .eq("user_id", ctx.userId)
    if (error) return fail(500, error.message, { code: "server_error" })
  }
  return handleGetTask(ctx, id)
}

// ── stats (productivity) ────────────────────────────────────────────────────────────

/**
 * Productivity analytics for dashboards / "how am I doing?" agent questions:
 * lifetime + windowed completion counts, current/longest daily streak, a
 * per-day completion series, and active-task breakdowns by priority and board.
 */
async function handleStats(ctx: Ctx, url: URL): Promise<Response> {
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") ?? "30", 10) || 30, 1), 365)

  const [boards, res] = await Promise.all([
    getBoards(ctx),
    ctx.admin
      .from("tasks")
      .select("id, priority, board_id, completed_at, archived_at, created_at, focus_seconds")
      .eq("user_id", ctx.userId)
      .is("deleted_at", null),
  ])
  if (res.error) return fail(500, res.error.message, { code: "server_error" })
  const rows = (res.data ?? []) as any[]

  const now = new Date()
  const startOfDay = (d: Date) => {
    const x = new Date(d)
    x.setUTCHours(0, 0, 0, 0)
    return x
  }
  const dayKey = (d: Date) => startOfDay(d).toISOString().slice(0, 10)
  const todayStart = startOfDay(now)
  const weekStart = new Date(todayStart); weekStart.setUTCDate(weekStart.getUTCDate() - 6)
  const monthStart = new Date(todayStart); monthStart.setUTCDate(monthStart.getUTCDate() - 29)

  const completed = rows.filter((r) => r.completed_at)
  const completedToday = completed.filter((r) => new Date(r.completed_at) >= todayStart).length
  const completedThisWeek = completed.filter((r) => new Date(r.completed_at) >= weekStart).length
  const completedThisMonth = completed.filter((r) => new Date(r.completed_at) >= monthStart).length

  // Per-day completion series across the requested window (fills empty days with 0).
  const seriesStart = new Date(todayStart); seriesStart.setUTCDate(seriesStart.getUTCDate() - (days - 1))
  const perDay = new Map<string, number>()
  for (let i = 0; i < days; i++) {
    const d = new Date(seriesStart); d.setUTCDate(d.getUTCDate() + i)
    perDay.set(dayKey(d), 0)
  }
  for (const r of completed) {
    const key = dayKey(new Date(r.completed_at))
    if (perDay.has(key)) perDay.set(key, (perDay.get(key) ?? 0) + 1)
  }
  const completionsByDay = [...perDay.entries()].map(([date, count]) => ({ date, count }))

  // Streaks over all days that had at least one completion.
  const completedDays = new Set(completed.map((r) => dayKey(new Date(r.completed_at))))
  let currentStreak = 0
  {
    const cursor = new Date(todayStart)
    if (!completedDays.has(dayKey(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1)
    while (completedDays.has(dayKey(cursor))) {
      currentStreak++
      cursor.setUTCDate(cursor.getUTCDate() - 1)
    }
  }
  let longestStreak = 0
  {
    let run = 0
    let prev: number | null = null
    for (const key of [...completedDays].sort()) {
      const t = new Date(key + "T00:00:00Z").getTime()
      run = prev !== null && t - prev === 86400000 ? run + 1 : 1
      if (run > longestStreak) longestStreak = run
      prev = t
    }
  }

  const active = rows.filter((r) => !r.completed_at && !r.archived_at)
  const activeByPriority: Record<string, number> = { high: 0, medium: 0, low: 0 }
  for (const r of active) {
    const p = (r.priority as string) ?? "low"
    activeByPriority[p] = (activeByPriority[p] ?? 0) + 1
  }

  const boardNameById = new Map(boards.map((b: any) => [b.id as string, b.name as string]))
  const byBoard = new Map<string, number>()
  for (const r of active) {
    const nm = boardNameById.get(r.board_id) ?? "—"
    byBoard.set(nm, (byBoard.get(nm) ?? 0) + 1)
  }
  const activeByBoard = [...byBoard.entries()]
    .map(([board, count]) => ({ board, active: count }))
    .sort((a, b) => b.active - a.active)

  const focusSeconds = rows.reduce(
    (sum, r) => sum + (typeof r.focus_seconds === "number" ? r.focus_seconds : 0),
    0,
  )

  return ok({
    totals: {
      active: active.length,
      completed: completed.length,
      completedToday,
      completedThisWeek,
      completedThisMonth,
      focusMinutes: Math.round(focusSeconds / 60),
    },
    streak: { current: currentStreak, longest: longestStreak },
    completionsByDay,
    activeByPriority,
    activeByBoard,
  })
}

// ── whoami ──────────────────────────────────────────────────────────────────────

async function handleWhoami(ctx: Ctx, tokenHash: string): Promise<Response> {
  const { data: tok } = await ctx.admin
    .from("api_tokens")
    .select("name, created_at, last_used_at")
    .eq("token_hash", tokenHash)
    .maybeSingle()
  const [boards, labels] = await Promise.all([getBoards(ctx), getLabels(ctx)])
  const { count } = await ctx.admin
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("user_id", ctx.userId)
    .is("deleted_at", null)
  return ok({
    userId: ctx.userId,
    token: tok ? { name: tok.name, createdAt: tok.created_at, lastUsedAt: tok.last_used_at } : null,
    counts: { boards: boards.length, labels: labels.length, tasks: count ?? 0 },
    scopes: ["read", "write"], // all tokens currently have full access
  })
}

// ── summary ─────────────────────────────────────────────────────────────────────

/**
 * Compact day-planner snapshot so an agent can answer "what's on my plate?"
 * in a single cheap call: counts + the actual overdue/today/upcoming items.
 */
async function handleSummary(ctx: Ctx): Promise<Response> {
  const [boards, columns] = await Promise.all([getBoards(ctx), getColumns(ctx)])
  const { data, error } = await ctx.admin
    .from("tasks")
    .select("id, title, priority, board_id, column_id, due_date, has_due_time, completed_at, archived_at")
    .eq("user_id", ctx.userId)
    .is("deleted_at", null)
    .is("archived_at", null)
  if (error) return fail(500, error.message, { code: "server_error" })

  const now = new Date()
  const endOfToday = new Date(now)
  endOfToday.setUTCHours(23, 59, 59, 999)
  const endOfWeek = new Date(now)
  endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 7)

  const maps = nameMaps(boards, columns)
  const brief = (r: any) => ({
    id: r.id,
    title: r.title,
    priority: r.priority ?? "low",
    dueDate: r.due_date ?? null,
    hasDueTime: !!r.has_due_time,
    boardName: maps.boardName?.get(r.board_id) ?? null,
    columnName: maps.columnName?.get(r.column_id) ?? null,
  })

  const active = ((data ?? []) as any[]).filter((r) => !r.completed_at)
  const completedToday = ((data ?? []) as any[]).filter(
    (r) => r.completed_at && new Date(r.completed_at) >= new Date(new Date(now).setUTCHours(0, 0, 0, 0)),
  )

  const overdue = active.filter((r) => r.due_date && new Date(r.due_date) < now)
  const dueToday = active.filter((r) => {
    if (!r.due_date) return false
    const d = new Date(r.due_date)
    return d >= now && d <= endOfToday
  })
  const dueWeek = active.filter((r) => {
    if (!r.due_date) return false
    const d = new Date(r.due_date)
    return d > endOfToday && d <= endOfWeek
  })

  const byDue = (a: any, b: any) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0)

  return ok({
    counts: {
      active: active.length,
      overdue: overdue.length,
      dueToday: dueToday.length,
      dueThisWeek: dueWeek.length,
      completedToday: completedToday.length,
    },
    overdue: overdue.sort(byDue).slice(0, 20).map(brief),
    dueToday: dueToday.sort(byDue).slice(0, 20).map(brief),
    dueThisWeek: dueWeek.sort(byDue).slice(0, 20).map(brief),
  })
}

// ── batch create ────────────────────────────────────────────────────────────────

async function handleBatchTasks(ctx: Ctx, body: any): Promise<Response> {
  const items: any[] = Array.isArray(body) ? body : Array.isArray(body?.tasks) ? body.tasks : []
  if (!items.length) {
    return fail(400, "Provide a non-empty array of tasks (either the body itself or { tasks: [...] }).", {
      code: "validation_error",
      field: "tasks",
    })
  }
  if (items.length > 50) {
    return fail(400, "Batch is limited to 50 tasks per request.", { code: "batch_too_large" })
  }
  // Preload the shared lookups once; the labels array is mutated as new labels
  // are auto-created so they dedupe across items in the same batch.
  const [boards, columns, labels] = await Promise.all([getBoards(ctx), getColumns(ctx), getLabels(ctx)])
  const cache: CreateCache = { boards, columns, labels }
  const results: any[] = []
  for (const item of items) {
    const res = await handleCreateTask(ctx, item, cache)
    const payload = await res.clone().json().catch(() => null)
    results.push(
      res.ok && payload?.ok
        ? { ok: true, task: payload.data }
        : { ok: false, error: payload?.error ?? { message: "Unknown error" }, input: item },
    )
  }
  const created = results.filter((r) => r.ok).length
  return ok({ created, failed: results.length - created, results }, 201)
}

// ── iCal feed (calendar subscription) ─────────────────────────────────────────────

/** Escape a text value per RFC 5545 (commas, semicolons, backslashes, newlines). */
function icsEscape(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n")
}

/** Format an ISO instant for ICS: all-day → DATE, timed → UTC DATE-TIME. */
function icsDate(iso: string, hasTime: boolean): { prop: string; value: string } {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, "0")
  if (hasTime) {
    const v = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
    return { prop: "DTSTART", value: v }
  }
  const v = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`
  return { prop: "DTSTART;VALUE=DATE", value: v }
}

/** Fold long lines to 75 octets as recommended by RFC 5545. */
function icsFold(line: string): string {
  if (line.length <= 75) return line
  const parts: string[] = []
  let rest = line
  parts.push(rest.slice(0, 75))
  rest = rest.slice(75)
  while (rest.length > 74) {
    parts.push(" " + rest.slice(0, 74))
    rest = rest.slice(74)
  }
  if (rest.length) parts.push(" " + rest)
  return parts.join("\r\n")
}

async function handleCalendarFeed(admin: SupabaseClient, userId: string): Promise<Response> {
  const { data, error } = await admin
    .from("tasks")
    .select("id, title, description, due_date, has_due_time, completed_at")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .not("due_date", "is", null)
    .order("due_date")
  if (error) return fail(500, error.message, { code: "server_error" })

  const now = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  const stamp = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}Z`

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//kanban-agent-api//tasks//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Tasks",
    "X-WR-TIMEZONE:UTC",
  ]
  for (const t of (data ?? []) as any[]) {
    const dt = icsDate(t.due_date, !!t.has_due_time)
    const status = t.completed_at ? "COMPLETED" : "NEEDS-ACTION"
    const summary = (t.completed_at ? "✓ " : "") + (t.title ?? "Untitled")
    lines.push("BEGIN:VEVENT")
    lines.push(icsFold(`UID:${t.id}@kanban-agent-api`))
    lines.push(`DTSTAMP:${stamp}`)
    lines.push(`${dt.prop}:${dt.value}`)
    lines.push(icsFold(`SUMMARY:${icsEscape(summary)}`))
    if (t.description) lines.push(icsFold(`DESCRIPTION:${icsEscape(String(t.description))}`))
    lines.push(`STATUS:${status}`)
    lines.push("END:VEVENT")
  }
  lines.push("END:VCALENDAR")

  return new Response(lines.join("\r\n"), {
    status: 200,
    headers: {
      ...CORS,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="tasks.ics"',
      "Cache-Control": "public, max-age=300",
    },
  })
}

// ── idempotency ────────────────────────────────────────────────────────────────

/**
 * Wrap a write so a repeated request with the same Idempotency-Key returns the
 * original stored response instead of performing the action twice.
 */
async function withIdempotency(
  ctx: Ctx,
  key: string | null,
  endpoint: string,
  run: () => Promise<Response>,
): Promise<Response> {
  if (!key) return run()

  const { data: hit } = await ctx.admin
    .from("api_idempotency")
    .select("response, status_code")
    .eq("user_id", ctx.userId)
    .eq("idempotency_key", key)
    .maybeSingle()
  if (hit) {
    return json({ ...(hit.response as Record<string, unknown>), idempotentReplay: true }, hit.status_code as number)
  }

  const res = await run()
  const payload = await res.clone().json().catch(() => null)
  if (res.ok && payload) {
    background(
      ctx.admin
        .from("api_idempotency")
        .insert({ user_id: ctx.userId, idempotency_key: key, endpoint, response: payload, status_code: res.status }),
    )
  }
  return res
}

// ── router ──────────────────────────────────────────────────────────────────────

/**
 * Strip everything up to and including the "/agent-api" mount segment, and an
 * optional "/v1" version prefix so both "/tasks" and "/v1/tasks" work.
 */
function routePath(url: URL): string {
  const p = url.pathname
  const idx = p.indexOf("/agent-api")
  let rest = idx >= 0 ? p.slice(idx + "/agent-api".length) : p
  rest = rest.replace(/^\/v1(?=\/|$)/, "")
  return rest.replace(/\/+$/, "") || "/"
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })

  const url = new URL(req.url)
  const path = routePath(url)

  // Public discovery endpoints (no auth) so an AI can learn the API first.
  if (req.method === "GET" && path === "/") return ok(MANIFEST)
  if (req.method === "GET" && path === "/openapi.json") {
    return json(buildOpenApi(`${SUPABASE_URL}/functions/v1/agent-api`))
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return fail(500, "Server not configured: missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY", {
      code: "not_configured",
    })
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // Calendar feed uses a token in the query string (?token=…) because calendar
  // apps (Google/Apple/Outlook) cannot send an Authorization header.
  if (req.method === "GET" && path === "/calendar/feed") {
    const qToken = url.searchParams.get("token") ?? ""
    const auth = await resolveToken(admin, qToken)
    if (!auth) {
      return fail(401, "Invalid or missing ?token= for the calendar feed.", { code: "unauthorized" })
    }
    return await handleCalendarFeed(admin, auth.userId)
  }

  const auth = await authenticate(admin, req)
  if (!auth) {
    return fail(401, "Invalid or missing token. Send 'Authorization: Bearer <token>'.", {
      code: "unauthorized",
      hint: "Create a token in the app: Settings → API for AI agents.",
    })
  }
  const ctx: Ctx = { admin, userId: auth.userId }
  const idempotencyKey = req.headers.get("Idempotency-Key") ?? req.headers.get("idempotency-key")

  // Parse JSON body for write methods.
  let body: any = {}
  if (req.method === "POST" || req.method === "PATCH") {
    try {
      const text = await req.text()
      body = text ? JSON.parse(text) : {}
    } catch {
      return fail(400, "Request body must be valid JSON", { code: "invalid_json" })
    }
  }

  try {
    const taskMatch = path.match(/^\/tasks\/([^/]+)$/)
    const restoreMatch = path.match(/^\/tasks\/([^/]+)\/restore$/)
    const boardMatch = path.match(/^\/boards\/([^/]+)$/)
    const labelMatch = path.match(/^\/labels\/([^/]+)$/)

    if (path === "/whoami" && req.method === "GET") return await handleWhoami(ctx, auth.tokenHash)
    if (path === "/summary" && req.method === "GET") return await handleSummary(ctx)
    if (path === "/stats" && req.method === "GET") return await handleStats(ctx, url)
    if (path === "/tasks" && req.method === "GET") return await handleListTasks(ctx, url)
    if (path === "/tasks/batch" && req.method === "POST") {
      return await withIdempotency(ctx, idempotencyKey, "POST /tasks/batch", () => handleBatchTasks(ctx, body))
    }
    if (path === "/tasks" && req.method === "POST") {
      return await withIdempotency(ctx, idempotencyKey, "POST /tasks", () => handleCreateTask(ctx, body))
    }
    if (restoreMatch && req.method === "POST") return await handleRestoreTask(ctx, restoreMatch[1])
    if (taskMatch && taskMatch[1] !== "batch" && req.method === "GET") return await handleGetTask(ctx, taskMatch[1])
    if (taskMatch && req.method === "PATCH") return await handleUpdateTask(ctx, taskMatch[1], body)
    if (taskMatch && req.method === "DELETE") return await handleDeleteTask(ctx, taskMatch[1], url)
    if (path === "/labels" && req.method === "GET") return await handleListLabels(ctx)
    if (path === "/labels" && req.method === "POST") {
      return await withIdempotency(ctx, idempotencyKey, "POST /labels", () => handleCreateLabel(ctx, body))
    }
    if (labelMatch && req.method === "PATCH") return await handleUpdateLabel(ctx, labelMatch[1], body)
    if (labelMatch && req.method === "DELETE") return await handleDeleteLabel(ctx, labelMatch[1])
    if (path === "/boards" && req.method === "GET") return await handleListBoards(ctx)
    if (path === "/boards" && req.method === "POST") {
      return await withIdempotency(ctx, idempotencyKey, "POST /boards", () => handleCreateBoard(ctx, body))
    }
    if (boardMatch && req.method === "PATCH") return await handleUpdateBoard(ctx, boardMatch[1], body)
    if (boardMatch && req.method === "DELETE") return await handleDeleteBoard(ctx, boardMatch[1])

    return fail(404, `No route for ${req.method} ${path}`, {
      code: "not_found",
      hint: "GET / for the list of available endpoints.",
    })
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : "Unexpected error", { code: "server_error" })
  }
})
