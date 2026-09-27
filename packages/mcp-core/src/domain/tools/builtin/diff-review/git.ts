/**
 * git.ts
 *
 * Единственный адаптер I/O инструмента `diff_review`: запуск git с таймаутом.
 * Секретов в argv нет (только реф и режимы диффа); stdout/stderr собираются
 * полностью, код возврата нормализуется (git diff возвращает 1 при наличии
 * различий — это не ошибка для вызывающего).
 */

import { execFile } from "node:child_process";

export interface GitResult {
  /** Код возврата git (0 — ок, 1 — есть различия, иначе ошибка). */
  code: number;
  stdout: string;
  stderr: string;
}

/** Нормализует код ошибки child_process в число. */
function normalizeCode(error: unknown): number {
  const code = (error as NodeJS.ErrnoException & { code?: unknown })?.code;
  return typeof code === "number" ? code : 1;
}

/**
 * Запускает git в указанном каталоге.
 *
 * @param args Аргументы git (без бинаря), например ["diff", "--numstat"].
 * @param cwd Каталог git-репозитория.
 * @param timeoutMs Таймаут процесса.
 */
export function runGit(args: readonly string[], cwd: string, timeoutMs: number): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      [...args],
      { cwd, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({
          code: error ? normalizeCode(error) : 0,
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
        });
      },
    );
  });
}

/** Код возврата, считающийся успешным для diff (0 — нет различий, 1 — есть). */
export function isDiffExitCode(code: number): boolean {
  return code === 0 || code === 1;
}
