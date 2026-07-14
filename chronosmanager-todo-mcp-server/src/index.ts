import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Database from "better-sqlite3";
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

// Load environment variables from .env in the current directory or parent directory
dotenv.config();
dotenv.config({ path: path.join(process.cwd(), "../.env") });

// Define interfaces for our Unified DB Client
interface DbClient {
  listBoards(): Promise<any[]>;
  createBoard(input: {
    name: string;
    color?: string;
    position?: number;
  }): Promise<any>;
  listColumns(boardId?: string): Promise<any[]>;
  createColumn(input: {
    boardId: string;
    name: string;
    position?: number;
  }): Promise<any>;
  listTasks(columnId?: string): Promise<any[]>;
  createTask(input: {
    boardId: string;
    columnId: string;
    title: string;
    description?: string;
    priority?: "low" | "medium" | "high";
    dueDate?: string | null;
    hasDueTime?: boolean;
    dueEnd?: string | null;
    recurrence?: string;
    position?: number;
  }): Promise<any>;
  updateTask(id: string, patch: any): Promise<void>;
  deleteTask(id: string, hard?: boolean): Promise<void>;
  listLabels(): Promise<any[]>;
}

// 1. Supabase Implementation
class SupabaseDbClient implements DbClient {
  private client: SupabaseClient;
  private userId: string;

  constructor(url: string, anonKey: string, userId?: string) {
    this.client = createClient(url, anonKey);
    this.userId = userId || "00000000-0000-0000-0000-000000000000";
  }

  async listBoards() {
    const { data, error } = await this.client
      .from("boards")
      .select("*")
      .order("position");
    if (error) throw error;
    return data || [];
  }

