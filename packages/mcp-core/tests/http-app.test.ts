import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHttpApp } from "../src/interfaces/http/app.js";
import { SkillsManager } from "../src/domain/skills/manager.js";
import { SkillsStorage } from "../src/infrastructure/storage/skills-storage.js";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { AuditLogger } from "../src/domain/audit/logger.js";
import { GatewayConfig } from "../src/config/index.js";

describe("HTTP App Routes", () => {
  let tempDir: string;
  let app: ReturnType<typeof createHttpApp>;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-gateway-app-test-"));
    const config: GatewayConfig = {
      port: 8790,
      host: "127.0.0.1",
      apiToken: null,
      dataDir: tempDir,
      skillsDir: path.join(tempDir, "skills"),
      serversConfigPath: path.join(tempDir, "servers.json"),
      auditLogPath: path.join(tempDir, "audit.log"),
      logLevel: "info",
    };

    const auditLogger = new AuditLogger(config.auditLogPath);
    const builtinDir = fs.existsSync(path.resolve(process.cwd(), "builtin-skills"))
      ? path.resolve(process.cwd(), "builtin-skills")
      : path.resolve(process.cwd(), "../../services/dev-gateway/builtin-skills");
    const storage = new SkillsStorage(config.skillsDir, builtinDir);
    const skillsManager = new SkillsManager(storage, auditLogger);
    const upstreamManager = new UpstreamManager(config.serversConfigPath, auditLogger);

    app = createHttpApp(config, skillsManager, upstreamManager);
  });

  after(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("GET /health should return 200 OK and stats", async () => {
    const res = await app.request("/health");
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.equal(data.status, "ok");
    assert.equal(data.service, "aegis-mcp-gateway");
    assert.ok(data.stats.skillsCount >= 3);
  });

  it("GET /api/skills should return skills list", async () => {
    const res = await app.request("/api/skills");
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.ok(Array.isArray(data.items));
    assert.ok(data.items.length >= 3);
    const names = data.items.map((i: { name: string }) => i.name);
    assert.ok(names.includes("reconnaissance"));
    assert.ok(names.includes("chronos-ops"));
  });

  it("POST /api/skills should create a new skill via JSON", async () => {
    const newSkill = {
      metadata: {
        name: "test-created-skill",
        title: "Test Created",
        description: "Created via POST API",
        tools: ["test_tool"],
        tags: ["api"],
      },
      instructions: "Follow these steps.",
    };

    const res = await app.request("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSkill),
    });

    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.skill.metadata.name, "test-created-skill");

    // Verify it can be retrieved
    const getRes = await app.request("/api/skills/test-created-skill");
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.metadata.name, "test-created-skill");
  });

  it("GET /api/skills/:name/export should export raw markdown", async () => {
    const res = await app.request("/api/skills/chronos-ops/export");
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes("---"));
    assert.ok(text.includes("name: chronos-ops"));
  });

  it("GET /api/tools and /api/servers should respond with arrays", async () => {
    const toolsRes = await app.request("/api/tools");
    assert.equal(toolsRes.status, 200);
    const toolsData = await toolsRes.json();
    assert.ok(Array.isArray(toolsData.items));

    const serversRes = await app.request("/api/servers");
    assert.equal(serversRes.status, 200);
    const serversData = await serversRes.json();
    assert.ok(Array.isArray(serversData.items));
  });

  it("GET /api/categories should return general, development, and process categories", async () => {
    const res = await app.request("/api/categories");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data.items));
    assert.equal(data.items.length, 3);

    const names = data.items.map((c: { category: string }) => c.category);
    assert.ok(names.includes("general"));
    assert.ok(names.includes("development"));
    assert.ok(names.includes("process"));
  });

  it("GET /api/servers?category=process should filter servers by category", async () => {
    const res = await app.request("/api/servers?category=process");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data.items));
    assert.deepEqual(data.filter, ["process"]);
    for (const server of data.items) {
      assert.equal(server.category, "process");
    }
  });
});
