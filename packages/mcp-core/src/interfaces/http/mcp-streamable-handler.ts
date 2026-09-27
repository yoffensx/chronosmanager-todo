/** mcp-streamable-handler.ts — Streamable HTTP транспорт (/mcp), stateless-режим.

Каждый запрос обслуживает собственная пара Server+Transport без сессий:
клиенту не нужно держать долгоживущее SSE-соединение. Легаси /sse сохранён
для клиентов, которые ещё не переехали на Streamable HTTP.
 */
import type http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { AuditLogger } from "../../domain/audit/logger.js";

export class McpStreamableHandler {
  constructor(
    private readonly serverFactory: () => Server,
    private readonly auditLogger: AuditLogger,
    private readonly apiToken: string | null = null
  ) {}

  private isAuthorized(req: http.IncomingMessage): boolean {
    if (!this.apiToken) return true;
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : String(req.headers["x-api-token"] || "");
    return token === this.apiToken;
  }

  public async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.isAuthorized(req)) {
      this.auditLogger.log({
        action: "mcp_connect",
        target: "streamable-http",
        status: "error",
        error: "unauthorized",
      });
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    try {
      // Stateless: сервер и транспорт живут только в рамках запроса.
      const server = this.serverFactory();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        Promise.resolve(transport.close()).catch(() => {});
        Promise.resolve(server.close()).catch(() => {});
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
      this.auditLogger.log({
        action: "mcp_connect",
        target: "streamable-http",
        status: "success",
        details: { method: req.method, path: req.url },
      });
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error("[McpStreamableHandler] Error handling /mcp request:", errorMsg);
      this.auditLogger.log({
        action: "mcp_connect",
        target: "streamable-http",
        status: "error",
        error: errorMsg,
      });
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
      }
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        })
      );
    }
  }
}
