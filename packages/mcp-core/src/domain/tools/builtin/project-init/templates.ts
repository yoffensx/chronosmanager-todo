/**
 * templates.ts
 *
 * Библиотека шаблонов генератора проектов: чистые функции, отображающие
 * ProjectInitSpec в содержимое файлов нового репозитория.
 *
 * Модуль не выполняет никакого I/O — возвращает строки. Состав и текст
 * шаблонов реализуют стандарты зонтика Aegis: гексагональная архитектура,
 * naming, границы репозиториев, $AEGIS_DATA, запрет ванильного Playwright
 * (mirage + netfp), пиннинг образов, аддитивные миграции.
 *
 * Инварианты:
 * - любая функция детерминирована: одинаковая спека → байт-в-байт одинаковый вывод;
 * - пути файлов всегда с POSIX-слэшами;
 * - текст шаблонов на русском (язык документации платформы).
 */

import {
  ProjectInitSpec,
  toPythonPackageName,
} from "./spec.js";

const KIND_TITLES: Record<ProjectInitSpec["kind"], string> = {
  service: "Service (процесс с сетевым портом или фоновым циклом, имеет Containerfile)",
  package: "Package (библиотека: импортируется другими, без портов и Containerfile)",
  tool: "Tool (CLI-утилита; не сервис и не библиотека)",
  bot: "Bot (прикладной артефакт с манифестом, исполняется в run-worker)",
};

const STACK_TITLES: Record<ProjectInitSpec["stack"], string> = {
  typescript: "TypeScript (pnpm, ESM, node:test)",
  python: "Python ≥ 3.11 (PEP-621, uv, pytest)",
  go: "Go (стандартная раскладка cmd/ + internal/)",
};

function treeLines(spec: ProjectInitSpec): string[] {
  const lines: string[] = [];
  if (spec.stack === "typescript") {
    lines.push("├── package.json", "├── tsconfig.json", "├── src/           # весь код здесь", "├── tests/");
  } else if (spec.stack === "python") {
    lines.push(`├── pyproject.toml`, "├── src/", `│   └── ${toPythonPackageName(spec.name)}/`, "├── tests/");
  } else {
    lines.push("├── go.mod", "├── cmd/", `│   └── ${spec.name}/main.go`, "├── internal/", `│   └── ${toPythonPackageName(spec.name)}/`, "├── tests/         # architecture contracts (pytest)");
  }
  if (spec.kind === "service") lines.push("├── Containerfile  # только у services");
  if (spec.hasDatabase) lines.push("├── migrations/    # только если сервис владеет собственной БД");
  lines.push("├── docs/", "│   ├── architecture/", "│   ├── adr/", "│   └── engineering.md", "├── tools/arch/   # гейт формы компонентов", "└── AGENTS.md");
  return lines;
}

