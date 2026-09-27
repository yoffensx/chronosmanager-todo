/**
 * config-file.ts
 *
 * Чтение/запись конфига upstream-серверов с кэшем по mtime: listServers/list
 * Categories читают конфиг на каждый запрос (включая /health каждые 10s),
 * файл перечитывается только при реальном изменении на диске.
 */

import fs from "node:fs";
import type { UpstreamServersFile } from "./types.js";

export class UpstreamConfigFile {
  private cache: { mtimeMs: number; data: UpstreamServersFile } | null = null;

  constructor(private readonly configPath: string) {}

  /** Текущее содержимое конфига (кэш инвалидируется по mtime). */
  load(): UpstreamServersFile {
    if (!fs.existsSync(this.configPath)) {
      return { servers: {} };
    }

    try {
      const stat = fs.statSync(this.configPath);
      if (this.cache && this.cache.mtimeMs === stat.mtimeMs) {
        return this.cache.data;
      }
      const raw = fs.readFileSync(this.configPath, "utf-8");
      const data = JSON.parse(raw) as UpstreamServersFile;
      this.cache = { mtimeMs: stat.mtimeMs, data };
      return data;
    } catch (err) {
      console.error(`[UpstreamManager] Failed reading servers config from ${this.configPath}:`, err);
      return { servers: {} };
    }
  }

  /** Записывает конфиг и сбрасывает кэш чтения. */
  write(data: UpstreamServersFile): void {
    fs.writeFileSync(this.configPath, JSON.stringify(data, null, 2) + "\n", "utf-8");
    this.cache = null;
  }
}
