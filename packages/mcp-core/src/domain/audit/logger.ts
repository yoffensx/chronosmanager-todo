import fs from "node:fs";

export interface AuditLogEntry {
  timestamp: string;
  action: "tool_call" | "skill_read" | "skill_create" | "skill_delete" | "mcp_connect" | "mcp_reconnect";
  target: string;
  clientIp?: string;
  clientId?: string;
  status: "success" | "error";
  durationMs?: number;
  error?: string;
  details?: Record<string, unknown>;
}

export interface AuditLoggerOptions {
  /** Порог ротации в байтах (по умолчанию MCP_GATEWAY_AUDIT_MAX_BYTES = 10 MiB). */
  maxBytes?: number;
  /** Сколько архивных файлов audit.log.1..N хранить (по умолчанию 3). */
  maxFiles?: number;
}

export class AuditLogger {
  private logFilePath: string;
  private maxBytes: number;
  private maxFiles: number;

  constructor(logFilePath: string, options?: AuditLoggerOptions) {
    this.logFilePath = logFilePath;
    this.maxBytes = options?.maxBytes ?? Number(process.env.MCP_GATEWAY_AUDIT_MAX_BYTES || 10_485_760);
    this.maxFiles = Math.max(1, options?.maxFiles ?? Number(process.env.MCP_GATEWAY_AUDIT_MAX_FILES || 3));
  }

  /** Ротация по размеру: audit.log → audit.log.1 → … → audit.log.N (старый .N теряется). */
  private rotateIfNeeded(): void {
    let size = 0;
    try {
      size = fs.statSync(this.logFilePath).size;
    } catch {
      return; // файла ещё нет — вращать нечего
    }
    if (size < this.maxBytes) return;

    for (let i = this.maxFiles - 1; i >= 1; i--) {
      const from = `${this.logFilePath}.${i}`;
      if (fs.existsSync(from)) {
        try {
          fs.renameSync(from, `${this.logFilePath}.${i + 1}`);
        } catch (err) {
          console.warn("[AuditLogger] Rotation shift failed:", err);
        }
      }
    }
    try {
      fs.renameSync(this.logFilePath, `${this.logFilePath}.1`);
    } catch (err) {
      console.warn("[AuditLogger] Rotation failed:", err);
    }
  }

  public log(entry: Omit<AuditLogEntry, "timestamp">): void {
    const fullEntry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      ...entry,
    };

    const line = JSON.stringify(fullEntry) + "\n";
    // Синхронная запись: ротация (sync rename) не должна обгонять невыполненный
    // async-append и терять строки; объём аудита невелик, цена приемлема.
    try {
      this.rotateIfNeeded();
    } catch (err) {
      console.warn("[AuditLogger] Rotation check failed:", err);
    }
    try {
      fs.appendFileSync(this.logFilePath, line, "utf-8");
    } catch (err) {
      console.error("[AuditLogger] Failed to write audit log:", err);
    }
  }
}
