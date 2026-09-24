/**
 * upstream-manager.test.ts
 *
 * Юнит-тесты UpstreamManager — оркестратора upstream-подключений mcp-gateway.
 * Менеджер — узел отказоустойчивости гейтвея: реестр соединений, кэш
 * инструментов, статусы, аудит, health-check ping и backoff-ретраи.
 *
 * Фиксируемые контракты:
 *  - init(): подключаются только серверы с enabled !== false; сбой одного
 *    upstream не мешает остальным (Promise.allSettled); после init ставится
 *    периодический health-check (если интервал > 0);
 *  - реальный connectServer: ошибка транспорта даёт статус с error, событие
 *    аудита mcp_connect/error и не роняет init;
 *  - кэш инструментов: канонические имена `<server>__<tool>` + короткий
 *    alias `<tool>`, который достаётся первому занявшему серверу; внутренние
 *    инструменты (mcp-gateway-internal) зарегистрированы сразу после
 *    конструктора и переживают disconnectAll;
 *  - executeTool(): роутинг по serverName — внутренние инструменты
 *    диспетчеризуются в InternalToolRegistry, upstream — в клиент сервера;
 *    неизвестный инструмент и оторванный upstream дают осмысленные ошибки;
 *    первый сбой вызова запускает reconnect + одну повторную попытку; при
 *    неудачном reconnect исходная ошибка уходит наверх и ставится фоновый
 *    backoff-таймер (с лимитом MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS);
 *    зависший вызов обрезается таймаутом (ToolCallTimeoutError);
 *    и успех, и ошибка пишутся в аудит (tool_call);
 *  - health-check: падение/зависание ping снимает соединение и инструменты
 *    ТОЛЬКО этого сервера (чужие и internal не трогаются) и запускает reconnect;
 *  - disconnectServer/disconnectAll: закрытие клиентов, точечная очистка
 *    кэша, события аудита, снятие таймеров;
 *  - setServerEnabled: флаг пишется обратно в конфиг-файл, соединение
 *    поднимается/рвётся точечно; no-op переключение не перезаписывает файл;
 *    сбой connect при включении не выбрасывает исключение наверх;
 *  - reload(): полная пересборка соединений с закрытием старых клиентов.
 *
 * Все соединения фейковые: подкласс переопределяет connectServer и ставит в
 * реестр клиента-двойника (callTool/ping/close), никакие процессы и порты не
 * открываются. Единственный путь с реальным connectUpstream — тест ошибки
 * неподдерживаемого транспорта, где соединение гарантированно не создаётся.
 * Время управляется переменными окружения (таймаут 60ms, health-check выкл).
 */

import { describe, it, beforeEach, afterEach, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UpstreamManager } from "../src/infrastructure/upstream/manager.js";
import { UpstreamConfigFile } from "../src/infrastructure/upstream/config-file.js";
import { ToolCallTimeoutError } from "../src/infrastructure/upstream/resilience.js";
import type { ReconnectScheduler } from "../src/infrastructure/upstream/reconnect-scheduler.js";
import type { UpstreamServerConfig, UpstreamServerStatus } from "../src/infrastructure/upstream/types.js";
import type { ToolDefinition } from "../src/domain/tools/types.js";
import type { AuditLogEntry } from "../src/domain/audit/logger.js";

/** Логгер-двойник: собирает события аудита вместо записи JSONL. */
interface AuditSpy {
  entries: AuditLogEntry[];
  logger: { log(entry: Omit<AuditLogEntry, "timestamp">): void };
}

function spyAudit(): AuditSpy {
  const entries: AuditLogEntry[] = [];
  return {
    entries,
    logger: {
      log(entry: Omit<AuditLogEntry, "timestamp">) {
        entries.push({ timestamp: "test", ...entry });
      },
    },
  };
}

/** Требование первого аудит-события. */
function firstEntry(entries: AuditLogEntry[]): AuditLogEntry {
  assert.ok(entries.length > 0, "аудит-событие записано");
  return entries[0];
}

