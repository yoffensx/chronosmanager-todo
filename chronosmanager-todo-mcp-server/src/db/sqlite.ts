import { DatabaseSync } from "node:sqlite";
import * as crypto from "crypto";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { DbClient } from "./types.js";

export class SqliteDbClient implements DbClient {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    console.error(`[SQLite] Connecting to database at: ${dbPath}`);
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA foreign_keys = ON;");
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
      boardId: "board_id",
      columnId: "column_id",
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

  async listSubtasks(taskId?: string) {
    let rows: any[];
    if (taskId) {
      rows = this.db
        .prepare("SELECT * FROM subtasks WHERE task_id = ? ORDER BY position")
        .all(taskId) as any[];
    } else {
      rows = this.db.prepare("SELECT * FROM subtasks ORDER BY position").all() as any[];
    }
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      done: !!row.done,
      position: row.position,
      dueDate: row.due_date,
    }));
  }

  async createSubtask(input: any) {
    const id = crypto.randomUUID();
    const stmt = this.db.prepare(`
      INSERT INTO subtasks (id, task_id, title, done, position, due_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.taskId,
      input.title,
      input.done ? 1 : 0,
      input.position ?? 0,
      input.dueDate || null
    );
    const row = this.db.prepare("SELECT * FROM subtasks WHERE id = ?").get(id) as any;
    return {
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      done: !!row.done,
      position: row.position,
      dueDate: row.due_date,
    };
  }

  async updateSubtask(id: string, patch: any) {
    const fields: string[] = [];
    const values: any[] = [];
    if (patch.title !== undefined) {
      fields.push("title = ?");
      values.push(patch.title);
    }
    if (patch.done !== undefined) {
      fields.push("done = ?");
      values.push(patch.done ? 1 : 0);
    }
    if (patch.position !== undefined) {
      fields.push("position = ?");
      values.push(patch.position);
    }
    if (patch.dueDate !== undefined) {
      fields.push("due_date = ?");
      values.push(patch.dueDate);
    }
    if (fields.length === 0) return;
    values.push(id);
    this.db
      .prepare(`UPDATE subtasks SET ${fields.join(", ")} WHERE id = ?`)
      .run(...values);
  }

  async deleteSubtask(id: string) {
    this.db.prepare("DELETE FROM subtasks WHERE id = ?").run(id);
  }

  async createLabel(input: any) {
    const id = crypto.randomUUID();
    const stmt = this.db.prepare(`
      INSERT INTO labels (id, name, color)
      VALUES (?, ?, ?)
    `);
    stmt.run(id, input.name, input.color);
    return this.db.prepare("SELECT * FROM labels WHERE id = ?").get(id);
  }

  async deleteLabel(id: string) {
    this.db.prepare("DELETE FROM labels WHERE id = ?").run(id);
  }

  async setTaskLabels(taskId: string, labelIds: string[]) {
    const deleteStmt = this.db.prepare("DELETE FROM task_labels WHERE task_id = ?");
    const insertStmt = this.db.prepare("INSERT INTO task_labels (task_id, label_id) VALUES (?, ?)");
    deleteStmt.run(taskId);
    for (const lid of labelIds) {
      insertStmt.run(taskId, lid);
    }
  }

  async listTemplates() {
    const rows = this.db.prepare("SELECT * FROM templates ORDER BY created_at").all();
    return rows.map((r: any) => ({
      ...r,
      payload: JSON.parse(r.payload),
    }));
  }

  async createTemplate(input: any) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO templates (id, name, kind, payload, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.name,
      input.kind,
      JSON.stringify(input.payload),
      now
    );
    const row = this.db.prepare("SELECT * FROM templates WHERE id = ?").get(id) as any;
    if (row) {
      row.payload = JSON.parse(row.payload);
    }
    return row;
  }

  async deleteTemplate(id: string) {
    this.db.prepare("DELETE FROM templates WHERE id = ?").run(id);
  }
}

// Locate SQLite default fallback directories
export function findDefaultSqlite(): string {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, "AppData/Roaming");
  const paths = [
    path.join(appData, "chronosmanager/todo.db"),
    path.join(appData, "Chronosmanager/todo.db"),
    path.join(appData, "com.kanbantodo.app/todo.db"),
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