export function renderAgentsMd(spec: ProjectInitSpec): string {
  const automationSection = spec.needsBrowserAutomation
    ? [
        "### Автоматизация браузера",
        "Любая автоматизация/доступ к браузеру обязана идти через связку:",
        "- `mirage-spoofing-system` (proteus daemon `:8000`, патченный `patched-chromium-154`) — CDP-клиент;",
        "- высокоуровневый API `BrowserSession` из `argus-bot` (`packages/browser-adapter`);",
        "- весь egress-трафик — через `netfp` (пулы выходов, netns, JA3/JA4).",
        "",
        "Запрещены: ванильный Playwright (`chromium.launch`), `add_init_script`,",
        "`--disable-blink-features=AutomationControlled`, самодельные JS-фингерпринты,",
        "голый запуск браузера вне mirage. Playwright — только как CDP-клиент (`connect_over_cdp`).",
      ].join("\n")
    : [
        "### Автоматизация браузера",
        "Если компоненту когда-либо понадобится браузерная автоматизация — только через",
        "`mirage-spoofing-system` + `patched-chromium-154` + `netfp` (ADR-0001 зонтика).",
        "Ванильный Playwright запрещён во всех боевых путях.",
      ].join("\n");

  const dataSection = spec.hasDatabase
    ? [
        "## Данные",
        "- **Одна БД — один владелец:** этот компонент владеет своей схемой; кросс-базовые SELECT-ы запрещены.",
        "- Миграции — в `migrations/`, только аддитивные (`IF NOT EXISTS`), идемпотентные.",
        "- Runtime-роль не имеет прав DDL; миграции выполняются отдельной ролью до запуска сервиса.",
        "- Runtime-файлы (`.db`, дампы, `.jsonl`) в git коммитить запрещено.",
      ].join("\n")
    : "## Данные\nRuntime-данных у компонента нет; при их появлении — только `$AEGIS_DATA` (см. инварианты).";

  const deps = spec.dependenciesOut.length
    ? spec.dependenciesOut.map((d) => `- \`${d}\` — по сети (HTTP/NATS), через read-only контракт.`).join("\n")
    : "- Нет: компонент не потребляет внешние сервисы.";
  const exp = spec.exposes.length
    ? spec.exposes.map((e) => `- \`${e}\` — read-only контракт по сети.`).join("\n")
    : "- Ничего: компонент не экспортирует контракты наружу.";

  const portLine = spec.port
    ? `- Сетевой порт: \`${spec.port}\` (env \`PORT\` в рантайме).`
    : `- Сетевой порт: не задан${spec.kind === "service" ? " (фоновый цикл)" : ""}.`;

  const ownerLine = spec.owner ? `- Владелец: ${spec.owner}.\n` : "";

  const gates = renderGateCommands(spec);

  return `# AGENTS.md — ${spec.name}

> **ВАЖНО:** Данный документ — главный руководящий документ для **AI-агентов** и разработчиков
> репозитория **${spec.name}**. Сгенерирован по стандартам зонтика Aegis; инварианты на границах
> репозитория фиксируются ADR в \`docs/adr/\` — «обходить» их нельзя, меняешь инвариант — сначала новый ADR.

## Роль компонента

${spec.description}

- Форма: ${KIND_TITLES[spec.kind]}.
- Стек: ${STACK_TITLES[spec.stack]}.
${ownerLine}
## Структура каталога

\`\`\`text
${treeLines(spec).join("\n")}
\`\`\`

Никаких \`.ts\`/\`.py\`/\`.go\` исходников в корне репозитория. Категорийный каталог — не компонент.

## Архитектурные правила

### Гексагональная архитектура (Ports & Adapters)

1. **Чистое ядро (Core Domain):** чистые функции и классы над чистыми структурами данных, без
   хостового I/O; 100% in-memory тестируемость; цикломатическая сложность < 20; Reuse > 80/100.
2. **Порты:** абстрактные интерфейсы контрактов чтения/записи, сети, субпроцессов
   (TypeScript — \`interface\`; Python — \`Protocol\`/\`ABC\`; Go — \`interface\`).
3. **Адаптеры:** изолированные реализации портов (FS, БД, HTTP-клиенты, CLI-раннеры) —
   хостовые зависимости концентрируются только здесь.
4. **Точки входа:** тонкие фасады (CLI-команды, HTTP-контроллеры) сложностью < 15 —
   только маршрутизируют вызовы к домену и адаптерам.

Запрещено сцеплять бизнес-логику с прямым системным I/O (\`fs\`, \`subprocess\`, \`sqlite3\`,
\`httpx\`, TUI) в одном модуле.

${automationSection}

## Инварианты платформы Aegis

1. **Язык общения:** ответы и коммуникация — строго на русском; ответ заканчивается \`✅\`.
2. **Единый корень данных \`$AEGIS_DATA\`** (prod \`/opt/aegis/data\`, dev-фолбэк \`./.DATA-AEGIS\`):
   runtime-данные никогда не хранятся рядом с исходниками и не коммитятся в git.
3. **Секреты — никогда в git:** только \`secret_ref\` (\`bitwarden://...\`) через vault-sync;
   токены не в argv/логах.
4. **Образы — пиннинг тегами/диджестами**, \`:latest\` запрещён.
5. **Границы репозиториев:** наружу — только по сети (HTTP/NATS) через read-only контракты;
   relative-импорты вида \`../../<чужое-репо>\` запрещены; общий код — вендор \`packages/shared-infra\`.
6. **GUI заморожен:** веб-консоли, дашборды и UI-слои запрещены без прямого распоряжения
   пользователя; управление — CLI/TUI/FastAPI/MCP.
7. **Точность:** без домыслов; выводы — только на коде, логах и результатах тестов; нет данных —
   так и говорить «данных нет».
8. **Задачи:** ведутся в Obsidian Vault (\`D:/STORAGEKIR/Projects\`); без карточки работу не начинать;
   \`Done\` — только после зелёных гейтов.

## Границы (контракты)

### Потребляет
${deps}

### Экспортирует
${exp}

${portLine}

${dataSection}

## Гейты (обязательные проверки)

\`\`\`bash
${gates}
\`\`\`

\`Done\` — только после зелёных гейтов. Гейт формы компонентов: \`python tools/arch/component-layout.py\`;
гейт контрактов слоёв: \`python -m pytest tests/test_architecture_contracts.py\`.

## Процесс разработки

- Изменения — отдельными коммитами: переименование ≠ поведенческое изменение, удаление ≠ рефакторинг.
- В коммите — привязка \`[task: <id>]\` и \`[closes: <id>]\` к карточке Obsidian.
- Документация: исчерпывающие docstrings (контракт, args, returns, инвариант); исторические
  нарративы («я перенёс», «legacy», «шим») в коде запрещены.
`;
}

