import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { SkillsStorage } from "../src/infrastructure/storage/skills-storage.js";

describe("SkillsStorage", () => {
  let tempDir: string;
  let storage: SkillsStorage;

  before(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-gateway-test-"));
    const builtinDir = fs.existsSync(path.resolve(process.cwd(), "builtin-skills"))
      ? path.resolve(process.cwd(), "builtin-skills")
      : path.resolve(process.cwd(), "../../services/dev-gateway/builtin-skills");
    storage = new SkillsStorage(path.join(tempDir, "skills"), builtinDir);
  });

  after(() => {
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("should load builtin skills", () => {
    const skills = storage.listSkills();
    assert.ok(skills.length >= 3, `Expected at least 3 builtin skills, found ${skills.length}`);

    const recon = storage.getSkill("reconnaissance");
    assert.ok(recon, "Expected reconnaissance skill to exist");
    assert.equal(recon.metadata.name, "reconnaissance");
    assert.equal(recon.isBuiltin, true);
  });

  it("should save and retrieve a custom user skill", () => {
    const customSkill = {
      metadata: {
        name: "custom-exploit-runner",
        title: "Custom Exploit Runner",
        description: "Executes weaponized exploits",
        tools: ["behemoth__run_exploit"],
        tags: ["attack", "pensec"],
        parameters: [],
      },
      instructions: "## Attack Execution\n1. Select payload.\n2. Fire.",
    };

    storage.saveSkill(customSkill);

    const retrieved = storage.getSkill("custom-exploit-runner");
    assert.ok(retrieved);
    assert.equal(retrieved.metadata.name, "custom-exploit-runner");
    assert.equal(retrieved.isBuiltin, false);
    assert.ok(retrieved.instructions.includes("Select payload"));
  });

  it("should delete custom user skill", () => {
    const deleted = storage.deleteSkill("custom-exploit-runner");
    assert.equal(deleted, true);

    const retrievedAfter = storage.getSkill("custom-exploit-runner");
    assert.equal(retrievedAfter, null);
  });
});
