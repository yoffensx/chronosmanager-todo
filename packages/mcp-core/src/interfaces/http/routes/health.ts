import { Hono } from "hono";
import { UpstreamManager } from "../../../infrastructure/upstream/manager.js";
import { SkillsManager } from "../../../domain/skills/manager.js";

export function createHealthRoutes(
  upstreamManager: UpstreamManager,
  skillsManager: SkillsManager
): Hono {
  const router = new Hono();

  router.get("/", (c) => {
    const servers = upstreamManager.listServers();
    const skills = skillsManager.listSkills();
    const tools = upstreamManager.listTools();

    return c.json({
      status: "ok",
      service: "aegis-mcp-gateway",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      stats: {
        skillsCount: skills.length,
        toolsCount: tools.length,
        serversCount: servers.length,
        connectedServers: servers.filter((s) => s.connected).length,
      },
    });
  });

  return router;
}
