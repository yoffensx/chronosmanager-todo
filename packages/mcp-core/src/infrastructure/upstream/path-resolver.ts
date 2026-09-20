/**
 * path-resolver.ts
 *
 * Разрешение корневых путей платформы для плейсхолдеров upstream-конфигов
 * (`${PLATFORM_ROOT}`, `${CHRONOS_PATH}`, `${DATA_ROOT}` — см. placeholders.ts).
 *
 * Поиск platformRoot (до 6 existsSync) и chronosPath (до 4 existsSync)
 * выполняется один раз и кэшируется: без кэша резолв происходил бы на каждый
 * плейсхолдер каждого аргумента каждого коннекта.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveUpstreamPlaceholders, type PlaceholderPaths } from "./placeholders.js";

export class UpstreamPathResolver {
  private pathsCache: PlaceholderPaths | null = null;

  constructor(private readonly configPath: string) {}

  /** Подставляет значения плейсхолдеров в строку аргумента/url/env. */
  resolve(text: string): string {
    return resolveUpstreamPlaceholders(text, this.getResolvedPaths());
  }

  private getResolvedPaths(): PlaceholderPaths {
    if (!this.pathsCache) {
      const rawRoot = this.getPlatformRoot();
      this.pathsCache = {
        platformRoot: rawRoot.split(path.sep).join("/"),
        chronosPath: this.getChronosPath(rawRoot).split(path.sep).join("/"),
        dataRoot: (
          process.env.AEGIS_DATA ||
          path.join(rawRoot, ".DATA-AEGIS")
        ).split(path.sep).join("/"),
      };
    }
    return this.pathsCache;
  }

  /** Корень aegis-workspace: env-алиасы → поиск маркеров репозиториев вверх по дереву. */
  private getPlatformRoot(): string {
    if (process.env.AEGIS_ROOT && fs.existsSync(process.env.AEGIS_ROOT)) {
      return path.resolve(process.env.AEGIS_ROOT);
    }
    if (process.env.AEGIS_PLATFORM_DIR && fs.existsSync(process.env.AEGIS_PLATFORM_DIR)) {
      return path.resolve(process.env.AEGIS_PLATFORM_DIR);
    }
    if (process.env.PLATFORM_ROOT && fs.existsSync(process.env.PLATFORM_ROOT)) {
      return path.resolve(process.env.PLATFORM_ROOT);
    }
    let curr = path.dirname(path.resolve(this.configPath));
    for (let i = 0; i < 6; i++) {
      if (fs.existsSync(path.join(curr, "sybil-recon")) || fs.existsSync(path.join(curr, "ops-meta"))) {
        return curr;
      }
      if (fs.existsSync(path.join(curr, "apps", "mcp-gateway")) || fs.existsSync(path.join(curr, "ops"))) {
        const parent = path.dirname(curr);
        if (fs.existsSync(path.join(parent, "sybil-recon")) || fs.existsSync(path.join(parent, "ops-meta"))) {
          return parent;
        }
        return curr;
      }
      const parent = path.dirname(curr);
      if (parent === curr) break;
      curr = parent;
    }
    return path.resolve(process.cwd());
  }

  /** Путь к MCP-серверу chronosmanager: env → канонические кандидаты. */
  private getChronosPath(platformRoot: string): string {
    if (process.env.CHRONOS_PATH && fs.existsSync(process.env.CHRONOS_PATH)) {
      return path.resolve(process.env.CHRONOS_PATH);
    }
    const candidates = [
      path.join(platformRoot, "..", "chronosmanager-todo", "chronosmanager-todo-mcp-server", "dist", "index.js"),
      path.join(platformRoot, "chronosmanager-todo", "chronosmanager-todo-mcp-server", "dist", "index.js"),
      path.join(platformRoot, "submodules", "chronosmanager-todo", "dist", "index.js"),
      path.join(os.homedir(), "git", "chronosmanager-todo", "chronosmanager-todo-mcp-server", "dist", "index.js"),
      "/opt/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js",
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return path.resolve(c);
      }
    }
    return path.join(platformRoot, "..", "chronosmanager-todo", "chronosmanager-todo-mcp-server", "dist", "index.js");
  }
}
