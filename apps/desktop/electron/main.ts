import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import {
	app,
	BrowserWindow,
	ipcMain,
	Menu,
	Notification,
	nativeImage,
	safeStorage,
	Tray,
} from "electron";
import { assertAllowedSql } from "./sql-guard";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ └─┬ dist-electron
// │   ├── main.js
// │   └── preload.js
//
process.env.DIST = path.join(__dirname, "../dist");
process.env.VITE_PUBLIC = app.isPackaged
	? process.env.DIST
	: path.join(process.env.DIST, "../assets/public");

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let db: any = null;

// Кэш prepared statements: better-sqlite3 не кэширует сам, а GUI гоняет
// ограниченный набор повторяющихся SQL (load(), saveTaskPositions, ...).
// Повторный prepare на каждый IPC-вызов — лишняя компиляция в main-процессе.
const stmtCache = new Map<string, Database.Statement>();
function prepareCached(sql: string): Database.Statement {
	let stmt = stmtCache.get(sql);
	if (!stmt) {
		stmt = db.prepare(sql);
		stmtCache.set(sql, stmt);
	}
	return stmt;
}

const isDev = !app.isPackaged;

function getAppIcon(): string | undefined {
	const candidates = [
		path.join(process.env.VITE_PUBLIC!, "favicon.ico"),
		path.join(process.env.VITE_PUBLIC!, "icon.ico"),
		path.join(process.env.DIST!, "favicon.ico"),
		path.join(process.env.DIST!, "icon.ico"),
		path.join(__dirname, "../assets/icons/icon.ico"),
	];
	for (const c of candidates) {
		if (fs.existsSync(c)) return c;
	}
	return undefined;
}

function createWindow() {
	const iconPath = getAppIcon();
	win = new BrowserWindow({
		icon: iconPath,
		webPreferences: {
			preload: path.join(__dirname, "preload.js"),
			contextIsolation: true,
			nodeIntegration: false,
			webSecurity: true,
		},
		width: 400,
		height: 400,
		minWidth: 320,
		minHeight: 320,
		show: true,
	});

	// Enable F12/Ctrl+Shift+I to toggle devtools in production
	win.webContents.on("before-input-event", (event, input) => {
		if (
			input.key === "F12" ||
			(input.control && input.shift && input.key.toLowerCase() === "i")
		) {
			win?.webContents.toggleDevTools();
			event.preventDefault();
		}
	});

	// Test active push message to Renderer-process.
	win.webContents.on("did-finish-load", () => {
		win?.webContents.send("main-process-message", new Date().toLocaleString());
		win?.show();
		win?.focus();
	});

	if (isDev) {
		win.loadURL("http://localhost:3000");
	} else {
		win.loadFile(path.join(process.env.DIST!, "index.html"));
	}

	// P0: лимит навигации/окон — только локальный bundle и dev-localhost.
	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	win.webContents.on("will-navigate", (event, url) => {
		if (
			!(url.startsWith("file://") || url.startsWith("http://localhost:3000"))
		) {
			event.preventDefault();
		}
	});

	win.on("close", (event) => {
		// On Linux, GNOME often lacks a tray, so we exit normally on window close.
		// On other platforms (Windows, macOS), we hide the window instead of quitting.
		if (process.platform !== "linux") {
			event.preventDefault();
			win?.hide();
		}
	});
}

// System Tray Setup
function createTray() {
	const iconPath = getAppIcon();
	if (!iconPath) {
		return;
	}
	const trayIcon = nativeImage
		.createFromPath(iconPath)
		.resize({ width: 16, height: 16 });
	tray = new Tray(trayIcon);

	const contextMenu = Menu.buildFromTemplate([
		{
			label: "Открыть",
			click: () => {
				win?.show();
				win?.focus();
			},
		},
		{
			label: "Выход",
			click: () => {
				app.exit(0);
			},
		},
	]);

	tray.setToolTip("Chronosmanager");
	tray.setContextMenu(contextMenu);

	tray.on("click", () => {
		win?.show();
		win?.focus();
	});
}

