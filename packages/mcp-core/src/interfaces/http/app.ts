import { Hono } from "hono";
import { cors } from "hono/cors";
import { GatewayConfig } from "../../config/index.js";
import { SkillsManager } from "../../domain/skills/manager.js";
import { UpstreamManager } from "../../infrastructure/upstream/manager.js";
import { createHealthRoutes } from "./routes/health.js";
import { createSkillsRoutes } from "./routes/skills.js";
import { createToolsRoutes } from "./routes/tools.js";
import { createServersRoutes } from "./routes/servers.js";
import { createCategoriesRoutes } from "./routes/categories.js";

export function createHttpApp(
  config: GatewayConfig,
  skillsManager: SkillsManager,
  upstreamManager: UpstreamManager
): Hono {
  const app = new Hono();

  // Enable CORS
  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
    })
  );

  // Auth Middleware for /api/* routes
  app.use("/api/*", async (c, next) => {
    if (config.apiToken) {
      const authHeader = c.req.header("Authorization") || "";
      if (!authHeader.startsWith("Bearer ")) {
        return c.json({ error: "Missing or invalid Authorization header" }, 401);
      }
      const token = authHeader.slice(7).trim();
      if (token !== config.apiToken) {
        return c.json({ error: "Forbidden: invalid API token" }, 403);
      }
    }
    await next();
  });

  // Mount API routers
  app.route("/health", createHealthRoutes(upstreamManager, skillsManager));
  app.route("/api/skills", createSkillsRoutes(skillsManager));
  app.route("/api/tools", createToolsRoutes(upstreamManager));
  app.route("/api/servers", createServersRoutes(upstreamManager));
  app.route("/api/categories", createCategoriesRoutes(upstreamManager));

  // Root welcome / info
  app.get("/", (c) => {
    return c.json({
      name: "aegis-mcp-gateway",
      description: "MCP Gateway & Skills Registry for Aegis Platform",
      version: "0.1.0",
      endpoints: {
        health: "/health",
        mcpSse: "/sse",
        mcpMessages: "/messages",
        skillsApi: "/api/skills",
        toolsApi: "/api/tools",
        serversApi: "/api/servers",
        categoriesApi: "/api/categories",
      },
    });
  });

  return app;
}
