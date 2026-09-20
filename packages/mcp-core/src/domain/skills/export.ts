/** export.ts — экспорт скиллов во внешние форматы агентов.

raw    — полный SKILL.md реестра (все поля frontmatter).
zcode  — SKILL.md для ZCode skills: frontmatter только name/description.
claude — SKILL.md для Claude Code skills: frontmatter только name/description.
 */
import yaml from "js-yaml";
import { Skill } from "./types.js";
import { serializeSkillMarkdown } from "./parser.js";

export type SkillExportTarget = "raw" | "zcode" | "claude";

export const SKILL_EXPORT_TARGETS: readonly SkillExportTarget[] = ["raw", "zcode", "claude"];

export function exportSkillMarkdown(skill: Skill, target: SkillExportTarget): string {
  if (target === "raw") {
    return serializeSkillMarkdown(skill);
  }

  // Внешние каталоги скиллов (ZCode / Claude Code) принимают упрощённый
  // frontmatter: name + description; рекомендации по инструментам остаются
  // в теле инструкций, а не в схеме.
  const frontmatter = yaml.dump(
    {
      name: skill.metadata.name,
      description: skill.metadata.description || skill.metadata.title || skill.metadata.name,
    },
    { lineWidth: -1, noRefs: true }
  ).trim();

  let body = skill.instructions.trim();
  if (skill.metadata.tools && skill.metadata.tools.length > 0) {
    body += `\n\n### Recommended Tools:\n` + skill.metadata.tools.map((t) => `- \`${t}\``).join("\n");
  }

  return `---\n${frontmatter}\n---\n\n${body}\n`;
}
