/**
 * connector.ts
 *
 * Установка MCP-соединения с одним upstream-сервером: выбор транспорта
 * (stdio / SSE / streamable HTTP), резолв плейсхолдеров в аргументах, url и
 * env, handshake и снятие списка инструментов.
 *
 * Модуль не владеет состоянием менеджера: он возвращает клиент и определения
 * инструментов, а соединения/кэш/аудит ведёт UpstreamManager.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  UpstreamServerConfig,
  StdioServerConfig,
  SseServerConfig,
  HttpServerConfig,
  ServerCategory,
} from "./types.js";
import type { ToolDefinition } from "../../domain/tools/types.js";

/** Результат успешного коннекта: готовый клиент и инструменты сервера. */
export interface UpstreamConnection {
  client: Client;
  /** По одному определению на инструмент upstream (namespaced name внутри). */
  toolDefs: ToolDefinition[];
  category: ServerCategory;
}

/**
 * Подключается к upstream и снимает список его инструментов.
 *
 * @throws Ошибка unsupported transport или любой сбой handshake/listTools —
 * вызывающий фиксирует статус и событие аудита.
 */
export async function connectUpstream(
  name: string,
  config: UpstreamServerConfig,
  resolveText: (text: string) => string
): Promise<UpstreamConnection> {
  const category: ServerCategory = config.category || "general";

  const client = new Client(
    {
      name: `mcp-gateway-client-${name}`,
      version: "0.1.0",
    },
    {
      capabilities: {},
    }
  );

  if (config.transport === "stdio") {
    const stdioCfg = config as StdioServerConfig;
    const resolvedArgs = (stdioCfg.args || []).map((arg) => resolveText(arg));
    const resolvedCwd = stdioCfg.cwd ? resolveText(stdioCfg.cwd) : undefined;
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) {
        env[key] = value;
      }
    }
    if (stdioCfg.env) {
      for (const [k, v] of Object.entries(stdioCfg.env)) {
        env[k] = resolveText(v);
      }
    }

    const transport = new StdioClientTransport({
      command: stdioCfg.command,
      args: resolvedArgs,
      env,
      cwd: resolvedCwd,
    });
    await client.connect(transport);
  } else if (config.transport === "sse") {
    const sseCfg = config as SseServerConfig;
    const resolvedUrl = resolveText(sseCfg.url);
    const transport = new SSEClientTransport(new URL(resolvedUrl), {
      requestInit: {
        headers: sseCfg.headers,
      },
    });
    await client.connect(transport);
  } else if (config.transport === "http") {
    const httpCfg = config as HttpServerConfig;
    const resolvedUrl = resolveText(httpCfg.url);
    const transport = new StreamableHTTPClientTransport(new URL(resolvedUrl), {
      requestInit: {
        headers: {
          Accept: "application/json, text/event-stream",
          ...httpCfg.headers,
        },
      },
    });
    await client.connect(transport);
  } else {
    throw new Error(`Unsupported transport: ${(config as { transport: string }).transport}`);
  }

  const toolsResponse = await client.listTools();
  const tools = toolsResponse.tools || [];

  // Namespacing format: serverName__toolName; originalName регистрирует менеджер
  // только если имя ещё не занято другим сервером.
  const toolDefs = tools.map(
    (t): ToolDefinition => ({
      name: `${name}__${t.name}`,
      originalName: t.name,
      serverName: name,
      category,
      description: t.description,
      inputSchema: t.inputSchema as ToolDefinition["inputSchema"],
    })
  );

  return { client, toolDefs, category };
}
