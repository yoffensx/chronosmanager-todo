import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("Security Invariant — No OAuth or auth tokens in localStorage", () => {
	const srcRoots = [
		path.resolve(process.cwd(), "packages"),
		path.resolve(process.cwd(), "apps/desktop/src"),
	];

	const tokenLocalStoragePatterns = [
		/localStorage\.(?:setItem|getItem|removeItem)\s*\(\s*['"`].*token.*['"`]/i,
		/localStorage\[\s*['"`].*token.*['"`]\s*\]/i,
	];

	function scanDir(dir) {
		if (!fs.existsSync(dir)) return;
		const entries = fs.readdirSync(dir, { withFileTypes: true });
		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (
					entry.name === "node_modules" ||
					entry.name === "dist" ||
					entry.name === ".venv"
				)
					continue;
				scanDir(fullPath);
			} else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
				// Исключаем сам файл secure-store (мигратор) и тест
				if (
					entry.name === "secure-store.ts" ||
					entry.name.includes("security")
				)
					continue;
				const content = fs.readFileSync(fullPath, "utf-8");
				for (const pat of tokenLocalStoragePatterns) {
					const match = content.match(pat);
					assert.ok(
						!match,
						`Forbidden token storage in localStorage detected in ${fullPath}: ${match?.[0]}`,
					);
				}
			}
		}
	}

	for (const root of srcRoots) {
		scanDir(root);
	}
});