  async createBoard(input: any) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const payload = {
      id,
      user_id: this.userId,
      name: input.name,
      color: input.color || "#4f46e5",
      position: input.position ?? 0,
      created_at: now,
    };
    const { data, error } = await this.client
      .from("boards")
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async listColumns(boardId?: string) {
    let query = this.client.from("columns").select("*").order("position");
    if (boardId) {
      query = query.eq("board_id", boardId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async createColumn(input: any) {
    const id = crypto.randomUUID();
    const payload = {
      id,
      board_id: input.boardId,
      user_id: this.userId,
      name: input.name,
      position: input.position ?? 0,
    };
    const { data, error } = await this.client
      .from("columns")
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async listTasks(columnId?: string) {
    let query = this.client.from("tasks").select("*").is("deleted_at", null).order("position");
    if (columnId) {
      query = query.eq("column_id", columnId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async createTask(input: any) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const payload = {
      id,
      board_id: input.boardId,
      column_id: input.columnId,
      user_id: this.userId,
      title: input.title,
      description: input.description || "",
      priority: input.priority || "medium",
      due_date: input.dueDate || null,
      has_due_time: !!input.hasDueTime,
      due_end: input.dueEnd || null,
      recurrence: input.recurrence || "none",
      position: input.position ?? 0,
      created_at: now,
      completed_at: null,
      archived_at: null,
      deleted_at: null,
    };

    const { data, error } = await this.client
      .from("tasks")
      .insert(payload)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async updateTask(id: string, patch: any) {
    const row: Record<string, any> = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.description !== undefined) row.description = patch.description;
    if (patch.priority !== undefined) row.priority = patch.priority;
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate;
    if (patch.hasDueTime !== undefined) row.has_due_time = patch.hasDueTime;
    if (patch.dueEnd !== undefined) row.due_end = patch.dueEnd;
    if (patch.recurrence !== undefined) row.recurrence = patch.recurrence;
    if (patch.position !== undefined) row.position = patch.position;
    if (patch.completedAt !== undefined) row.completed_at = patch.completedAt;
    if (patch.archivedAt !== undefined) row.archived_at = patch.archivedAt;
    if (patch.deletedAt !== undefined) row.deleted_at = patch.deletedAt;

    const { error } = await this.client
      .from("tasks")
      .update(row)
      .eq("id", id);
    if (error) throw error;
  }

  async deleteTask(id: string, hard = false) {
    if (hard) {
      const { error } = await this.client.from("tasks").delete().eq("id", id);
      if (error) throw error;
    } else {
      await this.updateTask(id, { deletedAt: new Date().toISOString() });
    }
  }

  async listLabels() {
    const { data, error } = await this.client.from("labels").select("*");
    if (error) throw error;
    return data || [];
  }
}

// 2. SQLite Implementation
class SqliteDbClient implements DbClient {
  private db: Database.Database;

  constructor(dbPath: string) {
    console.error(`[SQLite] Connecting to database at: ${dbPath}`);
    this.db = new Database(dbPath);
    this.db.pragma("foreign_keys = ON");
  }

  async listBoards() {
    return this.db.prepare("SELECT * FROM boards ORDER BY position").all();
  }

  async createBoard(input: any) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO boards (id, name, color, position, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(id, input.name, input.color || "#4f46e5", input.position ?? 0, now);
    return this.db.prepare("SELECT * FROM boards WHERE id = ?").get(id);
  }

  async listColumns(boardId?: string) {
    if (boardId) {
      return this.db
        .prepare("SELECT * FROM columns WHERE board_id = ? ORDER BY position")
        .all(boardId);
    }
    return this.db.prepare("SELECT * FROM columns ORDER BY position").all();
  }

  async createColumn(input: any) {
    const id = crypto.randomUUID();
    const stmt = this.db.prepare(`
      INSERT INTO columns (id, board_id, name, position)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(id, input.boardId, input.name, input.position ?? 0);
    return this.db.prepare("SELECT * FROM columns WHERE id = ?").get(id);
  }

  async listTasks(columnId?: string) {
    if (columnId) {
      return this.db
        .prepare("SELECT * FROM tasks WHERE column_id = ? AND deleted_at IS NULL ORDER BY position")
        .all(columnId);
    }
    return this.db.prepare("SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY position").all();
  }

  async createTask(input: any) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO tasks (
        id, board_id, column_id, title, description, priority, 
        due_date, has_due_time, due_end, recurrence, position, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.boardId,
      input.columnId,
      input.title,
      input.description || "",
      input.priority || "medium",
      input.dueDate || null,
      input.hasDueTime ? 1 : 0,
      input.dueEnd || null,
      input.recurrence || "none",
      input.position ?? 0,
      now
    );

    return this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
  }

  async updateTask(id: string, patch: any) {
    const fields: string[] = [];
    const values: any[] = [];

    const map: Record<string, string> = {
      title: "title",
      description: "description",
      priority: "priority",
      dueDate: "due_date",
      hasDueTime: "has_due_time",
      dueEnd: "due_end",
      recurrence: "recurrence",
      position: "position",
      completedAt: "completed_at",
      archivedAt: "archived_at",
      deletedAt: "deleted_at",
    };

    for (const [k, col] of Object.entries(map)) {
      if (patch[k] !== undefined) {
        fields.push(`${col} = ?`);
        let val = patch[k];
        if (k === "hasDueTime") val = val ? 1 : 0;
        values.push(val);
      }
    }

    if (fields.length === 0) return;

    values.push(id);
    this.db
      .prepare(`UPDATE tasks SET ${fields.join(", ")} WHERE id = ?`)
      .run(...values);
  }

  async deleteTask(id: string, hard = false) {
    if (hard) {
      this.db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
    } else {
      await this.updateTask(id, { deletedAt: new Date().toISOString() });
    }
  }

  async listLabels() {
    return this.db.prepare("SELECT * FROM labels").all();
  }
}

// Locate SQLite default fallback directories
function findDefaultSqlite(): string {
  const home = os.homedir();
  const paths = [
    path.join(home, ".config/com.kanbantodo.app/todo.db"), // Tauri default on Linux (com.kanbantodo.app identifier)
    path.join(home, ".config/chronosmanager/todo.db"),     // Electron default on Linux
    path.join(home, ".local/share/com.chronosmanager.todo/todo.db"), 
    path.join(home, ".config/Chronosmanager/chronosmanager.db"),
    path.join(home, "Library/Application Support/com.kanbantodo.app/todo.db"), 
    path.join(home, "Library/Application Support/chronosmanager/todo.db"),
    path.join(home, "Library/Application Support/com.chronosmanager.todo/todo.db"), 
    path.join(home, "Library/Application Support/Chronosmanager/chronosmanager.db"),
    path.join(process.cwd(), "todo.db"),
    path.join(process.cwd(), "chronosmanager.db"),
  ];

  for (const p of paths) {
    if (fs.existsSync(p)) return p;
  }
  return paths[0]; // fallback
}

// Instantiate DB Client based on environment
let dbClient: DbClient;

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_KEY;
const supabaseUserId = process.env.VITE_SUPABASE_USER_ID || process.env.SUPABASE_USER_ID;

if (process.env.SQLITE_PATH) {
  console.error(`[MCP] Explicit SQLITE_PATH provided, using local database: ${process.env.SQLITE_PATH}`);
  const sqlitePath = process.env.SQLITE_PATH;
  const dir = path.dirname(sqlitePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  dbClient = new SqliteDbClient(sqlitePath);
} else if (supabaseUrl && supabaseKey) {
  console.error("[MCP] Initializing Supabase cloud sync DB client...");
  dbClient = new SupabaseDbClient(supabaseUrl, supabaseKey, supabaseUserId);
} else {
  const sqlitePath = findDefaultSqlite();
  console.error(`[MCP] Initializing local SQLite DB client at: ${sqlitePath}...`);
  // Ensure directory exists
  const dir = path.dirname(sqlitePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  dbClient = new SqliteDbClient(sqlitePath);
}

// Create MCP Server
const server = new Server(
  {
    name: "chronosmanager-todo-mcp-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Register Tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "list_boards",
        description: "Retrieve all Kanban boards",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "create_board",
        description: "Create a new Kanban board",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "The name of the board" },
            color: { type: "string", description: "Color hex code or class name (optional)" },
            position: { type: "number", description: "Position index for sorting (optional)" },
          },
          required: ["name"],
        },
      },
      {
        name: "list_columns",
        description: "Retrieve columns. Optionally filter by board ID.",
        inputSchema: {
          type: "object",
          properties: {
            boardId: {
              type: "string",
              description: "Optional board ID to filter columns",
            },
          },
        },
      },
      {
        name: "create_column",
        description: "Create a new Kanban column under a board",
        inputSchema: {
          type: "object",
          properties: {
            boardId: { type: "string", description: "The board ID to place this column in" },
            name: { type: "string", description: "The name of the column" },
            position: { type: "number", description: "Sorting position (optional)" },
          },
          required: ["boardId", "name"],
        },
      },
      {
        name: "list_tasks",
        description: "Retrieve active tasks. Optionally filter by column ID.",
        inputSchema: {
          type: "object",
          properties: {
            columnId: {
              type: "string",
              description: "Optional column ID to filter tasks",
            },
          },
        },
      },
      {
        name: "create_task",
        description: "Create a new task on a board under a column.",
        inputSchema: {
          type: "object",
          properties: {
            boardId: { type: "string", description: "The board ID" },
            columnId: { type: "string", description: "The column ID" },
            title: { type: "string", description: "The task title" },
            description: { type: "string", description: "Optional description / Markdown notes" },
            priority: {
              type: "string",
              enum: ["low", "medium", "high"],
              description: "Task priority (default: medium)",
            },
            dueDate: { type: "string", description: "Optional start/due ISO datetime (e.g. 2026-07-20T12:00:00.000Z)" },
            hasDueTime: { type: "boolean", description: "Whether the task has a specific time associated with due date" },
            dueEnd: { type: "string", description: "Optional end ISO datetime" },
            recurrence: {
              type: "string",
              enum: ["none", "daily", "weekly", "monthly"],
              description: "Recurrence pattern",
            },
            position: { type: "number", description: "Position index for sorting" },
          },
          required: ["boardId", "columnId", "title"],
        },
      },
      {
        name: "update_task",
        description: "Update an existing task's fields.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The task ID to update" },
            boardId: { type: "string", description: "Move task to another board" },
            columnId: { type: "string", description: "Move task to another column" },
            title: { type: "string", description: "Update title" },
            description: { type: "string", description: "Update description" },
            priority: { type: "string", enum: ["low", "medium", "high"] },
            dueDate: { type: "string", nullable: true },
            hasDueTime: { type: "boolean" },
            dueEnd: { type: "string", nullable: true },
            recurrence: { type: "string", enum: ["none", "daily", "weekly", "monthly"] },
            position: { type: "number" },
            completedAt: { type: "string", nullable: true, description: "Set completion ISO datetime (or null to reopen)" },
            archivedAt: { type: "string", nullable: true, description: "Set archive ISO datetime (or null to unarchive)" },
            deletedAt: { type: "string", nullable: true, description: "Set deletion ISO datetime (or null to restore)" },
          },
          required: ["id"],
        },
      },
      {
        name: "delete_task",
        description: "Delete a task by ID. Performs a soft delete by default.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "The task ID to delete" },
            hardDelete: { type: "boolean", description: "Set to true to physically purge from the database" },
          },
          required: ["id"],
        },
      },
      {
        name: "list_labels",
        description: "Retrieve all task labels",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
});

// Call Tools Handler
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "list_boards": {
        const boards = await dbClient.listBoards();
        return {
          content: [{ type: "text", text: JSON.stringify(boards, null, 2) }],
        };
      }

      case "create_board": {
        const board = await dbClient.createBoard(args as any);
        return {
          content: [
            {
              type: "text",
              text: `Successfully created board: ${JSON.stringify(board, null, 2)}`,
            },
          ],
        };
      }

      case "list_columns": {
        const { boardId } = (args || {}) as { boardId?: string };
        const columns = await dbClient.listColumns(boardId);
        return {
          content: [{ type: "text", text: JSON.stringify(columns, null, 2) }],
        };
      }

      case "create_column": {
        const col = await dbClient.createColumn(args as any);
        return {
          content: [
            {
              type: "text",
              text: `Successfully created column: ${JSON.stringify(col, null, 2)}`,
            },
          ],
        };
      }

      case "list_tasks": {
        const { columnId } = (args || {}) as { columnId?: string };
        const tasks = await dbClient.listTasks(columnId);
        return {
          content: [{ type: "text", text: JSON.stringify(tasks, null, 2) }],
        };
      }

      case "create_task": {
        const task = await dbClient.createTask(args as any);
        return {
          content: [
            {
              type: "text",
              text: `Successfully created task: ${JSON.stringify(task, null, 2)}`,
            },
          ],
        };
      }

      case "update_task": {
        const { id, ...patch } = args as { id: string; [key: string]: any };
        await dbClient.updateTask(id, patch);
        return {
          content: [{ type: "text", text: `Successfully updated task ${id}` }],
        };
      }

      case "delete_task": {
        const { id, hardDelete } = args as { id: string; hardDelete?: boolean };
        await dbClient.deleteTask(id, !!hardDelete);
        return {
          content: [
            {
              type: "text",
              text: `Successfully deleted task ${id} (hard: ${!!hardDelete})`,
            },
          ],
        };
      }

      case "list_labels": {
        const labels = await dbClient.listLabels();
        return {
          content: [{ type: "text", text: JSON.stringify(labels, null, 2) }],
        };
      }

      default:
        throw new McpError(
          ErrorCode.MethodNotFound,
          `Unknown tool: ${name}`
        );
    }
  } catch (error: any) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Error executing tool '${name}': ${error.message || error}`,
        },
      ],
    };
  }
});

// Start Stdio Server transport
async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Chronosmanager MCP Server running on stdio");
}

run().catch((error) => {
  console.error("Fatal error running MCP Server:", error);
  process.exit(1);
});
