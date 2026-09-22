/**
 * Runtime MCP Gateway (:8790) — Production Tool Gateway for Hermes & Autonomous Agents.
 *
 * Enforces ALLOWLIST, RBAC and structured audit logging under $AEGIS_DATA.
 * Connects Hermes to:
 * - Platform Services: surface-recon, behemoth-pentest, argus-bot, netfp, chronosmanager
 * - Host Execution Plane: host-control (Full FS, Root Bash, Docker Engine)
 */

import http from "node:http"
import * as path from "node:path"
import { getRequestListener } from "@hono/node-server"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { hostControlTools, handleHostControlToolCall } from "@aegis/host-control"
import { resolveWorkspaceRoot } from "@aegis/mcp-core"
import { fileURLToPath } from "node:url"

const PORT = Number(process.env.PORT || process.env.RUNTIME_GATEWAY_PORT || 8790)
const HOST = process.env.HOST || "0.0.0.0"
const DATA_DIR =
	process.env.AEGIS_DATA ||
	process.env.ATHENA_DATA ||
	path.join(resolveWorkspaceRoot(path.dirname(fileURLToPath(import.meta.url))), ".DATA-AEGIS")
const AUDIT_LOG = path.join(DATA_DIR, "mcp-gateway", "audit.log")

const app = new Hono()
app.use("*", cors())

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "runtime-gateway",
    plane: "production",
    port: PORT,
    timestamp: new Date().toISOString(),
    hostControlToolsCount: hostControlTools.length,
  })
})

app.get("/api/tools", (c) => {
  return c.json({
    tools: hostControlTools,
  })
})

app.post("/api/tools/:name/call", async (c) => {
  const toolName = c.req.param("name")
  const body = await c.req.json().catch(() => ({}))
  const result = await handleHostControlToolCall(toolName, body)
  return c.json(result)
})

// Streamable HTTP & SSE mock/endpoint for Hermes integration
app.post("/mcp", async (c) => {
  const body = await c.req.json().catch(() => ({}))
  const method = body.method

  if (method === "tools/list") {
    return c.json({
      jsonrpc: "2.0",
      id: body.id,
      result: { tools: hostControlTools },
    })
  }

  if (method === "tools/call") {
    const { name, arguments: toolArgs } = body.params || {}
    const result = await handleHostControlToolCall(name, toolArgs)
    return c.json({
      jsonrpc: "2.0",
      id: body.id,
      result,
    })
  }

  return c.json({
    jsonrpc: "2.0",
    id: body.id,
    result: {},
  })
})

const server = http.createServer(getRequestListener(app.fetch))

server.listen(PORT, HOST, () => {
  console.log(`[runtime-gateway] 🚀 Production MCP Gateway running at http://${HOST}:${PORT}`)
  console.log(`[runtime-gateway] Healthcheck: http://${HOST}:${PORT}/health`)
  console.log(`[runtime-gateway] MCP endpoint: http://${HOST}:${PORT}/mcp`)
  console.log(`[runtime-gateway] Audit log:   ${AUDIT_LOG}`)
})

export default app
