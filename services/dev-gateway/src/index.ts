/**
 * Dev MCP Gateway (:8791) — Development Tool Gateway for Client IDEs & Agents.
 *
 * Exposes:
 * - 15 Builtin Skills (Prompts, System Design, Troubleshooting, etc.)
 * - Cross-IDE Rule Synchronization (GLOBAL_AGENT_RULES.md)
 * - Development upstream tools (AST-grep, PostgreSQL Ops, Docker Ops, Context7)
 * - Host Control Tools (Full FS, Root Bash, Docker Engine) for local & remote AI pairs
 * - SSE (/sse) and Streamable HTTP (/mcp) transports
 */

import * as fs from "node:fs";
import http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	handleHostControlToolCall,
	hostControlTools,
} from "@aegis/host-control";
import {
	AuditLogger,
	createHttpApp,
	createMcpServer,
	type GatewayConfig,
	McpSseHandler,
	McpStreamableHandler,
	SkillsManager,
	SkillsStorage,
	UpstreamManager,
} from "@aegis/mcp-core";
import { resolveWorkspaceRoot } from "@aegis/mcp-core";
import { getRequestListener } from "@hono/node-server";
import { createChoirboyTool } from "./choirboy-tool.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serviceRootDir = path.resolve(__dirname, "..");

const PORT = Number(process.env.PORT || process.env.DEV_GATEWAY_PORT || 8791);
const HOST = process.env.HOST || process.env.DEV_GATEWAY_HOST || "0.0.0.0";
const BASE_DATA_DIR =
	process.env.MCP_GATEWAY_DATA_DIR ||
	(process.env.AEGIS_DATA
		? path.join(process.env.AEGIS_DATA, "hephaestus", "dev-gateway")
		: path.join(resolveWorkspaceRoot(__dirname), ".DATA-AEGIS", "hephaestus", "dev-gateway"));

const SKILLS_DIR = path.join(BASE_DATA_DIR, "skills");
const BUILTIN_SKILLS_DIR =
	process.env.MCP_GATEWAY_BUILTIN_SKILLS_DIR ||
	path.join(serviceRootDir, "builtin-skills");
const SERVERS_CONFIG_PATH =
	process.env.MCP_GATEWAY_SERVERS_CONFIG ||
	path.join(serviceRootDir, "config", "servers.dev.json");
const AUDIT_LOG_PATH = path.join(BASE_DATA_DIR, "audit.log");
const RULES_PATH =
	process.env.MCP_GATEWAY_RULES_PATH ||
	path.join(serviceRootDir, "config", "GLOBAL_AGENT_RULES.md");

process.env.MCP_GATEWAY_RULES_PATH = RULES_PATH;
process.env.MCP_GATEWAY_BUILTIN_SKILLS_DIR = BUILTIN_SKILLS_DIR;
process.env.MCP_GATEWAY_SERVERS_CONFIG = SERVERS_CONFIG_PATH;

