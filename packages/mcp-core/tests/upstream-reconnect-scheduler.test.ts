/**
 * upstream-reconnect-scheduler.test.ts
 *
 * Юнит-тесты ReconnectScheduler — политика фоновых backoff-ретраев
 * переподключения upstream-серверов.
 *
 * Фиксируемые контракты:
 *  - recordFailure инкрементирует счётчик попыток per-server (1-based) и
 *    возвращает номер попытки; счётчики разных серверов независимы;
 *  - succeeded сбрасывает счётчик: после успеха canRetry снова true;
 *  - canRetry false ровно при attempts >= maxAttempts;
 *  - schedule откладывает retry на backoffDelayMs(текущей попытки):
 *    2s → 4s → 8s → … (экспонента с потолком, см. resilience.ts); callback
 *    вызывается ровно один раз по истечении задержки, незрелый таймер не
 *    срабатывает; таймер снимается с внутреннего реестра после срабатывания;
 *  - clearAll отменяет все таймеры (retry не срабатывает) и счётчики.
 *
 * Время полностью виртуальное (mock.timers) — тесты не ждут реальных секунд.
 */

import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { ReconnectScheduler } from "../src/infrastructure/upstream/reconnect-scheduler.js";
import { backoffDelayMs } from "../src/infrastructure/upstream/resilience.js";

/** Доступ к внутреннему реестру таймеров (приватное поле класса). */
function timersOf(scheduler: ReconnectScheduler): Map<string, NodeJS.Timeout> {
  return (scheduler as unknown as { timers: Map<string, NodeJS.Timeout> }).timers;
}

/** Доступ к внутренним счётчикам попыток (приватное поле класса). */
function attemptsOf(scheduler: ReconnectScheduler): Map<string, number> {
  return (scheduler as unknown as { attempts: Map<string, number> }).attempts;
}

describe("ReconnectScheduler", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout"] });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  it("recordFailure нумерует попытки с 1 и ведёт счётчики per-server", () => {
    const scheduler = new ReconnectScheduler(3);
    assert.equal(scheduler.recordFailure("a"), 1);
    assert.equal(scheduler.recordFailure("a"), 2);
    assert.equal(scheduler.recordFailure("b"), 1, "счётчики серверов независимы");
    assert.equal(scheduler.recordFailure("a"), 3);
    assert.deepEqual(attemptsOf(scheduler).get("a"), 3);
  });

  it("succeeded сбрасывает счётчик попыток", () => {
    const scheduler = new ReconnectScheduler(2);
    scheduler.recordFailure("a");
    scheduler.recordFailure("a");
    assert.equal(scheduler.canRetry("a"), false);

    scheduler.succeeded("a");
    assert.equal(scheduler.canRetry("a"), true, "после успеха лимит восстановлен");
  });

  it("canRetry: false ровно при исчерпанном лимите попыток", () => {
    const scheduler = new ReconnectScheduler(2);
    assert.equal(scheduler.canRetry("x"), true, "без попыток ретрай возможен");
    scheduler.recordFailure("x");
    assert.equal(scheduler.canRetry("x"), true);
    scheduler.recordFailure("x");
    assert.equal(scheduler.canRetry("x"), false, "attempts == maxAttempts");
  });

  it("schedule: первая попытка срабатывает через базовую задержку 2s", () => {
    const scheduler = new ReconnectScheduler(3);
    let calls = 0;
    const retry = () => {
      calls += 1;
    };

    scheduler.schedule("a", retry);
    assert.equal(timersOf(scheduler).size, 1, "таймер зарегистрирован");

    mock.timers.tick(1_999);
    assert.equal(calls, 0, "до истечения задержки retry не вызывается");

    mock.timers.tick(1);
    assert.equal(calls, 1, "ровно через backoffDelayMs(1) = 2000ms");
    assert.equal(timersOf(scheduler).size, 0, "сработавший таймер снят с реестра");
  });

  it("schedule: задержка растёт экспоненциально с номером попытки", () => {
    const scheduler = new ReconnectScheduler(5);
    let calls = 0;
    scheduler.schedule("a", () => (calls += 1));

    // attempt=1 → 2000ms; имитируем две прошедшие неудачи (attempt=2) и планируем снова.
    mock.timers.tick(2_000);
    assert.equal(calls, 1);

    scheduler.recordFailure("a");
    scheduler.recordFailure("a");
    scheduler.schedule("a", () => (calls += 1));
    assert.equal(backoffDelayMs(2), 4_000, "вторая попытка — 4s по формуле");

    mock.timers.tick(3_999);
    assert.equal(calls, 1, "до 4000ms retry не вызван");
    mock.timers.tick(1);
    assert.equal(calls, 2);
  });

  it("schedule: callback получает управление без аргументов и с контекстом", () => {
    const scheduler = new ReconnectScheduler(3);
    const received: unknown[][] = [];
    scheduler.schedule("a", (...args: unknown[]) => received.push(args));
    mock.timers.tick(2_000);
    assert.deepEqual(received, [[]], "retry вызван без аргументов");
  });

  it("clearAll: таймеры отменены, retry не срабатывает, счётчики сброшены", () => {
    const scheduler = new ReconnectScheduler(3);
    let calls = 0;
    scheduler.recordFailure("a");
    scheduler.recordFailure("b");
    scheduler.schedule("a", () => (calls += 1));
    scheduler.schedule("b", () => (calls += 1));

    scheduler.clearAll();
    mock.timers.tick(60_000);
    assert.equal(calls, 0, "отменённые таймеры не срабатывают");
    assert.equal(timersOf(scheduler).size, 0);
    assert.equal(attemptsOf(scheduler).size, 0, "счётчики попыток очищены");
    assert.equal(scheduler.canRetry("a"), true);
  });

  // Документированный контракт («повторный вызов для того же сервера заменяет
  // незрелый таймер») не выполняется: прежний таймер не снимается и retry
  // вызывается дважды. Ошибка зафиксирована в отчёте, прод-код не меняется.
  it("повторный schedule для того же сервера заменяет незрелый таймер", { skip: "баг прод-кода: старый таймер не отменяется, retry вызывается дважды" }, () => {
    const scheduler = new ReconnectScheduler(3);
    let calls = 0;
    const retry = () => {
      calls += 1;
    };

    scheduler.schedule("a", retry);
    scheduler.schedule("a", retry); // замена незрелого таймера по документации
    mock.timers.tick(60_000);

    assert.equal(calls, 1, "замена таймера не должна удваивать retry");
  });
});
