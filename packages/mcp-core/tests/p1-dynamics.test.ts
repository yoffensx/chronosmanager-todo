import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Hono } from "hono";
import { createServersRoutes } from "../src/interfaces/http/routes/servers.js";
import { createSkillsRoutes } from "../src/interfaces/http/routes/skills.js";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { AuditLogger } from "../src/domain/audit/logger.js";
import { SkillsStorage } from "../src/infrastructure/storage/skills-storage.js";
import { SkillsManager } from "../src/domain/skills/manager.js";
import { executeSyncRules } from "../src/domain/tools/builtin/sync-rules.js";
import { exportSkillMarkdown } from "../src/domain/skills/export.js";
import type { Skill, SkillMetadata } from "../src/domain/skills/types.js";
import type { UpstreamServerConfig, UpstreamServersFile } from "../src/infrastructure/upstream/types.js";

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-p1-"));

function makeSkillsManager(userDir: string, builtinDir?: string): SkillsManager {
  return new SkillsManager(new SkillsStorage(userDir, builtinDir), new AuditLogger(path.join(tmpBase, "audit.log")));
}

function fakeSkill(name: string): Skill {
  const metadata: SkillMetadata = {
    name,
    title: `Title ${name}`,
    description: `Описание ${name}`,
    tools: ["gateway__get_context"],
    tags: ["test"],
    parameters: [],
  };
  return { metadata, instructions: `Инструкции ${name}`, isBuiltin: false };
}