// Database implementation
function getDbPath(filename: string): string {
	const userDataPath = app.getPath("userData");
	if (!fs.existsSync(userDataPath)) {
		fs.mkdirSync(userDataPath, { recursive: true });
	}
	return path.join(userDataPath, filename);
}

// Миграции применяются один раз и фиксируются в schema_migrations (правила —
// packages/db-schema/README.md). Список синхронен db.rs; контракт — tests/schema-contract.test.cjs.
const MIGRATIONS: { version: number; file: string; description: string }[] = [
	{
		version: 1,
		file: "0001_core_kanban.sql",
		description: "core kanban: boards, columns, tasks",
	},
	{
		version: 2,
		file: "0002_labels.sql",
		description: "labels and task_labels",
	},
	{ version: 3, file: "0003_subtasks.sql", description: "subtasks" },
	{
		version: 4,
		file: "0004_calendar.sql",
		description: "calendars and calendar_events",
	},
	{ version: 5, file: "0005_templates.sql", description: "templates" },
	{
		version: 6,
		file: "0006_columns_kind_blocked.sql",
		description: "column kinds (todo/in_progress/blocked/done) + seed Blocked",
	},
	{
		version: 7,
		file: "0007_columns_kind_ready.sql",
		description: "column kind ready + seed Ready (модель Hermes, ADR-0006)",
	},
	{
		version: 8,
		file: "0008_canonical_column_names.sql",
		description: "canonical English names for default kind columns (ADR-0006)",
	},
	{
		version: 9,
		file: "0009_boards_archive_group.sql",
		description:
			"board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация)",
	},
	{
		version: 10,
		file: "0010_performance_indexes.sql",
		description:
			"performance indexes for snapshot queries (deleted_at+position и др.)",
	},
	{
		version: 11,
		file: "0011_drop_updated_at_triggers.sql",
		description:
			"drop tasks/boards updated_at triggers (bump перенесён в UPDATE)",
	},
	{
		version: 12,
		file: "0012_boards_is_active.sql",
		description: "board is_active marker + unique index (активная рабочая доска)",
	},
	{
		version: 13,
		file: "0013_task_leases.sql",
		description:
			"task_leases & idempotency_keys (Zero-Trust Leases, Fencing & Durable Execution, ADR-0013)",
	},
	{
		version: 14,
		file: "0014_task_dependencies.sql",
		description:
			"task_dependencies table for graph DAG & explicit blocker relations",
	},
	{
		version: 15,
		file: "0015_boards_name_unique.sql",
		description:
			"unique live board names (archive duplicates, partial unique index)",
	},
];

function migrationsDir(): string {
	const candidates = [
		path.join(__dirname, "../../packages/db-schema/migrations"), // dev: рабочее дерево репозитория
		path.join(__dirname, "../dist/database/migrations"), // packaged: dist/database (копирует vite-плагин)
	];
	const dir = candidates.find((c) =>
		fs.existsSync(path.join(c, MIGRATIONS[0].file)),
	);
	if (!dir) {
		throw new Error(
			`migrations not found, looked in: ${candidates.join(", ")}`,
		);
	}
	return dir;
}

// Legacy-shim: БД, созданные до введения миграций (embedded fallback), не имеют
// updated_at, на который ссылаются триггеры из 0001/0004/0005. Выразить это
// SQL-миграцией нельзя: ALTER TABLE ADD COLUMN в SQLite не умеет IF NOT EXISTS,
// а DEFAULT CURRENT_TIMESTAMP в ALTER запрещён. Поэтому колонку добавляет раннер
// по факту наличия; fresh-БД получают её сразу из CREATE TABLE (миграции).
const LEGACY_UPDATED_AT: { table: string; backfillFrom: string | null }[] = [
	{ table: "boards", backfillFrom: "created_at" },
	{ table: "tasks", backfillFrom: "created_at" },
	{ table: "calendars", backfillFrom: null },
	{ table: "templates", backfillFrom: "created_at" },
];

