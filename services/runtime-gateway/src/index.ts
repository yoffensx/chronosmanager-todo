/**
 * Runtime MCP Gateway (:8790) — Production Tool Gateway for Hermes & Autonomous Agents.
 *
 * ALLOWLIST контура — статический реестр ALLOWED_TOOLS: по сети доступны ровно
 * перечисленные в нём инструменты, любой другой вызов отклоняется. RBAC поверх
 * списка решается на стороне Hermes (PolicyEngine + agent_tool_grants).
 *
 * Контракты REST-эндпоинтов (совместимы с McpGatewayClient из athena-brain):
 * - GET  /api/tools            → { items, total, tools }
 * - POST /api/tools/:name/call → { success, result?, error? }, тело { arguments }
 * - POST /mcp                  → JSON-RPC (tools/list, tools/call)
 *
 * Подключает Hermes к:
 * - Host Execution Plane: host-control (Full FS, Root Bash, Docker Engine)
 * - Gateway Builtins: mcp-core (gateway__project_init)
 */

import http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
	type HostToolDefinition,
	handleHostControlToolCall,
	hostControlTools,
} from "@aegis/host-control";
import {
	executeProjectInit,
	projectInitToolDefinition,
	resolveWorkspaceRoot,
	type ToolDefinition,
	type ToolExecutionResult,
} from "@aegis/mcp-core";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";

const PORT = Number(
	process.env.PORT || process.env.RUNTIME_GATEWAY_PORT || 8790,
);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR =
	process.env.AEGIS_DATA ||
	process.env.ATHENA_DATA ||
	path.join(
		resolveWorkspaceRoot(path.dirname(fileURLToPath(import.meta.url))),
		".DATA-AEGIS",
	);
const AUDIT_LOG = path.join(DATA_DIR, "mcp-gateway", "audit.log");

/**
 * Единый allowlist инструментов runtime-контура: тулы host-control (host__*)
 * и встроенные инструменты mcp-core (gateway__*). Форма элементов — надмножество
 * контракта McpToolItem (athena-brain, gateway-client).
 */
const ALLOWED_TOOLS: readonly (HostToolDefinition | ToolDefinition)[] = [
	...hostControlTools,
	projectInitToolDefinition,
];

/**
 * Диспетчер вызова инструмента по allowlist: встроенные тулы mcp-core,
 * затем Execution Plane host-control.
 *
 * @param name имя инструмента (каноническое или originalName).
 * @param args аргументы вызова (уже распакованные из тела запроса).
 * @returns MCP-результат исполнения ({content, isError?}).
 * @throws если имя отсутствует в allowlist либо исполнитель упал.
 */
async function executeAllowedTool(
	name: string,
	args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
	const isProjectInit =
		name === projectInitToolDefinition.name ||
		name === projectInitToolDefinition.originalName;
	if (isProjectInit) {
		return executeProjectInit(args);
	}
	if (hostControlTools.some((tool) => tool.name === name)) {
		return handleHostControlToolCall(name, args);
	}
	throw new Error(`Tool '${name}' is not in the runtime-gateway allowlist`);
}

/**
 * Распаковывает тело вызова: McpGatewayClient присылает {"arguments": {...}},
 * прямые curl/IDE-вызовы могут присылать плоский объект аргументов.
 */
function unwrapArguments(body: unknown): Record<string, unknown> {
	if (
		body &&
		typeof body === "object" &&
		"arguments" in body &&
		body.arguments &&
		typeof body.arguments === "object"
	) {
		return body.arguments as Record<string, unknown>;
	}
	return body && typeof body === "object"
		? (body as Record<string, unknown>)
		: {};
}

const app = new Hono();
app.use("*", cors());

app.get("/health", (c) => {
	return c.json({
		status: "ok",
		service: "runtime-gateway",
		plane: "production",
		port: PORT,
		timestamp: new Date().toISOString(),
		hostControlToolsCount: hostControlTools.length,
		toolsCount: ALLOWED_TOOLS.length,
	});
});

app.get("/api/tools", (c) => {
	return c.json({
		items: ALLOWED_TOOLS,
		total: ALLOWED_TOOLS.length,
		tools: ALLOWED_TOOLS,
	});
});

app.post("/api/tools/:name/call", async (c) => {
	const toolName = c.req.param("name");
	const body: unknown = await c.req.json().catch(() => ({}));
	try {
		const result = await executeAllowedTool(toolName, unwrapArguments(body));
		return c.json({ success: true, result });
	} catch (err: unknown) {
		return c.json({
			success: false,
			error: err instanceof Error ? err.message : String(err),
		});
	}
});

// Streamable HTTP & SSE mock/endpoint for Hermes integration
app.post("/mcp", async (c) => {
	const body = await c.req.json().catch(() => ({}));
	const method = body.method;

	if (method === "tools/list") {
		return c.json({
			jsonrpc: "2.0",
			id: body.id,
			result: { tools: ALLOWED_TOOLS },
		});
	}

	if (method === "tools/call") {
		const { name, arguments: toolArgs } = body.params || {};
		try {
			const result = await executeAllowedTool(
				String(name ?? ""),
				(toolArgs ?? {}) as Record<string, unknown>,
			);
			return c.json({
				jsonrpc: "2.0",
				id: body.id,
				result,
			});
		} catch (err: unknown) {
			return c.json({
				jsonrpc: "2.0",
				id: body.id,
				error: {
					code: -32603,
					message: err instanceof Error ? err.message : String(err),
				},
			});
		}
	}

	return c.json({
		jsonrpc: "2.0",
		id: body.id,
		result: {},
	});
});

const server = http.createServer(getRequestListener(app.fetch));

server.listen(PORT, HOST, () => {
	console.log(
		`[runtime-gateway] 🚀 Production MCP Gateway running at http://${HOST}:${PORT}`,
	);
	console.log(`[runtime-gateway] Healthcheck: http://${HOST}:${PORT}/health`);
	console.log(`[runtime-gateway] MCP endpoint: http://${HOST}:${PORT}/mcp`);
	console.log(
		`[runtime-gateway] Allowlist: ${ALLOWED_TOOLS.length} tools (host__*, gateway__*)`,
	);
	console.log(`[runtime-gateway] Audit log:   ${AUDIT_LOG}`);
});

export default app;
