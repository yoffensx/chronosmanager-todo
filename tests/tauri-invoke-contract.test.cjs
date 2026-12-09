const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Контракт: каждый invoke("<name>") в storage-слое обязан существовать в
// tauri::generate_handler! (lib.rs). Ловит рассинхрон имён вида
// backup_before_migrations vs backup_before_migrations_cmd — такой вызов
// молча падает в рантайме (ошибку глотает try/catch с console.warn).

const root = path.join(__dirname, "..");
const libRs = fs.readFileSync(
	path.join(root, "apps", "desktop", "src-tauri", "src", "lib.rs"),
	"utf-8",
);
const registered = new Set(
	[...libRs.matchAll(/(?:commands|backup)::(\w+)/g)].map((m) => m[1]),
);

const storageDir = path.join(root, "packages", "storage", "src");
const invoked = [];
for (const file of fs.readdirSync(storageDir).filter((f) => f.endsWith(".ts"))) {
	const src = fs.readFileSync(path.join(storageDir, file), "utf-8");
	for (const m of src.matchAll(/(?<![\w.])invoke(?:<[^>]*>)?\(\s*"([^"]+)"/g)) {
		invoked.push({ file, name: m[1] });
	}
}

test("storage invoke()-имена зарегистрированы в Tauri generate_handler", () => {
	assert.ok(registered.size > 0, "не удалось разобрать generate_handler в lib.rs");
	assert.ok(invoked.length > 0, "не удалось разобрать invoke() в packages/storage/src");
	const missing = invoked
		.filter((entry) => !registered.has(entry.name))
		.map((entry) => `${entry.file}: invoke("${entry.name}")`);
	assert.deepStrictEqual(
		missing,
		[],
		"invoke без зарегистрированной Rust-команды (молча упадёт в рантайме)",
	);
});
