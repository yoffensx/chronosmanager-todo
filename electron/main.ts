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

function createWindow() {
  win = new BrowserWindow({
    icon: path.join(process.env.VITE_PUBLIC, "favicon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
    },
    width: 1024,
    height: 768,
    minWidth: 800,
    minHeight: 600,
  })

  // Enable F12/Ctrl+Shift+I to toggle devtools in production
  win.webContents.on("before-input-event", (event, input) => {
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      win?.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  win.webContents.openDevTools()

  // Test active push message to Renderer-process.
  win.webContents.on("did-finish-load", () => {
    win?.webContents.send("main-process-message", new Date().toLocaleString())
  })

  if (isDev) {
    win.loadURL("http://localhost:3000")
    win.webContents.openDevTools()
  } else {
    win.loadFile(path.join(process.env.DIST, "index.html"))
  }

  win.on("close", (event) => {
    // On Linux, GNOME often lacks a tray, so we exit normally on window close.
    // On other platforms (Windows, macOS), we hide the window instead of quitting.
    if (process.platform !== "linux") {
      event.preventDefault()
      win?.hide()
    }
  })
}

// System Tray Setup
function createTray() {
  const iconPath = path.join(process.env.VITE_PUBLIC, "favicon.ico")
  if (!fs.existsSync(iconPath)) {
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
  const packagedMigrationPath = path.join(process.env.VITE_PUBLIC, "migrations/0001_init.sql")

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

// IPC Handlers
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

ipcMain.handle("db-select", (_, { query, params }: { query: string; params: any[] }) => {
  try {
    if (!db) throw new Error("Database not loaded")
    const stmt = db.prepare(query)
    // Replace $1, $2, etc. with ? style parameters if needed, or better-sqlite3 handles positional arguments if passed as an array
    // Wait, better-sqlite3 expects normal positional params for ? placeholder, but for $1 it can handle it if we translate them,
    // or we can map them. Wait! tauri-plugin-sql uses $1, $2, etc.
    // Node better-sqlite3 supports positional parameters but they must be mapped.
    // Wait! Let's translate $1, $2 style parameters to ? style, or pass them appropriately.
    // Wait! A simple regex to replace $1, $2, $3 with ? is: query.replace(/\$\d+/g, '?')
    const transformedQuery = query.replace(/\$\d+/g, "?")
    return stmt.all(params || [])
  } catch (err: any) {
    console.error("DB Select Error:", err, "Query:", query)
    throw err
  }
})

ipcMain.handle("db-execute", (_, { query, params }: { query: string; params: any[] }) => {
  try {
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
