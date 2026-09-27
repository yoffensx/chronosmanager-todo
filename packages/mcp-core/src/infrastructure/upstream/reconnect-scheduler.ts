/**
 * reconnect-scheduler.ts
 *
 * Политика фоновых backoff-ретраев переподключения upstream: счётчик попыток
 * на сервер и таймеры с экспоненциальной задержкой (см. resilience.ts).
 * Таймеры unref'ятся, чтобы не держать процесс гейтвея живым.
 */

import { backoffDelayMs } from "./resilience.js";

export class ReconnectScheduler {
  private attempts: Map<string, number> = new Map();
  private timers: Map<string, NodeJS.Timeout> = new Map();

  constructor(public readonly maxAttempts: number) {}

  /** Фиксирует неудачу и возвращает номер попытки (1-based). */
  recordFailure(name: string): number {
    const attempt = (this.attempts.get(name) || 0) + 1;
    this.attempts.set(name, attempt);
    return attempt;
  }

  /** Успешное подключение сбрасывает счётчик попыток. */
  succeeded(name: string): void {
    this.attempts.delete(name);
  }

  /** Есть ли смысл в следующей попытке (лимит не исчерпан). */
  canRetry(name: string): boolean {
    return (this.attempts.get(name) || 0) < this.maxAttempts;
  }

  /**
   * Планирует повторную попытку через backoff-задержку. Повторный вызов для
   * того же сервера заменяет незрелый таймер.
   */
  schedule(name: string, retry: () => void): void {
    const delayMs = backoffDelayMs(this.attempts.get(name) || 1);
    const timer = setTimeout(() => {
      this.timers.delete(name);
      retry();
    }, delayMs);
    timer.unref?.();
    this.timers.set(name, timer);
  }

  /** Отменяет все таймеры и счётчики (полный disconnect/reload). */
  clearAll(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.attempts.clear();
  }
}
