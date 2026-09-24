import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import { ToolDefinition, ToolExecutionResult } from "../types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ResolvedContext {
  projectName: string;
  projectPath: string;
  ecosystem: "aegis" | "chronosmanager" | "standalone";
  submodule?: string;
  language: string;
  packageManager: string;
  stickyPlan?: string;
  invariants: {
    language: string;
    marker: string;
    planning: string;
    chronosTaskLifecycle: {
      rule: string;
      boardName: string;
      flow: string[];
      mandatoryFields: Record<string, string>;
    };
    storageRule?: string;
    guiFreeze?: string;
    databaseIsolation?: string;
  };
  recommendedSkills: string[];
  recommendedTools: string[];
  testCommand?: string;
  buildCheckCommand?: string;
}

const CHRONOS_BOARD_MAPPING: Record<string, string> = {
  "aegis-platform": "aegis-platform",
  "argus-bot-system": "argus-bot-system",
  "android-bot-system": "android-bot-system",
  "behemoth-attack-system": "behemoth-attack-system",
  "sandbox-cage-system": "sandbox-cage-system",
  "bitwarden-sync-service": "bitwarden-sync-service",
  "hermes-nous-assistance": "hermes-nous-assistance",
  "identity-verification-fabric": "identity-verification-fabric",
  "llm-api-gateway": "llm-api-gateway",
  "mirage-spoofing-system": "mirage-spoofing-system",
  "netfp": "netfp",
  "network-egress-system": "netfp",
  "surface-recon-system": "surface-recon-system",
  "totalen-seeker": "totalen-seeker",
  "chronosmanager": "Chronosmanager",
  "mcp-gateway": "aegis-platform",
};