describe("dynamic upstream toggle (PATCH /api/servers/:name)", () => {
  const dir = path.join(tmpBase, "toggle");
  fs.mkdirSync(dir, { recursive: true });
  const configPath = path.join(dir, "servers.json");
  const config: UpstreamServersFile = {
    servers: {
      dyn: { transport: "stdio", command: "node", args: ["fake.js"], enabled: true },
    },
  };
  fs.writeFileSync(configPath, JSON.stringify(config), "utf-8");

  class FakeToggleManager extends UpstreamManager {
    public connectCount = 0;
    protected override async connectServer(name: string, cfg: UpstreamServerConfig): Promise<void> {
      this.connectCount += 1;
      const tool = {
        name: `${name}__ping`,
        originalName: "ping",
        serverName: name,
        category: "general" as const,
        description: "fake",
        inputSchema: { type: "object" },
      };
      (this as unknown as { toolsCache: Map<string, unknown> }).toolsCache.set(tool.name, tool);
      (this as unknown as { connections: Map<string, unknown> }).connections.set(name, {
        client: { callTool: async () => ({}), ping: async () => ({}), close: async () => {} },
        config: cfg,
        status: { name, category: "general", transport: "stdio", connected: true, toolCount: 1 },
      });
    }
  }

  function makeApp(): { app: Hono; mgr: FakeToggleManager } {
    const mgr = new FakeToggleManager(configPath, new AuditLogger(path.join(dir, "audit.log")));
    const app = new Hono();
    app.route("/api/servers", createServersRoutes(mgr));
    return { app, mgr };
  }

  it("enabled=false: соединение рвётся, флаг пишется в конфиг", async () => {
    const { app, mgr } = makeApp();
    await mgr.init();
    mgr.connectCount = 0;

    const res = await app.request("/api/servers/dyn", {
      method: "PATCH",
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { server: { connected: boolean; error?: string } };
    assert.equal(body.server.connected, false);

    const saved = JSON.parse(fs.readFileSync(configPath, "utf-8")) as UpstreamServersFile;
    assert.equal(saved.servers.dyn.enabled, false);
    assert.equal(mgr.connectCount, 0, "выключение не переподключает");
  });

  it("enabled=true: сервер подключается заново", async () => {
    const { app, mgr } = makeApp();
    await mgr.init();
    const res = await app.request("/api/servers/dyn", {
      method: "PATCH",
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { server: { connected: boolean } };
    assert.equal(body.server.connected, true);
    const saved = JSON.parse(fs.readFileSync(configPath, "utf-8")) as UpstreamServersFile;
    assert.equal(saved.servers.dyn.enabled, true);
  });

  it("400 без boolean enabled, 404 на неизвестный сервер", async () => {
    const { app } = makeApp();
    const bad = await app.request("/api/servers/dyn", {
      method: "PATCH",
      body: JSON.stringify({ enabled: "yes" }),
    });
    assert.equal(bad.status, 400);

    const missing = await app.request("/api/servers/nope", {
      method: "PATCH",
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(missing.status, 404);
  });
});

describe("sync_rules", () => {
  it("пишет правила с авто-заголовком и валидный zed-сниппет", () => {
    const home = path.join(tmpBase, "sync-home");
    const rulesPath = path.join(tmpBase, "RULES.md");
    fs.writeFileSync(rulesPath, "# Правила\n- Инвариант 1", "utf-8");

    const result = executeSyncRules({ homeDir: home, rulesPath });
    assert.equal(result.successCount, result.total);
    assert.equal(result.total, 4);

    const agents = fs.readFileSync(path.join(home, ".gemini", "config", "AGENTS.md"), "utf-8");
    assert.ok(agents.includes("АВТОГЕНЕРИРУЕМЫЙ ФАЙЛ"));
    assert.ok(agents.includes("# Правила"));

    const zed = JSON.parse(
      fs.readFileSync(path.join(home, ".config", "zed", "mcp-gateway-snippet.json"), "utf-8")
    ) as { context_servers: Record<string, { url: string }> };
    assert.equal(zed.context_servers["aegis-gateway"].url, "http://localhost:8790/sse");
  });

  it("бросает ошибку, если источник правил отсутствует", () => {
    assert.throws(
      () => executeSyncRules({ homeDir: tmpBase, rulesPath: path.join(tmpBase, "нет-файла.md") }),
      /не найден/
    );
  });
});

describe("skill export formats", () => {
  it("raw сохраняет все поля frontmatter", () => {
    const md = exportSkillMarkdown(fakeSkill("raw-skill"), "raw");
    assert.ok(md.includes("tools:"));
    assert.ok(md.includes("gateway__get_context"));
    assert.ok(md.includes("Инструкции raw-skill"));
  });

  it("zcode/claude: только name+description, инструменты уходят в тело", () => {
    for (const target of ["zcode", "claude"] as const) {
      const md = exportSkillMarkdown(fakeSkill(`x-${target}`), target);
      assert.ok(md.startsWith("---\n"));
      assert.ok(md.includes(`name: x-${target}`));
      assert.ok(md.includes("Описание x-" + target));
      assert.ok(!/^\s{0,2}tools:/m.test(md.split("---")[1]), "tools не во frontmatter");
      assert.ok(md.includes("### Recommended Tools:"));
      assert.ok(md.includes("Инструкции x-" + target));
    }
  });
});

describe("duplicate skill name detection", () => {
  it("дубликат в user-scope даёт warning, override builtin — нет", () => {
    const root = path.join(tmpBase, "dups");
    const userDir = path.join(root, "user");
    const builtinDir = path.join(root, "builtin");
    fs.mkdirSync(path.join(userDir, "dup"), { recursive: true });
    fs.mkdirSync(path.join(userDir, "dup2"), { recursive: true });
    fs.mkdirSync(path.join(userDir, "base"), { recursive: true });
    fs.mkdirSync(path.join(builtinDir, "base"), { recursive: true });

    fs.writeFileSync(path.join(userDir, "dup", "SKILL.md"), "---\nname: dup\n---\n\nA", "utf-8");
    fs.writeFileSync(path.join(userDir, "dup2", "SKILL.md"), "---\nname: dup\n---\n\nB", "utf-8");
    fs.writeFileSync(path.join(builtinDir, "base", "SKILL.md"), "---\nname: base\n---\n\nBase", "utf-8");
    fs.writeFileSync(path.join(userDir, "base", "SKILL.md"), "---\nname: base\n---\n\nUser", "utf-8");

    const manager = makeSkillsManager(userDir, builtinDir);
    const skills = manager.listSkills();
    const warnings = manager.listScanWarnings();

    assert.equal(warnings.length, 1, "ровно один дубль внутри user-scope");
    assert.ok(warnings[0].includes('duplicate user skill name "dup"'));
    assert.ok(!warnings.join("\n").includes('"base"'), "override builtin — не дубликат");

    // override builtin сработал: пользовательская версия победила
    const base = skills.find((s) => s.metadata.name === "base");
    assert.equal(base?.isBuiltin, false);
  });
});
