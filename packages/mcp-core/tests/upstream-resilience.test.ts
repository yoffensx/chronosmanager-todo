import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { withTimeout, backoffDelayMs, ToolCallTimeoutError } from "../src/infrastructure/upstream/resilience.js";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { AuditLogger } from "../src/domain/audit/logger.js";
import type { UpstreamServerConfig, UpstreamServersFile } from "../src/infrastructure/upstream/types.js";
import type { ToolDefinition } from "../src/domain/tools/types.js";

describe("resilience primitives", () => {
  it("withTimeout возвращает результат быстрого обещания", async () => {
    const out = await withTimeout(Promise.resolve("ok"), 1000, "x");
    assert.equal(out, "ok");
  });

  it("withTimeout роняет медленный вызов с ToolCallTimeoutError", async () => {
    await assert.rejects(
      withTimeout(new Promise(() => {}), 30, "slow_tool"),
      (err: unknown) => err instanceof ToolCallTimeoutError && /slow_tool.*30ms/.test((err as Error).message)
    );
  });

  it("withTimeout прокидывает исходную ошибку промиса", async () => {
    await assert.rejects(
      withTimeout(Promise.reject(new Error("boom")), 1000, "x"),
      /boom/
    );
  });

  it("backoff растёт экспоненциально и упирается в потолок", () => {
    assert.equal(backoffDelayMs(0), 2_000);
    assert.equal(backoffDelayMs(1), 2_000);
    assert.equal(backoffDelayMs(2), 4_000);
    assert.equal(backoffDelayMs(3), 8_000);
    assert.equal(backoffDelayMs(10, 2_000, 30_000), 30_000);
  });
});

/** Менеджер с фейковым connectServer: без реальных stdio-процессов. */
class FakeUpstreamManager extends UpstreamManager {
  /** Сколько ближайших callTool должны падать (эмуляция «умер и ожил»). */
  public failCallsLeft = 0;
  public failPing = true;
  public connectCount = 0;

  protected override async connectServer(name: string, config: UpstreamServerConfig): Promise<void> {
    this.connectCount += 1;
    const self = this;
    const tool: ToolDefinition = {
      name: `${name}__echo`,
      originalName: "echo",
      serverName: name,
      category: "general",
      description: "fake",
      inputSchema: { type: "object" },
    };
    (this as unknown as { toolsCache: Map<string, ToolDefinition> }).toolsCache.set(tool.name, tool);
    const client = {
      callTool: async () => {
        if (self.failCallsLeft > 0) {
          self.failCallsLeft -= 1;
          throw new Error("stdio process died");
        }
        return { content: [{ type: "text", text: "pong" }] };
      },
      ping: async () => {
        if (self.failPing) throw new Error("ping timeout");
        return {};
      },
      close: async () => {},
    };
    const connections = (this as unknown as { connections: Map<string, unknown> }).connections;
    connections.set(name, {
      client,
      config,
      status: { name, category: "general", transport: "stdio", connected: true, toolCount: 1 },
    });
  }
}

describe("UpstreamManager resilience", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-resilience-"));
  const configPath = path.join(tmpDir, "servers.json");
  const auditPath = path.join(tmpDir, "audit.log");
  const config: UpstreamServersFile = {
    servers: {
      flaky: { transport: "stdio", command: "node", args: ["fake.js"], enabled: true },
    },
  };
  fs.writeFileSync(configPath, JSON.stringify(config), "utf-8");

  function makeManager(): FakeUpstreamManager {
    return new FakeUpstreamManager(configPath, new AuditLogger(auditPath));
  }

  it("executeTool: после падения вызова reconnect + повторная попытка дают успех", async () => {
    const mgr = makeManager();
    await mgr.init();
    mgr.failCallsLeft = 1;
    const result = await mgr.executeTool("flaky__echo", {});
    assert.deepEqual(result.content, [{ type: "text", text: "pong" }]);
    assert.equal(mgr.connectCount, 2, "первый connect (init) + reconnect");
    await mgr.disconnectAll();
  });

  it("executeTool: исчерпанный upstream после неудачного reconnect роняет вызов", async () => {
    const mgr = makeManager();
    await mgr.init();
    const raw = fs.readFileSync(configPath, "utf-8");
    try {
      // Сервер исчезает из конфига — reconnect невозможен, оригинальная ошибка наверх.
      fs.writeFileSync(configPath, JSON.stringify({ servers: {} }), "utf-8");
      (mgr as unknown as { configCache: null }).configCache = null;
      mgr.failCallsLeft = 1;
      await assert.rejects(mgr.executeTool("flaky__echo", {}), /stdio process died/);
    } finally {
      fs.writeFileSync(configPath, raw, "utf-8");
    }
    await mgr.disconnectAll();
  });

  it("health-check: упавший ping снимает соединение и реанимирует сервер", async () => {
    const mgr = makeManager();
    await mgr.init();
    mgr.connectCount = 0;
    mgr.failPing = true;
    await mgr.runHealthChecks();
    assert.equal(mgr.connectCount, 1, "health-check запустил reconnect");
    const servers = mgr.listServers();
    assert.equal(servers.find((s) => s.name === "flaky")?.connected, true, "после reconnect статус живой");
    await mgr.disconnectAll();
  });

  it("health-check: живой сервер не переподключается", async () => {
    const mgr = makeManager();
    await mgr.init();
    mgr.connectCount = 0;
    mgr.failPing = false;
    await mgr.runHealthChecks();
    assert.equal(mgr.connectCount, 0);
    await mgr.disconnectAll();
  });

  it("reconnect отсутствующего в конфиге сервера — false, без таймеров", async () => {
    const mgr = makeManager();
    await mgr.init();
    assert.equal(await mgr.reconnectServer("no-such-server"), false);
    await mgr.disconnectAll();
  });

  it("disconnectAll снимает health-таймер и reconnect-таймеры", async () => {
    const mgr = makeManager();
    await mgr.init();
    await mgr.disconnectAll();
    // Повторный disconnect не должен падать; reconnect-попытки не накапливаются.
    await mgr.disconnectAll();
    assert.ok(true);
  });
});
