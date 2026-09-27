/**
 * core.ts
 *
 * Чистое ядро инструмента `migration_audit`: статический аудит SQL-миграций
 * против инвариантов платформы (инвариант №8 зонтика: миграции — только
 * аддитивные, идемпотентные). На вход подаются содержимое и имена файлов —
 * никакого I/O; сбор файлов делает адаптер в index.ts.
 *
 * Правила:
 *  - именование `NNN_[a-z0-9_]_(up|down).sql` (2–4 цифры префикс порядка);
 *  - up-миграция должна иметь парную down;
 *  - CREATE TABLE/INDEX/SCHEMA/TYPE — только с IF NOT EXISTS;
 *  - ALTER ... ADD [COLUMN|CONSTRAINT] — только с IF NOT EXISTS;
 *  - DROP ... — только с IF EXISTS (иначе нарушение аддитивности);
 *  - DROP DATABASE/TRUNCATE/DELETE без WHERE — блокирующие находки.
 */

export type FindingSeverity = "error" | "warning";

export interface MigrationFinding {
  /** Относительный путь файла миграции ("/"-разделители). */
  file: string;
  /** Тяжесть находки. */
  severity: FindingSeverity;
  /** Код правила (naming, pairing, idempotency, non-additive, dangerous). */
  rule: string;
  /** Сообщение для агента/разработчика. */
  message: string;
  /** Номер строки (1-based), если привязка возможна. */
  line?: number;
}

export interface MigrationAuditSummary {
  filesAudited: number;
  errors: number;
  warnings: number;
  /** verdict: pass — ошибок нет; fail — есть хотя бы одна ошибка. */
  verdict: "pass" | "fail";
}

export interface MigrationAuditResult {
  findings: MigrationFinding[];
  summary: MigrationAuditSummary;
}

/** Строка-оператор SQL без комментариев. */
interface SqlStatement {
  text: string;
  line: number;
}

/** Именование файла миграции: `NNN_описание.up.sql` / `NNN_описание.down.sql`. */
const NAME_RE = /^\d{2,4}_[a-z0-9_]+\.(up|down)\.sql$/;

/** Разбор имени миграции: stem (порядок_имя) и направление (up|down). */
const STEM_RE = /^(\d{2,4}_[a-z0-9_]+)\.(up|down)\.sql$/;

/** Разбивает SQL на строки, выкидывая `--`-комментарии. */
function sqlLines(content: string): SqlStatement[] {
  return content.split(/\r?\n/).reduce<SqlStatement[]>((acc, text, idx) => {
    const stripped = text.replace(/--.*$/, "");
    if (stripped.trim()) acc.push({ text: stripped.trim(), line: idx + 1 });
    return acc;
  }, []);
}

/** Проверяет именование и парность в рамках каталога миграций. */
export function auditNamingAndPairing(files: Array<{ file: string }>): MigrationFinding[] {
  const findings: MigrationFinding[] = [];
  const ups = new Set<string>();
  const downs = new Set<string>();

  for (const { file } of files) {
    const base = file.split("/").pop() || file;
    if (!NAME_RE.test(base)) {
      findings.push({
        file,
        severity: "error",
        rule: "naming",
        message: `Имя "${base}" не соответствует шаблону NNN_описание_(up|down).sql (префикс порядка 2–4 цифры, kebab/snake).`,
      });
      continue;
    }
    const [, stem, kind] = STEM_RE.exec(base) || [];
    if (stem && kind) {
      (kind === "up" ? ups : downs).add(stem);
    }
  }

  for (const { file } of files) {
    const base = file.split("/").pop() || file;
    const m = STEM_RE.exec(base);
    if (!m) continue;
    const [, stem, kind] = m;
    if (kind === "up" && !downs.has(stem)) {
      findings.push({
        file,
        severity: "warning",
        rule: "pairing",
        message: `Для up-миграции нет парной down (${stem}.down.sql): откат останется ручным.`,
      });
    }
  }
  return findings;
}