function renderGateCommands(spec: ProjectInitSpec): string {
  if (spec.stack === "typescript") {
    return [
      "pnpm typecheck        # tsc --noEmit",
      "pnpm test             # node:test (unit + smoke)",
      "make contracts        # гейты формы и контрактов (pytest)",
    ].join("\n");
  }
  if (spec.stack === "python") {
    return [
      "uv run ruff check .   # линт",
      "uv run mypy src       # типы",
      "uv run pytest         # тесты",
      "make contracts        # гейты формы и контрактов (pytest)",
    ].join("\n");
  }
  return [
    "go build ./...        # сборка",
    "go vet ./...          # статический анализ",
    "gofmt -l .            # форматирование (пустой вывод)",
    "go test ./...         # тесты",
    "make contracts        # гейты формы и контрактов (pytest)",
  ].join("\n");
}

export function renderReadme(spec: ProjectInitSpec): string {
  const run = spec.stack === "typescript"
    ? ["```bash", "pnpm install", "pnpm typecheck && pnpm test", "```"].join("\n")
    : spec.stack === "python"
      ? ["```bash", "uv sync", "uv run pytest", "```"].join("\n")
      : ["```bash", "go build ./...", "go test ./...", "```"].join("\n");

  return `# ${spec.name}

${spec.description}

- **Форма компонента:** ${spec.kind}
- **Стек:** ${STACK_TITLES[spec.stack]}
${spec.port ? `- **Порт:** ${spec.port}\n` : ""}- **Правила для AI-агентов:** [AGENTS.md](AGENTS.md)

## Быстрый старт

${run}

## Документация

- \`docs/architecture/\` — форма компонента и границы репозитория.
- \`docs/adr/\` — архитектурные решения (шаблон: \`TEMPLATE.md\`).
- \`docs/engineering.md\` — стандарты кода и ревью.
`;
}

export function renderComponentLayoutDoc(spec: ProjectInitSpec): string {
  return `# Component Layout — ${spec.name}

Форма компонента зафиксирована генератором и проверяется гейтом
\`tools/arch/component-layout.py\`. Изменение формы — через ADR.

## Форма: ${spec.kind}

${KIND_TITLES[spec.kind]}

## Матрица выбора (справочно)

| Тип | Признак | Каталог |
| :--- | :--- | :--- |
| **Service** | Процесс с сетевым портом или фоновым циклом; имеет \`Containerfile\` | \`services/<name>/\` |
| **Package** | Библиотека, импортируется другими; не имеет \`Containerfile\` | \`packages/<name>/\` |
| **Tool** | CLI-утилита; не сервис, но не библиотека | \`tools/<name>/\` |
| **Bot** | Прикладной артефакт с манифестом; исполняется в run-worker | \`bots/<category>/<name>/\` |

## Раскладка этого репозитория

\`\`\`text
${treeLines(spec).join("\n")}
\`\`\`

## Запрещено

- Держать в \`services/\` то, что работает в общем процессе через in-process вызовы (это пакет).
- Держать в \`packages/\` то, что открывает порт или запускает таймер при импорте.
- Держать в \`bots/\` runtime-код или адаптеры (это пакеты).
- Исходники (\`.ts\`/\`.py\`/\`.go\`) в корне репозитория.
`;
}

