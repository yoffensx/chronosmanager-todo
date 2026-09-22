import fs from "node:fs";
import path from "node:path";

/**
 * Резолвит корень aegis-workspace для dev-фолбэков данных.
 *
 * Канонический способ задать окружение — переменные `AEGIS_ROOT` (корень
 * workspace) и `AEGIS_DATA` (корень runtime-данных); алиасы
 * `AEGIS_PLATFORM_DIR` / `PLATFORM_ROOT` поддерживаются для совместимости.
 * Если ни один не задан или путь не существует, корень ищется по маркерам —
 * каталогам репозиториев-соседей (`sybil-recon`, `ops-meta`) — вверх по дереву
 * от `startDir`: так фолбэк зависит от раскладки workspace, но не от cwd
 * процесса. Если маркеров нет (автономный клон), корнем считается родитель
 * ближайшего предка с `.git` — runtime-данные никогда не создаются внутри
 * исходников репозитория.
 */
export function resolveWorkspaceRoot(startDir: string): string {
  const envAliases = [process.env.AEGIS_ROOT, process.env.AEGIS_PLATFORM_DIR, process.env.PLATFORM_ROOT];
  for (const alias of envAliases) {
    if (alias && fs.existsSync(alias)) return path.resolve(alias);
  }

  let curr = path.resolve(startDir);
  for (let i = 0; i < 16; i++) {
    if (fs.existsSync(path.join(curr, "sybil-recon")) || fs.existsSync(path.join(curr, "ops-meta"))) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }

  curr = path.resolve(startDir);
  for (let i = 0; i < 16; i++) {
    if (fs.existsSync(path.join(curr, ".git"))) return path.dirname(curr);
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return curr;
}
