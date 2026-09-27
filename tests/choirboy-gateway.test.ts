import { describe, it } from "node:test"
import assert from "node:assert"
import * as path from "node:path"
import * as fs from "node:fs"
import * as os from "node:os"
import { createChoirboyTool } from "../services/dev-gateway/src/choirboy-tool.js"
import { SkillsStorage } from "@aegis/mcp-core"

describe("Choirboy Gateway Tool & Skill Integration Test", () => {
  const choirboyDir = path.resolve(process.cwd(), "tools", "choirboy")
  const builtinSkillsDir = path.resolve(process.cwd(), "services", "dev-gateway", "builtin-skills")

  it("should create valid choirboy__get_context tool definition", () => {
    const { definition } = createChoirboyTool(choirboyDir)
    assert.strictEqual(definition.name, "choirboy__get_context")
    assert.strictEqual(definition.serverName, "mcp-gateway-internal")
    assert.ok(definition.description.includes("Choirboy"))
  })

  it("should generate plain context with core lore and prompt", async () => {
    const { handler } = createChoirboyTool(choirboyDir)
    const result = await handler({ format: "plain" })

    assert.strictEqual(result.isError, false)
    assert.ok(result.content.length > 0)
    const text = result.content[0].text || ""
    assert.ok(text.includes("Prompt — agent operating rules"))
    assert.ok(text.includes("Security posture — the frame for our work"))
    assert.ok(text.includes("Lore — map of our joint work"))
    assert.ok(text.includes("research/"))
  })

  it("should generate Claude Code SessionStart JSON format", async () => {
    const { handler } = createChoirboyTool(choirboyDir)
    const result = await handler({ format: "claude" })

    assert.strictEqual(result.isError, false)
    const text = result.content[0].text || ""
    const parsed = JSON.parse(text)
    assert.strictEqual(parsed.hookSpecificOutput.hookEventName, "SessionStart")
    assert.ok(typeof parsed.hookSpecificOutput.additionalContext === "string")
    assert.ok(parsed.hookSpecificOutput.additionalContext.includes("Lore"))
  })

  it("should append specific research document when requested", async () => {
    const { handler } = createChoirboyTool(choirboyDir)
    const result = await handler({
      format: "plain",
      include_research: ["11-coldcard-entropy-heist"],
    })

    assert.strictEqual(result.isError, false)
    const text = result.content[0].text || ""
    assert.ok(text.includes("Attached Research: 11-coldcard-entropy-heist.md"))
  })

  it("should make choirboy-lore skill available in dev-gateway builtin-skills", () => {
    const skillPath = path.join(builtinSkillsDir, "choirboy-lore", "SKILL.md")
    assert.ok(fs.existsSync(skillPath), "choirboy-lore/SKILL.md must exist in builtin-skills")

    const tempUserSkills = path.join(os.tmpdir(), `temp-skills-${Date.now()}`)
    const storage = new SkillsStorage(tempUserSkills, builtinSkillsDir)
    const skill = storage.getSkill("choirboy-lore")
    assert.ok(skill, "SkillsStorage must resolve choirboy-lore")
    assert.strictEqual(skill?.metadata.name, "choirboy-lore")
    if (fs.existsSync(tempUserSkills)) {
      fs.rmSync(tempUserSkills, { recursive: true, force: true })
    }
  })
})