export function renderRepositoryBoundariesDoc(spec: ProjectInitSpec): string {
  const deps = spec.dependenciesOut.length
    ? spec.dependenciesOut.map((d) => `| \`${d}\` | внешний сервис | по сети (HTTP/NATS), read-only контракт |`).join("\n")
    : "| — | — | этот компонент не потребляет внешние сервисы |";
  const exp = spec.exposes.length
    ? spec.exposes.map((e) => `| \`${e}\` | наружу | read-only контракт по сети |`).join("\n")
    : "| — | — | компонент не экспортирует контракты наружу |";

  return `# Repository Boundaries — ${spec.name}

Границы репозитория: внутри — прямые импорты; наружу — только сеть (HTTP/NATS)
через read-only контракты. Relative-импорты вида \`../../<чужое-репо>\` запрещены.
Общий код — через вендор \`packages/shared-infra\` (с \`VERSION\`/\`SOURCE\`).

## Потребляемые контракты

| Контракт | Поставщик | Режим |
| :--- | :--- | :--- |
${deps}

## Экспортируемые контракты

| Контракт | Направление | Режим |
| :--- | :--- | :--- |
${exp}

## Правила

1. Зависимости — через объявленные пакеты (PyPI/npm) или сетевые контракты, не через путь к исходникам соседнего репозитория.
2. Изменение контракта на границе — сначала ADR, потом код.
3. Прямой доступ к чужим базам данных запрещён: одна БД — один владелец.
4. Контракты смежных доменов платформы Aegis: \`athena-brain\` (оркестрация), \`argus-bot\`
   (автоматизация, \`BrowserSession\`), \`mirage-spoofing-system\` (CDP :8000), \`netfp\` (egress),
   \`sybil-recon\` (разведка), \`behemoth-pentest\` (атаки, потребляет только \`sybil-recon\`).
`;
}

export function renderAdrTemplate(): string {
  return `# ADR-XXXX: <Название решения>

* **Статус:** Proposed | Accepted | Rejected | Deprecated | Superseded
* **Дата:** YYYY-MM-DD
* **Решаемый домен:** <домен>

---

## 1. Контекст и проблематика

<Объективные предпосылки, ограничения, требования.>

---

## 2. Принятое решение

<Суть решения, выбранный подход и альтернативы с причинами отклонения.>

---

## 3. Компромиссы и Trade-Offs

### Преимущества (Плюсы)
- ➕ <...>

### Ограничения и компромиссы (Минусы)
- ➖ <...>

---

## 4. Инварианты экосистемы Aegis

* **Хранение данных:** все runtime-файлы строго под \`$AEGIS_DATA\` (никаких прямых коммитов баз в git).
* **Изоляция:** запрещён прямой доступ SELECT между базами компонентов; общение строго через API-контракты.
* **Заморозка GUI:** решение не должно затрагивать UI-слои до разморозки GUI.

---

## 5. Последствия (Consequences)

- <Влияние на смежные компоненты и процессы.>
`;
}

