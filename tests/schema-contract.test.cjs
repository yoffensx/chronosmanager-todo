const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Characterization: chronos-schema v0 (legacy todo.db) обязана иметь доменные таблицы,
// а оба раннера (src-tauri/src/db.rs и electron/main.ts) — одинаковый список миграций.
const root = path.join(__dirname, "..");
const migrationsDir = path.join(root, "packages", "db-schema", "migrations");
const dbRs = fs.readFileSync(
	path.join(root, "apps", "desktop", "src-tauri", "src", "db.rs"),
	"utf-8",
);
const mainTs = fs.readFileSync(
	path.join(root, "apps", "desktop", "electron", "main.ts"),
	"utf-8",
);

const files = fs
	.readdirSync(migrationsDir)
	.filter((f) => f.endsWith(".sql"))
	.sort();

test("migrations: naming convention и сквозная нумерация с 1", () => {
	assert.ok(files.length >= 1, "нет файлов миграций");
	files.forEach((f, i) => {
		assert.match(
			f,
			/^\d{4}_[a-z0-9_]+\.sql$/,
			`имя файла нарушает конвенцию NNNN_<домен>.sql: ${f}`,
		);
		assert.strictEqual(
			Number(f.slice(0, 4)),
			i + 1,
			`версии должны идти подряд с 1, разрыв на: ${f}`,
		);
	});
});

test("contract: db.rs подключает каждый файл, версии = файлам", () => {
	const wiredPaths = [
		...dbRs.matchAll(
			/include_str!\("\.\.\/\.\.\/\.\.\/\.\.\/packages\/db-schema\/migrations\/([^"]+)"\)/g,
		),
	].map((m) => m[1]);
	assert.deepStrictEqual(
		wiredPaths,
		files,
		"include_str! в db.rs не совпадает со списком файлов миграций",
	);
	const versions = [...dbRs.matchAll(/version:\s*(\d+)/g)].map((m) =>
		Number(m[1]),
	);
	assert.deepStrictEqual(
		versions,
		files.map((_, i) => i + 1),
		"версии в db.rs не совпадают с нумерацией файлов",
	);
});

test("contract: electron/main.ts MIGRATIONS синхронен файлам", () => {
	const wired = [
		...mainTs.matchAll(/version:\s*(\d+),\s*file:\s*"([^"]+)"/g),
	].map((m) => [Number(m[1]), m[2]]);
	assert.deepStrictEqual(
		wired,
		files.map((f, i) => [i + 1, f]),
		"MIGRATIONS в electron/main.ts не совпадает со списком файлов миграций",
	);
});

test("contract: electron/main.ts держит legacy-shim updated_at", () => {
	// Удаление шима ломает существующие БД, созданные до введения миграций
	// (триггеры ссылаются на updated_at, которого в legacy-схеме нет).
	assert.match(
		mainTs,
		/ensureLegacyColumns/,
		"legacy-shim удалён из electron/main.ts",
	);
	for (const table of ["boards", "tasks", "calendars", "templates"]) {
		assert.ok(
			mainTs.includes(`table: "${table}"`),
			`legacy-shim не покрывает ${table}`,
		);
	}
});

test("chronos legacy schema contract present", () => {
	const allSql = files
		.map((f) => fs.readFileSync(path.join(migrationsDir, f), "utf-8"))
		.join("\n");
	const tables = [
		"boards",
		"columns",
		"tasks",
		"labels",
		"task_labels",
		"subtasks",
		"calendars",
		"calendar_events",
		"templates",
	];
	for (const t of tables) {
		assert.ok(
			allSql.includes(`CREATE TABLE IF NOT EXISTS ${t}`),
			`missing table ${t}`,
		);
	}
	for (const trigger of [
		"boards_updated_at",
		"tasks_updated_at",
		"calendars_updated_at",
		"templates_updated_at",
	]) {
		assert.ok(
			allSql.includes(`CREATE TRIGGER IF NOT EXISTS ${trigger}`),
			`missing trigger ${trigger}`,
		);
	}
});
