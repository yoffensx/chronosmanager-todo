import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

// Веха 2.7: OAuth-токен НЕ в plaintext localStorage на прод-рантаймах.
// Tauri — keyring-команды (Credential Manager/DPAPI), Electron — safeStorage;
// localStorage остаётся только web-фолбэком внутри самого secure-store.

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf-8");

test("secure-store: есть Tauri-ветка через keyring-команды", () => {
	const src = read("packages/store/src/lib/secure-store.ts");
	assert.match(src, /invoke\("secure_set"/);
	assert.match(src, /invoke\("secure_get"/);
	assert.match(src, /invoke\("secure_remove"/);
	assert.match(src, /__TAURI_INTERNALS__/);
});

test("secure-store: успешная запись в бэкенд удаляет legacy-копию", () => {
	const src = read("packages/store/src/lib/secure-store.ts");
	// После каждой успешной secure-записи старый открытый аналог сносится.
	assert.ok(
		(src.match(/localStorage\.removeItem\(key\)/g) ?? []).length >= 2,
		"ожидалась чистка legacy в Electron- и Tauri-ветках",
	);
});

test("Rust: keyring-команды зарегистрированы с сервисом bundle id", () => {
	const commands = read("apps/desktop/src-tauri/src/commands/mod.rs");
	assert.match(commands, /pub fn secure_set\(/);
	assert.match(commands, /pub fn secure_get\(/);
	assert.match(commands, /pub fn secure_remove\(/);
	assert.match(commands, /Entry::new\("com\.kanbantodo\.app"/);
	const lib = read("apps/desktop/src-tauri/src/lib.rs");
	assert.match(lib, /commands::secure_set/);
	assert.match(lib, /commands::secure_get/);
	assert.match(lib, /commands::secure_remove/);
});

test("google.ts: токен пишется только через secureSet, не в localStorage напрямую", () => {
	const src = read("packages/store/src/lib/google.ts");
	assert.doesNotMatch(src, /localStorage\.setItem\([^)]*TOKEN/);
	assert.match(src, /secureSet\(TOKEN_KEY/);
});