export function renderFirstAdr(spec: ProjectInitSpec): string {
  const dateStr = new Date().toISOString().split("T")[0];
  const decisions = spec.decisions.length
    ? spec.decisions
    : [
        {
          title: `Форма компонента и стек для ${spec.name}`,
          context:
            `Создаётся новый компонент платформы Aegis. Требуется зафиксировать форму ` +
            `(service/package/tool/bot), стек и границы контрактов до написания кода.`,
          decision:
            `Форма: ${spec.kind}. Стек: ${STACK_TITLES[spec.stack]}. ` +
            `Потребляет по сети: ${spec.dependenciesOut.length ? spec.dependenciesOut.join(", ") : "ничего"}. ` +
            `Экспортирует: ${spec.exposes.length ? spec.exposes.join(", ") : "ничего"}. ` +
            `Собственная БД: ${spec.hasDatabase ? "да (владелец схемы, аддитивные миграции)" : "нет"}.`,
        },
      ];

  const sections = decisions
    .map(
      (d, i) => `### 2.${i + 1} ${d.title}

**Контекст:** ${d.context}

**Решение:** ${d.decision}`
    )
    .join("\n\n");

  return `# ADR-0001: Ключевые архитектурные решения ${spec.name}

* **Статус:** Accepted
* **Дата:** ${dateStr}
* **Решаемый домен:** Форма компонента, стек и границы контрактов

---

## 1. Контекст и проблематика

${spec.description}

---

## 2. Принятые решения

${sections}

---

## 3. Компромиссы и Trade-Offs

### Преимущества (Плюсы)
- ➕ Форма и границы зафиксированы до кода; гейты механически проверяют раскладку.

### Ограничения и компромиссы (Минусы)
- ➖ Изменение формы или контрактов требует нового ADR.

---

## 4. Инварианты экосистемы Aegis

* **Хранение данных:** все runtime-файлы строго под \`$AEGIS_DATA\` (никаких прямых коммитов баз в git).
* **Изоляция:** запрещён прямой доступ SELECT между базами компонентов; общение строго через API-контракты.
* **Заморозка GUI:** решение не должно затрагивать UI-слои до разморозки GUI.

---

## 5. Последствия (Consequences)

- Все AI-агенты и разработчики обязаны следовать этой раскладке; отступления — только через новый ADR.
`;
}

export function renderEngineeringRules(spec: ProjectInitSpec): string {
  const naming = spec.stack === "go"
    ? "- Каталоги — kebab-case; идентификаторы — Go-конвенция (MixedCaps)."
    : spec.stack === "python"
      ? "- Каталоги — kebab-case; python-модули — snake_case."
      : "- Каталоги — kebab-case; TypeScript-файлы — kebab-case.";

  return `# Engineering Rules — ${spec.name}

Стандарты кода, обязательные для людей и AI-агентов. Проверяются ревью и гейтами;
нарушение — причина отклонить изменения.

## 1. Гексагональная архитектура

- **Чистое ядро:** бизнес-логика без хостового I/O; тестируется in-memory без моков диска/процессов;
  цикломатическая сложность < 20; показатель повторной используемости (Reuse) > 80/100.
- **Порты:** контракты I/O объявляются интерфейсами (\`interface\` / \`Protocol\`/\`ABC\`).
- **Адаптеры:** FS, сеть, субпроцессы, БД — только в адаптерах.
- **Точки входа:** CLI/HTTP-контроллеры — тонкие диспетчеры, сложность < 15.
- **Анти-паттерн \`mixed-concerns\`:** сцепление логики с \`fs\`/\`subprocess\`/\`httpx\`/\`sqlite3\`/TUI в одном модуле запрещено.

## 2. Документирование

- Каждый файл, модуль, класс и функция — с исчерпывающим docstring: реальное назначение,
  контракт входных/выходных параметров, сайд-эффекты, поддерживаемые инварианты.
- **Запрещены исторические нарративы:** «я перенёс», «миграция из старого», «legacy», «шим»,
  «ported from», «донор». Код описывает текущее поведение, а не свою историю перемещения.

## 3. Именование

${naming}
- Имя компонента отражает ответственность; запрещены слова \`common\`, \`shared\`, \`core\`,
  \`kit\`, \`utils\`, \`helpers\`, \`misc\`, \`base\`.

## 4. Данные и секреты

- Runtime-данные — только в \`$AEGIS_DATA\`; в git не коммитятся (см. \`.gitignore\`).
- Секреты — только \`bitwarden://\` через vault-sync; токены не в argv/логах.
${spec.hasDatabase ? "- Миграции — аддитивные (`IF NOT EXISTS`), идемпотентные; runtime-роль без DDL." : "- Собственной БД у компонента нет."}

## 5. Тестирование

- Новая логика — с тестами; домен — in-memory юнит-тесты; адаптеры — интеграционные (временные каталоги, эмуляторы).
- Обязательные гейты: ${spec.stack === "typescript" ? "`pnpm typecheck`, `pnpm test`" : spec.stack === "python" ? "`ruff`, `mypy`, `pytest`" : "`go vet`, `gofmt`, `go test`"} + \`make contracts\`.
- \`Done\` задачи — только после зелёных гейтов.

## 6. Процесс

- Изменения — отдельными коммитами: переименование ≠ поведение, удаление ≠ рефакторинг.
- \`TODO\`/заглушки — только с карточкой в Obsidian.
- Неопределённость не скрывается: нет данных — так и пишется «данных нет».
`;
}

