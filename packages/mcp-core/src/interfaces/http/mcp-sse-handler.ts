import { IncomingMessage, ServerResponse } from "node:http";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { GatewayConfig } from "../../config/index.js";
import { AuditLogger } from "../../domain/audit/logger.js";

export type McpServerFactory = (categories?: string[]) => Server;

export class McpSseHandler {
  private serverFactory: McpServerFactory;
  private config: GatewayConfig;
  private auditLogger: AuditLogger;
  private activeTransports: Map<string, SSEServerTransport> = new Map();

  constructor(serverFactory: McpServerFactory, config: GatewayConfig, auditLogger: AuditLogger) {
    this.serverFactory = serverFactory;
    this.config = config;
    this.auditLogger = auditLogger;
  }

  public async handleSse(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.checkAuth(req)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    try {
      const url = new URL(req.url || "/", "http://localhost");
      const categoryParam = url.searchParams.get("category");
      const categories = categoryParam
        ? categoryParam
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean)
        : undefined;

      const transport = new SSEServerTransport("/messages", res);
      const sessionId = transport.sessionId;
      this.activeTransports.set(sessionId, transport);

      transport.onclose = () => {
        this.activeTransports.delete(sessionId);
        this.auditLogger.log({
          action: "mcp_connect",
          target: sessionId,
          status: "success",
          details: { event: "disconnected", categories },
        });
      };

      const sessionServer = this.serverFactory(categories);
      await sessionServer.connect(transport);

      this.auditLogger.log({
        action: "mcp_connect",
        target: sessionId,
        status: "success",
        details: { event: "connected", clientIp: req.socket.remoteAddress, categories },
      });
    } catch (err: unknown) {
      console.error("[McpSseHandler] Failed to establish SSE transport:", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Failed to establish SSE transport" }));
      }
    }
  }

  public async handlePostMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.checkAuth(req)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    const url = new URL(req.url || "/", "http://localhost");
    const sessionId = url.searchParams.get("sessionId");

    if (!sessionId) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Missing sessionId query parameter" }));
      return;
    }

    const transport = this.activeTransports.get(sessionId);
    if (!transport) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `SSE session "${sessionId}" not found or expired` }));
      return;
    }

    try {
      await transport.handlePostMessage(req, res);
    } catch (err: unknown) {
      console.error(`[McpSseHandler] Error handling post message for session ${sessionId}:`, err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Error handling message" }));
      }
    }
  }

  private checkAuth(req: IncomingMessage): boolean {
    if (!this.config.apiToken) {
      return true; // No token required in dev / when unset
    }

    const authHeader = req.headers["authorization"] || "";
    if (!authHeader.startsWith("Bearer ")) {
      return false;
    }

    const token = authHeader.slice(7).trim();
    return token === this.config.apiToken;
  }
}
