/**
 * Machine-readable description of the agent-api surface. Served at `GET /`
 * so an external LLM can discover capabilities before making calls, and used
 * to generate an OpenAPI 3.1 spec at `GET /openapi.json` for tool-calling.
 */

export const MANIFEST = {
  name: "kanban-agent-api",
  version: "1.3.0",
  description:
    "AI-friendly REST API for a Kanban/Todo app. Reference boards, columns and labels by NAME (not UUID); missing labels are auto-created and a missing board/column falls back to the first one. Responses use the envelope { ok, data } or { ok, error }. Endpoints also work under a /v1 prefix.",
  auth: {
    type: "bearer",
    header: "Authorization: Bearer <token>",
    note: "Create a personal token in the app under Settings → API for AI agents.",
  },
  conventions: {
    versioning: "All paths work with or without a leading /v1 (e.g. /v1/tasks).",
    idempotency:
      "Send an 'Idempotency-Key' header on POST requests. A repeat with the same key returns the original result (idempotentReplay: true) instead of creating a duplicate.",
    errors:
      "Errors return { ok: false, error: { status, message, code, hint? } }. Branch on the stable 'code' (e.g. task_not_found, validation_error, no_boards, unauthorized).",
    pagination:
      "GET /tasks returns { items, nextCursor, total }. Pass ?cursor=<nextCursor> to fetch the next page; nextCursor is null on the last page.",
  },
  enums: {
    priority: {
      values: ["low", "medium", "high"],
      accepts:
        "Case-insensitive synonyms: high|urgent|important|срочно|важно|1 → high; medium|normal|средний|2 → medium; low|низкий|3 → low.",
    },
    status: ["active", "completed", "archived", "all"],
    due: {
      filter: ["today", "week", "overdue"],
      input:
        "Flexible: ISO ('2025-07-20' or '2025-07-20T15:00:00Z'), 'today'/'сегодня', 'tomorrow'/'завтра', '+2d', '+1w', 'in 3 days', 'next monday'. Date-only anchors to 12:00 UTC.",
    },
    repeat: {
      input:
        "String ('daily'|'weekly'|'monthly', RU synonyms accepted) or object { freq, interval? (every N units), days? (weekday names/numbers for daily/weekly), end? (date expression), count? (max repetitions) }. Send null to stop repeating.",
      example: { freq: "weekly", interval: 2, days: ["mon", "wed"], end: "2026-12-31", count: 10 },
    },
  },
  endpoints: [
    { method: "GET", path: "/", auth: false, summary: "This manifest." },
    { method: "GET", path: "/openapi.json", auth: false, summary: "OpenAPI 3.1 spec." },
    {
      method: "GET",
      path: "/whoami",
      summary: "Identify the token owner and return counts (boards, labels, tasks) and scopes.",
    },
    {
      method: "GET",
      path: "/summary",
      summary:
        "Day-planner snapshot in one call: counts (active, overdue, dueToday, dueThisWeek, completedToday) plus the actual overdue/today/this-week items with board/column names. Ideal first call for 'what's on my plate?'.",
    },
    {
      method: "GET",
      path: "/stats",
      summary:
        "Productivity analytics: lifetime + today/week/month completion counts, current & longest daily streak, a per-day completion series (?days=N, default 30, max 365), focus minutes, and active-task breakdowns by priority and board.",
      query: { days: "size of the completion series window (1-365, default 30)" },
    },
    {
      method: "GET",
      path: "/calendar/feed",
      auth: false,
      summary:
        "iCal (.ics) feed of all tasks with a due date, for subscribing from Google/Apple/Outlook. Auth via ?token=<token> in the URL (calendar apps cannot send headers).",
      query: { token: "personal API token" },
    },
    {
      method: "GET",
      path: "/boards",
      summary: "List boards with their columns, plus all label names.",
    },
    {
      method: "POST",
      path: "/boards",
      summary: "Create a board.",
      body: { name: "string (required)", color: "string hex (optional)", columns: "string[] (optional, default To Do/Doing/Done)" },
    },
    {
      method: "PATCH",
      path: "/boards/{id}",
      summary: "Rename or recolor a board.",
      body: { name: "string (optional)", color: "string hex (optional)" },
    },
    {
      method: "DELETE",
      path: "/boards/{id}",
      summary: "Delete a board and ALL its columns and tasks (permanent). Returns { deleted, tasksRemoved }.",
    },
    {
      method: "GET",
      path: "/labels",
      summary: "List all labels with their ids and colors.",
    },
    {
      method: "POST",
      path: "/labels",
      summary: "Create a label (idempotent by name — returns the existing one if the name already exists).",
      body: { name: "string (required)", color: "string hex (optional, auto-assigned)" },
    },
    {
      method: "PATCH",
      path: "/labels/{id}",
      summary: "Rename or recolor a label. The new name propagates to every task carrying it.",
      body: { name: "string (optional)", color: "string hex (optional)" },
    },
    {
      method: "DELETE",
      path: "/labels/{id}",
      summary: "Delete a label and detach it from all tasks.",
    },
    {
      method: "GET",
      path: "/tasks",
      summary: "List/search tasks. Returns { items, nextCursor, total }.",
      query: {
        status: "active | completed | archived | all (default active)",
        q: "free-text search over title/description",
        board: "board name",
        label: "label name",
        priority: "priority synonym",
        due: "today | week | overdue",
        sort: "position | due | priority | created (default position)",
        limit: "page size (default 100, max 500)",
        cursor: "opaque cursor from a previous response's nextCursor",
      },
    },
    { method: "GET", path: "/tasks/{id}", summary: "Get one task with labels and subtasks." },
    {
      method: "POST",
      path: "/tasks/batch",
      summary:
        "Create up to 50 tasks in one request. Body is an array of task objects (or { tasks: [...] }). Returns per-item results. Supports the Idempotency-Key header.",
      example: { tasks: [{ title: "Купить молоко" }, { title: "Купить хлеб", due: "tomorrow" }] },
    },
    {
      method: "POST",
      path: "/tasks",
      summary: "Create a task. Only 'title' is required.",
      body: {
        title: "string (required)",
        description: "string",
        priority: "priority synonym",
        board: "board name or id (default: first board)",
        column: "column name or id (default: first column)",
        due: "flexible due-date expression",
        labels: "string[] or comma-separated string (auto-created)",
        subtasks: "string[] (or [{title}])",
        repeat: "recurrence spec (see enums.repeat), e.g. 'daily' or { freq: 'weekly', days: ['mon','fri'] }",
        completed: "boolean",
      },
      example: {
        title: "Позвонить клиенту",
        due: "tomorrow",
        priority: "срочно",
        labels: ["Работа", "Звонки"],
        subtasks: ["Подготовить вопросы", "Записать итоги"],
        repeat: { freq: "weekly", days: ["tue"] },
      },
    },
    {
      method: "PATCH",
      path: "/tasks/{id}",
      summary: "Update a task. Send only the fields to change.",
      body: {
        title: "string",
        description: "string",
        priority: "priority synonym",
        due: "flexible expression, or null to clear",
        column: "move to column by name/id",
        complete: "boolean (mark done / undone)",
        archive: "boolean",
        labels: "string[] replaces all labels",
        repeat: "recurrence spec, or null to stop repeating",
        addSubtasks: "string[] append new subtasks",
        completeSubtasks: "string[] mark matching subtasks done (by id or title substring; '*' = all)",
        reopenSubtasks: "string[] mark matching subtasks not done",
        removeSubtasks: "string[] delete matching subtasks",
      },
    },
    {
      method: "DELETE",
      path: "/tasks/{id}",
      summary: "Delete a task (soft by default; ?hard=true removes permanently).",
    },
    {
      method: "POST",
      path: "/tasks/{id}/restore",
      summary: "Restore a soft-deleted task (undo a soft DELETE). Returns the restored task.",
    },
  ],
} as const

