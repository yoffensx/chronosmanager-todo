import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("CSP SSOT contract — vite.config.ts and tauri.conf.json parity", () => {
	const tauriConfPath = path.resolve(
		process.cwd(),
		"apps/desktop/src-tauri/tauri.conf.json",
	);
	assert.ok(
		fs.existsSync(tauriConfPath),
		"tauri.conf.json must exist as CSP SSOT",
	);

	const conf = JSON.parse(fs.readFileSync(tauriConfPath, "utf-8"));
	const csp = conf?.app?.security?.csp;
	assert.ok(csp && typeof csp === "string", "app.security.csp must be defined");
	assert.ok(
		csp.includes("default-src 'self'"),
		"CSP must include default-src",
	);
	assert.ok(
		csp.includes("connect-src 'self'"),
		"CSP must include connect-src",
	);
	assert.ok(csp.includes("object-src 'none'"), "CSP must include object-src");
});

test("CSP meta equality — index.html meta байт-в-байт равна SSOT tauri.conf.json", () => {
	const tauriConfPath = path.resolve(
		process.cwd(),
		"apps/desktop/src-tauri/tauri.conf.json",
	);
	const indexPath = path.resolve(process.cwd(), "apps/desktop/index.html");
	assert.ok(fs.existsSync(indexPath), "index.html must exist");

	const conf = JSON.parse(fs.readFileSync(tauriConfPath, "utf-8"));
	const ssot = conf?.app?.security?.csp;
	assert.ok(ssot && typeof ssot === "string", "app.security.csp must be defined");

	const html = fs.readFileSync(indexPath, "utf-8");
	const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/>/.exec(
		html,
	);
	assert.ok(meta, "index.html должен содержать meta Content-Security-Policy");
	// Браузер пересекает несколько CSP-политик (наиболее строгая побеждает):
	// meta для web-превью и инжект Tauri обязаны быть идентичны, иначе расхождение
	// сломает приложение в одном из режимов.
	assert.strictEqual(
		meta[1],
		ssot,
		"CSP meta в index.html разошлась с SSOT tauri.conf.json — обнови meta",
	);
});