function ensureLegacyColumns() {
	for (const { table, backfillFrom } of LEGACY_UPDATED_AT) {
		const tableExists = db
			.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
			.get(table);
		if (!tableExists) continue;
		const hasUpdatedAt = (
			db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
		).some((c) => c.name === "updated_at");
		if (!hasUpdatedAt) {
			db.exec(`ALTER TABLE ${table} ADD COLUMN updated_at TEXT`);
			if (backfillFrom) {
				db.exec(
					`UPDATE ${table} SET updated_at = ${backfillFrom} WHERE updated_at IS NULL`,
				);
			}
		}
	}
}

function initDb(dbPath: string) {
	if (db) return;

	db = new Database(dbPath);
	db.pragma("foreign_keys = ON");
	ensureLegacyColumns();

	db.exec(
		"CREATE TABLE IF NOT EXISTS schema_migrations (" +
			"version INTEGER PRIMARY KEY, " +
			"description TEXT NOT NULL, " +
			"applied_at TEXT NOT NULL DEFAULT (datetime('now')))",
	);
	const applied = new Set(
		(
			db.prepare("SELECT version FROM schema_migrations").all() as {
				version: number;
			}[]
		).map((r) => r.version),
	);

	const dir = migrationsDir();
	for (const m of MIGRATIONS) {
		if (applied.has(m.version)) continue;
		const sql = fs.readFileSync(path.join(dir, m.file), "utf-8");
		try {
			db.transaction(() => {
				db.exec(sql);
				db.prepare(
					"INSERT INTO schema_migrations (version, description) VALUES (?, ?)",
				).run(m.version, m.description);
			})();
		} catch (err) {
			throw new Error(`migration ${m.version} (${m.file}) failed`, {
				cause: err,
			});
		}
	}
}

// IPC Handlers: типизированные команды Chronos (частичная поверхность "GUI=MCP").
// Одинаковая валидация main+MCP; транзакция на привилегированной стороне.
function assertRenderer(event: Electron.IpcMainInvokeEvent): void {
	const url = event.senderFrame?.url || event.sender.getURL?.() || "";
	if (
		url &&
		!(url.startsWith("file://") || url.startsWith("http://localhost:3000"))
	) {
		throw new Error(`IPC denied for frame: ${url}`);
	}
}

// raw-SQL IPC — рабочий транспорт GUI-адаптера gui/shared/storage/electron-sql.ts:
// все операции хранилища идут через него. Типизированный chronos-op покрывает лишь
// узкое подмножество операций, поэтому raw-SQL открыт по умолчанию; закрыть каналы
// досрочно можно флагом CHRONOS_DENY_RAW_SQL=1 (см. apps/chronos/README.md).
const DENY_RAW_SQL = process.env.CHRONOS_DENY_RAW_SQL === "1";

type ChronosOp =
	| { op: "list-boards" }
	| { op: "list-columns"; boardId: string }
	| { op: "list-tasks"; boardId: string; columnId?: string }
	| {
			op: "create-task";
			boardId: string;
			columnId: string;
			title: string;
			description?: string;
			priority?: string;
	  }
	| { op: "move-task"; id: string; columnId: string }
	| { op: "finalize-task"; id: string; summary?: string };

function validateOp(arg: any): ChronosOp {
	if (!arg || typeof arg.op !== "string") throw new Error("bad op");
	if (arg.op === "list-boards") return { op: "list-boards" };
	if (arg.op === "list-columns" && typeof arg.boardId === "string") return arg;
	if (arg.op === "list-tasks" && typeof arg.boardId === "string") return arg;
	if (
		arg.op === "create-task" &&
		typeof arg.boardId === "string" &&
		typeof arg.columnId === "string" &&
		typeof arg.title === "string" &&
		arg.title.length > 0 &&
		arg.title.length <= 500
	)
		return arg;
	if (
		arg.op === "move-task" &&
		typeof arg.id === "string" &&
		typeof arg.columnId === "string"
	)
		return arg;
	if (arg.op === "finalize-task" && typeof arg.id === "string") return arg;
	throw new Error(`validation failed for op: ${arg.op}`);
}