export function resolveContext(targetCwd?: string): ResolvedContext {
  const currentPath = targetCwd ? path.resolve(targetCwd) : process.cwd();
  const normalized = currentPath.replace(/\\/g, "/").toLowerCase();

  let ecosystem: "aegis" | "chronosmanager" | "standalone" = "standalone";
  let submodule: string | undefined;
  let projectName = path.basename(currentPath);

  if (normalized.includes("aegis-platform")) {
    ecosystem = "aegis";
    projectName = "aegis-platform";
  } else if (normalized.includes("chronosmanager")) {
    ecosystem = "chronosmanager";
    projectName = "chronosmanager";
  }

  if (ecosystem === "aegis") {
    // Detect submodule if inside submodules/ or apps/
    const submodules = [
      "behemoth-attack-system",
      "sandbox-cage-system",
      "surface-recon-system",
      "totalen-seeker",
      "argus-bot-system",
      "android-bot-system",
      "mirage-spoofing-system",
      "netfp",
      "network-egress-system",
      "identity-verification-fabric",
      "bitwarden-sync-service",
      "hermes-nous-assistance",
      "llm-api-gateway",
      "platform-registry",
      "mcp-gateway",
    ];

    for (const sub of submodules) {
      if (normalized.includes(sub.toLowerCase())) {
        submodule = sub;
        projectName = sub;
        break;
      }
    }
  }

  // Detect tech stack by checking filesystem markers
  let language = "TypeScript/Node.js";
  let packageManager = "pnpm";
  let testCommand: string | undefined;
  let buildCheckCommand: string | undefined;
  const recommendedSkills: string[] = ["chronos-ops", "prompt-optimizer"];
  const recommendedTools: string[] = [
    "obsidian-todo__create_task",
    "obsidian-todo__update_task",
    "obsidian-todo__finalize_task",
  ];

  try {
    const checkFile = (file: string) => fs.existsSync(path.join(currentPath, file));

    if (checkFile("Cargo.toml")) {
      language = "Rust";
      packageManager = "cargo";
      testCommand = "cargo test";
      buildCheckCommand = "cargo check && cargo clippy";
      recommendedSkills.push("rust-development");
      recommendedTools.push("ast-grep__search", "cargo-ops__check");
    } else if (checkFile("pyproject.toml") || checkFile("requirements.txt") || checkFile("uv.lock")) {
      language = "Python";
      packageManager = checkFile("uv.lock") ? "uv" : "pip/poetry";
      testCommand = "uv run pytest";
      buildCheckCommand = "uv run ruff check . && uv run mypy .";
      recommendedSkills.push("python-development");
      recommendedTools.push("python-analyzer__check", "ast-grep__search");
    } else if (checkFile("package.json")) {
      language = "TypeScript/Node.js";
      packageManager = checkFile("pnpm-lock.yaml") ? "pnpm" : "npm/yarn";
      testCommand = `${packageManager} test`;
      buildCheckCommand = `${packageManager} run build || ${packageManager} typecheck`;
      recommendedSkills.push("docker-troubleshooting");
    }
  } catch {
    // Fallback defaults
  }

  // Submodule-specific skill & tool recommendations
  if (submodule === "android-bot-system") {
    recommendedSkills.push("android-farm-ops");
    recommendedTools.push("android-adb__shell", "android-adb__tap", "android-adb__logcat");
  } else if (submodule === "behemoth-attack-system") {
    recommendedSkills.push("reconnaissance", "server-hotfix");
    recommendedTools.push("behemoth-attack__run_assessment");
  } else if (submodule === "hermes-nous-assistance") {
    recommendedSkills.push("vector-rag-inspection");
    recommendedTools.push("qdrant-vector__search_points");
  }

  const boardName = CHRONOS_BOARD_MAPPING[projectName] || CHRONOS_BOARD_MAPPING["aegis-platform"] || "aegis-platform";

  let stickyPlan: string | undefined;
  try {
    const runnerPath = path.resolve(
      __dirname,
      "../../../../../../tools/plan-keeper/adapters/common/plan_keeper_cli.py"
    );
    if (fs.existsSync(runnerPath)) {
      const res = spawnSync("python", ["-X", "utf8", runnerPath, "--format", "plain", "--cwd", currentPath], {
        encoding: "utf8",
        timeout: 2000,
        windowsHide: true,
      });
      if (res.status === 0 && res.stdout && res.stdout.trim()) {
        stickyPlan = res.stdout.trim();
      }
    }
  } catch {
    // fail-open
  }

  return {
    projectName,
    projectPath: currentPath,
    ecosystem,
    submodule,
    language,
    packageManager,
    invariants: {
      language: "Все ответы и коммуникация строго на русском языке.",
      marker: "Любой ответ агента в самом конце ОБЯЗАТЕЛЬНО заканчивается символом ✅.",
      planning: "Перед началом работы сформируйте четкий пошаговый план (PLAN).",
      chronosTaskLifecycle: {
        rule: "ЕДИНЫЙ ИСТОЧНИК ПРАВДЫ ДЛЯ ЗАДАЧ — OBSIDIAN-TODO-MCP (D:/STORAGEKIR/Projects, замена CHRONOSMANAGER). Любая работа должна фиксироваться по полному жизненному циклу!",
        boardName,
        flow: [
          "0. Discovery: obsidian-todo__get_project_overview(project=<Project Name>)",
          "1. To Do: создание задачи через obsidian-todo__create_task(project=<Project Name>, column='To Do', title, description, priority)",
          "2. Doing/In Progress: взятие в работу через obsidian-todo__update_task(id, column='In Progress')",
          "3. Subtasks: декомпозиция и закрытие подзадач obsidian-todo__update_subtask(id, done=true)",
          "4. Done: атомарное завершение через obsidian-todo__finalize_task(id, summary) или obsidian-todo__update_task(id, column='Done', completed_at=<ISO 8601>)",
        ],
        mandatoryFields: {
          completedAt: "Обязательное поле при переносе в Done (например, 2026-09-14T22:50:00.000Z)",
          boardId: "Обязательный идентификатор доски/проекта (project)",
          columnId: "Идентификатор целевой колонки (To Do, In Progress, Done)",
        },
      },
      storageRule:
        ecosystem === "aegis"
          ? "КРИТИЧЕСКИ ВАЖНО: Все runtime-данные хранятся строго под $AEGIS_DATA (prod: /opt/aegis/data, staging: ./.DATA-AEGIS). Запрещено коммитить .db, .dump и тома баз данных в git!"
          : undefined,
      guiFreeze:
        ecosystem === "aegis"
          ? "🛑 СТРОГАЯ ЗАМОРОЗКА GUI: Любая разработка интерфейсов, UI-компонентов и Electron-оболочек ПОЛНОСТЬЮ ОСТАНОВЛЕНА. Запрещено брать в работу UI-задачи и тратить ресурсы на экранные слои!"
          : undefined,
      databaseIsolation:
        ecosystem === "aegis"
          ? "ИЗОЛЯЦИЯ ДАННЫХ: Запрещен прямой доступ SELECT к чужим базам данных микросервисов. Общение строго через Read-only API контракты (/export, /intel, /api/v1/export)."
          : undefined,
    },
    recommendedSkills: Array.from(new Set(recommendedSkills)),
    recommendedTools: Array.from(new Set(recommendedTools)),
    testCommand,
    buildCheckCommand,
    stickyPlan,
  };
}

export const contextResolverToolDefinition: ToolDefinition = {
  name: "gateway__get_context",
  originalName: "get_context",
  serverName: "mcp-gateway-internal",
  category: "general",
  description:
    "Автоматический контекст-детектор репозитория и окружения (Zero-Config Context). Определяет экосистему проекта (Aegis, Chronosmanager или сторонний), сабмодуль, используемый стек (Python, Rust, Node), активную доску задач в Obsidian Todo MCP (D:/STORAGEKIR/Projects), инварианты ($AEGIS_DATA, заморозка GUI, обязательный цикл To Do -> Doing -> Done) и рекомендованные скиллы. Избавляет от необходимости писать AGENTS.md в каждом репозитории.",
  inputSchema: {
    type: "object",
    properties: {
      cwd: {
        type: "string",
        description: "Опциональный путь к рабочей директории (по умолчанию текущая директория процесса)",
      },
    },
  },
};

export function executeGetContext(args: Record<string, unknown>): ToolExecutionResult {
  const cwd = typeof args.cwd === "string" ? args.cwd : undefined;
  const context = resolveContext(cwd);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(context, null, 2),
      },
    ],
  };
}
