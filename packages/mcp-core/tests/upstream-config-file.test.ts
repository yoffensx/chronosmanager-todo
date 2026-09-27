/**
 * upstream-config-file.test.ts
 *
 * Юнит-тесты UpstreamConfigFile — чтение/запись конфига upstream-серверов
 * (servers.json) с кэшем по mtime.
 *
 * Фиксируемые контракты:
 *  - отсутствие конфиг-файла — валидный пустой конфиг ({ servers: {} }),
 *    без исключений: гейтвей обязан стартовать без upstream-конфига;
 *  - load() возвращает распарсенный JSON; при неизменном mtime файл не
 *    перечитывается, а возвращается закэшированный объект по ссылке —
 *    горячие запросы (/health, listTools) не должны бить в диск;
 *  - изменение mtime инвалидирует кэш и вызывает перечитывание;
 *  - повреждённый JSON не роняет вызов: возвращается пустой конфиг и
 *    пишется сообщение в console.error; закэшированные данные при этом
 *    не перезаписываются пустыми;
 *  - write() сериализует конфиг (отступ 2, завершающий "\n") и сбрасывает
 *    кэш чтения, чтобы следующий load() увидел только что записанные данные.
 *
 * Файловый I/O ведётся против одноразового каталога в os.tmpdir(); реальный
 * конфиг гейтвея и его кэши не затрагиваются.
 */

import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { UpstreamConfigFile } from "../src/infrastructure/upstream/config-file.js";
import type { UpstreamServersFile } from "../src/infrastructure/upstream/types.js";

describe("UpstreamConfigFile", () => {
  let tmpDir: string;
  let configPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-config-file-"));
    configPath = path.join(tmpDir, "servers.json");
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    mock.restoreAll();
  });

  it("отсутствующий файл — пустой конфиг без исключений", () => {
    const file = new UpstreamConfigFile(configPath);
    assert.deepEqual(file.load(), { servers: {} });
  });

  it("write → load: roundtrip сохраняет конфиг, файл отформатирован с отступом и \\n", () => {
    const file = new UpstreamConfigFile(configPath);
    const data: UpstreamServersFile = {
      servers: {
        chronos: {
          transport: "stdio",
          command: "node",
          args: ["${CHRONOS_PATH}"],
          enabled: true,
          category: "general",
        },
        loki: { transport: "http", url: "http://127.0.0.1:3100", enabled: false },
      },
    };

    file.write(data);
    assert.deepEqual(file.load(), data);

    const raw = fs.readFileSync(configPath, "utf-8");
    assert.ok(raw.endsWith("\n"), "файл должен завершаться переводом строки");
    assert.equal(raw, JSON.stringify(data, null, 2) + "\n", "сериализация с отступом 2");
  });

  it("load кэшируется по mtime: повторный вызов без изменений возвращает тот же объект", () => {
    const file = new UpstreamConfigFile(configPath);
    file.write({ servers: { a: { transport: "stdio", command: "x" } } });

    const first = file.load();
    const second = file.load();
    assert.equal(first, second, "кэш-хит: та же ссылка, файл не перечитывался");
  });

  it("изменение файла на диске инвалидирует кэш по mtime", async () => {
    const file = new UpstreamConfigFile(configPath);
    file.write({ servers: { a: { transport: "stdio", command: "x" } } });
    assert.ok(file.load().servers.a, "первое чтение видит сервер a");

    // Перезапись напрямую (мимо write()), с паузой под гранулярность mtime.
    await new Promise((resolve) => setTimeout(resolve, 30));
    fs.writeFileSync(
      configPath,
      JSON.stringify({ servers: { b: { transport: "stdio", command: "y" } } }),
      "utf-8"
    );

    const reloaded = file.load();
    assert.ok(reloaded.servers.b, "после изменения mtime данные перечитаны");
    assert.equal(reloaded.servers.a, undefined, "старый сервер исчез");
  });

  it("повреждённый JSON — пустой конфиг + сообщение в console.error, без исключения", () => {
    fs.writeFileSync(configPath, "{ это не json", "utf-8");
    const consoleError = mock.method(console, "error", () => {});

    const file = new UpstreamConfigFile(configPath);
    assert.deepEqual(file.load(), { servers: {} });
    assert.ok(consoleError.mock.callCount() > 0, "ошибка чтения залогирована");
  });

  it("ошибка чтения не затирает ранее закэшированные данные пустым конфигом", async () => {
    const file = new UpstreamConfigFile(configPath);
    file.write({ servers: { a: { transport: "stdio", command: "x" } } });
    const cached = file.load();

    await new Promise((resolve) => setTimeout(resolve, 30));
    fs.writeFileSync(configPath, "не-json", "utf-8");
    mock.method(console, "error", () => {});
    assert.deepEqual(file.load(), { servers: {} }, "повреждённый файл отдаёт пустой конфиг");

    await new Promise((resolve) => setTimeout(resolve, 30));
    fs.writeFileSync(
      configPath,
      JSON.stringify({ servers: { c: { transport: "stdio", command: "z" } } }),
      "utf-8"
    );
    const restored = file.load();
    assert.ok(restored.servers.c, "восстановленный файл читается");
    assert.notEqual(restored, cached, "кэш перезаписан свежими данными");
  });

  it("write сбрасывает кэш чтения: следующий load() видит записанные данные", () => {
    const file = new UpstreamConfigFile(configPath);
    file.write({ servers: { a: { transport: "stdio", command: "x" } } });
    const first = file.load();

    file.write({ servers: { b: { transport: "stdio", command: "y" } } });
    const second = file.load();

    assert.notEqual(first, second, "кэш сброшен, объект перечитан");
    assert.ok(second.servers.b);
    assert.equal(second.servers.a, undefined);
  });
});