export function renderGitignore(spec: ProjectInitSpec): string {
  const stackLines =
    spec.stack === "typescript"
      ? ["node_modules/", "dist/", "*.tsbuildinfo"]
      : spec.stack === "python"
        ? ["__pycache__/", "*.py[cod]", ".venv/", ".pytest_cache/", ".ruff_cache/", ".mypy_cache/", "*.egg-info/"]
        : ["/bin/", "*.test", "*.out"];
  return [
    "# Runtime-данные платформы Aegis: никогда не в git",
    ".DATA-AEGIS/",
    "*.db",
    "*.sqlite3",
    "*.jsonl",
    "dumps/",
    "",
    "# Секреты",
    ".env",
    ".env.*",
    "",
    "# Стек",
    ...stackLines,
    "",
    "# ОС",
    ".DS_Store",
    "Thumbs.db",
    "",
  ].join("\n");
}

export function renderMakefile(spec: ProjectInitSpec): string {
  const stackTargets =
    spec.stack === "typescript"
      ? [
          "typecheck:",
          "\tpnpm typecheck",
          "",
          "test:",
          "\tpnpm test",
        ]
      : spec.stack === "python"
        ? [
            "lint:",
            "\tuv run ruff check .",
            "",
            "types:",
            "\tuv run mypy src",
            "",
            "test:",
            "\tuv run pytest",
          ]
        : [
            "build:",
            "\tgo build ./...",
            "",
            "vet:",
            "\tgo vet ./...",
            "",
            "fmt-check:",
            "\t@bash -c 'test -z \"$$(gofmt -l .)\"'",
            "",
            "test:",
            "\tgo test ./...",
          ];

  const checkDeps =
    spec.stack === "typescript"
      ? "check: typecheck test"
      : spec.stack === "python"
        ? "check: lint types"
        : "check: vet fmt-check";

  return [
    "# Гейты репозитория. Done задачи — только после зелёного `make check && make test`.",
    ".PHONY: check test contracts clean",
    "",
    checkDeps,
    "",
    ...stackTargets,
    "",
    "# Гейты формы компонентов и контрактов слоёв (pytest).",
    "contracts:",
    "\tpython -m pytest tests/test_architecture_contracts.py -q",
    "",
    "clean:",
    ...cleanRecipe(spec),
    "",
  ].join("\n");
}

function cleanRecipe(spec: ProjectInitSpec): string[] {
  if (spec.stack === "typescript") return ["\trm -rf dist node_modules/.cache"];
  if (spec.stack === "python") return ["\trm -rf .pytest_cache .ruff_cache .mypy_cache", "\tfind . -type d -name __pycache__ -prune -exec rm -rf {} +"];
  return ["\trm -rf bin"];
}

