import fs from "node:fs";
import path from "node:path";
import { ToolDefinition, ToolExecutionResult } from "../types.js";

export interface SkeletonResult {
  filePath: string;
  language: string;
  originalLines: number;
  skeletonLines: number;
  estimatedTokenReduction: string;
  skeleton: string;
}

export function extractSkeleton(filePath: string, customContent?: string): SkeletonResult {
  const content = customContent !== undefined ? customContent : fs.readFileSync(filePath, "utf-8");
  const ext = path.extname(filePath).toLowerCase();
  const lines = content.split(/\r?\n/);
  const originalLines = lines.length;

  let skeletonLinesArray: string[] = [];
  let language = "text";

  if ([".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(ext)) {
    language = "TypeScript/JavaScript";
    skeletonLinesArray = extractTsSkeleton(lines);
  } else if ([".py"].includes(ext)) {
    language = "Python";
    skeletonLinesArray = extractPythonSkeleton(lines);
  } else if ([".rs"].includes(ext)) {
    language = "Rust";
    skeletonLinesArray = extractRustSkeleton(lines);
  } else {
    // Generic fallback: keep comments, headers, declarations
    language = "Generic";
    skeletonLinesArray = lines.filter(
      (l) =>
        l.trim().startsWith("#") ||
        l.trim().startsWith("//") ||
        l.trim().startsWith("export") ||
        l.trim().startsWith("class") ||
        l.trim().startsWith("func") ||
        l.trim().startsWith("type")
    );
  }

  const skeleton = skeletonLinesArray.join("\n").trim();
  const skeletonLines = skeleton ? skeleton.split("\n").length : 0;
  const reduction =
    originalLines > 0
      ? Math.max(0, Math.round(((originalLines - skeletonLines) / originalLines) * 100))
      : 0;

  return {
    filePath,
    language,
    originalLines,
    skeletonLines,
    estimatedTokenReduction: `~${reduction}%`,
    skeleton,
  };
}

function extractTsSkeleton(lines: string[]): string[] {
  const result: string[] = [];
  let inBlockComment = false;
  let inInterfaceOrType = false;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("/*")) inBlockComment = true;
    if (inBlockComment) {
      if (trimmed.endsWith("*/")) inBlockComment = false;
      continue;
    }
    if (trimmed.startsWith("//")) continue;
    if (!trimmed) continue;

    // Preserve type, interface, enum definitions in full
    if (
      trimmed.startsWith("export type ") ||
      trimmed.startsWith("type ") ||
      trimmed.startsWith("export interface ") ||
      trimmed.startsWith("interface ") ||
      trimmed.startsWith("export enum ") ||
      trimmed.startsWith("enum ")
    ) {
      inInterfaceOrType = true;
      result.push(rawLine);
      if (trimmed.endsWith(";")) inInterfaceOrType = false;
      continue;
    }

    if (inInterfaceOrType) {
      result.push(rawLine);
      if (trimmed.startsWith("}")) inInterfaceOrType = false;
      continue;
    }

    // Preserve import summaries
    if (trimmed.startsWith("import ")) {
      if (trimmed.includes(" from ")) {
        result.push(rawLine);
      } else {
        // Multi-line import: keep first line
        result.push(`${trimmed.split("{")[0]}{ ... } from ...;`);
      }
      continue;
    }

    // Class / method / function signatures
    const isClassOrStruct =
      trimmed.includes("class ") || trimmed.includes("abstract class ");
    const isFunction =
      trimmed.startsWith("function ") ||
      trimmed.startsWith("export function ") ||
      trimmed.startsWith("async function ") ||
      trimmed.startsWith("export async function ") ||
      /^(public|private|protected|static|async)\s+/.test(trimmed);

    if (isClassOrStruct) {
      result.push(rawLine.replace(/\{.*$/, "{ /* class body */"));
      continue;
    }

    if (isFunction) {
      // Extract function header up to '{'
      let header = rawLine;
      if (header.includes("{")) {
        header = header.substring(0, header.indexOf("{")).trim();
        result.push(`${header} { /* ... */ }`);
      } else {
        result.push(`${header} /* ... */`);
      }
      continue;
    }

    // Exported constants/variables
    if (trimmed.startsWith("export const ") || trimmed.startsWith("export let ")) {
      const colonIdx = trimmed.indexOf(":");
      const eqIdx = trimmed.indexOf("=");
      if (colonIdx !== -1 && (eqIdx === -1 || colonIdx < eqIdx)) {
        result.push(trimmed.substring(0, eqIdx !== -1 ? eqIdx : undefined).trim() + ";");
      } else {
        result.push(trimmed.split("=")[0].trim() + " = ...;");
      }
      continue;
    }

    if (trimmed === "}") {
      result.push("}");
    }
  }

  return result;
}