ipcMain.handle("chronos-op", (event, arg: ChronosOp) => {
	assertRenderer(event);
	if (!db) throw new Error("Database not loaded");
	const v = validateOp(arg);
	if (v.op === "list-boards")
		return db.prepare("SELECT * FROM boards ORDER BY position").all();
	if (v.op === "list-columns")
		return db
			.prepare("SELECT * FROM columns WHERE board_id = ? ORDER BY position")
			.all(v.boardId);
	if (v.op === "list-tasks") {
		if (v.columnId)
			return db
				.prepare(
					"SELECT * FROM tasks WHERE board_id = ? AND column_id = ? ORDER BY position",
				)
				.all(v.boardId, v.columnId);
		return db
			.prepare("SELECT * FROM tasks WHERE board_id = ? ORDER BY position")
			.all(v.boardId);
	}
	if (v.op === "create-task") {
		const id =
			(globalThis.crypto as any)?.randomUUID?.() ??
			`${Date.now()}-${Math.random()}`;
		const stmt = db.prepare(
			"INSERT INTO tasks (id, column_id, board_id, title, description, priority, position, created_at) VALUES (?, ?, ?, ?, ?, ?, (SELECT COUNT(*) FROM tasks WHERE column_id = ?), datetime('now'))",
		);
		stmt.run(
			id,
			v.columnId,
			v.boardId,
			v.title,
			v.description ?? "",
			v.priority ?? "medium",
			v.columnId,
		);
		return { id };
	}
	if (v.op === "move-task") {
		// Оптимистичная конкуренция (expectedRevision) убрана: колонки tasks.revision
		// нет в миграциях 0001–0005 — SELECT падал бы на любой БД. Вернётся вместе с
		// миграцией, добавляющей revision.
		db.prepare(
			"UPDATE tasks SET column_id = ?, updated_at = datetime('now') WHERE id = ?",
		).run(v.columnId, v.id);
		return { id: v.id };
	}
	if (v.op === "finalize-task") {
		const t = db.prepare("SELECT id FROM tasks WHERE id = ?").get(v.id) as any;
		if (!t) throw new Error("task not found");
		const open = db
			.prepare(
				"SELECT COUNT(*) AS n FROM subtasks WHERE task_id = ? AND done = 0",
			)
			.get(v.id) as any;
		if (open && Number(open.n) > 0)
			throw new Error("open subtasks — finalize запрещён без force");
		db.prepare(
			"UPDATE tasks SET completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
		).run(v.id);
		return { id: v.id, status: "Done" };
	}
	throw new Error("unreachable");
});

ipcMain.handle("db-load", (_, dbName: string) => {
	try {
		const dbPath = getDbPath(dbName);
		initDb(dbPath);
		return true;
	} catch (err: any) {
		console.error("DB Load Error:", err);
		throw err;
	}
});

ipcMain.handle(
	"db-select",
	(event, { query, params }: { query: string; params: any[] }) => {
		try {
			assertRenderer(event);
			if (DENY_RAW_SQL)
				throw new Error("raw-SQL IPC закрыт флагом CHRONOS_DENY_RAW_SQL=1");
			if (!db) throw new Error("Database not loaded");
			const transformedQuery = assertAllowedSql(query.replace(/\$\d+/g, "?"));
			const stmt = prepareCached(transformedQuery);
			return stmt.all(params || []);
		} catch (err: any) {
			console.error("DB Select Error:", err, "Query:", query);
			throw err;
		}
	},
);

// Батч-выборка: полный снапшот (load()) одним IPC-хопом вместо девяти
// последовательных db-select. Только чтение, без параметров.
ipcMain.handle("db-select-all", (event, { queries }: { queries: string[] }) => {
	try {
		assertRenderer(event);
		if (DENY_RAW_SQL)
			throw new Error("raw-SQL IPC закрыт флагом CHRONOS_DENY_RAW_SQL=1");
		if (!db) throw new Error("Database not loaded");
		if (
			!Array.isArray(queries) ||
			queries.length === 0 ||
			queries.length > 32
		) {
			throw new Error("bad queries batch");
		}
		return queries.map((q: string) =>
			prepareCached(assertAllowedSql(String(q).replace(/\$\d+/g, "?"))).all(),
		);
	} catch (err: any) {
		console.error("DB Select All Error:", err);
		throw err;
	}
});

