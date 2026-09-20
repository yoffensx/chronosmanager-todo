import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Skill } from "../../domain/skills/types.js";
import { parseSkillMarkdown, serializeSkillMarkdown } from "../../domain/skills/parser.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// TTL кэша listSkills: /health (каждые 10s), /api/skills, prompts/list и
// resources/list дергают полный рескан обоих каталогов с чтением всех SKILL.md.
// Внешние изменения файлов подхватываются в пределах TTL, мутации через
// saveSkill/deleteSkill инвалидируют кэш немедленно.
const LIST_CACHE_TTL_MS = 5_000;

export class SkillsStorage {
  private userSkillsDir: string;
  private builtinSkillsDir: string;
  private listCache: { skills: Skill[]; expiresAt: number } | null = null;
  private lastScanWarnings: string[] = [];

  constructor(userSkillsDir: string, builtinSkillsDir?: string) {
    this.userSkillsDir = userSkillsDir;
    this.builtinSkillsDir =
      builtinSkillsDir || path.resolve(__dirname, "../../../builtin-skills");

    if (!fs.existsSync(this.userSkillsDir)) {
      fs.mkdirSync(this.userSkillsDir, { recursive: true });
    }
  }

  public listSkills(): Skill[] {
    const now = Date.now();
    if (this.listCache && this.listCache.expiresAt > now) {
      return this.listCache.skills;
    }

    const skillsMap = new Map<string, Skill>();
    this.lastScanWarnings = [];

    // 1. Load builtin skills first
    if (fs.existsSync(this.builtinSkillsDir)) {
      this.scanDirectory(this.builtinSkillsDir, true, skillsMap);
    }

    // 2. Load user skills (can override builtin by name)
    if (fs.existsSync(this.userSkillsDir)) {
      this.scanDirectory(this.userSkillsDir, false, skillsMap);
    }

    const skills = Array.from(skillsMap.values());
    this.listCache = { skills, expiresAt: now + LIST_CACHE_TTL_MS };
    return skills;
  }

  public getSkill(name: string): Skill | null {
    // Check user skills first
    const userPathSubdir = path.join(this.userSkillsDir, name, "SKILL.md");
    const userPathFile = path.join(this.userSkillsDir, `${name}.md`);

    if (fs.existsSync(userPathSubdir)) {
      const content = fs.readFileSync(userPathSubdir, "utf-8");
      const skill = parseSkillMarkdown(content, name);
      skill.sourcePath = userPathSubdir;
      skill.isBuiltin = false;
      return skill;
    }

    if (fs.existsSync(userPathFile)) {
      const content = fs.readFileSync(userPathFile, "utf-8");
      const skill = parseSkillMarkdown(content, name);
      skill.sourcePath = userPathFile;
      skill.isBuiltin = false;
      return skill;
    }

    // Fallback to builtin
    const builtinSubdir = path.join(this.builtinSkillsDir, name, "SKILL.md");
    if (fs.existsSync(builtinSubdir)) {
      const content = fs.readFileSync(builtinSubdir, "utf-8");
      const skill = parseSkillMarkdown(content, name);
      skill.sourcePath = builtinSubdir;
      skill.isBuiltin = true;
      return skill;
    }

    return null;
  }

  public saveSkill(skill: Skill): void {
    const targetDir = path.join(this.userSkillsDir, skill.metadata.name);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const filePath = path.join(targetDir, "SKILL.md");
    const serialized = serializeSkillMarkdown(skill);
    fs.writeFileSync(filePath, serialized, "utf-8");
    this.listCache = null;
  }

  public deleteSkill(name: string): boolean {
    let deleted = false;
    const userPathSubdir = path.join(this.userSkillsDir, name);
    const userPathFile = path.join(this.userSkillsDir, `${name}.md`);

    if (fs.existsSync(userPathSubdir)) {
      fs.rmSync(userPathSubdir, { recursive: true, force: true });
      deleted = true;
    }

    if (fs.existsSync(userPathFile)) {
      fs.unlinkSync(userPathFile);
      deleted = true;
    }

    this.listCache = null;
    return deleted;
  }

  /** Предупреждения последнего скана: дубли имён внутри одного scope.
   *  Переопределение builtin пользовательским скиллом — штатное, не дубликат. */
  public getScanWarnings(): string[] {
    return this.lastScanWarnings;
  }

  private scanDirectory(dir: string, isBuiltin: boolean, outMap: Map<string, Skill>): void {
    const seenInScope = new Set<string>();
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const skillMdPath = path.join(dir, entry.name, "SKILL.md");
        if (fs.existsSync(skillMdPath)) {
          try {
            const raw = fs.readFileSync(skillMdPath, "utf-8");
            const skill = parseSkillMarkdown(raw, entry.name);
            skill.sourcePath = skillMdPath;
            skill.isBuiltin = isBuiltin;
            this.registerScannedSkill(skill, isBuiltin, dir, seenInScope, outMap);
          } catch (err) {
            console.warn(`[SkillsStorage] Failed loading ${skillMdPath}:`, err);
          }
        }
      } else if (entry.isFile() && entry.name.endsWith(".md") && entry.name !== "README.md") {
        const skillName = entry.name.replace(/\.md$/, "");
        const filePath = path.join(dir, entry.name);
        try {
          const raw = fs.readFileSync(filePath, "utf-8");
          const skill = parseSkillMarkdown(raw, skillName);
          skill.sourcePath = filePath;
          skill.isBuiltin = isBuiltin;
          this.registerScannedSkill(skill, isBuiltin, dir, seenInScope, outMap);
        } catch (err) {
          console.warn(`[SkillsStorage] Failed loading ${filePath}:`, err);
        }
      }
    }
  }

  private registerScannedSkill(
    skill: Skill,
    isBuiltin: boolean,
    dir: string,
    seenInScope: Set<string>,
    outMap: Map<string, Skill>
  ): void {
    if (seenInScope.has(skill.metadata.name)) {
      const scope = isBuiltin ? "builtin" : "user";
      const msg = `[SkillsStorage] duplicate ${scope} skill name "${skill.metadata.name}" in ${dir} (первое вхождение сохранено)`;
      this.lastScanWarnings.push(msg);
      console.warn(msg);
      return;
    }
    seenInScope.add(skill.metadata.name);
    outMap.set(skill.metadata.name, skill);
  }
}
