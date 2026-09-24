/**
 * Dataview Dashboard generator for Obsidian Vault Projects root.
 *
 * Invariants:
 * - Generates clean, Dataview-compatible _dashboard.md at D:/STORAGEKIR/Projects/_dashboard.md.
 * - Non-destructive, updates in-place.
 */

import fs from "node:fs/promises";
import path from "node:path";

export async function syncDashboard(projectsDir: string): Promise<string> {
	const dashboardPath = path.join(projectsDir, "_dashboard.md");
	const now = new Date().toISOString();

	const content = `---
dashboard: true
updated_at: "${now}"
---

# 🚀 Центр управления задачами Aegis (Platform Dashboard)

> **Единый источник правды:** \`D:\\STORAGEKIR\\Projects\`  
> **Синхронизация:** \`obsidian-todo-mcp\` · **Обновлено:** \`${now}\`

---

## ⚡ Активные задачи в работе (\`In Progress\`)

\`\`\`dataview
TABLE priority as "Приоритет", submodule as "Сабмодуль", created_at as "Создана"
FROM "Projects"
WHERE contains(file.folder, "In Progress") AND !contains(file.name, "_")
SORT file.mtime DESC
\`\`\`

---

## 🔥 Срочные задачи к выполнению (\`To Do\` — High / Critical)

\`\`\`dataview
TABLE priority as "Приоритет", submodule as "Сабмодуль"
FROM "Projects"
WHERE contains(file.folder, "To Do") AND (priority = "critical" OR priority = "high")
SORT priority DESC, file.mtime DESC
LIMIT 20
\`\`\`

---

## ✅ Недавно завершённые задачи (\`Done\`)

\`\`\`dataview
TABLE completed_at as "Дата завершения", submodule as "Сабмодуль"
FROM "Projects"
WHERE contains(file.folder, "Done") AND completed_at
SORT completed_at DESC
LIMIT 15
\`\`\`

---

## 📊 Распределение задач по проектам

\`\`\`dataview
TABLE length(rows) as "Всего задач"
FROM "Projects"
WHERE !contains(file.name, "_")
GROUP BY split(file.folder, "/")[1] as Проект
\`\`\`
`;

	await fs.writeFile(dashboardPath, content, "utf-8");
	return dashboardPath;
}