ipcMain.handle(
	"db-execute",
	(event, { query, params }: { query: string; params: any[] }) => {
		try {
			assertRenderer(event);
			if (DENY_RAW_SQL)
				throw new Error("raw-SQL IPC закрыт флагом CHRONOS_DENY_RAW_SQL=1");
			if (!db) throw new Error("Database not loaded");
			// Transaction queries: BEGIN, COMMIT, ROLLBACK don't need parameters.
			const upper = query.trim().toUpperCase();
			if (upper === "BEGIN" || upper === "COMMIT" || upper === "ROLLBACK") {
				db.exec(query);
				return;
			}

			const transformedQuery = assertAllowedSql(query.replace(/\$\d+/g, "?"));
			const stmt = prepareCached(transformedQuery);
			stmt.run(params || []);
		} catch (err: any) {
			console.error("DB Execute Error:", err, "Query:", query);
			throw err;
		}
	},
);

ipcMain.handle(
	"show-notification",
	(_, { title, body }: { title: string; body: string }) => {
		if (Notification.isSupported()) {
			new Notification({ title, body }).show();
		}
	},
);

ipcMain.handle("set-autostart", (_, enabled: boolean) => {
	app.setLoginItemSettings({
		openAtLogin: enabled,
		path: app.getPath("exe"),
	});
	return true;
});

ipcMain.handle("get-autostart", () => {
	return app.getLoginItemSettings().openAtLogin;
});

// safeStorage: секреты рендера (например, Google OAuth-токен) шифруются ОС
// (DPAPI/Keychain); шифротекст лежит в userData/secure-store.json, открытый
// текст нигде не сохраняется. При недоступном шифровании ОС возвращаем false —
// рендер (secure-store.ts) падает обратно на открытый localStorage.
function secureStorePath(): string {
	return path.join(app.getPath("userData"), "secure-store.json");
}

function readSecureStore(): Record<string, string> {
	try {
		return JSON.parse(fs.readFileSync(secureStorePath(), "utf-8")) as Record<
			string,
			string
		>;
	} catch {
		return {};
	}
}

function writeSecureStore(data: Record<string, string>): void {
	fs.writeFileSync(secureStorePath(), JSON.stringify(data), "utf-8");
}

function assertKey(key: unknown): asserts key is string {
	if (typeof key !== "string" || key.length === 0 || key.length > 200)
		throw new Error("bad key");
}

ipcMain.handle("secure-set", (event, key: string, plain: string) => {
	assertRenderer(event);
	assertKey(key);
	if (typeof plain !== "string") throw new Error("bad payload");
	if (!safeStorage.isEncryptionAvailable()) return false;
	const store = readSecureStore();
	store[key] = safeStorage.encryptString(plain).toString("base64");
	writeSecureStore(store);
	return true;
});

ipcMain.handle("secure-get", (event, key: string) => {
	assertRenderer(event);
	assertKey(key);
	const enc = readSecureStore()[key];
	if (!enc) return null;
	try {
		return safeStorage.decryptString(Buffer.from(enc, "base64"));
	} catch {
		return null;
	}
});

ipcMain.handle("secure-remove", (event, key: string) => {
	assertRenderer(event);
	assertKey(key);
	const store = readSecureStore();
	if (key in store) {
		delete store[key];
		writeSecureStore(store);
	}
});

app.whenReady().then(() => {
	Menu.setApplicationMenu(null);
	createWindow();
	createTray();

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) {
			createWindow();
		}
	});
});

app.on("window-all-closed", () => {
	if (process.platform !== "darwin") {
		app.quit();
	}
});