/** Доступ к приватному реестру соединений (для проверки состояния). */
function connsOf(mgr: UpstreamManager): Map<string, { client: unknown; status: UpstreamServerStatus }> {
  return (mgr as unknown as { connections: Map<string, { client: unknown; status: UpstreamServerStatus }> }).connections;
}

/** Доступ к приватному кэшу инструментов. */
function cacheOf(mgr: UpstreamManager): Map<string, ToolDefinition> {
  return (mgr as unknown as { toolsCache: Map<string, ToolDefinition> }).toolsCache;
}

/** Доступ к приватному планировщику reconnect. */
function schedulerOf(mgr: UpstreamManager): ReconnectScheduler {
  return (mgr as unknown as { reconnects: ReconnectScheduler }).reconnects;
}

/**
 * Менеджер с фейковым connectServer: вместо транспорта ставит клиента-двойника
 * со скриптуемым поведением callTool/ping/close (без процессов и портов).
 */
class FakeUpstreamManager extends UpstreamManager {
  public connectCount = 0;
  public failConnect = new Set<string>();
  public failCallsLeft = 0;
  public hangCalls = false;
  /** Имена серверов, у которых ping бросает ошибку. */
  public failPingNames = new Set<string>();
  /** Имена серверов, у которых ping зависает (покрывается health-таймаутом). */
  public hangPingNames = new Set<string>();
  public closedClients: string[] = [];

  public override async connectServer(name: string, config: UpstreamServerConfig): Promise<void> {
    this.connectCount += 1;
    if (this.failConnect.has(name)) {
      throw new Error(`fake connect failure: ${name}`);
    }
    const self = this;
    const client = {
      callTool: async () => {
        if (self.failCallsLeft > 0) {
          self.failCallsLeft -= 1;
          throw new Error("upstream call died");
        }
        if (self.hangCalls) return new Promise(() => {});
        return { content: [{ type: "text", text: `ok:${name}` }] };
      },
      ping: async () => {
        if (self.failPingNames.has(name)) throw new Error("ping failed");
        if (self.hangPingNames.has(name)) return new Promise(() => {});
        return {};
      },
      close: async () => {
        self.closedClients.push(name);
      },
    };
    const toolDef: ToolDefinition = {
      name: `${name}__echo`,
      originalName: "echo",
      serverName: name,
      category: config.category || "general",
      description: "fake tool",
      inputSchema: { type: "object" },
    };
    const cache = cacheOf(this);
    cache.set(toolDef.name, toolDef);
    if (!cache.has(toolDef.originalName)) {
      cache.set(toolDef.originalName, toolDef);
    }
    const status: UpstreamServerStatus = {
      name,
      category: config.category || "general",
      transport: config.transport,
      description: config.description,
      connected: true,
      toolCount: 1,
      lastConnectedAt: new Date().toISOString(),
    };
    connsOf(this).set(name, { client, config, status });
  }
}

/** Стандартный конфиг: два general-сервера (один disabled) и один process. */
function defaultConfig(): Record<string, UpstreamServerConfig> {
  return {
    alpha: { transport: "stdio", command: "a", enabled: true },
    beta: { transport: "stdio", command: "b", enabled: false },
    gamma: { transport: "stdio", command: "g", enabled: true, category: "process" },
  };
}

/** Окружение одного теста: tmp-конфиг, менеджер, аудит-шпион. */
interface TestEnv {
  tmpDir: string;
  configPath: string;
  audit: AuditSpy;
  mgr: FakeUpstreamManager;
}

function makeTestEnv(servers: Record<string, UpstreamServerConfig> = defaultConfig()): TestEnv {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-manager-"));
  const configPath = path.join(tmpDir, "servers.json");
  fs.writeFileSync(configPath, JSON.stringify({ servers }), "utf-8");
  const audit = spyAudit();
  const mgr = new FakeUpstreamManager(
    configPath,
    audit.logger as unknown as ConstructorParameters<typeof UpstreamManager>[1]
  );
  return { tmpDir, configPath, audit, mgr };
}

