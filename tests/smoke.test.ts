import { describe, it } from "node:test"
import assert from "node:assert"
import { hostControlTools, handleHostControlToolCall } from "@aegis/host-control"
import { InternalToolRegistry, UpstreamManager, AuditLogger } from "@aegis/mcp-core"
import * as path from "node:path"
import * as os from "node:os"

describe("Hephaestus Tools & Gateways Smoke Test", () => {
  it("should have all host-control tools defined", () => {
    assert.ok(hostControlTools.length >= 6, `Expected at least 6 tools, got ${hostControlTools.length}`)
    const names = hostControlTools.map((t) => t.name)
    assert.ok(names.includes("host__fs_read"))
    assert.ok(names.includes("host__fs_write"))
    assert.ok(names.includes("host__fs_list"))
    assert.ok(names.includes("host__bash_exec"))
    assert.ok(names.includes("host__docker_ps"))
    assert.ok(names.includes("host__docker_compose"))
  })

  it("should execute host__fs_list successfully", async () => {
    const result = await handleHostControlToolCall("host__fs_list", {
      path: process.cwd(),
      recursive: false,
    })
    assert.ok(!result.isError)
    assert.ok(result.content.length > 0)
    const text = result.content[0].text || ""
    assert.ok(text.includes("package.json"))
  })

  it("should execute host__bash_exec successfully", async () => {
    const isWindows = process.platform === "win32"
    const cmd = isWindows ? "cmd /c echo HEPHAESTUS_OK" : "echo HEPHAESTUS_OK"
    const result = await handleHostControlToolCall("host__bash_exec", {
      command: cmd,
    })
    assert.ok(!result.isError)
    const text = result.content[0].text || ""
    assert.ok(text.includes("HEPHAESTUS_OK"))
  })

  it("should register custom host-control tools into UpstreamManager", () => {
    const dummyLogPath = path.join(os.tmpdir(), "hephaestus-test-audit.log")
    const dummyConfigPath = path.join(process.cwd(), "services", "dev-gateway", "config", "servers.dev.json")
    const auditLogger = new AuditLogger(dummyLogPath)
    const manager = new UpstreamManager(dummyConfigPath, auditLogger)

    manager.registerCustomTool(
      {
        name: "host__test_custom",
        originalName: "host__test_custom",
        serverName: "mcp-gateway-internal",
        category: "development",
        description: "Test custom tool",
        inputSchema: { type: "object" },
      },
      async () => ({
        content: [{ type: "text", text: "CUSTOM_SUCCESS" }],
        isError: false,
      })
    )

    const tool = manager.getTool("host__test_custom")
    assert.ok(tool)
    assert.strictEqual(tool?.name, "host__test_custom")
  })
})
