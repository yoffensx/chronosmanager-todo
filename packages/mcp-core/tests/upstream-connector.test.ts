/**
 * upstream-connector.test.ts
 *
 * Юнит-тесты connectUpstream — установка MCP-соединения с одним upstream
 * (connector.ts): выбор транспорта, резолв плейсхолдеров и namespacing
 * инструментов.
 *
 * Фиксируемые контракты:
 *  - stdio: команда, аргументы, cwd и env прогоняются через resolveText; env
 *    формируется копией process.env с перекрытием из конфига (значения конфига
 *    резолвятся);
 *  - sse: url резолвится и превращается в URL; headers конфига передаются в
 *    transport как requestInit.headers;
 *  - http: к headers конфига добавляется дефолтный Accept
 *    "application/json, text/event-stream" (конфиг может его перекрыть);
 *  - категория по умолчанию — "general", явная категория конфига прокидывается
 *    в каждый ToolDefinition;
 *  - toolsResponse.tools без массива (undefined) трактуется как пустой список;
 *  - namespacing: name = "<server>__<tool>", originalName/serverName/category/
 *    description/inputSchema переносятся в определение;
 *  - ошибки: неподдерживаемый транспорт, сбой handshake (client.connect) и
 *    сбой listTools транслируются вызывающему как rejects.
 *
 * Сетевого I/O нет: Client.prototype.connect/listTools замоканы, транспорты
 * только конструируются (spawn/fetch в SDK происходят в transport.start(),
 * который при замоканном connect не вызывается).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { connectUpstream } from "../src/infrastructure/upstream/connector.js";
import type { UpstreamServerConfig } from "../src/infrastructure/upstream/types.js";

/** Типы транспортных аргументов, доступные после конструирования (SDK-приваты). */
interface CapturedStdioParams {
	command: string;
	args?: string[];
	env?: Record<string, string>;
	cwd?: string;
}

/** Замена connect/listTools у SDK-клиента: handshake и листинг без сети. */
function stubClientProtocol(options: {
	tools?: Array<{ name: string; description?: string; inputSchema?: object }>;
	toolsResult?: unknown;
	connectError?: Error;
	listToolsError?: Error;
}): Array<unknown> {
	const transports: Array<unknown> = [];
	mock.method(Client.prototype, "connect", async (transport: unknown) => {
		transports.push(transport);
		if (options.connectError) throw options.connectError;
	});
	mock.method(Client.prototype, "listTools", async () => {
		if (options.listToolsError) throw options.listToolsError;
		if (options.toolsResult !== undefined) return options.toolsResult;
		return { tools: options.tools ?? [] };
	});
	return transports;
}

/** Резолвер-шпион: делает подстановку видимой и записывает вход. */
function spyResolver(resolved: string[] = []): (text: string) => string {
	return (text: string) => {
		resolved.push(text);
		return `R(${text})`;
	};
}

