/**
 * spec.ts
 *
 * Чистое ядро инструмента `repo_map`: нормализация аргументов, классификация
 * каталогов по форме компонента и отрисовка текстовой карты репозитория.
 *
 * Модуль не выполняет хостового I/O: сканер (index.ts) подаёт сюда снимок
 * файловой системы, ядро возвращает детерминированную строку-карту — это
 * делает классификацию и рендер полностью тестируемыми на фикстурах.
 *
 * Классификация повторяет матрицу service/package/tool/bot зонтика Aegis
 * (docs/architecture/services-vs-packages.md): наличие Containerfile и
 * точки входа переводит каталог в «service», src-раскладка с манифестом
 * без Containerfile — «package», манифест CLI — «tool», манифест сценария
 * в дереве bots/ — «bot».
 */

export interface RepoMapSpec {
  /** Корень обхода: абсолютный или относительный путь. */
  rootPath: string;
  /** Глубина рекурсии (1..6). */
  maxDepth: number;
  /** Включать ли обычные файлы верхних уровней каталогов. */
  includeFiles: boolean;
  /** Максимальное число узлов в карте (защита от гигантских деревьев). */
  maxEntries: number;
}

export interface DirectoryMarkers {
  /** Имя каталога. */
  name: string;
  /** Есть Containerfile (или Dockerfile) — признак сервиса. */
  hasContainerfile: boolean;
  /** Есть package.json. */
  hasPackageJson: boolean;
  /** Есть pyproject.toml. */
  hasPyproject: boolean;
  /** Есть go.mod. */
  hasGoMod: boolean;
  /** Есть каталог migrations/ — сервис владеет собственной БД. */
  hasMigrations: boolean;
  /** Есть каталог src/. */
  hasSrc: boolean;
}

export type ComponentKind =
  | "service"
  | "package"
  | "tool"
  | "bot"
  | "workspace-root"
  | "module"
  | "dir";

export interface RepoMapNode {
  /** Путь относительно корня обхода, разделители — всегда "/". */
  relPath: string;
  /** Глубина узла (0 — корень). */
  depth: number;
  /** Число файлов внутри (на любом уровне глубины скана). */
  fileCount: number;
  /** Число подкаталогов внутри. */
  dirCount: number;
  /** Маркеры каталога (для корня — маркеры корневого каталога). */
  markers?: DirectoryMarkers;
}

export interface RepoMapResult {
  /** Разобранная и нормализованная спецификация. */
  spec: RepoMapSpec;
  /** Узлы дерева в порядке обхода. */
  nodes: RepoMapNode[];
  /** Каталоги, пропущенные политикой игнорирования. */
  ignored: string[];
  /** Готовый текст карты. */
  map: string;
  /** Число узлов, попавших в карту (может быть обрезано maxEntries). */
  renderedNodes: number;
}

/** Каталоги и артефакты, никогда не попадающие в карту. */
const IGNORED_NAMES: readonly string[] = [
  "node_modules",
  ".git",
  ".obsidian",
  ".trash",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
  ".DATA-AEGIS",
  ".idea",
  ".vscode",
];

/** Максимальная допустимая глубина обхода — защита от бесконтрольной рекурсии. */
export const MAX_ALLOWED_DEPTH = 6;

/**
 * Нормализует сырые аргументы MCP-вызова в строгую спецификацию.
 *
 * @param args Аргументы вызова инструмента (значения приходят из JSON).
 * @param fallbackRoot Корень по умолчанию, если `rootPath` не задан.
 * @returns Строгая спецификация обхода.
 * @throws Ошибка, если rootPath не строка или глубина вне диапазона.
 */
export function normalizeRepoMapArgs(
  args: Record<string, unknown>,
  fallbackRoot: string,
): RepoMapSpec {
  const rawRoot = typeof args.rootPath === "string" ? args.rootPath.trim() : "";
  const rootPath = rawRoot || fallbackRoot;

  const rawDepth = Number(args.maxDepth ?? 3);
  if (!Number.isFinite(rawDepth) || Math.floor(rawDepth) !== rawDepth) {
    throw new Error("Parameter 'maxDepth' must be an integer.");
  }
  const maxDepth = Math.min(MAX_ALLOWED_DEPTH, Math.max(1, rawDepth));

  const rawEntries = Number(args.maxEntries ?? 400);
  const maxEntries = Math.min(5000, Math.max(10, Math.floor(
    Number.isFinite(rawEntries) ? rawEntries : 400,
  )));

  return {
    rootPath,
    maxDepth,
    includeFiles: args.includeFiles === true,
    maxEntries,
  };
}

/** Имя каталога игнорируется политикой скана. */
export function isIgnoredName(name: string): boolean {
  return IGNORED_NAMES.includes(name);
}

/**
 * Классифицирует каталог по маркерам и положению в дереве.
 *
 * @param markers Маркеры каталога (отсутствуют у «листьев» без обхода).
 * @param relPath Путь относительно корня ("/"-разделители), "" для корня.
 */
export function classifyDirectory(
  markers: DirectoryMarkers | undefined,
  relPath: string,
): ComponentKind {
  if (!markers) return "dir";

  const firstSegment = relPath.split("/")[0];
  if (relPath === "") return "workspace-root";

  if (markers.hasContainerfile && markers.hasSrc) return "service";
  if (firstSegment === "bots") return "bot";
  if (firstSegment === "tools" && (markers.hasPackageJson || markers.hasPyproject)) {
    return "tool";
  }
  if (markers.hasPyproject && markers.hasSrc) return "package";
  if (markers.hasPackageJson && markers.hasSrc) return "package";
  if (markers.hasGoMod) return "module";
  if (markers.hasSrc || markers.hasMigrations) return "module";
  return "dir";
}

/** Аннотация узла для карты: [service], [package] и т.п. */
function kindAnnotation(kind: ComponentKind, markers?: DirectoryMarkers): string {
  const tag = `[${kind}]`;
  if (!markers) return tag;
  const extras: string[] = [];
  if (markers.hasMigrations) extras.push("migrations/");
  if (markers.hasGoMod) extras.push("go");
  return extras.length ? `${tag} (${extras.join(", ")})` : tag;
}

/**
 * Рендерит текстовую карту репозитория из узлов скана.
 *
 * Формат строки: `<отступ><имя>/  [kind] (N files, M dirs)`.
 * Узлы уже отсортированы обходом; функция только форматирует и обрезает
 * список до maxEntries, помечая усечение в хвосте карты.
 */
export function renderRepoMap(
  rootPath: string,
  nodes: RepoMapNode[],
  maxEntries: number,
): { map: string; renderedNodes: number } {
  const lines: string[] = [`repo_map: ${rootPath.replace(/\\/g, "/")}`];
  let rendered = 0;
  let truncated = false;

  for (const node of nodes) {
    if (rendered >= maxEntries) {
      truncated = true;
      break;
    }
    const name = node.relPath === "" ? "." : node.relPath.split("/").pop();
    const indent = "  ".repeat(node.depth);
    const kind = classifyDirectory(node.markers, node.relPath);
    lines.push(
      `${indent}${name}/  ${kindAnnotation(kind, node.markers)} ` +
        `(${node.fileCount} files, ${node.dirCount} dirs)`,
    );
    rendered += 1;
  }

  if (truncated) {
    lines.push(`... (карта обрезана лимитом maxEntries=${maxEntries})`);
  }
  return { map: lines.join("\n"), renderedNodes: rendered };
}
