/**
 * core.ts
 *
 * Чистое ядро инструмента `diff_review`: парсинг вывода git (--numstat,
 * --name-status, патч), классификация риска по путям, скан патча на
 * секреты и рендер отчёта ревью. Никакого I/O и subprocess — git-адаптер
 * подаёт сырой вывод сюда, что делает разбор тестируемым на фикстурах.
 *
 * Правила риска повторяют инварианты зонтика Aegis: миграции БД — критичный
 * путь (аддитивность/идемпотентность), workflow/compose/deploy — высокий,
 * тесты и исходники — средний, документы и лок-файлы — низкий.
 */

export type DiffRisk = "critical" | "high" | "medium" | "low";

export interface FileChange {
  /** Путь к файлу (переименование — "old => new"). */
  path: string;
  /** Добавлено строк (null для бинарных). */
  added: number | null;
  /** Удалено строк (null для бинарных). */
  deleted: number | null;
  /** Тип изменения по --name-status: A, M, D, R100, ... */
  change: string;
  /** Классификация риска. */
  risk: DiffRisk;
}

export interface SecretHit {
  /** Класс детектируемого секрета. */
  kind: string;
  /** Путь файла, в строках которого найдено совпадение. */
  file: string;
  /** Номер строки в патче (грубая оценка: строка hunk). */
  lineHint: string;
  /** Отревьюированный фрагмент: секрет замаскирован. */
  preview: string;
}

export interface DiffReviewReport {
  mode: string;
  base?: string;
  files: FileChange[];
  totalAdded: number;
  totalDeleted: number;
  secrets: SecretHit[];
  checklist: string[];
  report: string;
}

