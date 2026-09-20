// CLI-обёртка: вся логика синка живёт в src/domain/tools/builtin/sync-rules.ts
// (она же используется MCP-инструментом gateway__sync_rules).
import { executeSyncRules } from "../src/domain/tools/builtin/sync-rules.js";

console.log("=== Синхронизация единых правил AI-агентов (Cross-IDE) ===\n");

try {
  const result = executeSyncRules();
  for (const t of result.targets) {
    if (t.status === "ok") {
      console.log(`[OK] ${t.name.padEnd(25)} -> ${t.path}`);
    } else {
      console.error(`[ERR] Не удалось обновить ${t.name}: ${t.error}`);
    }
  }
  console.log(`\nУспешно синхронизировано: ${result.successCount} из ${result.total}`);
  if (result.successCount < result.total) process.exitCode = 1;
} catch (err: unknown) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
