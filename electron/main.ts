import { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage } from "electron"
import { fileURLToPath } from "node:url"
import path from "node:path"
import fs from "node:fs"
import Database from "better-sqlite3"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ └─┬ dist-electron
// │   ├── main.js
// │   └── preload.js
//
process.env.DIST = path.join(__dirname, "../dist")
process.env.VITE_PUBLIC = app.isPackaged ? process.env.DIST : path.join(process.env.DIST, "../public")

let win: BrowserWindow | null = null
let tray: Tray | null = null
let db: any = null

const isDev = !app.isPackaged

function getAppIcon(): string | undefined {
  const candidates = [
    path.join(process.env.VITE_PUBLIC!, "favicon.ico"),
    path.join(process.env.VITE_PUBLIC!, "icon.ico"),
    path.join(process.env.DIST!, "favicon.ico"),
    path.join(process.env.DIST!, "icon.ico"),
    path.join(__dirname, "../src-tauri/icons/icon.ico"),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return undefined
}

function createWindow() {
  const iconPath = getAppIcon()
  win = new BrowserWindow({
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: true,
  })

  // Enable F12/Ctrl+Shift+I to toggle devtools in production
  win.webContents.on("before-input-event", (event, input) => {
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      win?.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  // Test active push message to Renderer-process.
  win.webContents.on("did-finish-load", () => {
    win?.webContents.send("main-process-message", new Date().toLocaleString())
    win?.show()
    win?.focus()
  })

  if (isDev) {
    win.loadURL("http://localhost:3000")
  } else {
    win.loadFile(path.join(process.env.DIST!, "index.html"))
  }

  // P0: лимит навигации/окон — только локальный bundle и dev-localhost.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!(url.startsWith("file://") || url.startsWith("http://localhost:3000"))) {
      event.preventDefault();
    }
  });

  win.on("close", (event) => {    // On Linux, GNOME often lacks a tray, so we exit normally on window close.
    // On other platforms (Windows, macOS), we hide the window instead of quitting.
    if (process.platform !== "linux") {
      event.preventDefault()
      win?.hide()
    }
  })
}

// System Tray Setup
function createTray() {
  const iconPath = getAppIcon()
  if (!iconPath) {
    return
  }
  const trayIcon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
  tray = new Tray(trayIcon)

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Открыть",
      click: () => {
        win?.show()
        win?.focus()
      },
    },
    {
      label: "Выход",
      click: () => {
        app.exit(0)
      },
    },
  ])

  tray.setToolTip("Chronosmanager")
  tray.setContextMenu(contextMenu)

  tray.on("click", () => {
    win?.show()
    win?.focus()
  })
}

// Database implementation
function getDbPath(filename: string): string {
  const userDataPath = app.getPath("userData")
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true })
  }
  return path.join(userDataPath, filename)
}

