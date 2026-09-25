/**
 * project-init.test.ts
 *
 * Тесты генератора проектов gateway__project_init:
 * - контракт определения тула (имя, originalName, категория, схема);
 * - валидация naming и нормализации спеки;
 * - состав генерируемых файлов по kind/stack/hasDatabase/botCategory;
 * - детерминизм чистого ядра;
 * - поведение адаптера записи (пустой каталог, отказ перезаписи).
 *
 * FS-тесты пишут только во временный каталог ОС.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { generateProjectFiles } from "../src/domain/tools/builtin/project-init/generator.js";
import {
	executeProjectInit,
	projectInitToolDefinition,
} from "../src/domain/tools/builtin/project-init/index.js";
import {
	FORBIDDEN_NAME_WORDS,
	normalizeProjectSpec,
	toPythonPackageName,
	validateProjectName,
} from "../src/domain/tools/builtin/project-init/spec.js";
import { writeProjectFiles } from "../src/domain/tools/builtin/project-init/writer.js";

const BASE_SPEC = {
	name: "invoice-parser",
	kind: "service",
	stack: "python",
	description: "Парсит входящие инвойсы и публикует нормализованные события",
	port: 8721,
	hasDatabase: true,
	dependenciesOut: ["athena-brain"],
	exposes: ["invoice-parsed.v1"],
	needsBrowserAutomation: false,
} as const;

function tmpRoot(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "project-init-"));
}

describe("Project Init Tool", () => {
	it("should have valid tool definition", () => {
		assert.equal(projectInitToolDefinition.name, "gateway__project_init");
		assert.equal(projectInitToolDefinition.originalName, "project_init");
		assert.equal(projectInitToolDefinition.serverName, "mcp-gateway-internal");
		assert.equal(projectInitToolDefinition.category, "development");
		const required = projectInitToolDefinition.inputSchema.required as string[];
		assert.deepEqual([...required].sort(), [
			"description",
			"kind",
			"name",
			"stack",
			"targetDir",
		]);
	});

	describe("naming validation", () => {
		it("accepts kebab-case names", () => {
			validateProjectName("invoice-parser");
			validateProjectName("netfp-egress-agent");
			validateProjectName("a1");
		});

		it("rejects non-kebab-case names", () => {
			assert.throws(() => validateProjectName("MyProject"), /kebab-case/);
			assert.throws(() => validateProjectName("-lead"), /kebab-case/);
			assert.throws(() => validateProjectName("двойной--дефис"), /kebab-case/);
		});

		it("rejects forbidden words as name segments", () => {
			for (const word of FORBIDDEN_NAME_WORDS) {
				assert.throws(
					() => validateProjectName(`invoice-${word}`),
					/forbidden/,
				);
			}
		});
	});

	describe("spec normalization", () => {
		it("normalizes a valid service spec", () => {
			const spec = normalizeProjectSpec({ ...BASE_SPEC });
			assert.equal(spec.name, "invoice-parser");
			assert.equal(spec.port, 8721);
			assert.equal(spec.hasDatabase, true);
			assert.deepEqual(spec.dependenciesOut, ["athena-brain"]);
			assert.equal(spec.needsBrowserAutomation, false);
		});

		it("rejects invalid kind, stack and port", () => {
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, kind: "library" }),
				/kind/,
			);
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, stack: "rust" }),
				/stack/,
			);
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, port: 0 }),
				/port/,
			);
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, port: 70000 }),
				/port/,
			);
		});

		it("requires description and botCategory for bots", () => {
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, description: "   " }),
				/description/,
			);
			assert.throws(
				() => normalizeProjectSpec({ ...BASE_SPEC, kind: "bot" }),
				/botCategory/,
			);
			const bot = normalizeProjectSpec({
				...BASE_SPEC,
				kind: "bot",
				botCategory: "parser",
			});
			assert.equal(bot.botCategory, "parser");
			assert.throws(
				() =>
					normalizeProjectSpec({
						...BASE_SPEC,
						kind: "bot",
						botCategory: "wizard",
					}),
				/botCategory/,
			);
		});

		it("treats null botCategory as absent", () => {
			const spec = normalizeProjectSpec({ ...BASE_SPEC, botCategory: null });
			assert.equal(spec.botCategory, undefined);
		});

		it("deduplicates and validates contract lists", () => {
			const spec = normalizeProjectSpec({
				...BASE_SPEC,
				dependenciesOut: ["athena-brain", "athena-brain", "  "],
			});
			assert.deepEqual(spec.dependenciesOut, ["athena-brain"]);
			assert.throws(
				() =>
					normalizeProjectSpec({
						...BASE_SPEC,
						exposes: ["bad contract name"],
					}),
				/exposes/,
			);
		});
	});

	describe("pure generation", () => {
		it("generates docs, gates and stack skeleton for python service", () => {
			const project = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC }),
			);
			const paths = project.files.map((f) => f.path);

			for (const expected of [
				"AGENTS.md",
				"README.md",
				"Makefile",
				".gitignore",
				"docs/architecture/component-layout.md",
				"docs/architecture/repository-boundaries.md",
				"docs/engineering.md",
				"docs/adr/TEMPLATE.md",
				"docs/adr/adr-0001-key-decisions.md",
				"tools/arch/component-layout.py",
				"tests/test_architecture_contracts.py",
				"pyproject.toml",
				`src/${toPythonPackageName("invoice-parser")}/__init__.py`,
				"tests/test_smoke.py",
				"Containerfile",
				"migrations/00001_init.sql",
				"migrations/README.md",
			]) {
				assert.ok(
					paths.includes(expected),
					`missing generated file: ${expected}`,
				);
			}

			// Пути — POSIX, уникальные.
			assert.equal(new Set(paths).size, paths.length);
			for (const p of paths)
				assert.ok(!p.includes("\\"), `backslash in path: ${p}`);
		});

		it("renders AGENTS.md with role, gates and boundaries", () => {
			const project = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC }),
			);
			const agents = project.files.find((f) => f.path === "AGENTS.md")!.content;

			assert.ok(agents.includes("# AGENTS.md — invoice-parser"));
			assert.ok(agents.includes("$AEGIS_DATA"));
			assert.ok(agents.includes("bitwarden://"));
			assert.ok(agents.includes("service"));
			assert.ok(agents.includes("8721"));
			assert.ok(agents.includes("`athena-brain`"));
			assert.ok(agents.includes("uv run pytest"));
			assert.ok(agents.includes("Гексагональная архитектура"));
		});

		it("includes mirage/netfp section only when browser automation is requested", () => {
			const withBrowser = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC, needsBrowserAutomation: true }),
			);
			const agentsWith = withBrowser.files.find(
				(f) => f.path === "AGENTS.md",
			)!.content;
			assert.ok(agentsWith.includes("mirage-spoofing-system"));
			assert.ok(agentsWith.includes("patched-chromium-154"));
			assert.ok(agentsWith.includes("netfp"));

			const withoutBrowser = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC }),
			);
			const agentsWithout = withoutBrowser.files.find(
				(f) => f.path === "AGENTS.md",
			)!.content;
			assert.ok(agentsWithout.includes("mirage-spoofing-system"));
			assert.ok(!agentsWithout.includes("proteus daemon"));
		});

		it("omits Containerfile for packages and emits it for services", () => {
			const pkg = generateProjectFiles(
				normalizeProjectSpec({
					...BASE_SPEC,
					kind: "package",
					port: undefined,
				}),
			);
			assert.ok(!pkg.files.some((f) => f.path === "Containerfile"));

			const svc = generateProjectFiles(normalizeProjectSpec({ ...BASE_SPEC }));
			assert.ok(svc.files.some((f) => f.path === "Containerfile"));
			const containerfile = svc.files.find(
				(f) => f.path === "Containerfile",
			)!.content;
			assert.ok(
				containerfile.includes("python:3.12-slim"),
				"image must be pinned",
			);
			assert.ok(!containerfile.includes(":latest"));
		});

		it("emits manifest.yaml with category for bots", () => {
			const bot = generateProjectFiles(
				normalizeProjectSpec({
					...BASE_SPEC,
					kind: "bot",
					port: undefined,
					botCategory: "parser",
				}),
			);
			const manifest = bot.files.find((f) => f.path === "manifest.yaml")!;
			assert.ok(manifest.content.includes("category: parser"));
		});

		it("generates typescript service skeleton with health endpoint", () => {
			const project = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC, stack: "typescript" }),
			);
			const paths = project.files.map((f) => f.path);
			for (const expected of [
				"package.json",
				"pnpm-workspace.yaml",
				"tsconfig.json",
				"src/index.ts",
				"tests/smoke.test.ts",
			]) {
				assert.ok(paths.includes(expected), `missing: ${expected}`);
			}
			const index = project.files.find(
				(f) => f.path === "src/index.ts",
			)!.content;
			assert.ok(index.includes("/health"));
			assert.ok(index.includes("8721"));
			const packageJson = JSON.parse(
				project.files.find((f) => f.path === "package.json")!.content,
			);
			assert.equal(packageJson.name, "invoice-parser");
			assert.ok(packageJson.scripts.typecheck);
		});

		it("generates go layout with module and internal package", () => {
			const project = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC, stack: "go" }),
			);
			const paths = project.files.map((f) => f.path);
			for (const expected of [
				"go.mod",
				"cmd/invoice-parser/main.go",
				"internal/invoice_parser/service.go",
				"internal/invoice_parser/service_test.go",
			]) {
				assert.ok(paths.includes(expected), `missing: ${expected}`);
			}
			const goMod = project.files.find((f) => f.path === "go.mod")!.content;
			assert.ok(goMod.includes("module github.com/yoffensx/invoice-parser"));
		});

		it("emits cli entrypoint only for tools", () => {
			const tool = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC, kind: "tool", port: undefined }),
			);
			assert.ok(
				tool.files.some((f) => f.path === "src/invoice_parser/__main__.py"),
			);

			const svc = generateProjectFiles(normalizeProjectSpec({ ...BASE_SPEC }));
			assert.ok(!svc.files.some((f) => f.path.endsWith("__main__.py")));
		});

		it("is deterministic for the same spec", () => {
			const spec = normalizeProjectSpec({ ...BASE_SPEC });
			const a = generateProjectFiles(spec);
			const b = generateProjectFiles(normalizeProjectSpec({ ...BASE_SPEC }));
			assert.deepEqual(
				a.files.map((f) => f.path),
				b.files.map((f) => f.path),
			);
			assert.deepEqual(
				a.files.map((f) => f.content),
				b.files.map((f) => f.content),
			);
		});

		it("generated python gates compile for every stack (when python available)", () => {
			const probe = spawnSync("python", ["--version"]);
			if (probe.status !== 0) {
				return; // python недоступен в окружении — компиляция проверяется живым прогоном
			}
			const stacks = ["python", "typescript", "go"] as const;
			const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "py-compile-"));
			const files: string[] = [];
			for (const stack of stacks) {
				const project = generateProjectFiles(
					normalizeProjectSpec({ ...BASE_SPEC, stack }),
				);
				const dir = path.join(tmp, stack);
				fs.mkdirSync(dir, { recursive: true });
				for (const f of project.files.filter((file) =>
					file.path.endsWith(".py"),
				)) {
					const target = path.join(dir, path.basename(f.path));
					fs.writeFileSync(target, f.content);
					files.push(target);
				}
			}
			assert.ok(
				files.length >= 6,
				"expected layout gate + contracts test per stack",
			);
			const res = spawnSync("python", [
				"-X",
				"utf8",
				"-m",
				"py_compile",
				...files,
			]);
			assert.equal(res.status, 0, res.stderr.toString());
		});

		it("writes first ADR from decisions when provided", () => {
			const project = generateProjectFiles(
				normalizeProjectSpec({
					...BASE_SPEC,
					decisions: [
						{
							title: "NATS как шина событий",
							context:
								"События инвойсов должны уходить нескольким потребителям",
							decision:
								"Публикация через NATS JetStream, subject invoice-parsed.v1",
						},
					],
				}),
			);
			const adr = project.files.find(
				(f) => f.path === "docs/adr/adr-0001-key-decisions.md",
			)!.content;
			assert.ok(adr.includes("NATS как шина событий"));
			assert.ok(adr.includes("invoice-parsed.v1"));
		});
	});

	describe("filesystem adapter", () => {
		it("writes project into an empty directory and reports files", () => {
			const root = tmpRoot();
			const res = executeProjectInit({ ...BASE_SPEC, targetDir: root });

			assert.ok(fs.existsSync(path.join(root, "AGENTS.md")));
			assert.ok(fs.existsSync(path.join(root, "pyproject.toml")));
			assert.ok(
				fs.existsSync(
					path.join(root, "docs", "adr", "adr-0001-key-decisions.md"),
				),
			);
			assert.ok(
				fs.existsSync(path.join(root, "tools", "arch", "component-layout.py")),
			);

			const report = JSON.parse(res.content[0].text || "{}");
			assert.equal(
				report.fileCount,
				generateProjectFiles(normalizeProjectSpec(BASE_SPEC)).files.length,
			);
			assert.ok(
				path.isAbsolute(report.projectRoot),
				"projectRoot must be absolute",
			);
			assert.ok(report.projectRoot.includes("project-init-"));
			assert.ok(Array.isArray(report.nextSteps) && report.nextSteps.length > 0);
		});

		it("refuses to write into a non-empty directory", () => {
			const root = tmpRoot();
			fs.writeFileSync(path.join(root, "existing.txt"), "keep me");
			const files = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC }),
			).files;
			assert.throws(() => writeProjectFiles(root, files), /not empty/);
		});

		it("refuses a file as targetDir", () => {
			const root = tmpRoot();
			const filePath = path.join(root, "occupied");
			fs.writeFileSync(filePath, "x");
			const files = generateProjectFiles(
				normalizeProjectSpec({ ...BASE_SPEC }),
			).files;
			assert.throws(
				() => writeProjectFiles(filePath, files),
				/not a directory/,
			);
		});

		it("fails fast on invalid spec without writing anything", () => {
			const root = tmpRoot();
			assert.throws(
				() =>
					executeProjectInit({
						...BASE_SPEC,
						name: "common-parser",
						targetDir: root,
					}),
				/forbidden/,
			);
			assert.equal(
				fs.readdirSync(root).length,
				0,
				"no files must be written on invalid spec",
			);
		});
	});
});
