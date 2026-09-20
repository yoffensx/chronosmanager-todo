import fs from "node:fs";
import path from "node:path";
import { ToolDefinition, ToolExecutionResult } from "../types.js";

export interface CreateAdrArgs {
  title: string;
  status?: "Proposed" | "Accepted" | "Rejected" | "Deprecated" | "Superseded";
  context: string;
  decision: string;
  consequences?: string[];
  tradeOffs?: { pros: string[]; cons: string[] };
  targetDir?: string;
  adrNumber?: number;
}

export interface CreateAdrResult {
  filePath: string;
  fileName: string;
  adrNumber: number;
  title: string;
  status: string;
  content: string;
}

export const VALID_ADR_STATUSES = [
  "Proposed",
  "Accepted",
  "Rejected",
  "Deprecated",
  "Superseded",
] as const;

export function generateAdrDocument(args: CreateAdrArgs, baseDir?: string): CreateAdrResult {
  const targetDir = args.targetDir
    ? path.resolve(args.targetDir)
    : path.join(baseDir || process.cwd(), "docs", "adr");

  // Защита от записи произвольных файлов: инструмент — генератор ADR,
  // поэтому писать можно только в каталог ADR (…/docs/adr или его аналог).
  if (path.basename(targetDir).toLowerCase() !== "adr") {
    throw new Error(
      `targetDir must point to an ADR directory (…/docs/adr), got: ${args.targetDir}`
    );
  }
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // Determine next ADR number
  let nextNum = args.adrNumber;
  if (!nextNum) {
    let max = 0;
    try {
      const files = fs.readdirSync(targetDir);
      for (const f of files) {
        const match = /^(\d+)[-_]/.exec(f) || /^adr[-_](\d+)/i.exec(f);
        if (match) {
          const n = parseInt(match[1], 10);
          if (n > max) max = n;
        }
      }
    } catch {
      // Ignore
    }
    nextNum = max + 1;
  }

  const paddedNum = String(nextNum).padStart(4, "0");
  const slug = args.title
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

  const fileName = `ADR-${paddedNum}-${slug || "decision"}.md`;
  const filePath = path.join(targetDir, fileName);

  const status = args.status || "Accepted";
  if (!VALID_ADR_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status "${status}". Allowed: ${VALID_ADR_STATUSES.join(", ")}.`
    );
  }
  const dateStr = new Date().toISOString().split("T")[0];

  const prosList = (args.tradeOffs?.pros || []).map((p) => `- ➕ ${p}`).join("\n") || "- ➕ Архитектурная чистота и предсказуемость";
  const consList = (args.tradeOffs?.cons || []).map((c) => `- ➖ ${c}`).join("\n") || "- ➖ Необходимость поддержания обратной совместимости";
  const consequencesList = (args.consequences || []).map((c) => `- ${c}`).join("\n") || "- Все модули платформы обязаны следовать данному стандарту.";

  const content = `# ADR-${paddedNum}: ${args.title}

* **Статус:** ${status}
* **Дата:** ${dateStr}
* **Решаемый домен:** Архитектура и стандарты платформы

---

## 1. Контекст и проблематика
${args.context.trim()}

---

## 2. Принятое решение
${args.decision.trim()}

---

## 3. Компромиссы и Trade-Offs

### Преимущества (Плюсы)
${prosList}

### Ограничения и компромиссы (Минусы)
${consList}

---

## 4. Инварианты экосистемы Aegis
* **Хранение данных:** Все runtime-файлы строго под \`$AEGIS_DATA\` (никаких прямых коммитов баз в git).
* **Изоляция:** Запрещен прямой доступ SELECT между базами микросервисов; общение строго через API-контракты.
* **Заморозка GUI:** Решение не должно затрагивать UI-слои до разморозки GUI.

---

## 5. Последствия (Consequences)
${consequencesList}
`;

  fs.writeFileSync(filePath, content, "utf-8");

  return {
    filePath,
    fileName,
    adrNumber: nextNum,
    title: args.title,
    status,
    content,
  };
}

export const adrCreateToolDefinition: ToolDefinition = {
  name: "gateway__adr_create",
  originalName: "adr_create",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Генератор Architecture Decision Record (ADR): создает стандартизированную запись архитектурного решения в docs/adr/ по формату Nygard/MADR со статусом, контекстом, Trade-Offs (плюсы/минусы), последствиями и проверкой инвариантов Aegis Platform.",
  inputSchema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description: "Название архитектурного решения (например: 'Единый шлюз mcp-gateway для AI-агентов')",
      },
      status: {
        type: "string",
        enum: ["Proposed", "Accepted", "Rejected", "Deprecated", "Superseded"],
        description: "Статус решения (по умолчанию: Accepted)",
        default: "Accepted",
      },
      context: {
        type: "string",
        description: "Описание проблемы, предпосылок и причин необходимости данного изменения",
      },
      decision: {
        type: "string",
        description: "Суть принятого архитектурного решения, выбор стека и принципы реализации",
      },
      consequences: {
        type: "array",
        items: { type: "string" },
        description: "Список последствий внедрения решения",
      },
      tradeOffs: {
        type: "object",
        properties: {
          pros: {
            type: "array",
            items: { type: "string" },
            description: "Плюсы решения (преимущества)",
          },
          cons: {
            type: "array",
            items: { type: "string" },
            description: "Минусы решения (компромиссы и ограничения)",
          },
        },
        description: "Trade-offs решения: списки плюсов и минусов для секции компромиссов",
      },
      adrNumber: {
        type: "integer",
        minimum: 1,
        description:
          "Явный номер ADR (по умолчанию — следующий свободный, автонумерация по файлам в каталоге)",
      },
      targetDir: {
        type: "string",
        description:
          "Опциональный путь к папке ADR (по умолчанию docs/adr; должен указывать на каталог …/adr)",
      },
    },
    required: ["title", "context", "decision"],
  },
};