function initDb(dbPath: string) {
  if (db) return

  db = new Database(dbPath)
  db.pragma("foreign_keys = ON")

  // Check if we need to run migrations.
  // In Tauri, the migration was loaded from migrations/0001_init.sql
  // We can locate the migration file or embed it. Let's look for it in the workspace or app resources.
  let migrationSql = ""
  const workspaceMigrationPath = path.join(__dirname, "../src-tauri/migrations/0001_init.sql")
  const packagedMigrationPath = path.join(process.env.VITE_PUBLIC!, "migrations/0001_init.sql")

  if (fs.existsSync(workspaceMigrationPath)) {
    migrationSql = fs.readFileSync(workspaceMigrationPath, "utf-8")
  } else if (fs.existsSync(packagedMigrationPath)) {
    migrationSql = fs.readFileSync(packagedMigrationPath, "utf-8")
  } else {
    // Embedded fallback migration in case the file is missing
    migrationSql = `
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS boards (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        color      TEXT NOT NULL,
        position   INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS columns (
        id       TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        name     TEXT NOT NULL,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id                  TEXT PRIMARY KEY,
        column_id           TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
        board_id            TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        title               TEXT NOT NULL,
        description         TEXT NOT NULL DEFAULT '',
        priority            TEXT NOT NULL DEFAULT 'medium',
        due_date            TEXT,
        position            INTEGER NOT NULL,
        created_at          TEXT NOT NULL,
        completed_at        TEXT,
        has_due_time        INTEGER NOT NULL DEFAULT 0,
        recurrence          TEXT NOT NULL DEFAULT 'none',
        archived_at         TEXT,
        deleted_at          TEXT,
        focus_seconds       INTEGER NOT NULL DEFAULT 0,
        due_end             TEXT,
        recurrence_days     TEXT NOT NULL DEFAULT '[]',
        recurrence_interval INTEGER NOT NULL DEFAULT 1,
        recurrence_end      TEXT,
        recurrence_count    INTEGER
      );
      CREATE TABLE IF NOT EXISTS labels (
        id    TEXT PRIMARY KEY,
        name  TEXT NOT NULL,
        color TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS task_labels (
        task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
        PRIMARY KEY (task_id, label_id)
      );
      CREATE TABLE IF NOT EXISTS subtasks (
        id       TEXT PRIMARY KEY,
        task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title    TEXT NOT NULL,
        done     INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL,
        due_date TEXT
      );
      CREATE TABLE IF NOT EXISTS calendars (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        source TEXT NOT NULL,
        url TEXT,
        google_calendar_id TEXT,
        last_synced_at TEXT
      );
      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        start TEXT NOT NULL,
        "end" TEXT,
        all_day INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('task', 'board')),
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_columns_board ON columns(board_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_column ON tasks(column_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks(board_id);
      CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);
      CREATE INDEX IF NOT EXISTS idx_calendar_events_calendar ON calendar_events(calendar_id);
      CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events(start);
    `
  }

  // Execute migrations as a single transaction/exec block
  db.exec(migrationSql)
}

// IPC Handlers: типизированные команды Chronos (Фаза 8); raw-SQL закрыт по умолчанию.
// Одинаковая валидация main+MCP; транзакция на привилегированной стороне.
function assertRenderer(event: Electron.IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url || event.sender.getURL?.() || "";
  if (url && !(url.startsWith("file://") || url.startsWith("http://localhost:3000"))) {
    throw new Error(`IPC denied for frame: ${url}`);
  }
}

const ALLOW_RAW_SQL = process.env.CHRONOS_ALLOW_RAW_SQL === "1";

type ChronosOp =
  | { op: "list-boards" }
  | { op: "list-columns"; boardId: string }
  | { op: "list-tasks"; boardId: string; columnId?: string }
  | { op: "create-task"; boardId: string; columnId: string; title: string; description?: string; priority?: string }
  | { op: "move-task"; id: string; columnId: string; expectedRevision?: number }
  | { op: "finalize-task"; id: string; summary?: string };

function validateOp(arg: any): ChronosOp {
  if (!arg || typeof arg.op !== "string") throw new Error("bad op");
  if (arg.op === "list-boards") return { op: "list-boards" };
  if (arg.op === "list-columns" && typeof arg.boardId === "string") return arg;
  if (arg.op === "list-tasks" && typeof arg.boardId === "string") return arg;
  if (arg.op === "create-task" && typeof arg.boardId === "string" && typeof arg.columnId === "string" && typeof arg.title === "string" && arg.title.length > 0 && arg.title.length <= 500) return arg;
  if (arg.op === "move-task" && typeof arg.id === "string" && typeof arg.columnId === "string") {
    if (arg.expectedRevision !== undefined && !Number.isInteger(arg.expectedRevision)) throw new Error("bad revision");
    return arg;
  }
  if (arg.op === "finalize-task" && typeof arg.id === "string") return arg;
  throw new Error(`validation failed for op: ${arg.op}`);
}

