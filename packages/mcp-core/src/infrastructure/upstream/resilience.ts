/** resilience.ts — примитивы отказоустойчивости upstream-соединений.

Чистые функции без side-effects: тестируются изолированно, менеджер
подставляет сюда только обещания и тайминги из конфига.
 */

export class ToolCallTimeoutError extends Error {
  constructor(toolLabel: string, timeoutMs: number) {
    super(`Upstream tool "${toolLabel}" timed out after ${timeoutMs}ms`);
    this.name = "ToolCallTimeoutError";
  }
}

/** Гонка обещания с таймаутом: медленный upstream не держит вызов агента вечно. */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ToolCallTimeoutError(label, timeoutMs));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** Экспоненциальный backoff с потолком: 2s → 4s → 8s → … → cap. */
export function backoffDelayMs(attempt: number, baseMs = 2_000, capMs = 30_000): number {
  if (attempt <= 1) return baseMs;
  return Math.min(capMs, baseMs * 2 ** (attempt - 1));
}