function extractPythonSkeleton(lines: string[]): string[] {
  const result: string[] = [];
  let inDocstring = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      if (!inDocstring && trimmed.length > 3 && (trimmed.endsWith('"""') || trimmed.endsWith("'''"))) {
        // Single line docstring
        continue;
      }
      inDocstring = !inDocstring;
      continue;
    }
    if (inDocstring) continue;
    if (trimmed.startsWith("#") || !trimmed) continue;

    // Imports
    if (trimmed.startsWith("import ") || trimmed.startsWith("from ")) {
      result.push(rawLine);
      continue;
    }

    // Class definition
    if (trimmed.startsWith("class ")) {
      result.push(rawLine);
      continue;
    }

    // Function/method definition
    if (trimmed.startsWith("def ") || trimmed.startsWith("async def ")) {
      let sig = rawLine;
      while (!sig.includes(":") && i + 1 < lines.length) {
        i++;
        sig += " " + lines[i].trim();
      }
      result.push(sig.replace(/:\s*(#.*)?$/, ": ..."));
      continue;
    }

    // Decorators
    if (trimmed.startsWith("@")) {
      result.push(rawLine);
      continue;
    }
  }

  return result;
}

function extractRustSkeleton(lines: string[]): string[] {
  const result: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("//") || !trimmed) continue;

    // Use / mod
    if (trimmed.startsWith("use ") || trimmed.startsWith("pub use ") || trimmed.startsWith("mod ")) {
      result.push(rawLine);
      continue;
    }

    // Struct / Enum / Trait / Type
    if (
      trimmed.startsWith("pub struct ") ||
      trimmed.startsWith("struct ") ||
      trimmed.startsWith("pub enum ") ||
      trimmed.startsWith("enum ") ||
      trimmed.startsWith("pub trait ") ||
      trimmed.startsWith("trait ") ||
      trimmed.startsWith("pub type ") ||
      trimmed.startsWith("type ")
    ) {
      result.push(rawLine);
      continue;
    }

    // Impl block headers
    if (trimmed.startsWith("impl ") || trimmed.startsWith("pub impl ")) {
      result.push(rawLine.replace(/\{.*$/, "{"));
      continue;
    }

    // Function signatures
    if (
      trimmed.startsWith("pub fn ") ||
      trimmed.startsWith("pub async fn ") ||
      trimmed.startsWith("fn ") ||
      trimmed.startsWith("async fn ")
    ) {
      let sig = rawLine;
      if (sig.includes("{")) {
        sig = sig.substring(0, sig.indexOf("{")).trim();
      }
      result.push(`${sig} { /* ... */ }`);
      continue;
    }

    if (trimmed === "}") {
      result.push("}");
    }
  }

  return result;
}

export const codeSkeletonToolDefinition: ToolDefinition = {
  name: "gateway__code_skeleton",
  originalName: "code_skeleton",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Скелетизатор кода (Token Saver): извлекает абстрактный синтаксический каркас файла (сигнатуры функций, методов, классов, типов и экспортов) БЕЗ тел реализации. Экономит до 80-95% токенов контекста при первичном исследовании архитектуры кода в TypeScript, Python, Rust, Go.",
  inputSchema: {
    type: "object",
    properties: {
      filePath: {
        type: "string",
        description: "Абсолютный или относительный путь к анализируемому файлу",
      },
      content: {
        type: "string",
        description: "Опциональный сырой исходный код, если файл еще не сохранен на диске",
      },
    },
    required: ["filePath"],
  },
};

export function executeCodeSkeleton(args: Record<string, unknown>): ToolExecutionResult {
  const filePath = String(args.filePath || "").trim();
  if (!filePath) {
    throw new Error("Parameter 'filePath' is required.");
  }

  const customContent = typeof args.content === "string" ? args.content : undefined;
  const result = extractSkeleton(filePath, customContent);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
  };
}