describe("connectUpstream", () => {
	afterEach(() => {
		mock.restoreAll();
	});

	it("stdio: args/cwd/env резолвятся, env — копия process.env с перекрытием из конфига", async () => {
		const transports = stubClientProtocol({
			tools: [
				{
					name: "echo",
					description: "Echo tool",
					inputSchema: { type: "object" },
				},
			],
		});
		const resolvedInput: string[] = [];

		const config: UpstreamServerConfig = {
			transport: "stdio",
			command: "node",
			args: ["${AEGIS_ROOT}/server.js", "--flag"],
			cwd: "/workspace/run",
			env: { GATEWAY_TOKEN: "${SECRET}" },
		};

		const conn = await connectUpstream(
			"chronos",
			config,
			spyResolver(resolvedInput),
		);

		const transport = transports[0];
		assert.ok(
			transport instanceof StdioClientTransport,
			"для stdio-конфига создаётся StdioClientTransport",
		);
		const params = (
			transport as unknown as { _serverParams: CapturedStdioParams }
		)._serverParams;
		assert.equal(
			params.command,
			"R(node)",
			"command прогоняется через resolveText",
		);
		assert.deepEqual(params.args, ["R(${AEGIS_ROOT}/server.js)", "R(--flag)"]);
		assert.equal(params.cwd, "R(/workspace/run)");
		assert.equal(
			params.env?.GATEWAY_TOKEN,
			"R(${SECRET})",
			"env конфига резолвится",
		);
		assert.equal(
			params.env?.PATH,
			process.env.PATH,
			"базовое окружение процесса наследуется",
		);
		assert.deepEqual(resolvedInput, [
			"node",
			"${AEGIS_ROOT}/server.js",
			"--flag",
			"/workspace/run",
			"${SECRET}",
		]);
		assert.equal(conn.toolDefs[0].name, "chronos__echo");
		assert.equal(conn.toolDefs[0].originalName, "echo");
		assert.equal(conn.toolDefs[0].serverName, "chronos");
		assert.equal(
			conn.toolDefs[0].category,
			"general",
			"без категории конфига — general",
		);
		assert.equal(conn.toolDefs[0].description, "Echo tool");
	});

	it("stdio: явная категория конфига прокидывается во все определения инструментов", async () => {
		stubClientProtocol({
			tools: [
				{ name: "scan", inputSchema: { type: "object" } },
				{ name: "export", inputSchema: { type: "object" } },
			],
		});
		const conn = await connectUpstream(
			"recon",
			{ transport: "stdio", command: "python", category: "process" },
			(t) => t,
		);

		assert.equal(conn.category, "process");
		assert.deepEqual(
			conn.toolDefs.map((t) => t.category),
			["process", "process"],
		);
		assert.deepEqual(
			conn.toolDefs.map((t) => t.name),
			["recon__scan", "recon__export"],
		);
	});

	it("stdio: пустой/отсутствующий args и env — транспорт получает базовое окружение", async () => {
		const transports = stubClientProtocol({ tools: [] });
		await connectUpstream(
			"bare",
			{ transport: "stdio", command: "cmd" },
			(t) => t,
		);

		const params = (
			transports[0] as unknown as { _serverParams: CapturedStdioParams }
		)._serverParams;
		assert.deepEqual(params.args, [], "args по умолчанию — пустой список");
		assert.equal(params.cwd, undefined);
		assert.ok(
			params.env && Object.keys(params.env).length > 0,
			"окружение процесса скопировано",
		);
	});

	it("sse: url резолвится в URL транспорта, headers передаются как requestInit", async () => {
		const transports = stubClientProtocol({
			tools: [{ name: "t", inputSchema: { type: "object" } }],
		});
		const resolvedInput: string[] = [];
		// Резолвер меняет query — результат остаётся валидным URL.
		const resolve = (text: string) => {
			resolvedInput.push(text);
			return `${text}?resolved=1`;
		};

		const conn = await connectUpstream(
			"bridge",
			{
				transport: "sse",
				url: "http://127.0.0.1:1/sse",
				headers: { Authorization: "Bearer x" },
			},
			resolve,
		);

		const transport = transports[0];
		assert.ok(transport instanceof SSEClientTransport);
		const url = (transport as unknown as { _url: URL })._url;
		assert.equal(
			url.href,
			new URL("http://127.0.0.1:1/sse?resolved=1").href,
			"url прогнан через resolveText",
		);
		const headers = (
			transport as unknown as {
				_requestInit: { headers?: Record<string, string> };
			}
		)._requestInit?.headers;
		assert.deepEqual(headers, { Authorization: "Bearer x" });
		assert.deepEqual(resolvedInput, ["http://127.0.0.1:1/sse"]);
		assert.equal(conn.toolDefs[0].name, "bridge__t");
	});

	it("http: добавляется дефолтный Accept, кастомные headers мержатся поверх", async () => {
		const transports = stubClientProtocol({
			tools: [{ name: "q", inputSchema: { type: "object" } }],
		});

		await connectUpstream(
			"loki",
			{
				transport: "http",
				url: "http://127.0.0.1:2/mcp",
				headers: { "X-Route-Key": "k1" },
			},
			(t) => t,
		);
		const headers = (
			transports[0] as unknown as {
				_requestInit: { headers?: Record<string, string> };
			}
		)._requestInit?.headers;
		assert.equal(headers?.Accept, "application/json, text/event-stream");
		assert.equal(headers?.["X-Route-Key"], "k1");

		const transports2 = stubClientProtocol({ tools: [] });
		await connectUpstream(
			"loki2",
			{
				transport: "http",
				url: "http://127.0.0.1:3/mcp",
				headers: { Accept: "text/event-stream" },
			},
			(t) => t,
		);
		const headers2 = (
			transports2[0] as unknown as {
				_requestInit: { headers?: Record<string, string> };
			}
		)._requestInit?.headers;
		assert.equal(
			headers2?.Accept,
			"text/event-stream",
			"явный Accept конфига перекрывает дефолт",
		);
	});

	it("http/sse: для URL создаётся new URL — невалидный url роняет коннект", async () => {
		stubClientProtocol({ tools: [] });
		await assert.rejects(
			connectUpstream("bad", { transport: "http", url: "not-a-url" }, (t) => t),
		);
		await assert.rejects(
			connectUpstream("bad", { transport: "sse", url: ":::" }, (t) => t),
		);
	});

	it("toolsResponse.tools без массива трактуется как пустой список", async () => {
		stubClientProtocol({ toolsResult: {} });
		const conn = await connectUpstream(
			"empty",
			{ transport: "stdio", command: "x" },
			(t) => t,
		);
		assert.deepEqual(conn.toolDefs, []);
	});

	it("сбой handshake (client.connect) транслируется вызывающему", async () => {
		stubClientProtocol({ connectError: new Error("spawn failed") });
		await assert.rejects(
			connectUpstream("dead", { transport: "stdio", command: "x" }, (t) => t),
			/spawn failed/,
		);
	});

	it("сбой listTools транслируется вызывающему", async () => {
		stubClientProtocol({ listToolsError: new Error("protocol error") });
		await assert.rejects(
			connectUpstream(
				"half",
				{ transport: "http", url: "http://127.0.0.1:4/mcp" },
				(t) => t,
			),
			/protocol error/,
		);
	});

	it("неподдерживаемый транспорт — reject до создания соединения", async () => {
		const transports = stubClientProtocol({ tools: [] });
		await assert.rejects(
			connectUpstream(
				"weird",
				{ transport: "grpc" } as unknown as UpstreamServerConfig,
				(t) => t,
			),
			/Unsupported transport: grpc/,
		);
		assert.equal(transports.length, 0, "ни один транспорт не конструируется");
	});

	it("клиент создаётся с идентифицирующим именем upstream (для логов сервера)", async () => {
		stubClientProtocol({ tools: [] });
		let connected = false;
		mock.method(Client.prototype, "connect", async () => {
			connected = true;
		});
		const conn = await connectUpstream(
			"named",
			{ transport: "stdio", command: "x" },
			(t) => t,
		);
		assert.ok(connected);
		assert.ok(conn.client instanceof Client);
		const clientInfo = (
			conn.client as unknown as { _clientInfo?: { name?: string } }
		)._clientInfo;
		assert.equal(clientInfo?.name, "mcp-gateway-client-named");
	});
});
