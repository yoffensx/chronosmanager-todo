import { Hono } from "hono";
import { UpstreamManager } from "../../../infrastructure/upstream/manager.js";

export function createServersRoutes(upstreamManager: UpstreamManager): Hono {
  const router = new Hono();

  // GET /api/servers - list all upstream servers (optionally filtered by ?category=...)
  router.get("/", (c) => {
    const categoryParam = c.req.query("category");
    const categories = categoryParam
      ? categoryParam
          .split(",")
          .map((cat) => cat.trim())
          .filter(Boolean)
      : undefined;

    const servers = upstreamManager.listServers(categories);
    return c.json({
      items: servers,
      total: servers.length,
      filter: categories || null,
    });
  });

  // POST /api/servers/reload - reload upstream servers from configuration
  router.post("/reload", async (c) => {
    try {
      await upstreamManager.reload();
      return c.json({
        success: true,
        message: "Upstream servers reloaded successfully",
        servers: upstreamManager.listServers(),
      });
    } catch (err: unknown) {
      return c.json(
        {
          error: "Failed to reload servers",
          message: err instanceof Error ? err.message : String(err),
        },
        500
      );
    }
  });

  // PATCH /api/servers/:name - динамическое включение/выключение upstream
  // (флаг enabled пишется в конфиг, соединение рвётся/поднимается точечно)
  router.patch("/:name", async (c) => {
    const name = c.req.param("name");
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.enabled !== "boolean") {
      return c.json({ error: "Body must be JSON: { \"enabled\": boolean }" }, 400);
    }
    try {
      const status = await upstreamManager.setServerEnabled(name, body.enabled);
      return c.json({ success: true, server: status });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const code = /not found in configuration/.test(message) ? 404 : 500;
      return c.json({ error: message }, code);
    }
  });

  return router;
}
