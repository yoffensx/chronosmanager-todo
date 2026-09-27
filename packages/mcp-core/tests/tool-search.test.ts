import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  searchToolsDefinition,
  callToolProxyDefinition,
  executeSearchTools,
  executeCallToolProxy,
} from "../src/domain/tools/builtin/tool-search.js";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { AuditLogger } from "../src/domain/audit/logger.js";
import os from "node:os";
import path from "node:path";

describe("Tool Search & Proxy Tools", () => {
  const tmpDir = path.join(os.tmpdir(), `test-search-${Date.now()}`);
  const logger = new AuditLogger(tmpDir);
  const upstreamManager = new UpstreamManager(path.join(tmpDir, "servers.json"), logger);

  it("should have valid tool definitions", () => {
    assert.equal(searchToolsDefinition.name, "gateway__search_tools");
    assert.equal(searchToolsDefinition.originalName, "search_tools");
    assert.equal(searchToolsDefinition.serverName, "mcp-gateway-internal");

    assert.equal(callToolProxyDefinition.name, "gateway__call_tool");
    assert.equal(callToolProxyDefinition.originalName, "call_tool");
  });

  it("should find internal tools via executeSearchTools", async () => {
    await upstreamManager.init();

    const res = executeSearchTools(upstreamManager, { query: "prompt" });
    assert.ok(Array.isArray(res.content));

    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.query, "prompt");
    assert.ok(parsed.found > 0);
    assert.ok(parsed.tools.some((t: { canonicalName: string }) => t.canonicalName === "gateway__prompt_enhance"));
  });

  it("should find context resolver tool via executeSearchTools", async () => {
    const res = executeSearchTools(upstreamManager, { query: "context" });
    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.ok(parsed.tools.some((t: { canonicalName: string }) => t.canonicalName === "gateway__get_context"));
  });

  it("should throw error when search query is empty", () => {
    assert.throws(() => {
      executeSearchTools(upstreamManager, { query: "" });
    }, /Parameter 'query' is required/);
  });

  it("should execute proxy call to internal tool via executeCallToolProxy", async () => {
    const res = await executeCallToolProxy(upstreamManager, {
      tool: "gateway__prompt_enhance",
      arguments: {
        prompt: "тестовый промпт",
        style: "general",
      },
    });

    assert.ok(Array.isArray(res.content));
    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.style, "general");
  });

  it("should throw error when proxy tool name is missing", async () => {
    await assert.rejects(async () => {
      await executeCallToolProxy(upstreamManager, { tool: "" });
    }, /Parameter 'tool' is required/);
  });
});
