#!/usr/bin/env node

/**
 * setup-zcode-mcp.mjs — Кроссплатформенный автоконфигуратор MCP для ZCode
 *
 * Работает автономно на:
 * - Windows (Client, Comp3, Dev)
 * - Linux (Server, Production, Staging, WSL2)
 * - macOS
 *
 * Без внешних зависимостей. Находит пути к репозиторию, ноде и серверам,
 * генерирует валидные конфигурации для ZCode (User scope + Workspace scope).
 */

import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 1. Определение корня платформы
function findPlatformRoot() {
	if (
		process.env.AEGIS_PLATFORM_DIR &&
		fs.existsSync(process.env.AEGIS_PLATFORM_DIR)
	) {
		return path.resolve(process.env.AEGIS_PLATFORM_DIR);
	}
	let curr = __dirname;
	for (let i = 0; i < 6; i++) {
		if (
			fs.existsSync(path.join(curr, "sybil-recon")) ||
			fs.existsSync(path.join(curr, "ops-meta")) ||
			fs.existsSync(path.join(curr, "apps", "mcp-gateway"))
		) {
			return path.resolve(curr);
		}
		const parent = path.dirname(curr);
		if (parent === curr) break;
		curr = parent;
	}
	return path.resolve(process.cwd());
}

const platformRoot = findPlatformRoot();
const homeDir = os.homedir();
const nodePath = process.execPath; // Полный путь к node на текущей ОС

console.log(
	"==================================================================",
);
console.log("  🚀 Aegis Platform — Универсальный автоконфигуратор MCP");
console.log(
	"==================================================================",
);
console.log(`ОС:               ${os.type()} (${os.platform()} ${os.arch()})`);
console.log(`Node.js:          ${process.version} (${nodePath})`);
console.log(`Корень платформы: ${platformRoot}`);
console.log(`Домашний каталог: ${homeDir}`);

// 2. Пути к mcp-gateway и сборка dist/stdio.js при необходимости
const gatewayDir = path.join(platformRoot, "apps", "mcp-gateway");
const stdioJsPath = path.join(gatewayDir, "dist", "stdio.js");

if (!fs.existsSync(stdioJsPath)) {
	console.log("🔨 Собираем apps/mcp-gateway/dist/stdio.js...");
	try {
		execSync("pnpm run build || npm run build || npx tsc -p tsconfig.json", {
			cwd: gatewayDir,
			stdio: "inherit",
		});
	} catch (err) {
		console.warn("⚠️ Предупреждение при сборке mcp-gateway:", err.message);
	}
}

// Нормализация путей с прямыми слешами для кроссплатформенности в JSON
const normStdioPath = stdioJsPath.split(path.sep).join("/");

// 3. Поиск Chronosmanager
function findChronosPath() {
	if (process.env.CHRONOS_PATH && fs.existsSync(process.env.CHRONOS_PATH)) {
		return path.resolve(process.env.CHRONOS_PATH).split(path.sep).join("/");
	}
	const candidates = [
		path.join(
			platformRoot,
			"..",
			"chronosmanager-todo",
			"chronosmanager-todo-mcp-server",
			"dist",
			"index.js",
		),
		path.join(
			platformRoot,
			"chronosmanager-todo",
			"chronosmanager-todo-mcp-server",
			"dist",
			"index.js",
		),
		path.join(
			platformRoot,
			"submodules",
			"chronosmanager-todo",
			"dist",
			"index.js",
		),
		"/opt/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js",
	];
	for (const c of candidates) {
		if (fs.existsSync(c)) {
			return path.resolve(c).split(path.sep).join("/");
		}
	}
	return null;
}

const chronosPath = findChronosPath();

// 4. Формирование конфигурации MCP
const mcpServers = {
	"mcp-gateway": {
		type: "stdio",
		command: "node",
		args: [normStdioPath],
		enabled: true,
	},
};

if (chronosPath) {
	mcpServers["chronosmanager"] = {
		type: "stdio",
		command: "node",
		args: [chronosPath],
		enabled: true,
	};
	console.log(`✅ Chronosmanager найден: ${chronosPath}`);
} else {
	console.log(
		`ℹ️ Chronosmanager не найден локально (будет доступен через mcp-gateway proxy)`,
	);
}

// 5. Целевые файлы конфигурации ZCode
const targets = [
	// 1) User scope: ~/.zcode/cli/config.json (глобально для всех окон ZCode)
	path.join(homeDir, ".zcode", "cli", "config.json"),
	// 2) Workspace scope: <repo>/.zcode/config.json (для репозитория платформы)
	path.join(platformRoot, ".zcode", "config.json"),
	// 3) Fallback: ~/.agents/mcp.json
	path.join(homeDir, ".agents", "mcp.json"),
];

let updatedCount = 0;

for (const targetFile of targets) {
	try {
		const targetDir = path.dirname(targetFile);
		if (!fs.existsSync(targetDir)) {
			fs.mkdirSync(targetDir, { recursive: true });
		}

		let config = {};
		if (fs.existsSync(targetFile)) {
			try {
				config = JSON.parse(fs.readFileSync(targetFile, "utf-8")) || {};
			} catch {
				config = {};
			}
		}

		if (
			targetFile.endsWith(".agents" + path.sep + "mcp.json") ||
			targetFile.endsWith(".agents/mcp.json")
		) {
			// Fallback format (top-level mcpServers)
			if (!config.mcpServers) config.mcpServers = {};
			for (const [k, v] of Object.entries(mcpServers)) {
				config.mcpServers[k] = {
					command: v.command,
					args: v.args,
				};
			}
		} else {
			// Canonical ZCode format (nested mcp.servers)
			if (!config.mcp) config.mcp = {};
			config.mcp.servers = {
				...(config.mcp.servers || {}),
				...mcpServers,
			};
		}

		fs.writeFileSync(targetFile, JSON.stringify(config, null, 2), "utf-8");
		console.log(`✅ Записано в: ${targetFile}`);
		updatedCount++;
	} catch (err) {
		console.error(`❌ Ошибка записи в ${targetFile}:`, err.message);
	}
}

console.log(
	"------------------------------------------------------------------",
);
console.log(
	`🎉 Готово! Синхронизировано ${Object.keys(mcpServers).length} MCP серверов в ${updatedCount} конфигурационных файлов.`,
);
console.log(
	"👉 При открытии ZCode на этой машине сервера подключатся АВТОМАТИЧЕСКИ.",
);
console.log(
	"==================================================================",
);
