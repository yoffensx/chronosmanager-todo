import { Hono } from "hono";
import { SkillsManager } from "../../../domain/skills/manager.js";
import { SkillMetadataSchema } from "../../../domain/skills/types.js";
import { exportSkillMarkdown, SKILL_EXPORT_TARGETS, SkillExportTarget } from "../../../domain/skills/export.js";

export function createSkillsRoutes(skillsManager: SkillsManager): Hono {
  const router = new Hono();

  // GET /api/skills - list all skills
  router.get("/", (c) => {
    const skills = skillsManager.listSkills();
    return c.json({
      items: skills.map((s) => ({
        ...s.metadata,
        isBuiltin: s.isBuiltin,
      })),
      total: skills.length,
      warnings: skillsManager.listScanWarnings(),
    });
  });

  // GET /api/skills/:name - get full skill details
  router.get("/:name", (c) => {
    const name = c.req.param("name");
    const skill = skillsManager.getSkill(name);

    if (!skill) {
      return c.json({ error: `Skill "${name}" not found` }, 404);
    }

    return c.json({
      metadata: skill.metadata,
      instructions: skill.instructions,
      isBuiltin: skill.isBuiltin,
      sourcePath: skill.sourcePath,
    });
  });

  // GET /api/skills/:name/export - экспорт markdown (?format=raw|zcode|claude)
  router.get("/:name/export", (c) => {
    const name = c.req.param("name");
    const skill = skillsManager.getSkill(name);

    if (!skill) {
      return c.text(`Skill "${name}" not found`, 404);
    }

    const formatParam = (c.req.query("format") || "raw") as SkillExportTarget;
    if (!SKILL_EXPORT_TARGETS.includes(formatParam)) {
      return c.text(`Unknown format "${formatParam}". Allowed: ${SKILL_EXPORT_TARGETS.join(", ")}`, 400);
    }

    const rawMarkdown = exportSkillMarkdown(skill, formatParam);
    c.header("Content-Type", "text/markdown; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${name}.md"`);
    return c.text(rawMarkdown);
  });

  // POST /api/skills - create or import skill
  router.post("/", async (c) => {
    const contentType = c.req.header("content-type") || "";

    if (contentType.includes("text/markdown") || contentType.includes("text/plain")) {
      const markdown = await c.req.text();
      const defaultName = c.req.query("name") || "custom-skill";
      const skill = skillsManager.importSkillFromMarkdown(markdown, defaultName);
      return c.json({ success: true, skill }, 201);
    }

    try {
      const body = await c.req.json();
      if (body.markdown) {
        const skill = skillsManager.importSkillFromMarkdown(body.markdown, body.name);
        return c.json({ success: true, skill }, 201);
      }

      const metadata = SkillMetadataSchema.parse(body.metadata || body);
      const instructions = body.instructions || "";
      const skill = skillsManager.createSkill(metadata, instructions);
      return c.json({ success: true, skill }, 201);
    } catch (err: unknown) {
      return c.json(
        { error: "Invalid skill payload", details: err instanceof Error ? err.message : String(err) },
        400
      );
    }
  });

  // DELETE /api/skills/:name - delete skill
  router.delete("/:name", (c) => {
    const name = c.req.param("name");
    const deleted = skillsManager.deleteSkill(name);

    if (!deleted) {
      return c.json({ error: `Skill "${name}" not found or cannot be deleted` }, 404);
    }

    return c.json({ success: true, deleted: name });
  });

  return router;
}
