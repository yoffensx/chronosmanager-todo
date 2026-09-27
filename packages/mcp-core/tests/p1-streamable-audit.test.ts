import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { AuditLogger } from "../src/domain/audit/logger.js";
import { McpStreamableHandler } from "../src/interfaces/http/mcp-streamable-handler.js";
import { countUpstreamServers, countSkills, injectCounts } from "../src/domain/tools/builtin/sync-rules.js";
import { SkillsStorage } from "../src/infrastructure/storage/skills-storage.js";
import { SkillsManager } from "../src/domain/skills/manager.js";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { createMcpServer } from "../src/interfaces/mcp/server.js";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-p1b-"));

describe("audit log rotation", () => {
  it("ротирует audit.log по размеру и хранит не более maxFiles архивов", () => {
    const dir = path.join(tmpBase, "audit-rot");
    fs.mkdirSync(dir, { recursive: true });
    const logPath = path.join(dir, "audit.log");
    // maxBytes ~ одна запись: каждая новая запись триггерит ротацию
    const logger = new AuditLogger(logPath, { maxBytes: 10, maxFiles: 2 });
    for (let i = 0; i < 8; i++) {
      logger.log({ action: "tool_call", target: `t${i}`, status: "success" });
    }

    const archived = fs.readdirSync(dir).filter((f) => /^audit\.log\.\d+$/.test(f));
    assert.ok(fs.existsSync(logPath), "активный файл существует");
    assert.ok(
      archived.every((f) => Number(f.split(".").pop()) <= 2),
      "архивы не глубже maxFiles=2, найдено: " + archived.join(",")
    );
    assert.ok(archived.length >= 1 && archived.length <= 2, "есть ротированные архивы");
  });

  it("без ротации (малый лог) файл один", async () => {
    const dir = path.join(tmpBase, "audit-noRot");
    fs.mkdirSync(dir, { recursive: true });
    const logger = new AuditLogger(path.join(dir, "audit.log"), { maxBytes: 10_000_000 });
    logger.log({ action: "skill_read", target: "x", status: "success" });
    // appendFile асинхронный — даём записи долететь
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(fs.readdirSync(dir), ["audit.log"]);
  });
});

describe("Streamable HTTP /mcp (stateless)", () => {
  const userSkillsDir = path.join(tmpBase, "stream-skills");
  fs.mkdirSync(userSkillsDir, { recursive: true });
  const emptyServersPath = path.join(tmpBase, "empty-servers.json");
  fs.writeFileSync(emptyServersPath, JSON.stringify({ servers: {} }), "utf-8");

  function makeHandler(apiToken: string | null = null): McpStreamableHandler {
    const auditLogger = new AuditLogger(path.join(tmpBase, "audit-stream.log"));
    const skillsManager = new SkillsManager(new SkillsStorage(userSkillsDir), auditLogger);
    const upstreamManager = new UpstreamManager(emptyServersPath, auditLogger);
    return new McpStreamableHandler(
      () => createMcpServer(skillsManager, upstreamManager),
      auditLogger,
      apiToken
    );
  }

  /** POST JSON-RPC к /mcp через реальный node:http сервер. */
  async function postMcp(
    handler: McpStreamableHandler,
    body: unknown,
    headers: Record<string, string> = {}
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const server = http.createServer((req, res) => {
      void handler.handleRequest(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it("initialize отдаёт serverInfo и список внутренних инструментов", async () => {
    const handler = makeHandler();

    const init = await postMcp(handler, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    });
    assert.equal(init.status, 200);
    const result = init.json.result as { serverInfo?: { name: string } } | undefined;
    assert.equal(result?.serverInfo?.name, "aegis-mcp-gateway");

    const list = await postMcp(handler, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (list.json.result as { tools?: Array<{ name: string }> } | undefined)?.tools ?? [];
    const names = tools.map((t) => t.name);
    assert.ok(names.includes("gateway__get_context"), "внутренние инструменты доступны через /mcp");
    assert.ok(names.includes("gateway__sync_rules"), "sync_rules зарегистрирован");
  });

  it("401 без токена, когда MCP_GATEWAY_API_TOKEN задан", async () => {
    const handler = makeHandler("secret-token");
    const res = await postMcp(handler, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(res.status, 401);

    const ok = await postMcp(
      handler,
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { Authorization: "Bearer secret-token" }
    );
    assert.equal(ok.status, 200);
  });
});

describe("fresh counts in rules", () => {
  it("countUpstreamServers считает total/enabled из конфига", () => {
    const cfg = path.join(tmpBase, "counts-servers.json");
    fs.writeFileSync(
      cfg,
      JSON.stringify({
        servers: {
          a: { transport: "stdio", command: "x", enabled: true },
          b: { transport: "stdio", command: "x", enabled: false },
          c: { transport: "sse", url: "http://x" }, // enabled по умолчанию
        },
      }),
      "utf-8"
    );
    assert.deepEqual(countUpstreamServers(cfg), { total: 3, enabled: 2 });
    // битый/отсутствующий конфиг — нули, не исключение
    assert.deepEqual(countUpstreamServers(path.join(tmpBase, "нет.json")), { total: 0, enabled: 0 });
  });

  it("countSkills считает уникальные имена, injectCounts подставляет в текст", () => {
    const dir = path.join(tmpBase, "counts-skills");
    fs.mkdirSync(path.join(dir, "one"), { recursive: true });
    fs.mkdirSync(path.join(dir, "two"), { recursive: true });
    fs.writeFileSync(path.join(dir, "one", "SKILL.md"), "x", "utf-8");
    fs.writeFileSync(path.join(dir, "two", "SKILL.md"), "x", "utf-8");
    fs.writeFileSync(path.join(dir, "loose.md"), "x", "utf-8");
    fs.writeFileSync(path.join(dir, "README.md"), "x", "utf-8");
    assert.equal(countSkills(dir), 3);

    const out = injectCounts(
      "серверов {{UPSTREAM_TOTAL}} (включено {{UPSTREAM_ENABLED}}), скиллов {{SKILL_COUNT}}",
      { upstreamTotal: 28, upstreamEnabled: 1, skillCount: 15 }
    );
    assert.equal(out, "серверов 28 (включено 1), скиллов 15");
  });
});
