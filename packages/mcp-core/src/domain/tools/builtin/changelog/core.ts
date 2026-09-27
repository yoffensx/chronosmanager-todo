/**
 * core.ts
 *
 * Чистое ядро инструмента `changelog`: разбор Markdown-чейнджлога в записи
 * и рендер дайджеста. Никакого I/O — на вход подаётся содержимое файла, что
 * делает парсер детерминированным и тестируемым на фикстурах.
 *
 * Поддерживаемая структура — заголовки секций `## ...` (дата/версия в
 * заголовке опциональны) с маркдаун-списком пунктов `- ...`; вложенные
 * пункты (отступ) прикрепляются к родительскому.
 */

export interface ChangelogEntry {
  /** Текст заголовка секции (без `##`). */
  heading: string;
  /** Дата ISO-формата, найденная в заголовке (YYYY-MM-DD), если есть. */
  date?: string;
  /** Пункты секции: собственный текст + прикреплённые подпункты. */
  bullets: string[];
}

export interface ChangelogDigest {
  /** Разобранные записи (порядок следования в файле). */
  entries: ChangelogEntry[];
  /** Число записей всего. */
  totalEntries: number;
  /** Текстовый дайджест (первые `limit` записей). */
  digest: string;
}

/** ISO-дата в заголовке секции. */
const DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/;

/**
 * Разбирает Markdown-чейнджлог на записи.
 *
 * @param raw Содержимое файла чейнджлога.
 * @returns Записи в порядке файла; текст без секций образует запись с
 *          пустым заголовком (если содержит пункты списка).
 */
export function parseChangelogMarkdown(raw: string): ChangelogEntry[] {
  const lines = raw.split(/\r?\n/);
  const entries: ChangelogEntry[] = [];
  let current: ChangelogEntry | null = null;
  let sawContentBeforeHeading = false;

  for (const line of lines) {
    const h2 = /^(#{2,3})\s+(.*)$/.exec(line);
    if (h2) {
      current = { heading: h2[2].trim(), bullets: [] };
      const date = DATE_RE.exec(current.heading);
      if (date) current.date = date[1];
      entries.push(current);
      continue;
    }

    const bullet = /^\s*-\s+(.*)$/.exec(line);
    if (bullet) {
      if (!current) {
        if (!sawContentBeforeHeading) continue;
        current = { heading: "", bullets: [] };
        entries.push(current);
      }
      current.bullets.push(bullet[1].trim());
      continue;
    }

    if (line.trim() && !current) {
      sawContentBeforeHeading = true;
    }
  }

  return entries.filter((e) => e.heading !== "" || e.bullets.length > 0);
}

/**
 * Строит текстовый дайджест из первых `limit` записей.
 *
 * @param entries Разобранные записи (см. parseChangelogMarkdown).
 * @param limit Сколько записей включить (>= 1).
 */
export function renderChangelogDigest(entries: ChangelogEntry[], limit: number): string {
  const lines: string[] = [`entries_total: ${entries.length}`, `shown: ${Math.min(limit, entries.length)}`, ""];

  for (const entry of entries.slice(0, Math.max(1, limit))) {
    lines.push(`## ${entry.heading || "(без заголовка)"}${entry.date ? ` [${entry.date}]` : ""}`);
    for (const bullet of entry.bullets.slice(0, 10)) {
      lines.push(`- ${bullet}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

/**
 * Полный дайджест: разбор + рендер.
 *
 * @param raw Содержимое чейнджлога.
 * @param limit Сколько свежих записей показать.
 */
export function buildChangelogDigest(raw: string, limit: number): ChangelogDigest {
  const entries = parseChangelogMarkdown(raw);
  return {
    entries,
    totalEntries: entries.length,
    digest: renderChangelogDigest(entries, limit),
  };
}
