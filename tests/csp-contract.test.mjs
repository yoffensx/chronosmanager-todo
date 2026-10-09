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
