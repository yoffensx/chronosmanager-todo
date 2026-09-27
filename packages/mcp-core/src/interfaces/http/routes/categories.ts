import { Hono } from "hono";
import { UpstreamManager } from "../../../infrastructure/upstream/manager.js";

export function createCategoriesRoutes(upstreamManager: UpstreamManager): Hono {
  const router = new Hono();

  // GET /api/categories - list all categories and statistics
  router.get("/", (c) => {
    const categories = upstreamManager.listCategories();
    return c.json({
      items: categories,
      total: categories.length,
    });
  });

  return router;
}
