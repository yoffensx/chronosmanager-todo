/**
 * spec.ts
 *
 * Контракт спецификации инициализации проекта и её валидация.
 *
 * Чистый модуль без хостового I/O: принимает сырые аргументы MCP-вызова,
 * приводит их к строгой форме ProjectInitSpec и отклоняет вход, нарушающий
 * правила именования и классификации компонентов платформы Aegis
 * (см. docs/architecture/naming.md и services-vs-packages.md зонтика).
 *
 * Инварианты:
 * - имя проекта — kebab-case, начинается с буквы, без запрещённых слов;
 * - kind=service делает port опциональным (сервис может быть фоновым),
 *   но диапазон порта проверяется всегда;
 * - kind=bot требует категорию из фиксированного набора;
 * - результат нормализации детерминирован и пригоден для golden-тестов.
 */

export type ProjectKind = "service" | "package" | "tool" | "bot";
export type ProjectStack = "typescript" | "python" | "go";
export type BotCategory = "autoreger" | "autoauth" | "parser" | "monitor" | "notifier";

export interface ProjectDecision {
  /** Название архитектурного решения (заголовок ADR). */
  title: string;
  /** Контекст: проблема и предпосылки. */
  context: string;
  /** Суть принятого решения. */
  decision: string;
}

export interface ProjectInitSpec {
  /** Имя проекта: kebab-case, основа имени каталога/пакета/модуля. */
  name: string;
  /** Форма компонента по матрице service/package/tool/bot. */
  kind: ProjectKind;
  /** Основной стек реализации. */
  stack: ProjectStack;
  /** Человеческое описание назначения: попадает в README и AGENTS.md. */
  description: string;
  /** Сетевой порт для kind=service (опционален: сервис может быть фоновым). */
  port?: number;
  /** Владеет ли проект собственной БД (порождает migrations/ и правила владельца данных). */
  hasDatabase: boolean;
  /** Что проект потребляет по сети (контракты соседних сервисов). */
  dependenciesOut: string[];
  /** Что проект экспортирует наружу (read-only контракты). */
  exposes: string[];
  /** Требуется ли браузерная автоматизация (включает секцию mirage + netfp в AGENTS.md). */
  needsBrowserAutomation: boolean;
  /** Категория бота — обязательна для kind=bot. */
  botCategory?: BotCategory;
  /** Ответственный за компонент (опционально). */
  owner?: string;
  /** Ключевые архитектурные решения для первого ADR (опционально). */
  decisions: ProjectDecision[];
}

/** Слова, запрещённые в имени компонента (docs/architecture/naming.md зонтика Aegis). */
export const FORBIDDEN_NAME_WORDS: readonly string[] = [
  "common",
  "shared",
  "core",
  "kit",
  "utils",
  "helpers",
  "misc",
  "base",
];

export const PROJECT_KINDS: readonly ProjectKind[] = ["service", "package", "tool", "bot"];
export const PROJECT_STACKS: readonly ProjectStack[] = ["typescript", "python", "go"];
export const BOT_CATEGORIES: readonly BotCategory[] = [
  "autoreger",
  "autoauth",
  "parser",
  "monitor",
  "notifier",
];

/**
 * Валидирует имя проекта по правилам naming зонтика Aegis.
 *
 * Контракт: имя должно быть kebab-case (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`),
 * ни один сегмент не совпадает (после нормализации) с запрещённым словом.
 *
 * @param name проверяемое имя.
 * @throws Error с человеческим объяснением нарушения — текст пригоден для
 *         показа агенту, чтобы тот переформулировал имя в интервью.
 */
export function validateProjectName(name: string): void {
  if (!name) {
    throw new Error("Parameter 'name' is required.");
  }
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
    throw new Error(
      `Invalid project name "${name}": expected kebab-case (lowercase latin letters, digits, hyphens; starts with a letter).`
    );
  }
  const forbiddenHit = name
    .split("-")
    .find((segment) => FORBIDDEN_NAME_WORDS.includes(segment.toLowerCase()));
  if (forbiddenHit) {
    throw new Error(
      `Invalid project name "${name}": word "${forbiddenHit}" is forbidden by naming rules (common/shared/core/kit/utils/helpers/misc/base). Name must reflect responsibility.`
    );
  }
}

/** Преобразует kebab-case имя в корректное имя python-пакета (snake_case). */
export function toPythonPackageName(name: string): string {
  return name.replace(/-/g, "_");
}