export function renderComponentLayoutValidator(spec: ProjectInitSpec): string {
  const codeExts = spec.stack === "typescript" ? "*.ts, *.tsx, *.js, *.mjs" : spec.stack === "python" ? "*.py" : "*.go";
  const srcDir = spec.stack === "typescript" ? "src/" : spec.stack === "python" ? "src/<python_package>/" : "cmd/ + internal/";
  return `"""Гейт формы компонентов: механическая проверка раскладки репозитория.

Проверяет правила docs/architecture/component-layout.md зонтика Aegis:
- корень репозитория свободен от исходников (${codeExts} в корне запрещены);
- исходный код живёт в ${srcDir};
- tests/ существует;
- Containerfile существует только у service;
- README.md и AGENTS.md присутствуют.

Запуск: python tools/arch/component-layout.py [--root PATH]
Exit code: 0 — форма соблюдена; 1 — нарушения (список печатается в stdout).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

CODE_EXTENSIONS = {
    "typescript": {".ts", ".tsx", ".js", ".mjs", ".cjs"},
    "python": {".py"},
    "go": {".go"},
}[${JSON.stringify(spec.stack)}]

ROOT_SOURCE_WHITELIST = {"component-layout.py"}  # только валидатор имеет право лежать вне src


def check_layout(root: Path) -> list[str]:
    """Возвращает список нарушений формы; пустой список — форма соблюдена."""
    errors: list[str] = []

    for name in ("AGENTS.md", "README.md"):
        if not (root / name).is_file():
            errors.append(f"missing {name}")

    if not (root / "tests").is_dir():
        errors.append("missing tests/ directory")

    has_containerfile = (root / "Containerfile").is_file()
    if ${spec.kind === "service" ? "True" : "False"} and not has_containerfile:
        errors.append("kind=service requires Containerfile in repository root")
    if not ${spec.kind === "service" ? "True" : "False"} and has_containerfile:
        errors.append("Containerfile is only allowed for kind=service")

    ${spec.stack === "go" ? 'if not (root / "cmd").is_dir() or not (root / "internal").is_dir():\n        errors.append("go layout requires cmd/ and internal/ directories")' : 'if not (root / "src").is_dir():\n        errors.append("missing src/ directory")'}

    for entry in root.iterdir():
        if entry.is_file() and entry.suffix in CODE_EXTENSIONS and entry.name not in ROOT_SOURCE_WHITELIST:
            errors.append(f"source file in repository root: {entry.name} (move it under src/)")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Aegis component layout gate")
    parser.add_argument("--root", default=".", help="repository root (default: current directory)")
    args = parser.parse_args()

    errors = check_layout(Path(args.root).resolve())
    if errors:
        print("Component layout violations:")
        for error in errors:
            print(f"  - {error}")
        return 1
    print("Component layout OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`;
}

export function renderArchitectureContractsTest(spec: ProjectInitSpec): string {
  const stackChecks =
    spec.stack === "typescript"
      ? [
          "def _iter_source_files(root: Path) -> Iterable[Path]:",
          '    yield from (root / "src").rglob("*.ts")',
          "",
          "def test_no_relative_imports_beyond_src() -> None:",
          '    """TS-исходники не импортируют за пределы src/ по относительным путям."""',
          '    for path in _iter_source_files(ROOT):',
          '        for match in re.findall(r\'from\\s+["\\\'](\\.[^"\']*)["\\\']\', path.read_text(encoding="utf-8")):',
          '            resolved = (path.parent / match).resolve()',
          "            assert str(resolved).startswith(str((ROOT / 'src').resolve())), (",
          '                f"{path}: import {match} выходит за пределы src/",',
          "            )",
        ]
      : spec.stack === "python"
        ? [
            "def test_no_multi_dot_relative_imports() -> None:",
            '    """Python-исходники не используют относительные импорты выше уровня пакета."""',
            '    for path in (ROOT / "src").rglob("*.py"):',
            '        text = path.read_text(encoding="utf-8")',
            '        assert not re.search(r"^\\s*from\\s+\\.{2,}", text, re.MULTILINE), (',
            '            f"{path}: относительный импорт с >1 точкой выходит за границы пакета",',
            "        )",
          ]
        : [
            "def test_go_packages_do_not_import_parent_paths() -> None:",
            '    """Go-пакеты не используют импорты через ../ (вне stdlib и объявленных зависимостей)."""',
            '    for path in list((ROOT / "internal").rglob("*.go")) + list((ROOT / "cmd").rglob("*.go")):',
            '        for match in re.findall(r"([^\\"]+)", path.read_text(encoding="utf-8")):',
            '            assert not match.startswith("../"), (',
            '                f"{path}: импорт через ../ запрещён",',
            "            )",
          ];

  const runtimeDataRule = [
    "def test_no_runtime_data_files_tracked() -> None:",
    '    """Runtime-данные ($AEGIS_DATA-файлы) не лежат в репозитории."""',
    "    forbidden = [\"*.db\", \"*.sqlite3\", \"*.jsonl\"]",
    "    for pattern in forbidden:",
    "        matches = [p for p in ROOT.rglob(pattern) if '.git' not in p.parts]",
    "        assert matches == [], f\"runtime-файлы в репозитории: {matches}\"",
    "",
  ];

  return `"""Гейт контрактов слоёв: правила импортов и гигиена репозитория.

Проверяет docs/architecture/repository-boundaries.md зонтика Aegis:
- импорты не выходят за границы src/ (внутри репозитория — свободно);
- runtime-данные (БД, дампы, .jsonl) не коммитятся;
- компонент потребляет внешние сервисы только по сети: relative-импорты
  на чужие репозитории (../../<repo>) запрещены всегда.

Запуск: python -m pytest tests/test_architecture_contracts.py -q
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

${stackChecks.join("\n")}

${runtimeDataRule.join("\n")}
def test_no_cross_repository_relative_imports() -> None:
    """Запрет сквозных relative-импортов на соседние репозитории (../../<repo>)."""
    for path in ROOT.rglob("*"):
        if path.suffix not in {".ts", ".py", ".go"} or ".git" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        assert not re.search(r"from\\s+[\\x22\\x27]\\.\\./\\.\\./", text), (
            f"{path}: относительный импорт на чужой репозиторий запрещён (сетевой контракт или shared-infra)"
        )
`;
}

