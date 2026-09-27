import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSkillMarkdown, serializeSkillMarkdown } from "../src/domain/skills/parser.js";

describe("Skill Markdown Parser", () => {
  it("should correctly parse markdown with YAML frontmatter", () => {
    const raw = `---
name: test-skill
title: Test Skill Title
description: A skill for testing parser
tools:
  - tool_a
  - tool_b
tags:
  - test
  - demo
parameters:
  - name: param1
    description: First parameter
    required: true
---

# Test Skill Instructions

Step 1: Do something.
Step 2: Do something else.
`;

    const skill = parseSkillMarkdown(raw);

    assert.equal(skill.metadata.name, "test-skill");
    assert.equal(skill.metadata.title, "Test Skill Title");
    assert.equal(skill.metadata.description, "A skill for testing parser");
    assert.deepEqual(skill.metadata.tools, ["tool_a", "tool_b"]);
    assert.deepEqual(skill.metadata.tags, ["test", "demo"]);
    assert.equal(skill.metadata.parameters.length, 1);
    assert.equal(skill.metadata.parameters[0].name, "param1");
    assert.equal(skill.metadata.parameters[0].required, true);
    assert.ok(skill.instructions.includes("Step 1: Do something."));
  });

  it("should handle markdown without frontmatter gracefully", () => {
    const raw = "# Just Instructions\n\nNo frontmatter here.";
    const skill = parseSkillMarkdown(raw, "fallback-name");

    assert.equal(skill.metadata.name, "fallback-name");
    assert.equal(skill.instructions, "# Just Instructions\n\nNo frontmatter here.");
    assert.deepEqual(skill.metadata.tools, []);
  });

  it("should serialize skill back to markdown with frontmatter", () => {
    const skill = {
      metadata: {
        name: "roundtrip-skill",
        title: "Roundtrip",
        description: "Testing serialization",
        tools: ["sample_tool"],
        tags: ["roundtrip"],
        parameters: [],
      },
      instructions: "## Runbook Steps\n1. Check status.",
    };

    const serialized = serializeSkillMarkdown(skill);
    assert.ok(serialized.startsWith("---\n"));
    assert.ok(serialized.includes("name: roundtrip-skill"));
    assert.ok(serialized.includes("## Runbook Steps\n1. Check status."));

    const reParsed = parseSkillMarkdown(serialized);
    assert.equal(reParsed.metadata.name, "roundtrip-skill");
    assert.deepEqual(reParsed.metadata.tools, ["sample_tool"]);
    assert.equal(reParsed.instructions, "## Runbook Steps\n1. Check status.");
  });
});
