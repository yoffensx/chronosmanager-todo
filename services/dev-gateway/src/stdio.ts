/**
 * @file stdio.ts
 * @description Stdio MCP entry point for Hephaestus Dev Gateway.
 * Exposes Builtin Skills, Host Control Tools, Choirboy Lore, and Upstream Tools
 * to local IDE clients (OpenCode, Zed, Antigravity, Cursor) via standard JSON-RPC 2.0.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	handleHostControlToolCall,
	hostControlTools,
} from "@aegis/host-control";
import {
	AuditLogger,
	createMcpServer,
	type GatewayConfig,
	SkillsManager,
	SkillsStorage,
	UpstreamManager,
} from "@aegis/mcp-core";
import { resolveWorkspaceRoot } from "@aegis/mcp-core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createChoirboyTool } from "./choirboy-tool.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serviceRootDir = path.resolve(__dirname, "..");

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

async function main(): Promise<void> {
	// Redirect console.log to stderr so stdout is strictly preserved for MCP JSON-RPC protocol
	const originalLog = console.log;
	console.log = (...args: any[]) => {
		console.error("[hephaestus:stdio]", ...args);
	};

	const config: GatewayConfig = {
		port: 0,
		host: "127.0.0.1",
		apiToken: null,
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

	// Register Host Control Tools
	for (const hostTool of hostControlTools) {
		upstreamManager.registerCustomTool(
			{
				name: hostTool.name,
				originalName: hostTool.name,
				serverName: "hephaestus-host-control",
				category: "development",
				description: hostTool.description,
				inputSchema: hostTool.inputSchema,
			},
			async (args) => {
				return await handleHostControlToolCall(hostTool.name, args);
			},
		);
	}

	// Register Choirboy Context Tool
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

	// 1. Connect stdio transport immediately so OpenCode handshake completes in milliseconds
	// Note: enablePrompts: false prevents OpenCode's Bun Effect runner from crashing on getPrompt during startup
	const server = createMcpServer(skillsManager, upstreamManager, undefined, {
		enablePrompts: false,
	});
	const transport = new StdioServerTransport();
	await server.connect(transport);
	console.error("[hephaestus:stdio] Connected via stdio transport!");

	// 2. Connect configured upstream servers in background (non-blocking)
	upstreamManager.init().catch((err) => {
		console.error(
			`[hephaestus:stdio] Warning during upstream init: ${err.message}`,
		);
	});
}

main().catch((err) => {
	console.error("[hephaestus:stdio] Fatal error on startup:", err);
	process.exit(1);
});