/** Паттерны секретов: kind → regex. Фрагменты маскируются в отчёте. */
const SECRET_PATTERNS: ReadonlyArray<{ kind: string; re: RegExp }> = [
  { kind: "openai-like key", re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { kind: "github token", re: /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{30,}\b/ },
  { kind: "aws access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: "inline password", re: /\b(?:password|passwd|secret)\s*[:=]\s*["'][^"']{8,}["']/i },
  { kind: "bearer token", re: /\bBearer\s+[A-Za-z0-9._-]{25,}\b/ },
];

/** Маскирует совпадение: остаются первые 3 символа. */
function redact(match: string): string {
  return match.slice(0, 3) + "…(redacted)";
}

/** Классификация риска по пути файла. */
export function classifyRisk(filePath: string): DiffRisk {
  const p = filePath.toLowerCase().replace(/\\/g, "/");
  if (/(^|\/)migrations\//.test(p)) return "critical";
  if (/(^|\/)(\.github\/workflows|deploy|ops|compose)|containerfile|dockerfile/.test(p)) return "high";
  if (/(^|\/)(tests?|__tests__)\//.test(p) || /\.test\.[a-z]+$/.test(p)) return "medium";
  if (/(^|\/)(docs?|README)|\.md$/.test(p)) return "low";
  if (/\.(lock)$/.test(p) || /(^|\/)(pnpm-lock|uv\.lock|package-lock)/.test(p)) return "low";
  return "medium";
}

/** Парсинг `git diff --numstat`: "added<TAB>deleted<TAB>path", "-" для бинарных. */
export function parseNumstat(text: string): Array<{ path: string; added: number | null; deleted: number | null }> {
  const out: Array<{ path: string; added: number | null; deleted: number | null }> = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(line);
    if (!m) continue;
    out.push({
      path: m[3],
      added: m[1] === "-" ? null : Number(m[1]),
      deleted: m[2] === "-" ? null : Number(m[2]),
    });
  }
  return out;
}

/** Парсинг `git diff --name-status`: "M\tpath", "R100\told\tnew". */
export function parseNameStatus(text: string): Array<{ change: string; path: string }> {
  const out: Array<{ change: string; path: string }> = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 2) continue;
    const change = parts[0];
    const path = parts.length > 2 ? `${parts[1]} => ${parts[2]}` : parts[1];
    out.push({ change, path });
  }
  return out;
}

/** Скан патча на секреты: только добавленные строки ("+..."). */
export function scanDiffForSecrets(patch: string): SecretHit[] {
  const hits: SecretHit[] = [];
  let currentFile = "";

  for (const line of patch.split(/\r?\n/)) {
    const fileHeader = /^\+\+\+ b\/(.+)$/.exec(line);
    if (fileHeader) {
      currentFile = fileHeader[1];
      continue;
    }
    if (!line.startsWith("+") || line.startsWith("+++")) continue;

    for (const { kind, re } of SECRET_PATTERNS) {
      const m = re.exec(line);
      if (m) {
        const hunk = /^@@.*?@@\s*(.*)$/.exec(line);
        hits.push({
          kind,
          file: currentFile || "(unknown)",
          lineHint: hunk ? hunk[1] : "(patch line)",
          preview: redact(m[0]),
        });
        break;
      }
    }
  }
  return hits;
}

/** Чеклист ревью по инвариантам зонтика, уточнённый составом диффа. */
export function buildChecklist(files: FileChange[]): string[] {
  const checklist: string[] = [
    "Переименование/перенос файлов не смешан с поведенческими правками (отдельные коммиты).",
    "Runtime-артефакты (.db, дампы, .jsonl) не попали в коммит.",
  ];
  if (files.some((f) => f.risk === "critical")) {
    checklist.push(
      "Миграции аддитивны и идемпотентны: CREATE ... IF NOT EXISTS, ALTER ... IF EXISTS; data backfill — отдельным шагом.",
    );
  }
  if (files.some((f) => f.risk === "high")) {
    checklist.push("Инфраструктурные изменения (workflow/compose/deploy) согласованы с runbooks и пиннингом образов.");
  }
  if (files.some((f) => f.change.startsWith("R"))) {
    checklist.push("Проверить импортеры переименованных файлов: relative-импорты не должны выйти за границы репо.");
  }
  if (files.some((f) => f.change === "D")) {
    checklist.push("Удаление не совмещено с добавлением параллельного кода: потребители переведены заранее.");
  }
  checklist.push("Секреты не в argv/логах; новые env-переменные задокументированы в README/runbook.");
  return checklist;
}

/** Рендер текстового отчёта ревью. */
export function renderDiffReviewReport(
  input: Omit<DiffReviewReport, "report">,
): string {
  const lines: string[] = [
    `diff_review: mode=${input.mode}${input.base ? ` base=${input.base}` : ""}`,
    `files: ${input.files.length}  (+${input.totalAdded}/-${input.totalDeleted})`,
    "",
  ];

  const byRisk: Record<DiffRisk, FileChange[]> = { critical: [], high: [], medium: [], low: [] };
  for (const f of input.files) byRisk[f.risk].push(f);

  for (const risk of ["critical", "high", "medium", "low"] as const) {
    for (const f of byRisk[risk]) {
      const sizes = f.added === null ? "binary" : `+${f.added}/-${f.deleted}`;
      lines.push(`[${risk.padEnd(8)}] ${f.change.padEnd(4)} ${f.path}  (${sizes})`);
    }
  }

  if (input.secrets.length) {
    lines.push("", "SECRETS WARNING (маскированные совпадения, проверить до коммита):");
    for (const s of input.secrets) {
      lines.push(`  - ${s.kind}: ${s.file} @ ${s.lineHint} (${s.preview})`);
    }
  } else {
    lines.push("", "secrets: совпадений не найдено (эвристика — не замена ручному ревью).");
  }

  lines.push("", "Чеклист ревью:");
  for (const item of input.checklist) lines.push(`  [ ] ${item}`);

  return lines.join("\n");
}

/**
 * Собирает полный отчёт из сырого вывода git.
 *
 * @param input.mode Режим диффа (unstaged/staged/base) — только подпись.
 * @param input.base Базовый реф для режима base.
 * @param input.numstat Сырой вывод `git diff --numstat`.
 * @param input.nameStatus Сырой вывод `git diff --name-status`.
 * @param input.patch Сырой патч (может быть пустым при includePatch=false).
 */
export function buildDiffReview(input: {
  mode: string;
  base?: string;
  numstat: string;
  nameStatus: string;
  patch: string;
}): DiffReviewReport {
  const numstat = parseNumstat(input.numstat);
  const nameStatus = parseNameStatus(input.nameStatus);
  const changeByPath = new Map(nameStatus.map((n) => [n.path, n.change]));

  const files: FileChange[] = numstat.map((n) => ({
    ...n,
    change: changeByPath.get(n.path) ?? changeByPath.get(n.path.split(" => ").pop() || n.path) ?? "M",
    risk: classifyRisk(n.path),
  }));

  const secrets = scanDiffForSecrets(input.patch);
  const totalAdded = files.reduce((s, f) => s + (f.added ?? 0), 0);
  const totalDeleted = files.reduce((s, f) => s + (f.deleted ?? 0), 0);
  const checklist = buildChecklist(files);

  const base = { mode: input.mode, base: input.base, files, totalAdded, totalDeleted, secrets, checklist };
  return { ...base, report: renderDiffReviewReport(base) };
}