export function renderContainerfile(spec: ProjectInitSpec): string {
  const image =
    spec.stack === "typescript"
      ? ["FROM node:22-alpine", "", "WORKDIR /app", "COPY package.json ./", "RUN npm install --omit=dev", "COPY src/ ./src/", "COPY tsconfig.json ./", ""]
      : spec.stack === "python"
        ? ["FROM python:3.12-slim", "", "WORKDIR /app", "COPY pyproject.toml README.md ./", "COPY src/ ./src/", "RUN pip install --no-cache-dir .", ""]
        : ["FROM golang:1.26-alpine AS build", "", "WORKDIR /src", "COPY go.mod ./", `COPY cmd/ ./cmd/`, "COPY internal/ ./internal/", `RUN CGO_ENABLED=0 go build -o /out/${spec.name} ./cmd/${spec.name}`, "", "FROM alpine:3.20", "", `COPY --from=build /out/${spec.name} /usr/local/bin/${spec.name}`, ""];

  const portLine = spec.port ? ["EXPOSE " + spec.port, ""] : [];
  const entry =
    spec.stack === "typescript"
      ? `CMD ["node", "--experimental-strip-types", "src/index.ts"]`
      : spec.stack === "python"
        ? `CMD ["python", "-m", "${toPythonPackageName(spec.name)}"]`
        : `CMD ["/usr/local/bin/${spec.name}"]`;

  return [
    `# Образ компонента ${spec.name}. Тег пиннингован; использование latest-тега запрещено (инвариант платформы).`,
    ...image,
    ...portLine,
    entry,
    "",
  ].join("\n");
}

export function renderMigrationsReadme(): string {
  return `# Migrations

Миграции схемы БД этого компонента. Компонент — единственный владелец своей схемы:
кросс-базовые SELECT-ы и shared-схемы с другими сервисами запрещены.

## Правила

- Файлы: \`NNNNN_<slug>.sql\`, применяются в лексикографическом порядке.
- Только **аддитивные** изменения: \`CREATE TABLE IF NOT EXISTS\`, \`ALTER TABLE ... ADD COLUMN IF NOT EXISTS\`,
  \`CREATE INDEX IF NOT EXISTS\`. Деструктивные операции — через отдельный ADR и ручной шаг.
- Каждая миграция идемпотентна: повторное применение не меняет результат.
- Рантайм-роль сервиса не имеет прав DDL; миграции выполняет отдельная роль до запуска сервисов.
- Не смешивать миграции чужих БД в этом каталоге.

## Применение

\`\`\`bash
psql "$DATABASE_URL" -f migrations/00001_init.sql
\`\`\`
`;
}

export function renderBotManifest(spec: ProjectInitSpec): string {
  return `# Манифест бота для run-worker (argus-bot).
# Сверить поля с актуальным контрактом run-worker перед первым запуском;
# расхождение контракта — повод для ADR, а не для тихого изменения формата.

name: ${spec.name}
category: ${spec.botCategory}
description: ${JSON.stringify(spec.description)}
entrypoint: ${spec.stack === "typescript" ? "src/index.ts" : spec.stack === "python" ? `src/${toPythonPackageName(spec.name)}/__main__.py` : `cmd/${spec.name}`}
`;
}
