import yaml from "js-yaml";
import { Skill, SkillMetadataSchema } from "./types.js";

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseSkillMarkdown(rawContent: string, defaultName = "unknown"): Skill {
  const match = FRONTMATTER_REGEX.exec(rawContent.trim());

  if (!match) {
    // No frontmatter found, whole document is instructions
    return {
      metadata: {
        name: defaultName,
        title: defaultName,
        description: "",
        tools: [],
        tags: [],
        parameters: [],
      },
      instructions: rawContent.trim(),
    };
  }

  const rawYaml = match[1];
  const body = match[2].trim();

  let parsedYaml: unknown = {};
  try {
    parsedYaml = yaml.load(rawYaml) || {};
  } catch (err) {
    console.warn(`[SkillParser] Failed to parse frontmatter YAML:`, err);
  }

  const metadata = SkillMetadataSchema.parse({
    name: defaultName,
    ...(typeof parsedYaml === "object" && parsedYaml !== null ? parsedYaml : {}),
  });

  return {
    metadata,
    instructions: body,
  };
}

export function serializeSkillMarkdown(skill: Skill): string {
  const yamlHeader = yaml.dump(skill.metadata, {
    lineWidth: -1,
    noRefs: true,
  }).trim();

  return `---\n${yamlHeader}\n---\n\n${skill.instructions.trim()}\n`;
}