export function executeAdrCreate(args: Record<string, unknown>): ToolExecutionResult {
  const title = String(args.title || "").trim();
  if (!title) throw new Error("Parameter 'title' is required.");

  const context = String(args.context || "").trim();
  if (!context) throw new Error("Parameter 'context' is required.");

  const decision = String(args.decision || "").trim();
  if (!decision) throw new Error("Parameter 'decision' is required.");

  const status = (args.status as CreateAdrArgs["status"]) || "Accepted";
  if (!VALID_ADR_STATUSES.includes(status)) {
    throw new Error(
      `Invalid status "${String(args.status)}". Allowed: ${VALID_ADR_STATUSES.join(", ")}.`
    );
  }

  const consequences = Array.isArray(args.consequences) ? (args.consequences as string[]) : undefined;

  let tradeOffs: CreateAdrArgs["tradeOffs"];
  if (args.tradeOffs !== undefined) {
    const raw = args.tradeOffs as { pros?: unknown; cons?: unknown };
    const pros = Array.isArray(raw?.pros) ? raw.pros.map((p) => String(p)) : [];
    const cons = Array.isArray(raw?.cons) ? raw.cons.map((p) => String(p)) : [];
    if (pros.length === 0 && cons.length === 0) {
      throw new Error("Parameter 'tradeOffs' must contain non-empty 'pros' and/or 'cons' arrays.");
    }
    tradeOffs = { pros, cons };
  }

  let adrNumber: number | undefined;
  if (args.adrNumber !== undefined) {
    adrNumber = Number(args.adrNumber);
    if (!Number.isInteger(adrNumber) || adrNumber < 1) {
      throw new Error("Parameter 'adrNumber' must be a positive integer.");
    }
  }

  const targetDir = typeof args.targetDir === "string" ? args.targetDir : undefined;

  const result = generateAdrDocument({
    title,
    status,
    context,
    decision,
    consequences,
    tradeOffs,
    adrNumber,
    targetDir,
  });

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
  };
}