/**
 * Нормализует сырые аргументы MCP-вызова в строгую спецификацию проекта.
 *
 * Контракт: все обязательные поля должны присутствовать и быть типизированы;
 * неизвестные поля игнорируются; любые нарушения (имя, kind, stack, порт,
 * категория бота) приводят к Error с объяснением, а не к значению по умолчанию.
 *
 * @param raw сырые аргументы инструмента.
 * @returns строгая спецификация ProjectInitSpec.
 * @throws Error для каждого случая невалидного входа.
 */
export function normalizeProjectSpec(raw: Record<string, unknown>): ProjectInitSpec {
  const name = String(raw.name ?? "").trim();
  validateProjectName(name);

  const kind = String(raw.kind ?? "").trim() as ProjectKind;
  if (!PROJECT_KINDS.includes(kind)) {
    throw new Error(
      `Parameter 'kind' must be one of: ${PROJECT_KINDS.join(", ")}. Got: "${String(raw.kind)}".`
    );
  }

  const stack = String(raw.stack ?? "").trim() as ProjectStack;
  if (!PROJECT_STACKS.includes(stack)) {
    throw new Error(
      `Parameter 'stack' must be one of: ${PROJECT_STACKS.join(", ")}. Got: "${String(raw.stack)}".`
    );
  }

  const description = String(raw.description ?? "").trim();
  if (!description) {
    throw new Error("Parameter 'description' is required: опиши назначение компонента одним-двумя предложениями.");
  }

  let port: number | undefined;
  if (raw.port !== undefined && raw.port !== null && String(raw.port).trim() !== "") {
    port = Number(raw.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Parameter 'port' must be an integer in [1, 65535]. Got: ${String(raw.port)}.`);
    }
  }

  const hasDatabase = raw.hasDatabase === true;

  const dependenciesOut = stringList(raw.dependenciesOut, "dependenciesOut");
  const exposes = stringList(raw.exposes, "exposes");

  let botCategory: BotCategory | undefined;
  if (raw.botCategory !== undefined && raw.botCategory !== null && String(raw.botCategory).trim() !== "") {
    const candidate = String(raw.botCategory).trim() as BotCategory;
    if (!BOT_CATEGORIES.includes(candidate)) {
      throw new Error(
        `Parameter 'botCategory' must be one of: ${BOT_CATEGORIES.join(", ")}. Got: "${String(raw.botCategory)}".`
      );
    }
    botCategory = candidate;
  }
  if (kind === "bot" && !botCategory) {
    throw new Error(
      `Parameter 'botCategory' is required for kind=bot (one of: ${BOT_CATEGORIES.join(", ")}).`
    );
  }

  const owner = typeof raw.owner === "string" && raw.owner.trim() !== "" ? raw.owner.trim() : undefined;

  const decisions: ProjectDecision[] = [];
  if (Array.isArray(raw.decisions)) {
    for (const item of raw.decisions) {
      if (item === null || typeof item !== "object") {
        throw new Error("Parameter 'decisions' must be an array of {title, context, decision} objects.");
      }
      const record = item as Record<string, unknown>;
      const title = String(record.title ?? "").trim();
      const context = String(record.context ?? "").trim();
      const decision = String(record.decision ?? "").trim();
      if (!title || !context || !decision) {
        throw new Error("Each decision requires non-empty 'title', 'context' and 'decision'.");
      }
      decisions.push({ title, context, decision });
    }
  }

  return {
    name,
    kind,
    stack,
    description,
    port,
    hasDatabase,
    dependenciesOut,
    exposes,
    needsBrowserAutomation: raw.needsBrowserAutomation === true,
    botCategory,
    owner,
    decisions,
  };
}

/**
 * Приводит значение к массиву непустых строк или отклоняет вход.
 *
 * @param value сырое значение поля-списка.
 * @param fieldName имя поля для текста ошибки.
 */
function stringList(value: unknown, fieldName: string): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`Parameter '${fieldName}' must be an array of strings.`);
  }
  const items = value.map((item) => String(item).trim()).filter((item) => item !== "");
  const unique = Array.from(new Set(items));
  for (const item of unique) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(item)) {
      throw new Error(
        `Parameter '${fieldName}' contains invalid entry "${item}": ожидается имя сервиса/контракта без пробелов.`
      );
    }
  }
  return unique;
}
