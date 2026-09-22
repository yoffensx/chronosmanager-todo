/**
 * upstream-path-resolver.test.ts
 *
 * Юнит-тесты UpstreamPathResolver — резолвер корневых путей платформы для
 * плейсхолдеров upstream-конфигов (${AEGIS_ROOT}, ${PLATFORM_ROOT},
 * ${CHRONOS_PATH}, ${CHRONOS_ROOT}, ${DATA_ROOT} — семантика в placeholders.ts).
 *
 * Фиксируемые контракты:
 *  - приоритет env-алиасов platformRoot: AEGIS_ROOT → AEGIS_PLATFORM_DIR →
 *    PLATFORM_ROOT; алиас с несуществующим путём
 *    пропускается (existsSync-гейт), управление переходит следующему;
 *  - без env-алиасов корень ищется вверх по дереву от каталога конфига:
 *    прямой маркер (sybil-recon | ops-meta), ветка "repo с apps/mcp-gateway,
 *    у родителя которого есть workspace-маркер", ветка "repo root без
 *    workspace-маркеров" и финальный фолбэк process.cwd() (с console.warn);
 *  - chronosPath: env CHRONOS_PATH (валидный) → канонические кандидаты на
 *    диске (раскладка workspace + prod-путь, без личных машинных путей)
 *    → первый несуществующий канонический кандидат как фолбэк с console.warn;
 *  - dataRoot: AEGIS_DATA → <platformRoot>/.DATA-AEGIS;
 *  - все пути нормализуются к POSIX-слэшам (кроссплатформенные плейсхолдеры);
 *  - resolved-пути кэшируются: повторные resolve() не пересматривают env/диск,
 *    новый экземпляр резолвера видит актуальное окружение.
 *
 * Файловые сценарии исполняются против одноразового дерева в os.tmpdir();
 * переменные окружения сохраняются перед тестом и восстанавливаются после.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { UpstreamPathResolver } from "../src/infrastructure/upstream/path-resolver.js";

/** Нормализация пути к POSIX-слэшам (как внутри резолвера). */
function norm(p: string): string {
	return p.split(path.sep).join("/");
}

/** Все env-переменные, влияющие на резолвер (для изоляции тестов). */
const RESOLVER_ENV_KEYS = [
	"AEGIS_ROOT",
	"AEGIS_PLATFORM_DIR",
	"PLATFORM_ROOT",
	"CHRONOS_PATH",
	"AEGIS_DATA",
] as const;