ipcMain.handle("chronos-op", (event, arg: ChronosOp) => {
  assertRenderer(event);
  if (!db) throw new Error("Database not loaded");
  const v = validateOp(arg);
  if (v.op === "list-boards") return db.prepare("SELECT * FROM boards ORDER BY position").all();
  if (v.op === "list-columns") return db.prepare("SELECT * FROM columns WHERE board_id = ? ORDER BY position").all(v.boardId);
  if (v.op === "list-tasks") {
    if (v.columnId) return db.prepare("SELECT * FROM tasks WHERE board_id = ? AND column_id = ? ORDER BY position").all(v.boardId, v.columnId);
    return db.prepare("SELECT * FROM tasks WHERE board_id = ? ORDER BY position").all(v.boardId);
  }
  if (v.op === "create-task") {
    const id = (globalThis.crypto as any)?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    const stmt = db.prepare("INSERT INTO tasks (id, column_id, board_id, title, description, priority, position, created_at) VALUES (?, ?, ?, ?, ?, ?, (SELECT COUNT(*) FROM tasks WHERE column_id = ?), datetime('now'))");
    stmt.run(id, v.columnId, v.boardId, v.title, v.description ?? "", v.priority ?? "medium", v.columnId);
    return { id };
  }
  if (v.op === "move-task") {
    if (v.expectedRevision !== undefined) {
      const cur = db.prepare("SELECT revision FROM tasks WHERE id = ?").get(v.id) as any;
      if (!cur || cur.revision !== v.expectedRevision) throw new Error("revision conflict");
    }
    db.prepare("UPDATE tasks SET column_id = ? WHERE id = ?").run(v.columnId, v.id);
    return { id: v.id };
  }
  if (v.op === "finalize-task") {
    const t = db.prepare("SELECT id FROM tasks WHERE id = ?").get(v.id) as any;
    if (!t) throw new Error("task not found");
    const open = db.prepare("SELECT COUNT(*) AS n FROM subtasks WHERE task_id = ? AND done = 0").get(v.id) as any;
    if (open && Number(open.n) > 0) throw new Error("open subtasks — finalize запрещён без force");
    db.prepare("UPDATE tasks SET completed_at = datetime('now') WHERE id = ?").run(v.id);
    return { id: v.id, status: "Done" };
  }
  throw new Error("unreachable");
});

ipcMain.handle("db-load", (_, dbName: string) => {
  try {
    const dbPath = getDbPath(dbName)
    initDb(dbPath)
    return true
  } catch (err: any) {
    console.error("DB Load Error:", err)
    throw err
  }
})

ipcMain.handle("db-select", (event, { query, params }: { query: string; params: any[] }) => {
  try {
    assertRenderer(event);
    if (!ALLOW_RAW_SQL) throw new Error("raw-SQL IPC закрыт (Фаза 8): используйте chronos-op");
    if (!db) throw new Error("Database not loaded")
    const transformedQuery = query.replace(/\$\d+/g, "?")
    const stmt = db.prepare(transformedQuery)
    return stmt.all(params || [])
  } catch (err: any) {
    console.error("DB Select Error:", err, "Query:", query)
    throw err
  }
})

ipcMain.handle("db-execute", (event, { query, params }: { query: string; params: any[] }) => {
  try {
    assertRenderer(event);
    if (!ALLOW_RAW_SQL) throw new Error("raw-SQL IPC закрыт (Фаза 8): используйте chronos-op");
    if (!db) throw new Error("Database not loaded")
    // Transaction queries: BEGIN, COMMIT, ROLLBACK don't need parameters.
    const upper = query.trim().toUpperCase()
    if (upper === "BEGIN" || upper === "COMMIT" || upper === "ROLLBACK") {
      db.exec(query)
      return
    }

    const transformedQuery = query.replace(/\$\d+/g, "?")
    const stmt = db.prepare(transformedQuery)
    stmt.run(params || [])
  } catch (err: any) {
    console.error("DB Execute Error:", err, "Query:", query)
    throw err
  }
})

ipcMain.handle("show-notification", (_, { title, body }: { title: string; body: string }) => {
  if (Notification.isSupported()) {
    new Notification({ title, body }).show()
  }
})

ipcMain.handle("set-autostart", (_, enabled: boolean) => {
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: app.getPath("exe"),
  })
  return true
})

ipcMain.handle("get-autostart", () => {
  return app.getLoginItemSettings().openAtLogin
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  createWindow()
  createTray()

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
