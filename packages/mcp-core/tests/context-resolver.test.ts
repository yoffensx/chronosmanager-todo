import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  contextResolverToolDefinition,
  resolveContext,
  executeGetContext,
} from "../src/domain/tools/builtin/context-resolver.js";

describe("Context Resolver Tool", () => {
  it("should have valid tool definition", () => {
    assert.equal(contextResolverToolDefinition.name, "gateway__get_context");
    assert.equal(contextResolverToolDefinition.originalName, "get_context");
    assert.equal(contextResolverToolDefinition.serverName, "mcp-gateway-internal");
    assert.equal(contextResolverToolDefinition.category, "general");
  });

  it("should resolve aegis-platform ecosystem and invariants", () => {
    const ctx = resolveContext("/repos/aegis-platform");

    assert.equal(ctx.ecosystem, "aegis");
    assert.equal(ctx.projectName, "aegis-platform");
    assert.ok(ctx.invariants.marker.includes("✅"));
    assert.ok(ctx.invariants.language.includes("русском"));
    assert.ok(ctx.invariants.chronosTaskLifecycle.rule.includes("CHRONOSMANAGER"));
    assert.equal(ctx.invariants.chronosTaskLifecycle.boardName, "aegis-platform");
    assert.ok(ctx.invariants.chronosTaskLifecycle.flow.some((f) => f.includes("To Do")));
    assert.ok(ctx.invariants.chronosTaskLifecycle.flow.some((f) => f.includes("Doing/In Progress")));
    assert.ok(ctx.invariants.chronosTaskLifecycle.flow.some((f) => f.includes("Done")));
    assert.ok(ctx.invariants.guiFreeze?.includes("ЗАМОРОЗКА GUI"));
    assert.ok(ctx.invariants.storageRule?.includes("$AEGIS_DATA"));
  });

  it("should detect submodule and board mapping for android-bot-system", () => {
    const ctx = resolveContext("/repos/aegis-platform/submodules/automation/android-bot-system");

    assert.equal(ctx.ecosystem, "aegis");
    assert.equal(ctx.submodule, "android-bot-system");
    assert.equal(ctx.invariants.chronosTaskLifecycle.boardName, "android-bot-system");
    assert.ok(ctx.recommendedSkills.includes("android-farm-ops"));
  });

  it("should detect submodule and board mapping for behemoth-attack-system", () => {
    const ctx = resolveContext("/repos/aegis-platform/submodules/attack/behemoth-attack-system");

    assert.equal(ctx.ecosystem, "aegis");
    assert.equal(ctx.submodule, "behemoth-attack-system");
    assert.equal(ctx.invariants.chronosTaskLifecycle.boardName, "behemoth-attack-system");
    assert.ok(ctx.recommendedSkills.includes("reconnaissance"));
  });

  it("should execute via executeGetContext", () => {
    const res = executeGetContext({ cwd: "/repos/aegis-platform" });
    assert.ok(Array.isArray(res.content));
    assert.equal(res.content[0].type, "text");

    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.ecosystem, "aegis");
    assert.ok(parsed.invariants.chronosTaskLifecycle.mandatoryFields.completedAt);
  });
});