describe("UpstreamPathResolver", () => {
	let baseDir: string;
	let savedEnv: Record<string, string | undefined>;

	beforeEach(() => {
		baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-path-resolver-"));
		savedEnv = {};
		for (const key of RESOLVER_ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
	});

	afterEach(() => {
		for (const key of RESOLVER_ENV_KEYS) {
			const value = savedEnv[key];
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		fs.rmSync(baseDir, { recursive: true, force: true });
	});

	/** mkdir -p + опциональный пустой файл. */
	function touch(filePath: string): string {
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, "", "utf-8");
		return filePath;
	}

	it("env-алиас AEGIS_ROOT с существующим путём имеет высший приоритет", () => {
		const root = path.join(baseDir, "custom-root");
		fs.mkdirSync(root, { recursive: true });
		process.env.AEGIS_ROOT = root;
		process.env.AEGIS_PLATFORM_DIR = path.join(baseDir, "other");
		fs.mkdirSync(path.join(baseDir, "other"), { recursive: true });

		const resolver = new UpstreamPathResolver(
			path.join(baseDir, "any", "servers.json"),
		);
		assert.equal(resolver.resolve("${AEGIS_ROOT}"), norm(path.resolve(root)));
	});

	it("алиас с несуществующим путём пропускается: AEGIS_ROOT → AEGIS_PLATFORM_DIR", () => {
		process.env.AEGIS_ROOT = path.join(baseDir, "no-such-dir");
		const fallback = path.join(baseDir, "platform");
		fs.mkdirSync(fallback, { recursive: true });
		process.env.AEGIS_PLATFORM_DIR = fallback;

		const resolver = new UpstreamPathResolver(
			path.join(baseDir, "any", "servers.json"),
		);
		assert.equal(
			resolver.resolve("${PLATFORM_ROOT}"),
			norm(path.resolve(fallback)),
		);
	});

	it("цепочка алиасов продолжается через PLATFORM_ROOT", () => {
		const fallback = path.join(baseDir, "generic-root");
		fs.mkdirSync(fallback, { recursive: true });
		process.env.AEGIS_PLATFORM_DIR = path.join(baseDir, "no-such-1");
		process.env.PLATFORM_ROOT = fallback;

		const resolver = new UpstreamPathResolver(
			path.join(baseDir, "any", "servers.json"),
		);
		assert.equal(
			resolver.resolve("${AEGIS_ROOT}"),
			norm(path.resolve(fallback)),
		);
	});

	it("поиск по маркерам: прямой маркер ops-meta в корне workspace", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(resolver.resolve("${AEGIS_ROOT}"), norm(ws));
	});

	it("поиск по маркерам: repo с apps/mcp-gateway и workspace-маркер у родителя", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "sybil-recon"), { recursive: true });
		const configPath = touch(
			path.join(ws, "athena", "apps", "mcp-gateway", "config", "servers.json"),
		);

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${AEGIS_ROOT}"),
			norm(ws),
			"маркер в родителе repo поднимает корень до workspace",
		);
	});

	it("поиск по маркерам: repo root без workspace-маркеров возвращается как корень", () => {
		const ws = path.join(baseDir, "ws");
		const configPath = touch(
			path.join(ws, "athena", "apps", "mcp-gateway", "config", "servers.json"),
		);

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${AEGIS_ROOT}"),
			norm(path.join(ws, "athena")),
		);
	});

	it("без env и маркеров — фолбэк на process.cwd()", () => {
		const plain = path.join(baseDir, "plain");
		const configPath = touch(path.join(plain, "config", "servers.json"));

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${AEGIS_ROOT}"),
			norm(path.resolve(process.cwd())),
		);
	});

	it("chronosPath: валидный CHRONOS_PATH перекрывает всех кандидатов", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const chronos = touch(path.join(baseDir, "chrono", "index.js"));
		process.env.CHRONOS_PATH = chronos;
		const configPath = touch(path.join(ws, "config", "servers.json"));

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${CHRONOS_PATH}"),
			norm(path.resolve(chronos)),
		);
	});

	it("chronosPath: канонический кандидат рядом с workspace находится на диске", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const candidate = touch(
			path.join(
				baseDir,
				"chronosmanager-todo",
				"chronosmanager-todo-mcp-server",
				"dist",
				"index.js",
			),
		);
		const configPath = touch(path.join(ws, "config", "servers.json"));

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${CHRONOS_PATH}"),
			norm(path.resolve(candidate)),
		);
		assert.equal(
			resolver.resolve("${CHRONOS_ROOT}"),
			norm(path.resolve(path.dirname(candidate))),
			"CHRONOS_ROOT — каталог, содержащий точку входа MCP-сервера",
		);
	});

	it("chronosPath: без кандидатов возвращается первый канонический путь (фолбэк)", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));

		const expectedFallback = path.join(
			ws,
			"..",
			"chronosmanager-todo",
			"chronosmanager-todo-mcp-server",
			"dist",
			"index.js",
		);

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve("${CHRONOS_PATH}"),
			norm(path.resolve(expectedFallback)),
		);
	});

	it("chronosPath: деградация на фолбэк сопровождается console.warn с подсказкой CHRONOS_PATH", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));

		const warnings: string[] = [];
		const originalWarn = console.warn;
		console.warn = (msg?: unknown) => {
			warnings.push(String(msg));
		};
		try {
			const resolver = new UpstreamPathResolver(configPath);
			resolver.resolve("${CHRONOS_PATH}");
		} finally {
			console.warn = originalWarn;
		}

		assert.ok(
			warnings.some((w) => w.includes("CHRONOS_PATH")),
			"warn называет env-переменную для явной настройки",
		);
	});

	it("dataRoot: AEGIS_DATA → <platformRoot>/.DATA-AEGIS", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));
		const resolver = new UpstreamPathResolver(configPath);

		process.env.AEGIS_DATA = path.join(baseDir, "data-a");
		assert.equal(
			resolver.resolve("${DATA_ROOT}"),
			norm(path.resolve(process.env.AEGIS_DATA)),
		);

		const second = new UpstreamPathResolver(configPath);
		delete process.env.AEGIS_DATA;
		assert.equal(
			second.resolve("${DATA_ROOT}"),
			norm(path.join(ws, ".DATA-AEGIS")),
		);
	});

	it("resolved-пути кэшируются: смена env между вызовами не меняет результат", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));
		const resolver = new UpstreamPathResolver(configPath);

		process.env.AEGIS_DATA = path.join(baseDir, "data-first");
		const first = resolver.resolve("${DATA_ROOT}");
		assert.equal(first, norm(path.resolve(process.env.AEGIS_DATA)));

		delete process.env.AEGIS_DATA;
		assert.equal(
			resolver.resolve("${DATA_ROOT}"),
			first,
			"кэш путей переживает смену окружения",
		);

		const fresh = new UpstreamPathResolver(configPath);
		assert.equal(
			fresh.resolve("${DATA_ROOT}"),
			norm(path.join(ws, ".DATA-AEGIS")),
			"новый экземпляр пересчитывает пути по актуальному окружению",
		);
	});

	it("resolve подставляет плейсхолдеры внутрь составных строк аргументов", () => {
		const ws = path.join(baseDir, "ws");
		fs.mkdirSync(path.join(ws, "ops-meta"), { recursive: true });
		const configPath = touch(path.join(ws, "config", "servers.json"));
		process.env.AEGIS_DATA = path.join(baseDir, "data");

		const resolver = new UpstreamPathResolver(configPath);
		assert.equal(
			resolver.resolve(
				"serve --root ${AEGIS_ROOT}/repo --data ${DATA_ROOT}/cache",
			),
			`serve --root ${norm(ws)}/repo --data ${norm(path.resolve(path.join(baseDir, "data")))}/cache`,
		);
	});
});
