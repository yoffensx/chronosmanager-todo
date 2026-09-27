import { SkillsStorage } from "../../infrastructure/storage/skills-storage.js";
import { Skill, SkillMetadata } from "./types.js";
import { parseSkillMarkdown } from "./parser.js";
import { AuditLogger } from "../audit/logger.js";

export class SkillsManager {
  private storage: SkillsStorage;
  private auditLogger: AuditLogger;

  constructor(storage: SkillsStorage, auditLogger: AuditLogger) {
    this.storage = storage;
    this.auditLogger = auditLogger;
  }

  public listSkills(): Skill[] {
    return this.storage.listSkills();
  }

  /** Предупреждения последнего скана (дубли имён в одном scope). */
  public listScanWarnings(): string[] {
    return this.storage.getScanWarnings();
  }

  public getSkill(name: string): Skill | null {
    const skill = this.storage.getSkill(name);
    if (skill) {
      this.auditLogger.log({
        action: "skill_read",
        target: name,
        status: "success",
      });
    }
    return skill;
  }

  public createSkill(metadata: SkillMetadata, instructions: string): Skill {
    const skill: Skill = {
      metadata,
      instructions,
      isBuiltin: false,
    };
    this.storage.saveSkill(skill);
    this.auditLogger.log({
      action: "skill_create",
      target: metadata.name,
      status: "success",
      details: { tools: metadata.tools, tags: metadata.tags },
    });
    return skill;
  }

  public importSkillFromMarkdown(markdownContent: string, defaultName?: string): Skill {
    const skill = parseSkillMarkdown(markdownContent, defaultName);
    this.storage.saveSkill(skill);
    this.auditLogger.log({
      action: "skill_create",
      target: skill.metadata.name,
      status: "success",
      details: { imported: true },
    });
    return skill;
  }

  public deleteSkill(name: string): boolean {
    const deleted = this.storage.deleteSkill(name);
    this.auditLogger.log({
      action: "skill_delete",
      target: name,
      status: deleted ? "success" : "error",
    });
    return deleted;
  }

  public formatSkillForMcpPrompt(skill: Skill, userArgs: Record<string, string> = {}): {
    description?: string;
    messages: Array<{
      role: "user";
      content: { type: "text"; text: string };
    }>;
  } {
    let text = `# Skill: ${skill.metadata.title || skill.metadata.name}\n\n${skill.instructions}`;

    if (skill.metadata.tools && skill.metadata.tools.length > 0) {
      text += `\n\n### Recommended Tools:\n` + skill.metadata.tools.map((t) => `- \`${t}\``).join("\n");
    }

    if (Object.keys(userArgs).length > 0) {
      text += `\n\n### User Provided Arguments:\n` + JSON.stringify(userArgs, null, 2);
    }

    return {
      description: skill.metadata.description,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text,
          },
        },
      ],
    };
  }
}
