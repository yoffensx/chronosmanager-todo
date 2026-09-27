/**
 * manager.ts
 *
 * UpstreamManager — оркестратор upstream-подключений MCP-гейтвея. Владеет
 * соединениями, кэшем инструментов, статусами и событиями аудита; составные
 * части вынесены в модули рядом:
 *   - `config-file.ts` — чтение/запись конфига серверов (mtime-кэш);
 *   - `path-resolver.ts` — корни платформы и плейсхолдеры (кэш путей);
 *   - `connector.ts` — транспорт и handshake одного upstream;
 *   - `internal-tools.ts` — встроенные инструменты гейтвея;
 *   - `categories.ts` — справочник категорий и сводка;
 *   - `reconnect-scheduler.ts` — backoff-ретраи переподключения;
 *   - `resilience.ts` — таймаут вызова и backoff-задержки.
 *
 * Инвариант отказоустойчивости: зависший/упавший upstream детектируется
 * health-check ping'ом, инструменты сервера снимаются точечно (internal и
 * чужие серверы не трогаются), переподключение — с ограниченными ретраями.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type {
  UpstreamServerConfig,
  UpstreamServerStatus,
} from "./types.js";
import { withTimeout } from "./resilience.js";
import { UpstreamConfigFile } from "./config-file.js";
import { UpstreamPathResolver } from "./path-resolver.js";
import { InternalToolRegistry, type GatewayFacade, type CustomToolHandler } from "./internal-tools.js";
import { connectUpstream } from "./connector.js";
import { summarizeCategories } from "./categories.js";
import { ReconnectScheduler } from "./reconnect-scheduler.js";
import type { ToolDefinition, ToolExecutionResult } from "../../domain/tools/types.js";
import type { AuditLogger } from "../../domain/audit/logger.js";

interface ActiveUpstreamConnection {
  client: Client;
  config: UpstreamServerConfig;
  status: UpstreamServerStatus;
}

export class UpstreamManager implements GatewayFacade {
  private readonly configFile: UpstreamConfigFile;
  private readonly pathResolver: UpstreamPathResolver;
  private readonly internalTools = new InternalToolRegistry();
  private readonly reconnects: ReconnectScheduler;
  private readonly auditLogger: AuditLogger;
  private connections: Map<string, ActiveUpstreamConnection> = new Map();
  private toolsCache: Map<string, ToolDefinition> = new Map();

  // Отказоустойчивость: таймаут вызова, периодический health-check ping,
  // авто-reconnect с backoff (упавший stdio-process оживал только по ручному reload).
  private readonly toolTimeoutMs: number;
  private readonly healthIntervalMs: number;
  private healthTimer: NodeJS.Timeout | null = null;

  constructor(configPath: string, auditLogger: AuditLogger) {
    this.configFile = new UpstreamConfigFile(configPath);
    this.pathResolver = new UpstreamPathResolver(configPath);
    this.auditLogger = auditLogger;
    this.toolTimeoutMs = Number(process.env.MCP_GATEWAY_TOOL_TIMEOUT_MS || 30_000);
    this.healthIntervalMs = Number(process.env.MCP_GATEWAY_HEALTH_INTERVAL_MS || 60_000);
    const reconnectMaxAttempts = Math.max(1, Number(process.env.MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS || 3));
    this.reconnects = new ReconnectScheduler(reconnectMaxAttempts);
    // Внутренние инструменты доступны сразу, до подключения upstream'ов.
    this.internalTools.registerInto(this.toolsCache);
  }

  public async init(): Promise<void> {
    // 1. Register internal gateway tools (built-in)
    this.internalTools.registerInto(this.toolsCache);

    // 2. Connect configured upstream servers — параллельно: каждый stdio-connect
    // это spawn процесса + handshake + listTools; последовательно (как было)
    // это множило latency апстримов при каждом старте/reload.
    const serversConfig = this.configFile.load();
    const entries = Object.entries(serversConfig.servers).filter(
      ([, config]) => config.enabled !== false
    );
    const results = await Promise.allSettled(
      entries.map(([name, config]) => this.connectServer(name, config))
    );
    results.forEach((res, i) => {
      if (res.status === "rejected") {
        const reason = res.reason instanceof Error ? res.reason.message : res.reason;
        console.warn(`[UpstreamManager] Failed to connect server "${entries[i][0]}":`, reason);
      }
    });

    this.startHealthChecks();
  }

  public async reload(): Promise<void> {
    await this.disconnectAll();
    await this.init();
  }

  /**
   * Динамическое включение/выключение upstream без правки JSON руками:
   * флаг пишется обратно в конфиг-файл, соединение поднимается/рвётся точечно.
   */
  public async setServerEnabled(name: string, enabled: boolean): Promise<UpstreamServerStatus> {
    const cfg = this.configFile.load();
    const serverCfg = cfg.servers[name];
    if (!serverCfg) {
      throw new Error(`Server "${name}" not found in configuration`);
    }

    if ((serverCfg.enabled ?? true) !== enabled) {
      serverCfg.enabled = enabled;
      this.configFile.write(cfg);
    }

    const isConnected = this.connections.has(name);
    if (enabled && !isConnected) {
      try {
        await this.connectServer(name, serverCfg);
      } catch (err: unknown) {
        // Статус уже помечен и событие в аудите (connectServer); отдаём текущий статус.
        console.warn(`[UpstreamManager] Enable "${name}": connect failed:`, err);
      }
    } else if (!enabled && isConnected) {
      await this.disconnectServer(name);
    }

    const status = this.listServers().find((s) => s.name === name);
    if (!status) throw new Error(`Server "${name}" vanished after toggle`);
    return status;
  }

  /** Точечно разорвать соединение с одним upstream и снять его инструменты. */
  public async disconnectServer(name: string): Promise<void> {
    const conn = this.connections.get(name);
    if (!conn) return;
    try {
      await conn.client.close();
    } catch (err) {
      console.warn(`[UpstreamManager] Error closing connection for ${name}:`, err);
    }
    this.connections.delete(name);
    this.removeServerTools(name);
    this.auditLogger.log({
      action: "mcp_connect",
      target: name,
      status: "success",
      details: { disconnected: true, reason: "disabled" },
    });
  }

  public async disconnectAll(): Promise<void> {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.reconnects.clearAll();
    for (const [name, conn] of this.connections.entries()) {
      try {
        await conn.client.close();
      } catch (err) {
        console.warn(`[UpstreamManager] Error closing connection for ${name}:`, err);
      }
    }
    this.connections.clear();
    this.toolsCache.clear();
    this.internalTools.registerInto(this.toolsCache);
  }

  public listServers(categories?: string[]): UpstreamServerStatus[] {
    const allConfig = this.configFile.load();
    const result: UpstreamServerStatus[] = [];

    for (const [name, config] of Object.entries(allConfig.servers)) {
      const active = this.connections.get(name);

      if (categories && categories.length > 0) {
        const category = config.category || "general";
        if (!categories.includes(category)) {
          continue;
        }
      }

      if (active) {
        result.push(active.status);
      } else {
        result.push({
          name,
          category: config.category || "general",
          description: config.description,
          transport: config.transport,
          connected: false,
          toolCount: 0,
          error: config.enabled === false ? "Disabled" : "Not connected",
        });
      }
    }

    return result;
  }

  public listTools(categories?: string[]): ToolDefinition[] {
    // Return canonical namespaced tools to avoid duplicate entries in listing
    const canonicalTools = Array.from(this.toolsCache.entries())
      .filter(([key]) => key.includes("__"))
      .map(([, tool]) => tool);

    if (!categories || categories.length === 0) {
      return canonicalTools;
    }
    return canonicalTools.filter((t) => categories.includes(t.category));
  }

  public listCategories() {
    return summarizeCategories(this.listServers(), this.listTools());
  }

  public registerCustomTool(
    definition: ToolDefinition,
    handler: CustomToolHandler
  ): void {
    this.internalTools.registerCustomTool(definition, handler);
    this.toolsCache.set(definition.name, definition);
    if (definition.originalName && definition.originalName !== definition.name) {
      this.toolsCache.set(definition.originalName, definition);
    }
  }

  public getTool(name: string): ToolDefinition | undefined {
    return this.toolsCache.get(name);
  }

  public async executeTool(
    toolName: string,
    args: Record<string, unknown> = {}
  ): Promise<ToolExecutionResult> {
    const tool = this.getTool(toolName);
    if (!tool) {
      throw new Error(`Tool "${toolName}" not found on any connected upstream server.`);
    }

    if (tool.serverName === "mcp-gateway-internal" || this.internalTools.has(tool.name)) {
      return await this.internalTools.execute(tool, args, this, this.auditLogger);
    }

    const conn = this.connections.get(tool.serverName);
    if (!conn) {
      throw new Error(`Upstream server "${tool.serverName}" is not currently connected.`);
    }

    const startTime = Date.now();
    try {
      let result: ToolExecutionResult;
      try {
        result = (await withTimeout(
          conn.client.callTool({ name: tool.originalName, arguments: args }),
          this.toolTimeoutMs,
          toolName
        )) as ToolExecutionResult;
      } catch (firstErr) {
        // Upstream упал или завис: пробуем reconnect и одну повторную попытку.
        // Если reconnect не удался — навешиваем backoff-ретраи в фоне и падаем наверх.
        const reconnected = await this.reconnectServer(tool.serverName);
        if (!reconnected) throw firstErr;
        const fresh = this.connections.get(tool.serverName);
        if (!fresh) throw firstErr;
        result = (await withTimeout(
          fresh.client.callTool({ name: tool.originalName, arguments: args }),
          this.toolTimeoutMs,
          toolName
        )) as ToolExecutionResult;
      }

      const durationMs = Date.now() - startTime;
      this.auditLogger.log({
        action: "tool_call",
        target: toolName,
        status: "success",
        durationMs,
        details: { server: tool.serverName, originalName: tool.originalName, category: tool.category },
      });

      return result;
    } catch (err: unknown) {
      const durationMs = Date.now() - startTime;
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.auditLogger.log({
        action: "tool_call",
        target: toolName,
        status: "error",
        durationMs,
        error: errorMsg,
        details: { server: tool.serverName, originalName: tool.originalName, category: tool.category },
      });
      throw err;
    }
  }

  /**
   * Переподключить upstream: закрыть старое соединение, подключиться заново.
   * При неудаче — backoff-ретраи в фоне (до reconnectMaxAttempts).
   */
  protected async reconnectServer(name: string): Promise<boolean> {
    const config = this.configFile.load().servers[name];
    if (!config) return false;

    const old = this.connections.get(name);
    if (old) {
      try {
        await old.client.close();
      } catch {
        // закрываем как получится — соединение всё равно пересоздаётся
      }
      this.connections.delete(name);
    }

    try {
      await this.connectServer(name, config);
      this.reconnects.succeeded(name);
      this.auditLogger.log({
        action: "mcp_reconnect",
        target: name,
        status: "success",
        details: { transport: config.transport, category: config.category || "general" },
      });
      return true;
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const attempts = this.reconnects.recordFailure(name);
      this.auditLogger.log({
        action: "mcp_reconnect",
        target: name,
        status: "error",
        error: errorMsg,
        details: { attempt: attempts, maxAttempts: this.reconnects.maxAttempts },
      });
      if (this.reconnects.canRetry(name)) {
        this.reconnects.schedule(name, () => void this.reconnectServer(name));
      }
      return false;
    }
  }

  private startHealthChecks(): void {
    if (this.healthIntervalMs <= 0 || this.healthTimer) return;
    this.healthTimer = setInterval(() => {
      void this.runHealthChecks();
    }, this.healthIntervalMs);
    this.healthTimer.unref?.();
  }

  /** Периодический ping: зависший/упавший upstream детектируется и реанимируется. */
  protected async runHealthChecks(): Promise<void> {
    for (const [name, conn] of [...this.connections.entries()]) {
      try {
        await withTimeout(conn.client.ping(), Math.min(this.toolTimeoutMs, 10_000), `health:${name}`);
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.warn(`[UpstreamManager] Health check failed for "${name}":`, errorMsg);
        conn.status.connected = false;
        conn.status.error = errorMsg;
        this.connections.delete(name);
        // Точечно снимаем инструменты только этого сервера; чужие и internal не трогаем.
        this.removeServerTools(name);
        await this.reconnectServer(name);
      }
    }
  }

  protected async connectServer(name: string, config: UpstreamServerConfig): Promise<void> {
    const status: UpstreamServerStatus = {
      name,
      category: config.category || "general",
      description: config.description,
      transport: config.transport,
      connected: false,
      toolCount: 0,
    };

    try {
      const { client, toolDefs } = await connectUpstream(name, config, (text) =>
        this.pathResolver.resolve(text)
      );

      for (const toolDef of toolDefs) {
        this.toolsCache.set(toolDef.name, toolDef);
        if (!this.toolsCache.has(toolDef.originalName)) {
          this.toolsCache.set(toolDef.originalName, toolDef);
        }
      }

      status.connected = true;
      status.toolCount = toolDefs.length;
      status.lastConnectedAt = new Date().toISOString();

      this.connections.set(name, { client, config, status });
      this.auditLogger.log({
        action: "mcp_connect",
        target: name,
        status: "success",
        details: { toolCount: toolDefs.length, transport: config.transport, category: status.category },
      });
    } catch (err: unknown) {
      status.connected = false;
      status.error = err instanceof Error ? err.message : String(err);
      this.auditLogger.log({
        action: "mcp_connect",
        target: name,
        status: "error",
        error: status.error,
      });
      throw err;
    }
  }

  /** Снимает с кэша только инструменты данного сервера. */
  private removeServerTools(name: string): void {
    for (const [key, t] of [...this.toolsCache.entries()]) {
      if (t.serverName === name) this.toolsCache.delete(key);
    }
  }
}
