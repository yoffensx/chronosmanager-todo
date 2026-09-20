/**
 * categories.ts
 *
 * Справочник категорий upstream-серверов и сводка «категория → серверы,
 * подключение, инструменты» для API листинга.
 */

import type { ServerCategory, CategorySummary, UpstreamServerStatus } from "./types.js";
import type { ToolDefinition } from "../../domain/tools/types.js";

/** Человекочитаемые описания категорий (единый источник для listCategories). */
export const CATEGORY_INFO: Record<ServerCategory, { title: string; description: string }> = {
  general: {
    title: "General Purpose & Management",
    description: "Общие и платформенные инструменты: ведение задач (chronosmanager), память, файлы",
  },
  development: {
    title: "Development & Debugging",
    description: "Инструменты разработки, тестирования и профилирования: git, playwright, devtools",
  },
  process: {
    title: "Process & Product Modules",
    description: "Боевые процессионные модули платформы: surface-recon, behemoth-attack, seeker, registry",
  },
};

/** Строит сводку по всем категориям из статусов серверов и списка инструментов. */
export function summarizeCategories(
  servers: UpstreamServerStatus[],
  tools: ToolDefinition[]
): CategorySummary[] {
  return (Object.keys(CATEGORY_INFO) as ServerCategory[]).map((cat) => {
    const catServers = servers.filter((s) => s.category === cat);
    const catTools = tools.filter((t) => t.category === cat);

    return {
      category: cat,
      title: CATEGORY_INFO[cat].title,
      description: CATEGORY_INFO[cat].description,
      serverCount: catServers.length,
      connectedServers: catServers.filter((s) => s.connected).length,
      toolCount: catTools.length,
    };
  });
}