/** Аудит содержимого одной SQL-миграции на идемпотентность и аддитивность. */
export function auditMigrationContent(file: string, content: string): MigrationFinding[] {
  const findings: MigrationFinding[] = [];
  const isDown = /\.down\.sql$/.test(file);

  for (const { text, line } of sqlLines(content)) {
    const upper = text.toUpperCase();

    // Идемпотентность создания объектов.
    if (/\bCREATE\s+(TABLE|INDEX|UNIQUE INDEX|SCHEMA|TYPE|EXTENSION|VIEW|MATERIALIZED VIEW)\b/.test(upper)) {
      if (!/\bIF\s+NOT\s+EXISTS\b/.test(upper) && !/\bCREATE\s+OR\s+REPLACE\b/.test(upper)) {
        findings.push({
          file,
          severity: "error",
          rule: "idempotency",
          message: `CREATE без IF NOT EXISTS: повторный прогон миграции упадёт. Строка: ${text.slice(0, 90)}`,
          line,
        });
      }
    }

    // Идемпотентность ALTER ADD.
    if (/\bALTER\s+TABLE\b/.test(upper) && /\bADD\s+(COLUMN|CONSTRAINT)\b/.test(upper)) {
      if (!/\bIF\s+NOT\s+EXISTS\b/.test(upper)) {
        findings.push({
          file,
          severity: "error",
          rule: "idempotency",
          message: `ALTER TABLE ... ADD без IF NOT EXISTS. Строка: ${text.slice(0, 90)}`,
          line,
        });
      }
    }

    // Аддитивность: DROP допускается только с IF EXISTS (и только в down).
    if (/\bDROP\s+(TABLE|SCHEMA|COLUMN|TYPE|INDEX|CONSTRAINT|VIEW)\b/.test(upper)) {
      if (!/\bIF\s+EXISTS\b/.test(upper)) {
        findings.push({
          file,
          severity: "error",
          rule: "non-additive",
          message: `DROP без IF EXISTS — нарушение аддитивности${isDown ? "" : " в up-миграции"}. Строка: ${text.slice(0, 90)}`,
          line,
        });
      } else if (!isDown) {
        findings.push({
          file,
          severity: "warning",
          rule: "non-additive",
          message: `DROP в up-миграции (${text.slice(0, 90)}): убедитесь, что данные не теряются и путь утверждён ADR.`,
          line,
        });
      }
    }

    // Опасные операции.
    if (/\bDROP\s+DATABASE\b/.test(upper)) {
      findings.push({
        file,
        severity: "error",
        rule: "dangerous",
        message: `DROP DATABASE в миграции запрещён. Строка: ${text.slice(0, 90)}`,
        line,
      });
    }
    if (/\bTRUNCATE\b/.test(upper)) {
      findings.push({
        file,
        severity: "error",
        rule: "dangerous",
        message: `TRUNCATE в миграции запрещён (уничтожение данных). Строка: ${text.slice(0, 90)}`,
        line,
      });
    }
    if (/\bDELETE\s+FROM\b/.test(upper) && !/\bWHERE\b/.test(upper)) {
      findings.push({
        file,
        severity: "warning",
        rule: "dangerous",
        message: `DELETE FROM без WHERE — полное опустошение таблицы. Строка: ${text.slice(0, 90)}`,
        line,
      });
    }
  }

  return findings;
}

/**
 * Полный аудит набора миграций.
 *
 * @param files Список {file, content} — все *.sql в сканируемых каталогах.
 */
export function auditMigrationSet(files: Array<{ file: string; content: string }>): MigrationAuditResult {
  const findings: MigrationFinding[] = auditNamingAndPairing(files);
  for (const { file, content } of files) {
    findings.push(...auditMigrationContent(file, content));
  }

  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  findings.sort((a, b) => (a.severity === b.severity ? a.file.localeCompare(b.file) : a.severity === "error" ? -1 : 1));

  return {
    findings,
    summary: {
      filesAudited: files.length,
      errors,
      warnings,
      verdict: errors === 0 ? "pass" : "fail",
    },
  };
}