/** Build a minimal but valid OpenAPI 3.1 document for tool-calling clients. */
export function buildOpenApi(serverUrl: string) {
  const taskSchema = {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      priority: { type: "string", enum: ["low", "medium", "high"] },
      boardId: { type: "string" },
      columnId: { type: "string" },
      boardName: { type: ["string", "null"] },
      columnName: { type: ["string", "null"] },
      dueDate: { type: ["string", "null"], format: "date-time" },
      hasDueTime: { type: "boolean" },
      dueEnd: { type: ["string", "null"], format: "date-time" },
      completed: { type: "boolean" },
      archived: { type: "boolean" },
      labels: { type: "array", items: { type: "string" } },
      repeat: {
        type: ["object", "null"],
        properties: {
          freq: { type: "string", enum: ["daily", "weekly", "monthly"] },
          interval: { type: "integer" },
          days: { type: "array", items: { type: "integer" } },
          end: { type: ["string", "null"] },
          count: { type: ["integer", "null"] },
        },
      },
      subtasks: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "string" }, title: { type: "string" }, done: { type: "boolean" } },
        },
      },
    },
  }

  const createTaskBody = {
    type: "object",
    required: ["title"],
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      priority: { type: "string", description: "low|medium|high or synonyms (urgent, срочно, 1…)" },
      board: { type: "string", description: "Board name or id (default: first board)" },
      column: { type: "string", description: "Column name or id (default: first column)" },
      due: { type: "string", description: "ISO, 'today', 'tomorrow', '+2d', 'next monday'…" },
      labels: { type: "array", items: { type: "string" }, description: "Auto-created if missing" },
      subtasks: { type: "array", items: { type: "string" } },
      repeat: {
        description: "Recurrence: 'daily'|'weekly'|'monthly' or { freq, interval?, days?, end?, count? }",
        oneOf: [{ type: "string" }, { type: "object" }],
      },
      completed: { type: "boolean" },
    },
  }

  const updateTaskBody = {
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      priority: { type: "string" },
      due: { type: ["string", "null"] },
      column: { type: "string" },
      complete: { type: "boolean" },
      archive: { type: "boolean" },
      labels: { type: "array", items: { type: "string" } },
      repeat: {
        description: "Recurrence spec, or null to stop repeating",
        oneOf: [{ type: "string" }, { type: "object" }, { type: "null" }],
      },
      addSubtasks: { type: "array", items: { type: "string" } },
      completeSubtasks: { type: "array", items: { type: "string" }, description: "ids or title substrings; '*' = all" },
      reopenSubtasks: { type: "array", items: { type: "string" } },
      removeSubtasks: { type: "array", items: { type: "string" } },
    },
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Kanban Agent API",
      version: MANIFEST.version,
      description: MANIFEST.description,
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      schemas: { Task: taskSchema },
    },
    paths: {
      "/whoami": {
        get: { operationId: "whoami", summary: "Identify the token owner and counts", responses: { "200": { description: "OK" } } },
      },
      "/summary": {
        get: {
          operationId: "getSummary",
          summary: "Day-planner snapshot: counts + overdue/today/this-week task lists",
          responses: { "200": { description: "OK" } },
        },
      },
      "/stats": {
        get: {
          operationId: "getStats",
          summary: "Productivity analytics: completion counts, streaks, per-day series, breakdowns",
          parameters: [{ name: "days", in: "query", schema: { type: "integer" }, description: "Series window (1-365, default 30)" }],
          responses: { "200": { description: "OK" } },
        },
      },
      "/labels": {
        get: { operationId: "listLabels", summary: "List labels", responses: { "200": { description: "OK" } } },
        post: {
          operationId: "createLabel",
          summary: "Create a label (idempotent by name)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: { name: { type: "string" }, color: { type: "string" } },
                },
              },
            },
          },
          responses: { "201": { description: "Created" } },
        },
      },
      "/labels/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        patch: {
          operationId: "updateLabel",
          summary: "Rename or recolor a label",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", properties: { name: { type: "string" }, color: { type: "string" } } },
              },
            },
          },
          responses: { "200": { description: "Updated" } },
        },
        delete: { operationId: "deleteLabel", summary: "Delete a label", responses: { "200": { description: "Deleted" } } },
      },
      "/boards/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        patch: {
          operationId: "updateBoard",
          summary: "Rename or recolor a board",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", properties: { name: { type: "string" }, color: { type: "string" } } },
              },
            },
          },
          responses: { "200": { description: "Updated" } },
        },
        delete: {
          operationId: "deleteBoard",
          summary: "Delete a board and all its columns and tasks",
          responses: { "200": { description: "Deleted" } },
        },
      },
      "/tasks/{id}/restore": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        post: {
          operationId: "restoreTask",
          summary: "Restore a soft-deleted task",
          responses: { "200": { description: "Restored task" } },
        },
      },
      "/calendar/feed": {
        get: {
          operationId: "calendarFeed",
          summary: "iCal feed of tasks with due dates (subscribe from Google/Apple/Outlook)",
          security: [],
          parameters: [{ name: "token", in: "query", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "text/calendar (.ics)" } },
        },
      },
      "/tasks/batch": {
        post: {
          operationId: "createTasksBatch",
          summary: "Create up to 50 tasks in one request",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  oneOf: [
                    { type: "array", items: createTaskBody },
                    { type: "object", properties: { tasks: { type: "array", items: createTaskBody } } },
                  ],
                },
              },
            },
          },
          responses: { "201": { description: "Per-item results: { created, failed, results }" } },
        },
      },
      "/boards": {
        get: { operationId: "listBoards", summary: "List boards, columns and labels", responses: { "200": { description: "OK" } } },
        post: {
          operationId: "createBoard",
          summary: "Create a board",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: {
                    name: { type: "string" },
                    color: { type: "string" },
                    columns: { type: "array", items: { type: "string" } },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created" } },
        },
      },
      "/tasks": {
        get: {
          operationId: "listTasks",
          summary: "List or search tasks",
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["active", "completed", "archived", "all"] } },
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "board", in: "query", schema: { type: "string" } },
            { name: "label", in: "query", schema: { type: "string" } },
            { name: "priority", in: "query", schema: { type: "string" } },
            { name: "due", in: "query", schema: { type: "string", enum: ["today", "week", "overdue"] } },
            { name: "sort", in: "query", schema: { type: "string", enum: ["position", "due", "priority", "created"] } },
            { name: "limit", in: "query", schema: { type: "integer" } },
            { name: "cursor", in: "query", schema: { type: "string" }, description: "Opaque pagination cursor" },
          ],
          responses: { "200": { description: "Paginated list: { items, nextCursor, total }" } },
        },
        post: {
          operationId: "createTask",
          summary: "Create a task",
          requestBody: { required: true, content: { "application/json": { schema: createTaskBody } } },
          responses: { "200": { description: "Created task" } },
        },
      },
      "/tasks/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        get: { operationId: "getTask", summary: "Get a task", responses: { "200": { description: "OK" } } },
        patch: {
          operationId: "updateTask",
          summary: "Update a task",
          requestBody: { required: true, content: { "application/json": { schema: updateTaskBody } } },
          responses: { "200": { description: "Updated task" } },
        },
        delete: {
          operationId: "deleteTask",
          summary: "Delete a task",
          parameters: [{ name: "hard", in: "query", schema: { type: "boolean" } }],
          responses: { "200": { description: "Deleted" } },
        },
      },
    },
  }
}
