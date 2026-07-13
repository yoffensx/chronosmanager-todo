/**
 * Cloudflare Worker: one-way backup mirror Supabase -> D1.
 *
 * Supabase stays the primary database. This Worker runs on a daily cron,
 * reads every row from Supabase via the service-role REST API, and fully
 * replaces the contents of the D1 mirror. It never writes back to Supabase.
 *
 * Triggers:
 *   - Scheduled (cron)          -> automatic daily sync
 *   - GET  /status              -> last run info (no secret needed)
 *   - POST /sync?key=SECRET     -> manual sync (requires MIRROR_TRIGGER_SECRET)
 */

export interface Env {
  DB: D1Database
  SUPABASE_URL: string
  SUPABASE_SERVICE_ROLE_KEY: string
  MIRROR_TRIGGER_SECRET: string
}

/** Table config: source columns to copy, in schema order. */
interface TableSpec {
  name: string
  cols: string[]
  /** Columns that must be stored as INTEGER (0/1) in SQLite. */
  boolCols?: string[]
  /** Column used to order pagination (must be stable & indexed). */
  orderBy: string
}

const TABLES: TableSpec[] = [
  { name: "boards", orderBy: "id", cols: ["id", "name", "color", "position", "user_id", "created_at"] },
  { name: "columns", orderBy: "id", cols: ["id", "name", "board_id", "position", "user_id"] },
  { name: "labels", orderBy: "id", cols: ["id", "name", "color", "board_id", "user_id"] },
  {
    name: "tasks",
    orderBy: "id",
    boolCols: ["has_due_time"],
    cols: [
      "id", "title", "description", "column_id", "board_id", "user_id",
      "due_date", "due_end", "has_due_time", "priority", "position", "recurrence",
      "focus_seconds", "completed_at", "deleted_at", "archived_at", "created_at", "updated_at",
    ],
  },
  { name: "subtasks", orderBy: "id", boolCols: ["completed"], cols: ["id", "title", "task_id", "position", "completed", "user_id"] },
  { name: "task_labels", orderBy: "task_id", cols: ["task_id", "label_id"] },
  { name: "api_tokens", orderBy: "id", cols: ["id", "user_id", "token_prefix", "token_hash", "name", "last_used_at", "created_at"] },
]

const PAGE_SIZE = 1000
const INSERT_CHUNK = 50 // statements per D1 batch

/** Fetch all rows of a table from Supabase, paginated. */
async function fetchAll(env: Env, spec: TableSpec): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let offset = 0
  const select = spec.cols.join(",")

  while (true) {
    const url =
      `${env.SUPABASE_URL}/rest/v1/${spec.name}` +
      `?select=${encodeURIComponent(select)}` +
      `&order=${encodeURIComponent(spec.orderBy)}` +
      `&limit=${PAGE_SIZE}&offset=${offset}`

    const res = await fetch(url, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        Accept: "application/json",
      },
    })

    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Supabase fetch ${spec.name} failed: ${res.status} ${body.slice(0, 200)}`)
    }

    const page = (await res.json()) as Record<string, unknown>[]
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }

  return rows
}

/** Convert a Supabase row value to a D1-safe primitive. */
function toD1Value(spec: TableSpec, col: string, value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (spec.boolCols?.includes(col)) return value ? 1 : 0
  if (typeof value === "number") return value
  if (typeof value === "boolean") return value ? 1 : 0
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

/** Replace all rows of one table in D1 with the given source rows. */
async function replaceTable(env: Env, spec: TableSpec, rows: Record<string, unknown>[]): Promise<void> {
  const placeholders = spec.cols.map(() => "?").join(",")
  const insertSql = `INSERT INTO ${spec.name} (${spec.cols.join(",")}) VALUES (${placeholders})`

  // Clear the table first so deleted-in-Supabase rows disappear from the mirror.
  await env.DB.prepare(`DELETE FROM ${spec.name}`).run()

  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK)
    const stmts = chunk.map((row) =>
      env.DB.prepare(insertSql).bind(...spec.cols.map((c) => toD1Value(spec, c, row[c]))),
    )
    if (stmts.length > 0) await env.DB.batch(stmts)
  }
}

/** Run a full mirror sync across all tables. Returns per-table row counts. */
async function runSync(env: Env): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const spec of TABLES) {
    const rows = await fetchAll(env, spec)
    await replaceTable(env, spec, rows)
    counts[spec.name] = rows.length
  }

  await env.DB.prepare(
    `INSERT INTO mirror_meta (id, last_run_at, last_status, rows_by_table)
     VALUES (1, ?, 'ok', ?)
     ON CONFLICT(id) DO UPDATE SET last_run_at = excluded.last_run_at,
       last_status = excluded.last_status, rows_by_table = excluded.rows_by_table`,
  )
    .bind(new Date().toISOString(), JSON.stringify(counts))
    .run()

  return counts
}

async function recordFailure(env: Env, message: string): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO mirror_meta (id, last_run_at, last_status, rows_by_table)
       VALUES (1, ?, ?, '{}')
       ON CONFLICT(id) DO UPDATE SET last_run_at = excluded.last_run_at,
         last_status = excluded.last_status`,
    )
      .bind(new Date().toISOString(), `error: ${message}`.slice(0, 300))
      .run()
  } catch {
    // ignore bookkeeping failures
  }
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runSync(env).catch(async (err) => {
        await recordFailure(env, err instanceof Error ? err.message : String(err))
        throw err
      }),
    )
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)

    if (req.method === "GET" && url.pathname === "/status") {
      const row = await env.DB.prepare(
        `SELECT last_run_at, last_status, rows_by_table FROM mirror_meta WHERE id = 1`,
      ).first<{ last_run_at: string; last_status: string; rows_by_table: string }>()
      if (!row) return json({ ok: true, lastRun: null, message: "No sync has run yet." })
      return json({
        ok: true,
        lastRun: row.last_run_at,
        status: row.last_status,
        rows: JSON.parse(row.rows_by_table || "{}"),
      })
    }

    if (req.method === "POST" && url.pathname === "/sync") {
      if (url.searchParams.get("key") !== env.MIRROR_TRIGGER_SECRET) {
        return json({ ok: false, error: "unauthorized" }, 401)
      }
      try {
        const counts = await runSync(env)
        return json({ ok: true, rows: counts })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        await recordFailure(env, message)
        return json({ ok: false, error: message }, 500)
      }
    }

    return json(
      { ok: true, service: "d1-mirror", endpoints: ["GET /status", "POST /sync?key=SECRET"] },
    )
  },
}
