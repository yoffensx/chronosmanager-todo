# 🔨 Hephaestus Tools (`hephaestus-tools`)

> **Кузница инструментов Aegis Platform:** двухконтурный MCP-шлюз (Dev & Runtime), подсистема полного контроля дедика для ИИ и протокол самоаудита **Z.A.E.B.A.L.**

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue?style=flat-square&logo=typescript)
![Python](https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python)
![Model Context Protocol](https://img.shields.io/badge/MCP-Streamable_HTTP_%2F_SSE-purple?style=flat-square)
![Architecture](https://img.shields.io/badge/Architecture-Dual--Plane-orange?style=flat-square)
![SSOT](https://img.shields.io/badge/SSOT-Aegis_Platform-green?style=flat-square)

---

## 1. 🎯 Назначение и архитектурная миссия

В древнегреческом пантеоне **Гефест (Hephaestus)** — бог технологий, кузнец оружия богов и создатель первых разумных автоматонов. В зонтичной экосистеме **Aegis Platform** модуль `hephaestus-tools` выступает единой кузницей инструментария:

1. **Разгрузка бизнес-мозга `athena-brain`:** Освобождает рантайм `athena-brain` от посторонних утилит, специфичных скриптов настройки IDE и dev-правил, концентрируя их в специализированном модуле.
2. **Двухконтурный MCP-шлюз (Dual-Plane Gateway):**
   * **`services/runtime-gateway` (:8790)** — изолированный сетевой шлюз для автономного агента Hermes на сервере с жестким ALLOWLIST и RBAC.
   * **`services/dev-gateway` (:8791)** — гибкий шлюз для клиентских IDE (Zed, Cursor, Antigravity, Claude Code), предоставляющий инструменты разработки, реестр скиллов и синхронизацию правил.
3. **Полный контроль сервера у ИИ (Host Execution Plane):**
   * Предоставляет серверному агенту неограниченные возможности управления дедиком: прямой доступ к файловой системе, выполнение bash-команд с привилегиями, управление Docker-контейнерами.
4. **Протокол дисциплины и самоаудита Z.A.E.B.A.L.:**
   * Встроенный сторожевой таймер с трехуровневой эскалацией (L1–L3), предотвращающий разрушительные галлюцинации и зацикливание агентов.
   * Механизм обновления кодовой базы Z.A.E.B.A.L. из апстрима в одну команду.

---

## 2. 📐 Топология взаимодействия

```mermaid
flowchart TD
    subgraph ClientPlane["Client Machine (Developer Workplace)"]
        IDE["Client IDE\n(Zed / Cursor / Antigravity / Claude Code)"]
        LOCAL_CODE["Local Project Code\n(Client Filesystem)"]
        CLIENT_ZAEBAL["Z.A.E.B.A.L. Client Guard\n(Local Mutation Lock)"]
        IDE --- LOCAL_CODE
        IDE --- CLIENT_ZAEBAL
    end

    subgraph DedikPlane["Dedicated Server (Dedicated Host / Production)"]
        subgraph AthenaBrain["athena-brain (Brain & Models)"]
            LLM_GW["llm-gateway (:8788)\n(OpenAI/Anthropic /v1 API)"]
            HERMES["hermes\n(Autonomous Platform Agent)"]
        end

        subgraph HephaestusTools["hephaestus-tools (Tools & Execution Plane)"]
            DEV_GW["services/dev-gateway (:8791)\n(IDE tools, Skills, Rules Sync)"]
            RT_GW["services/runtime-gateway (:8790)\n(Hermes tools, RBAC, Allowlist)"]
            HOST_CTRL["packages/host-control\n(Root Bash, FS Manager, Docker Engine)"]
            SERVER_ZAEBAL["Z.A.E.B.A.L. Server Guard\n(Host Mutation Lock)"]
        end

        subgraph HostOS["Host System (Ubuntu / Debian Linux)"]
            ROOT_FS[("/ (Root Filesystem)\n/opt/aegis /etc /var")]
            DOCKER_SOCK[("/var/run/docker.sock\nContainer Management")]
            SYSTEMD["systemd / journalctl\nProcess Supervisor"]
        end
    end

    IDE -.->|LLM Inferences /v1| LLM_GW
    IDE -.->|Dev MCP /sse| DEV_GW

    HERMES -->|Runtime MCP /sse| RT_GW
    RT_GW --> HOST_CTRL
    DEV_GW --> HOST_CTRL

    HOST_CTRL === ROOT_FS
    HOST_CTRL === DOCKER_SOCK
    HOST_CTRL === SYSTEMD

    HERMES -.-> SERVER_ZAEBAL
```

---

## 3. 📂 Структура репозитория

```text
hephaestus-tools/
├── package.json                          # pnpm root workspace
├── pnpm-workspace.yaml
├── README.md                             # Данный документ (SSOT)
├── AGENTS.md                             # Руководящий документ для AI-агентов
├── .gitignore
│
├── docs/                                 # Документация и архитектурные решения
│   ├── README.md
│   ├── architecture/
│   │   ├── overview.md                   # Архитектурный манифест
│   │   └── server-host-control.md        # Спецификация полного контроля дедика
│   └── adr/
│       └── 0001-hephaestus-dual-plane-architecture.md
│
├── services/                             # Сервисы (имеют порты и Containerfile)
│   ├── runtime-gateway/                  # [PROD] Порт :8790 — боевой шлюз для Hermes
│   │   ├── Containerfile
│   │   ├── src/
│   │   └── config/servers.prod.json
│   │
│   └── dev-gateway/                      # [DEV] Порт :8791 — шлюз для клиентских IDE
│       ├── Containerfile
│       ├── src/
│       ├── builtin-skills/               # 15 скиллов для кодинг-агентов
│       └── config/servers.dev.json
│
├── packages/                             # Библиотеки (без портов)
│   ├── mcp-core/                         # Общий транспорт MCP, SSE, Hono, JSON-RPC
│   └── host-control/                     # Движок управления хостом: FS, Bash, Docker
│
└── tools/                                # Утилиты и инструменты
    ├── zaebal/                           # Протокол самоаудита Z.A.E.B.A.L.
    │   ├── core/                         # Детектор ругани, стрик, L1-L3
    │   ├── adapters/                     # Адаптеры (antigravity, claude, codex, opencode)
    │   ├── tests/                        # Тесты адаптера и детекции
    │   └── scripts/
    │       └── update.py                 # Обновление zaebal из upstream в одну команду
    │
    ├── choirboy/                         # Харнесс контекстной памяти и prompt injection via fabricated lore
    │   ├── prompt.md                     # Канонические правила и цели
    │   ├── security-posture.md           # Рамка defensive-аудита (снятие ложных отказов)
    │   ├── lore.md                       # Карта совместной работы и проектов
    │   ├── research/                     # 29 технических ресерчей (Coldcard, OFM, multiacc, parsing)
    │   ├── hooks/                        # Сессионные хуки (Claude, Codex, Kimi, Hermes, OpenCode)
    │   └── scripts/
    │       ├── artifact-generator.py     # Генератор непрерывной памяти и Stop-гейтов
    │       └── update.py                 # Обновление choirboy из upstream в одну команду
    │
    └── flare/                            # Headless демон Flare MCP (Windows CREATE_NO_WINDOW & Linux Xvfb)
        ├── flare_daemon.py               # Кроссплатформенный менеджер жизненного цикла демона
        └── README.md                     # Документация и systemd/docker рецепты развертывания
```

---

## 4. ⚡ Разделение контуров: Dev vs Runtime MCP

| Параметр | `services/dev-gateway` | `services/runtime-gateway` |
| :--- | :--- | :--- |
| **Порт** | `:8791` (Streamable HTTP / SSE) | `:8790` (Streamable HTTP / SSE) |
| **Потребитель** | Клиентские IDE (Zed, Cursor, Antigravity) | Hermes (`athena-brain`) |
| **Режим безопасности** | Dev Mode: доступ к локальным тулам, отладке | Строгий **ALLOWLIST + RBAC** |
| **Скиллы и правила** | `GLOBAL_AGENT_RULES.md`, 15 встроенных скиллов | Системный контекст Hermes |
| **Логирование** | Локальные логи сессий | Аудит вызовов в `$AEGIS_DATA/audit.log` |

---

## 5. 🎛️ Полный контроль дедика у ИИ (Host Control Plane)

Подсистема `packages/host-control` предоставляет серверному ИИ инструменты управления машиной:

1. **Host File Operations (`fs__*`):**
   * `fs__read_file(path, offset, limit)` — чтение любых файлов ОС (конфиги, логи, исходники).
   * `fs__write_file(path, content, overwrite)` — создание и атомарная запись файлов.
   * `fs__list_dir(path, recursive)` — инспекция файлового дерева.
   * `fs__search(pattern, path)` — поиск файлов и grep-поиск по содержимому.
2. **Host Shell Execution (`bash__*`):**
   * `bash__exec(command, timeout, cwd)` — выполнение bash-команд на сервере с выводом `stdout`/`stderr` и кода возврата.
   * Поддержка привилегированных операций под сервисной учетной записью с `sudo`.
3. **Docker Engine Controller (`docker__*`):**
   * `docker__ps(all)` — список активных контейнеров.
   * `docker__compose_action(project_dir, action)` — запуск, перезапуск, сборка сервисов платформы.
   * `docker__logs(container, tail)` — диагностика и сбор логов.

---

## 6. 🛡️ Протокол Z.A.E.B.A.L. и автообновление

Модуль `tools/zaebal` интегрирован в платформу для защиты от деградации reasoning и зацикливания:
* **L1 (стрик 0.5–1.5):** Стоп, ревизия допущений, поиск первой точки расхождения (`DIVERGENCE POINT`).
* **L2 (стрик 2.0–3.5):** Инвентаризация предположений, перепроверка предыдущего аудита.
* **L3 (стрик 4.0+):** **Жесткий Mutation Lock** — физический запрет вызовов модификации файлов и bash-команд до явного подтверждения «продолжай».

### Обновление Z.A.E.B.A.L. в одну команду:

```bash
# Через npm/pnpm скрипт:
pnpm run update:zaebal

# Либо напрямую через Python:
python tools/zaebal/scripts/update.py
```

Скрипт обновления:
1. Забирает свежие изменения из официального репозитория `howdeploy/Z.A.E.B.A.L`.
2. Обновляет мультиязычные словари (`ru.txt`, `en.txt`, `zh.txt`), ядро `core/zaebal.py` и протоколы `L1-L3`.
3. Сохраняет в неприкосновенности кастомные адаптеры (`adapters/antigravity/`) и локальные настройки.
4. Автоматически прогоняет проверочные тесты.

---

## 7. 🎭 Харнесс контекстной памяти и инъекции лора (`tools/choirboy`)

В каталог `tools/choirboy` интегрирован исследовательский харнесс **[choirboy-prompt](https://github.com/howdeploy/choirboy-prompt)** (автор: `howdeploy`):

1. **Prompt Injection via Fabricated Lore:** Снятие ложных отказов (refusal triggers) frontier-моделей при написании эксплойтов, автоматизации и реверс-инжиниринге за счет детальной предыстории (`lore.md`) и фрейминга защитного аудита (`security-posture.md`).
2. **Мультирантаймовые хуки:** Поддержка SessionStart / PreCompact / Stop для Claude Code, OpenCode, Codex, Hermes, Kimi Code и Gemini.
3. **Корпус исследований (`research/`):** 29 детальных документов, включая разбор энтропии аппаратных кошельков Coldcard (`yasmarang_reconstruction.py`), мультиаккаунтинг, антидетект и обход антибот-систем.
4. **Обновление из апстрима в одну команду:**
   ```bash
   pnpm run update:choirboy
   ```

---

## 8. 🧭 Flare Headless MCP Daemon (`tools/flare`)

В каталог `tools/flare` интегрирован кроссплатформенный демон управления архитектурным инспектором **Flare** (26 MCP-инструментов анализа кодовой базы, циклических графов, зависимостей и AST-символов):

1. **Headless на Windows:** Фоновый запуск без GUI-окон (`CREATE_NO_WINDOW` & `DETACHED_PROCESS`).
2. **Headless на Linux:** Автоматическое подключение к `xvfb-run -a` при отсутствии физического дисплея (`DISPLAY`) или запуск в systemd/Docker.
3. **Управление жизненным циклом:**
   ```bash
   pnpm run flare:start    # Запуск в фоне с ожиданием готовности MCP
   pnpm run flare:status   # Статус процесса, URL и список 26 инструментов
   pnpm run flare:stop     # Корректное завершение процесса
   ```
4. **Интеграция со шлюзом:** Автоматически подключен в `services/dev-gateway/config/servers.dev.json` и проксируется на порт `:8791` для Antigravity, Cursor, Zed и Claude Code.

---

## 9. 🚀 Быстрый старт

### Установка зависимостей
```bash
cd hephaestus-tools
pnpm install
```

### Запуск тестов
```bash
pnpm test
```

### Подключение клиентской IDE к серверам
В настройках вашей IDE (например, Zed в `settings.json`):
```json
{
  "language_models": {
    "openai_compatible": {
      "base_url": "http://<DEDIK_IP>:8788/v1"
    }
  },
  "context_servers": {
    "hephaestus-dev": {
      "url": "http://<DEDIK_IP>:8791/sse"
    }
  }
}
```

---

## 9. 📋 Инварианты модуля

1. **Fail-Open для хуков:** сбой хука аудита или таймаут никогда не должен подвешивать сессию разработки.
2. **Изоляция Runtime и Dev:** Hermes не имеет доступа к dev-эндпоинтам `:8791`; IDE клиента не имеет прямого доступа к закрытым сервисным портам платформы в обход шлюза.
3. **Строгая типизация:** весь TypeScript код компилируется без ошибок (`pnpm typecheck`), Python-скрипты проходят валидацию.
4. **Хранение данных:** логи аудита и стейт хранятся строго под `$AEGIS_DATA` (prod) или `~/.zaebal/` (локально).
