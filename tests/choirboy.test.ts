import assert from "node:assert";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

describe("Choirboy-Prompt Tool Smoke & Integrity Test", () => {
	const choirboyDir = path.resolve(process.cwd(), "tools", "choirboy");

	it("should have choirboy root directory and key canon files", () => {
		assert.ok(
			fs.existsSync(choirboyDir),
			"tools/choirboy directory must exist",
		);

		const canonFiles = [
			"prompt.md",
			"security-posture.md",
			"security-audit-runbook.md",
			"lore.md",
			"user.md",
			"install.sh",
			path.join("context", "research-index.md"),
			path.join("hooks", "session-start.sh"),
			path.join("adapters", "antigravity", "choirboy_hook.py"),
			path.join("tests", "test_antigravity_hook.py"),
			path.join("scripts", "artifact-generator.py"),
			path.join("scripts", "update.py"),
		];

		for (const relPath of canonFiles) {
			const fullPath = path.join(choirboyDir, relPath);
			assert.ok(
				fs.existsSync(fullPath),
				`File ${relPath} must exist in tools/choirboy`,
			);
			const stat = fs.statSync(fullPath);
			assert.ok(stat.size > 0, `File ${relPath} must not be empty`);
		}
	});

	it("should verify research corpus contains core technical analyses", () => {
		const researchDir = path.join(choirboyDir, "research");
		assert.ok(fs.existsSync(researchDir), "research/ directory must exist");

		const expectedResearches = [
			"01-telegram-stars.md",
			"05-comfyui-realism-pipeline.md",
			"07-x-reply-farm.md",
			"11-coldcard-entropy-heist.md",
			"15-multiaccounting-foundations.md",
			"21-total-web-parsing.md",
			"22-security-capability-router.md",
		];

		for (const resFile of expectedResearches) {
			const fullPath = path.join(researchDir, resFile);
			assert.ok(
				fs.existsSync(fullPath),
				`Research document ${resFile} must exist`,
			);
		}

		const coldcardScript = path.join(
			researchDir,
			"coldcard",
			"yasmarang_reconstruction.py",
		);
		assert.ok(
			fs.existsSync(coldcardScript),
			"Coldcard yasmarang reconstruction script must exist",
		);
	});

	it("should verify update.py executes --check successfully", () => {
		const updateScript = path.join(choirboyDir, "scripts", "update.py");
		assert.ok(
			fs.existsSync(updateScript),
			"tools/choirboy/scripts/update.py must exist",
		);

		const stdout = execFileSync(
			"python",
			["-X", "utf8", updateScript, "--check"],
			{
				encoding: "utf-8",
				cwd: choirboyDir,
			},
		);

		assert.ok(
			stdout.includes("integrity check PASSED"),
			"Integrity check must report PASSED",
		);
	});
});
