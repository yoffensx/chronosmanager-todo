import { describe, it } from "node:test"
import assert from "node:assert"
import * as fs from "node:fs"
import * as path from "node:path"
import { execFileSync } from "node:child_process"

describe("Flare Headless MCP Integration & Smoke Tests", () => {
  const rootDir = process.cwd()
  const flareToolDir = path.resolve(rootDir, "tools", "flare")
  const flareDaemonPy = path.join(flareToolDir, "flare_daemon.py")
  const flareReadmeMd = path.join(flareToolDir, "README.md")
  const devServersConfigPath = path.resolve(rootDir, "services", "dev-gateway", "config", "servers.dev.json")

  it("should have flare tool directory and files", () => {
    assert.ok(fs.existsSync(flareToolDir), "tools/flare directory must exist")
    assert.ok(fs.existsSync(flareDaemonPy), "tools/flare/flare_daemon.py must exist")
    assert.ok(fs.existsSync(flareReadmeMd), "tools/flare/README.md must exist")

    const pyStat = fs.statSync(flareDaemonPy)
    assert.ok(pyStat.size > 1000, "flare_daemon.py must contain full implementation")

    const mdStat = fs.statSync(flareReadmeMd)
    assert.ok(mdStat.size > 500, "README.md must contain usage documentation")
  })

  it("should have flare configured in dev-gateway servers.dev.json", () => {
    assert.ok(fs.existsSync(devServersConfigPath), "servers.dev.json must exist")
    const raw = fs.readFileSync(devServersConfigPath, "utf-8")
    const config = JSON.parse(raw)

    assert.ok(config.servers, "servers object must exist")
    assert.ok(config.servers.flare, "servers.flare must be defined")

    const flareCfg = config.servers.flare
    assert.strictEqual(flareCfg.transport, "http", "flare transport must be http")
    assert.ok(flareCfg.url.includes(":7345/mcp/"), "flare url must point to port 7345 MCP endpoint")
    assert.strictEqual(flareCfg.category, "development", "flare category must be development")
    assert.strictEqual(flareCfg.enabled, true, "flare should be enabled by default")
  })

  it("should support CLI --help flag in flare_daemon.py", () => {
    const output = execFileSync("python", ["-X", "utf8", flareDaemonPy, "--help"], {
      encoding: "utf-8",
      cwd: rootDir,
    })

    assert.ok(output.includes("Flare Headless MCP Daemon Manager"), "help must contain description")
    assert.ok(output.includes("start"), "help must include start action")
    assert.ok(output.includes("stop"), "help must include stop action")
    assert.ok(output.includes("status"), "help must include status action")
  })

  it("should return valid structured JSON on flare_daemon.py status --json", () => {
    let output: string
    try {
      output = execFileSync("python", ["-X", "utf8", flareDaemonPy, "status", "--json"], {
        encoding: "utf-8",
        cwd: rootDir,
      })
    } catch (err: any) {
      // Exit code 1 is expected when daemon is not running
      output = err.stdout?.toString() || ""
    }

    assert.ok(output.trim().length > 0, "status --json must return output")
    const status = JSON.parse(output)

    assert.ok("running" in status, "status must contain running flag")
    assert.ok("project" in status, "status must contain project path")
    assert.ok("slug" in status, "status must contain slug")
    assert.ok("port" in status, "status must contain port")
    assert.ok("endpoint" in status, "status must contain endpoint")
    assert.ok("tools_count" in status, "status must contain tools_count")
    assert.ok(Array.isArray(status.tools), "status.tools must be an array")
    assert.strictEqual(status.port, 7345, "default port must be 7345")
  })
})
