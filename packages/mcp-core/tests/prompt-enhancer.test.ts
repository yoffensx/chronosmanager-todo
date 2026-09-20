import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  enhanceUserPrompt,
  executePromptEnhance,
  promptEnhanceToolDefinition,
} from "../src/domain/tools/builtin/prompt-enhancer.js";

describe("Prompt Enhancer Tool", () => {
  it("should have valid tool definition", () => {
    assert.equal(promptEnhanceToolDefinition.name, "gateway__prompt_enhance");
    assert.equal(promptEnhanceToolDefinition.originalName, "prompt_enhance");
    assert.equal(promptEnhanceToolDefinition.serverName, "mcp-gateway-internal");
    assert.equal(promptEnhanceToolDefinition.category, "development");
  });

  it("should enhance raw prompt with production_code style", () => {
    const raw = "напиши авторизацию по jwt";
    const result = enhanceUserPrompt({
      prompt: raw,
      style: "production_code",
      context: "Node 24, Hono, TypeScript, PostgreSQL",
    });

    assert.equal(result.style, "production_code");
    assert.ok(result.enhancedPrompt.includes("<role>"));
    assert.ok(result.enhancedPrompt.includes("Senior Principal Software Engineer"));
    assert.ok(result.enhancedPrompt.includes("<task>\nнапиши авторизацию по jwt\n</task>"));
    assert.ok(result.enhancedPrompt.includes("<context>\nNode 24, Hono, TypeScript, PostgreSQL\n</context>"));
    assert.ok(result.enhancedPrompt.includes("<engineering_requirements>"));
    assert.ok(result.enhancedPrompt.includes("<expected_output>"));
  });

  it("should enhance with security_audit style", () => {
    const result = enhanceUserPrompt({
      prompt: "проверь сервис на уязвимости",
      style: "security_audit",
    });

    assert.equal(result.style, "security_audit");
    assert.ok(result.enhancedPrompt.includes("Lead Offensive Security Specialist"));
    assert.ok(result.enhancedPrompt.includes("STRIDE и OWASP Top 10"));
  });

  it("should execute via executePromptEnhance", () => {
    const res = executePromptEnhance({
      prompt: "создай миграцию бд",
      style: "system_design",
    });

    assert.ok(Array.isArray(res.content));
    assert.equal(res.content[0].type, "text");
    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.style, "system_design");
    assert.ok(parsed.enhancedPrompt.includes("<role>"));
  });

  it("should throw error when prompt is empty", () => {
    assert.throws(() => {
      executePromptEnhance({ prompt: "" });
    }, /Parameter 'prompt' is required/);
  });
});
