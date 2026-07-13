import { app as n, ipcMain as i, Notification as l, Menu as I, BrowserWindow as O, nativeImage as X, Tray as _ } from "electron";
import { fileURLToPath as u } from "node:url";
import a from "node:path";
import s from "node:fs";
import A from "better-sqlite3";
const R = u(import.meta.url), c = a.dirname(R);
process.env.DIST = a.join(c, "../dist");
process.env.VITE_PUBLIC = n.isPackaged ? process.env.DIST : a.join(process.env.DIST, "../public");
let t = null, d = null, r = null;
const S = !n.isPackaged;
function L() {
  t = new O({
    icon: a.join(process.env.VITE_PUBLIC, "favicon.ico"),
    webPreferences: {
      preload: a.join(c, "preload.js"),
      contextIsolation: !0,
      nodeIntegration: !1,
      webSecurity: !1
    },
    width: 1024,
    height: 768,
    minWidth: 800,
    minHeight: 600
  }), t.webContents.on("before-input-event", (T, e) => {
    (e.key === "F12" || e.control && e.shift && e.key.toLowerCase() === "i") && (t == null || t.webContents.toggleDevTools(), T.preventDefault());
  }), t.webContents.openDevTools(), t.webContents.on("did-finish-load", () => {
    t == null || t.webContents.send("main-process-message", (/* @__PURE__ */ new Date()).toLocaleString());
  }), S ? (t.loadURL("http://localhost:3000"), t.webContents.openDevTools()) : t.loadFile(a.join(process.env.DIST, "index.html")), t.on("close", (T) => {
    process.platform !== "linux" && (T.preventDefault(), t == null || t.hide());
  });
}
function p() {
  const T = a.join(process.env.VITE_PUBLIC, "favicon.ico");
  if (!s.existsSync(T))
    return;
  const e = X.createFromPath(T).resize({ width: 16, height: 16 });
  d = new _(e);
  const E = I.buildFromTemplate([
    {
      label: "Открыть",
      click: () => {
        t == null || t.show(), t == null || t.focus();
      }
    },
    {
      label: "Выход",
      click: () => {
        n.exit(0);
      }
    }
  ]);
  d.setToolTip("Chronosmanager"), d.setContextMenu(E), d.on("click", () => {
    t == null || t.show(), t == null || t.focus();
  });
}
function m(T) {
  const e = n.getPath("userData");
  return s.existsSync(e) || s.mkdirSync(e, { recursive: !0 }), a.join(e, T);
}
function U(T) {
  if (r) return;
  r = new A(T), r.pragma("foreign_keys = ON");
  let e = "";
  const E = a.join(c, "../src-tauri/migrations/0001_init.sql"), o = a.join(process.env.VITE_PUBLIC, "migrations/0001_init.sql");
  s.existsSync(E) ? e = s.readFileSync(E, "utf-8") : s.existsSync(o) ? e = s.readFileSync(o, "utf-8") : e = `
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
    `, r.exec(e);
}
i.handle("db-load", (T, e) => {
  try {
    const E = m(e);
    return U(E), !0;
  } catch (E) {
    throw console.error("DB Load Error:", E), E;
  }
});
i.handle("db-select", (T, { query: e, params: E }) => {
  try {
    if (!r) throw new Error("Database not loaded");
    const o = r.prepare(e), N = e.replace(/\$\d+/g, "?");
    return o.all(E || []);
  } catch (o) {
    throw console.error("DB Select Error:", o, "Query:", e), o;
  }
});
i.handle("db-execute", (T, { query: e, params: E }) => {
  try {
    if (!r) throw new Error("Database not loaded");
    const o = e.trim().toUpperCase();
    if (o === "BEGIN" || o === "COMMIT" || o === "ROLLBACK") {
      r.exec(e);
      return;
    }
    const N = e.replace(/\$\d+/g, "?");
    r.prepare(N).run(E || []);
  } catch (o) {
    throw console.error("DB Execute Error:", o, "Query:", e), o;
  }
});
i.handle("show-notification", (T, { title: e, body: E }) => {
  l.isSupported() && new l({ title: e, body: E }).show();
});
i.handle("set-autostart", (T, e) => (n.setLoginItemSettings({
  openAtLogin: e,
  path: n.getPath("exe")
}), !0));
i.handle("get-autostart", () => n.getLoginItemSettings().openAtLogin);
n.whenReady().then(() => {
  I.setApplicationMenu(null), L(), p(), n.on("activate", () => {
    O.getAllWindows().length === 0 && L();
  });
});
n.on("window-all-closed", () => {
  process.platform !== "darwin" && n.quit();
});