function cleanupEnv(env: TestEnv): void {
  fs.rmSync(env.tmpDir, { recursive: true, force: true });
}

describe("UpstreamManager", () => {
  const savedEnv: Record<string, string | undefined> = {};

  before(() => {
    for (const key of ["MCP_GATEWAY_TOOL_TIMEOUT_MS", "MCP_GATEWAY_HEALTH_INTERVAL_MS", "MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS"]) {
      savedEnv[key] = process.env[key];
    }
    process.env.MCP_GATEWAY_TOOL_TIMEOUT_MS = "60";
    process.env.MCP_GATEWAY_HEALTH_INTERVAL_MS = "0";
    delete process.env.MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS;
  });

  after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("init и состояние", () => {
    it("init подключает только включённые серверы; disabled получает статус Disabled", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        assert.equal(env.mgr.connectCount, 2, "beta (disabled) не подключается");

        const servers = env.mgr.listServers();
        const alpha = servers.find((s) => s.name === "alpha");
        const beta = servers.find((s) => s.name === "beta");
        const gamma = servers.find((s) => s.name === "gamma");

        assert.equal(alpha?.connected, true);
        assert.equal(alpha?.toolCount, 1);
        assert.ok(alpha?.lastConnectedAt && !Number.isNaN(Date.parse(alpha.lastConnectedAt)));
        assert.equal(gamma?.connected, true);
        assert.equal(gamma?.category, "process");
        assert.equal(beta?.connected, false);
        assert.equal(beta?.error, "Disabled");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("сбой одного upstream не мешает остальным (allSettled)", async () => {
      const env = makeTestEnv();
      env.mgr.failConnect.add("gamma");
      try {
        await env.mgr.init();
        const servers = env.mgr.listServers();
        assert.equal(servers.find((s) => s.name === "alpha")?.connected, true);
        assert.equal(servers.find((s) => s.name === "gamma")?.connected, false);
        assert.equal(servers.find((s) => s.name === "gamma")?.error, "Not connected");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("реальный connectServer: неподдерживаемый транспорт → статус с error + аудит mcp_connect error", async () => {
      const env = makeTestEnv({
        bad: { transport: "bogus" } as unknown as UpstreamServerConfig,
      });
      // Реальный (не фейковый) менеджер: проверяется ветка ошибки connectServer.
      const mgr = new UpstreamManager(
        env.configPath,
        env.audit.logger as unknown as ConstructorParameters<typeof UpstreamManager>[1]
      );
      try {
        await mgr.init();
        const bad = mgr.listServers().find((s) => s.name === "bad");
        assert.equal(bad?.connected, false);
        assert.equal(bad?.error, "Not connected");

        const connectError = env.audit.entries.find(
          (e) => e.action === "mcp_connect" && e.target === "bad" && e.status === "error"
        );
        assert.ok(connectError, "ошибка коннекта зафиксирована в аудите");
        assert.match(connectError.error || "", /Unsupported transport/);
      } finally {
        await mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("init ставит health-таймер при интервале > 0; disconnectAll его снимает", async () => {
      const env = makeTestEnv();
      try {
        // Конструктор читает env в момент создания — временно включаем интервал.
        process.env.MCP_GATEWAY_HEALTH_INTERVAL_MS = "60000";
        const mgr = new FakeUpstreamManager(
          env.configPath,
          env.audit.logger as unknown as ConstructorParameters<typeof UpstreamManager>[1]
        );
        const healthTimer = () => (mgr as unknown as { healthTimer: NodeJS.Timeout | null }).healthTimer;
        assert.equal(healthTimer(), null);
        await mgr.init();
        assert.ok(healthTimer(), "health-таймер установлен");
        await mgr.disconnectAll();
        assert.equal(healthTimer(), null, "disconnectAll снимает health-таймер");
      } finally {
        process.env.MCP_GATEWAY_HEALTH_INTERVAL_MS = "0";
        cleanupEnv(env);
      }
    });

    it("внутренние инструменты доступны сразу после конструктора, до init", () => {
      const env = makeTestEnv();
      try {
        const internal = env.mgr.getTool("prompt_enhance");
        assert.ok(internal, "короткое имя внутреннего инструмента зарегистрировано");
        assert.equal(internal?.serverName, "mcp-gateway-internal");
        assert.ok(env.mgr.getTool("gateway__prompt_enhance"), "каноническое имя тоже зарегистрировано");
      } finally {
        cleanupEnv(env);
      }
    });
  });

  describe("листинги и кэш инструментов", () => {
    it("listTools отдаёт канонические имена (без alias) с фильтром по категориям", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();

        const all = env.mgr.listTools();
        assert.ok(all.find((t) => t.name === "alpha__echo"));
        assert.ok(all.find((t) => t.name === "gamma__echo"));
        assert.ok(all.find((t) => t.name.startsWith("gateway__")), "внутренние инструменты с именем gateway__* включены");
        assert.equal(all.find((t) => t.name === "echo"), undefined, "короткий alias не попадает в листинг");

        const processOnly = env.mgr.listTools(["process"]);
        assert.deepEqual(processOnly.map((t) => t.name), ["gamma__echo"]);

        assert.equal(env.mgr.listTools([]).length, all.length, "пустой фильтр — все инструменты");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("listServers фильтрует по категориям; неизвестная категория — пусто", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        assert.deepEqual(env.mgr.listServers(["process"]).map((s) => s.name), ["gamma"]);
        assert.equal(env.mgr.listServers([]).length, 3, "пустой фильтр — все серверы");
        assert.deepEqual(env.mgr.listServers(["mystery"]), []);
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("listCategories сводит серверы и инструменты по категориям", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const summary = Object.fromEntries(env.mgr.listCategories().map((c) => [c.category, c]));

        assert.equal(summary.general.serverCount, 2);
        assert.equal(summary.general.connectedServers, 1);
        // general: alpha__echo + gateway__get_context, gateway__search_tools, gateway__call_tool
        assert.equal(summary.general.toolCount, 4);
        // development: gateway__prompt_enhance, gateway__code_skeleton, gateway__adr_create,
        // gateway__sync_rules, gateway__project_init
        assert.equal(summary.development.serverCount, 0);
        assert.equal(summary.development.toolCount, 5);
        assert.equal(summary.process.serverCount, 1);
        assert.equal(summary.process.connectedServers, 1);
        assert.equal(summary.process.toolCount, 1);
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("originalName-alias достаётся первому занявшему серверу, канонические имена не конфликтуют", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.connectServer("alpha", defaultConfig().alpha);
        await env.mgr.connectServer("beta", { transport: "stdio", command: "b", enabled: true });

        assert.equal(env.mgr.getTool("echo")?.serverName, "alpha", "alias достался первому серверу");
        assert.ok(env.mgr.getTool("alpha__echo"));
        assert.ok(env.mgr.getTool("beta__echo"), "второй сервер зарегистрировал свой канонический инструмент");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });
  });

  describe("executeTool", () => {
    it("неизвестный инструмент — осмысленная ошибка", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        await assert.rejects(
          env.mgr.executeTool("ghost__nope", {}),
          /Tool "ghost__nope" not found on any connected upstream server/
        );
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("успешный вызов upstream: результат роутится в сервер, аудит success с деталями", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const result = await env.mgr.executeTool("alpha__echo", { ping: true });
        assert.deepEqual(result.content, [{ type: "text", text: "ok:alpha" }]);

        const entry = env.audit.entries.find((e) => e.action === "tool_call" && e.status === "success");
        assert.ok(entry, "аудит успеха записан");
        assert.equal(entry.target, "alpha__echo");
        assert.equal((entry.details as { server?: string }).server, "alpha");
        assert.equal((entry.details as { originalName?: string }).originalName, "echo");
        assert.equal(typeof entry.durationMs, "number");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("вызов по короткому alias-имени работает через кэш", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const result = await env.mgr.executeTool("echo", {});
        assert.deepEqual(result.content, [{ type: "text", text: "ok:alpha" }]);
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("инструмент есть в кэше, но сервер оторван — ошибка not currently connected", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        connsOf(env.mgr).delete("alpha"); // эмуляция отрыва соединения без чистки кэша
        await assert.rejects(
          env.mgr.executeTool("alpha__echo", {}),
          /Upstream server "alpha" is not currently connected/
        );
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("внутренний инструмент роутится в InternalToolRegistry и аудируется отдельно", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const result = await env.mgr.executeTool("gateway__prompt_enhance", { prompt: "задача" });
        const payload = JSON.parse(result.content[0].text as string) as { enhancedPrompt: string };
        assert.ok(payload.enhancedPrompt.includes("задача"));

        const entry = env.audit.entries.find((e) => e.action === "tool_call" && e.status === "success");
        assert.ok(entry);
        assert.equal((entry.details as { server?: string }).server, "mcp-gateway-internal");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("сбой вызова → reconnect → повторная попытка успешна", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const before = env.mgr.connectCount;
        env.mgr.failCallsLeft = 1;

        const result = await env.mgr.executeTool("alpha__echo", {});
        assert.deepEqual(result.content, [{ type: "text", text: "ok:alpha" }]);
        assert.equal(env.mgr.connectCount, before + 1, "reconnect пересоздал соединение");

        const reconnected = env.audit.entries.find((e) => e.action === "mcp_reconnect" && e.status === "success");
        assert.ok(reconnected, "успешный reconnect зафиксирован в аудите");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("неудачный reconnect: исходная ошибка наверх, аудит error, фоновый backoff-таймер", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        env.mgr.failConnect.add("alpha");
        env.mgr.failCallsLeft = 1;

        await assert.rejects(env.mgr.executeTool("alpha__echo", {}), /upstream call died/);

        const failedCall = env.audit.entries.find((e) => e.action === "tool_call" && e.status === "error");
        assert.ok(failedCall, "ошибка вызова зафиксирована в аудите");
        assert.equal(failedCall.error, "upstream call died");

        const failedReconnect = env.audit.entries.find((e) => e.action === "mcp_reconnect" && e.status === "error");
        assert.ok(failedReconnect, "неудачный reconnect зафиксирован в аудите");

        const timers = (schedulerOf(env.mgr) as unknown as { timers: Map<string, unknown> }).timers;
        assert.equal(timers.size, 1, "фоновый ретрай запланирован");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("зависший вызов обрезается таймаутом (ToolCallTimeoutError) с reconnect-попыткой", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const before = env.mgr.connectCount;
        env.mgr.hangCalls = true;

        await assert.rejects(
          env.mgr.executeTool("alpha__echo", {}),
          (err: unknown) =>
            err instanceof ToolCallTimeoutError && /alpha__echo.*timed out after 60ms/.test(err.message)
        );
        assert.equal(env.mgr.connectCount, before + 1, "по таймауту предпринят reconnect");

        const failedCall = env.audit.entries.find((e) => e.action === "tool_call" && e.status === "error");
        assert.ok(failedCall, "таймаут зафиксирован в аудите");
      } finally {
        env.mgr.hangCalls = false;
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("reconnectServer сервера, отсутствующего в конфиге, — false", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        assert.equal(await env.mgr.reconnectServer("ghost"), false);
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("после исчерпания reconnect-лимита фоновые ретраи прекращаются", async () => {
      process.env.MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS = "2";
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        env.mgr.failConnect.add("alpha");
        const timers = (schedulerOf(env.mgr) as unknown as { timers: Map<string, unknown> }).timers;
        const attempts = (schedulerOf(env.mgr) as unknown as { attempts: Map<string, number> }).attempts;

        assert.equal(await env.mgr.reconnectServer("alpha"), false);
        assert.equal(timers.size, 1, "первая неудача — ретрай запланирован");
        for (const timer of timers.values()) clearTimeout(timer as NodeJS.Timeout);
        timers.clear();

        assert.equal(await env.mgr.reconnectServer("alpha"), false);
        assert.equal(timers.size, 0, "attempt=2 == maxAttempts — новых ретраев нет");
        assert.equal(await env.mgr.reconnectServer("alpha"), false);
        assert.equal(attempts.get("alpha"), 3, "счётчик продолжает расти, но таймеров нет");
        assert.equal(schedulerOf(env.mgr).canRetry("alpha"), false);
      } finally {
        delete process.env.MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS;
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });
  });

  describe("health-check", () => {
    it("живой upstream не переподключается", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const before = env.mgr.connectCount;
        await env.mgr.runHealthChecks();
        assert.equal(env.mgr.connectCount, before);
        assert.equal(connsOf(env.mgr).has("alpha"), true);
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("упавший ping: соединение и инструменты снимаются точечно, сервер реанимируется", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const before = env.mgr.connectCount;
        env.mgr.failPingNames.add("alpha"); // gamma продолжает отвечать

        await env.mgr.runHealthChecks();

        assert.equal(env.mgr.connectCount, before + 1, "запущен reconnect только alpha");
        assert.ok(connsOf(env.mgr).has("alpha"), "после reconnect соединение восстановлено");
        assert.equal(env.mgr.listServers().find((s) => s.name === "alpha")?.connected, true);
        assert.ok(connsOf(env.mgr).has("gamma"), "здоровый сервер не тронут");

        // Инструменты реанимированного сервера снова в кэше; чужие и internal не пострадали.
        assert.ok(env.mgr.getTool("alpha__echo"));
        assert.ok(env.mgr.getTool("gamma__echo"));
        assert.ok(env.mgr.getTool("prompt_enhance"), "внутренние инструменты не тронуты");
      } finally {
        env.mgr.failPingNames.clear();
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("зависший ping обрезается health-таймаутом и запускает reconnect", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const before = env.mgr.connectCount;
        env.mgr.hangPingNames.add("alpha");

        await env.mgr.runHealthChecks();
        assert.equal(env.mgr.connectCount, before + 1, "health-timeout → reconnect");
      } finally {
        env.mgr.hangPingNames.clear();
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });
  });

  describe("disconnectServer и disconnectAll", () => {
    it("disconnectServer неизвестного сервера — no-op без аудита", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const auditCount = env.audit.entries.length;
        await env.mgr.disconnectServer("ghost");
        assert.equal(env.audit.entries.length, auditCount, "событие аудита не пишется");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("disconnectServer закрывает клиента, снимает его инструменты и пишет аудит", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        await env.mgr.disconnectServer("alpha");

        assert.deepEqual(env.mgr.closedClients, ["alpha"]);
        assert.equal(env.mgr.getTool("alpha__echo"), undefined);
        assert.equal(env.mgr.getTool("echo"), undefined, "alias этого сервера тоже снят");
        assert.ok(env.mgr.getTool("gamma__echo"), "чужие инструменты целы");
        assert.ok(env.mgr.getTool("prompt_enhance"), "internal целы");
        assert.equal(env.mgr.listServers().find((s) => s.name === "alpha")?.connected, false);

        const entry = env.audit.entries.find((e) => e.action === "mcp_connect" && e.target === "alpha");
        assert.ok(entry);
        assert.equal((entry.details as { disconnected?: boolean }).disconnected, true);
        assert.equal((entry.details as { reason?: string }).reason, "disabled");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("disconnectAll закрывает всех, очищает кэш и возвращает только internal", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        await env.mgr.disconnectAll();

        assert.deepEqual(env.mgr.closedClients.sort(), ["alpha", "gamma"]);
        assert.equal(connsOf(env.mgr).size, 0);
        assert.equal(cacheOf(env.mgr).size, 16, "в кэше остались только 8 internal × 2 ключа");
        const remaining = env.mgr.listTools();
        assert.equal(remaining.length, 8, "в листинге остались только internal (gateway__*)");
        assert.ok(remaining.every((t) => t.serverName === "mcp-gateway-internal"));

        // Повторный disconnectAll не падает (идемпотентность очистки).
        await env.mgr.disconnectAll();
      } finally {
        cleanupEnv(env);
      }
    });
  });

  describe("setServerEnabled", () => {
    it("неизвестный сервер — ошибка not found in configuration", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        await assert.rejects(
          env.mgr.setServerEnabled("ghost", true),
          /Server "ghost" not found in configuration/
        );
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("disable: флаг пишется в файл, соединение рвётся, инструменты сняты", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const status = await env.mgr.setServerEnabled("alpha", false);

        const onDisk = JSON.parse(fs.readFileSync(env.configPath, "utf-8")) as { servers: Record<string, { enabled?: boolean }> };
        assert.equal(onDisk.servers.alpha.enabled, false, "флаг записан в конфиг-файл");
        assert.deepEqual(env.mgr.closedClients, ["alpha"]);
        assert.equal(env.mgr.getTool("alpha__echo"), undefined);
        assert.equal(status.connected, false);
        assert.equal(status.error, "Disabled");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("enable: флаг пишется в файл, соединение поднимается", async () => {
      const env = makeTestEnv();
      try {
        const before = env.mgr.connectCount;
        const status = await env.mgr.setServerEnabled("beta", true);

        const onDisk = JSON.parse(fs.readFileSync(env.configPath, "utf-8")) as { servers: Record<string, { enabled?: boolean }> };
        assert.equal(onDisk.servers.beta.enabled, true);
        assert.equal(env.mgr.connectCount, before + 1, "beta подключён");
        assert.equal(status.connected, true);
        assert.ok(env.mgr.getTool("beta__echo"));
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("no-op переключение не перезаписывает конфиг-файл", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        const writeSpy = mock.method(UpstreamConfigFile.prototype, "write", () => {});
        await env.mgr.setServerEnabled("alpha", true); // уже включён и подключён
        assert.equal(writeSpy.mock.callCount(), 0, "write не вызывается при совпадении флага");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });

    it("enable при сбое коннекта не выбрасывает исключение, статус — Not connected", async () => {
      const env = makeTestEnv();
      try {
        env.mgr.failConnect.add("beta");
        const status = await env.mgr.setServerEnabled("beta", true);
        assert.equal(status.connected, false);
        assert.equal(status.error, "Not connected");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });
  });

  describe("reload", () => {
    it("reload пересобирает соединения: старые клиенты закрыты, кэш восстановлен", async () => {
      const env = makeTestEnv();
      try {
        await env.mgr.init();
        assert.equal(env.mgr.connectCount, 2);

        await env.mgr.reload();

        assert.equal(env.mgr.connectCount, 4, "все включённые серверы переподключены");
        assert.deepEqual(env.mgr.closedClients.sort(), ["alpha", "gamma"], "старые клиенты закрыты");
        assert.ok(env.mgr.getTool("alpha__echo"), "инструменты снова в кэше");
        assert.ok(env.mgr.getTool("prompt_enhance"), "internal не задублированы и на месте");
        // 16 internal-ключей + alpha__echo + gamma__echo + общий alias echo = 19.
        assert.equal(cacheOf(env.mgr).size, 19, "16 internal + 2 канонических + 1 общий alias");
      } finally {
        await env.mgr.disconnectAll();
        cleanupEnv(env);
      }
    });
  });
});