async function main(): Promise<void> {
	console.log(
		`[dev-gateway] Starting Dev MCP Gateway v0.1.0 on port ${PORT}...`,
	);
	console.log(`[dev-gateway] Data dir:    ${BASE_DATA_DIR}`);
	console.log(`[dev-gateway] Skills dir:  ${BUILTIN_SKILLS_DIR}`);
	console.log(`[dev-gateway] Servers cfg: ${SERVERS_CONFIG_PATH}`);

	const config: GatewayConfig = {
		port: PORT,
		host: HOST,
		apiToken: process.env.DEV_GATEWAY_API_TOKEN || null,
		dataDir: BASE_DATA_DIR,
		skillsDir: SKILLS_DIR,
		builtinSkillsDir: BUILTIN_SKILLS_DIR,
		serversConfigPath: SERVERS_CONFIG_PATH,
		auditLogPath: AUDIT_LOG_PATH,
		logLevel: process.env.LOG_LEVEL || "info",
	};

	const auditLogger = new AuditLogger(config.auditLogPath);
	const skillsStorage = new SkillsStorage(
		config.skillsDir,
		config.builtinSkillsDir,
	);
	const skillsManager = new SkillsManager(skillsStorage, auditLogger);
	const upstreamManager = new UpstreamManager(
		config.serversConfigPath,
		auditLogger,
	);

	// Register Host Control Tools into UpstreamManager
	for (const hostTool of hostControlTools) {
		upstreamManager.registerCustomTool(
			{
				name: hostTool.name,
				originalName: hostTool.name,
				serverName: "mcp-gateway-internal",
				category: "development",
				description: hostTool.description,
				inputSchema: hostTool.inputSchema,
			},
			async (args) => {
				return await handleHostControlToolCall(hostTool.name, args);
			},
		);
	}

	// Register Choirboy Context Tool into UpstreamManager
	const choirboyDir = path.resolve(
		serviceRootDir,
		"..",
		"..",
		"tools",
		"choirboy",
	);
	const { definition: choirboyDef, handler: choirboyHandler } =
		createChoirboyTool(choirboyDir);
	upstreamManager.registerCustomTool(choirboyDef, choirboyHandler);

	// Connect configured upstream servers (chronosmanager, etc.)
	await upstreamManager.init().catch((err) => {
		console.warn(`[dev-gateway] Warning during upstream init:`, err.message);
	});

	const sseHandler = new McpSseHandler(
		(categories) => createMcpServer(skillsManager, upstreamManager, categories),
		config,
		auditLogger,
	);

	const streamableHandler = new McpStreamableHandler(
		() => createMcpServer(skillsManager, upstreamManager),
		auditLogger,
		config.apiToken,
	);

	const app = createHttpApp(config, skillsManager, upstreamManager);

	// Serve client auto-connector script & CLI
	const setupScriptPath = path.resolve(
		serviceRootDir,
		"..",
		"..",
		"tools",
		"client-setup",
		"connect-client.py",
	);
	const aegisCliPath = path.resolve(
		serviceRootDir,
		"..",
		"..",
		"tools",
		"client-setup",
		"aegis_cli.py",
	);

	app.get("/setup.py", (c) => {
		if (fs.existsSync(setupScriptPath)) {
			const script = fs.readFileSync(setupScriptPath, "utf-8");
			return c.text(script, 200, {
				"Content-Type": "text/x-python; charset=utf-8",
			});
		}
		return c.text("# Error: connect-client.py not found on gateway\n", 404);
	});

	app.get("/aegis.py", (c) => {
		if (fs.existsSync(aegisCliPath)) {
			const script = fs.readFileSync(aegisCliPath, "utf-8");
			return c.text(script, 200, {
				"Content-Type": "text/x-python; charset=utf-8",
			});
		}
		return c.text("# Error: aegis_cli.py not found on gateway\n", 404);
	});
	app.get("/cli.py", (c) => c.redirect("/aegis.py"));

	const honoListener = getRequestListener(app.fetch);

	const server = http.createServer(async (req, res) => {
		const url = req.url || "/";
		const pathname = url.split("?")[0];

		if (pathname === "/sse" && req.method === "GET") {
			await sseHandler.handleSse(req, res);
			return;
		}

		if (pathname === "/messages" && req.method === "POST") {
			await sseHandler.handlePostMessage(req, res);
			return;
		}

		if (pathname === "/mcp") {
			await streamableHandler.handleRequest(req, res);
			return;
		}

		honoListener(req, res);
	});

	server.listen(config.port, config.host, () => {
		console.log(
			`[dev-gateway] 🚀 Dev MCP Gateway running at http://${config.host}:${config.port}`,
		);
		console.log(
			`[dev-gateway] Health: http://${config.host}:${config.port}/health`,
		);
		console.log(
			`[dev-gateway] SSE:    http://${config.host}:${config.port}/sse`,
		);
		console.log(
			`[dev-gateway] MCP:    http://${config.host}:${config.port}/mcp`,
		);
		console.log(
			`[dev-gateway] Tools:  http://${config.host}:${config.port}/api/tools`,
		);
		console.log(
			`[dev-gateway] Skills: http://${config.host}:${config.port}/api/skills`,
		);
		console.log(
			`[dev-gateway] Setup:  http://${config.host}:${config.port}/setup.py`,
		);
	});

	const shutdown = async (signal: string) => {
		console.log(
			`\n[dev-gateway] Received ${signal}, shutting down gracefully...`,
		);
		await upstreamManager.disconnectAll();
		server.close(() => {
			console.log(`[dev-gateway] Server stopped.`);
			process.exit(0);
		});
	};

	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
	console.error(`[dev-gateway] Fatal error on startup:`, err);
	process.exit(1);
});
