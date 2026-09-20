import { Hono } from "hono";
import { UpstreamManager } from "../../../infrastructure/upstream/manager.js";

export function createToolsRoutes(upstreamManager: UpstreamManager): Hono {
  const router = new Hono();

  // GET /api/tools - list all tools (optionally filtered by ?category=general,development,process)
  router.get("/", (c) => {
    const categoryParam = c.req.query("category");
    const categories = categoryParam
      ? categoryParam
          .split(",")
          .map((cat) => cat.trim())
          .filter(Boolean)
      : undefined;

    const tools = upstreamManager.listTools(categories);
    return c.json({
      items: tools,
      total: tools.length,
      filter: categories || null,
    });
  });

  // POST /api/tools/:name/call - execute a tool directly via REST
  router.post("/:name/call", async (c) => {
    const name = c.req.param("name");
    let args: Record<string, unknown> = {};

    try {
      const body = await c.req.json().catch(() => ({}));
      args = (body.arguments || body) as Record<string, unknown>;
    } catch {
      args = {};
    }

    try {
      const result = await upstreamManager.executeTool(name, args);
      return c.json({ success: true, result });
    } catch (err: unknown) {
      return c.json(
        {
          error: "Tool execution failed",
          message: err instanceof Error ? err.message : String(err),
        },
        500
      );
    }
  });

  return router;
}
