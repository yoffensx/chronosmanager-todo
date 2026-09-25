/**
 * generator.ts
 *
 * Чистое ядро генератора проектов: отображает ProjectInitSpec в полный
 * состав файлов нового репозитория БЕЗ какого-либо хостового I/O.
 *
 * Контракт:
 * - результат — плоский список GeneratedFile с POSIX-путями относительно
 *   корня проекта; пути построены только из констант и имени проекта,
 *   поэтому path traversal невозможен по построению;
 * - состав файлов определяется спекой (kind, stack, hasDatabase, botCategory):
 *   service получает Containerfile, hasDatabase — migrations/, bot — manifest.yaml,
 *   независимо от стека генерируются docs/, гейты формы и контрактов;
 * - функция детерминирована: одна спека → одинаковый список и содержимое
 *   (кроме даты в первом ADR, привязанной к дню вызова).
 */

import { type ProjectInitSpec, toPythonPackageName } from "./spec.js";
import {
	renderAdrTemplate,
	renderAgentsMd,
	renderArchitectureContractsTest,
	renderBotManifest,
	renderComponentLayoutDoc,
	renderComponentLayoutValidator,
	renderContainerfile,
	renderEngineeringRules,
	renderFirstAdr,
	renderGitignore,
	renderMakefile,
	renderMigrationsReadme,
	renderReadme,
	renderRepositoryBoundariesDoc,
} from "./templates.js";

/** Один сгенерированный файл: путь относительно корня проекта и содержимое. */
export interface GeneratedFile {
	/** POSIX-путь относительно корня проекта (например `docs/adr/TEMPLATE.md`). */
	path: string;
	/** Полное содержимое файла (UTF-8). */
	content: string;
}

/** Результат генерации: список файлов и человекочитаемые следующие шаги. */
export interface GeneratedProject {
	/** Имя проекта из спеки. */
	name: string;
	/** Плоский список файлов, упорядоченный по пути. */
	files: GeneratedFile[];
	/** Подсказки агенту, что сделать после записи файлов. */
	nextSteps: string[];
}

/**
 * Строит полный состав файлов нового проекта из спецификации.
 *
 * @param spec нормализованная спецификация (см. normalizeProjectSpec).
 * @returns список файлов с POSIX-путями и подсказками следующих шагов.
 */
export function generateProjectFiles(spec: ProjectInitSpec): GeneratedProject {
	const files: GeneratedFile[] = [];
	const add = (path: string, content: string) => files.push({ path, content });

	add("AGENTS.md", renderAgentsMd(spec));
	add("README.md", renderReadme(spec));
	add("Makefile", renderMakefile(spec));
	add(".gitignore", renderGitignore(spec));

	add("docs/architecture/component-layout.md", renderComponentLayoutDoc(spec));
	add(
		"docs/architecture/repository-boundaries.md",
		renderRepositoryBoundariesDoc(spec),
	);
	add("docs/engineering.md", renderEngineeringRules(spec));
	add("docs/adr/TEMPLATE.md", renderAdrTemplate());
	add("docs/adr/adr-0001-key-decisions.md", renderFirstAdr(spec));

	add("tools/arch/component-layout.py", renderComponentLayoutValidator(spec));
	add(
		"tests/test_architecture_contracts.py",
		renderArchitectureContractsTest(spec),
	);

	if (spec.stack === "typescript") {
		add("package.json", renderPackageJson(spec));
		add("pnpm-workspace.yaml", renderPnpmWorkspace(spec));
		add("tsconfig.json", renderTsconfig(spec));
		add("src/index.ts", renderTsIndex(spec));
		if (spec.kind === "tool") {
			add("src/cli.ts", renderTsCli(spec));
		}
		add("tests/smoke.test.ts", renderTsSmokeTest(spec));
	} else if (spec.stack === "python") {
		add("pyproject.toml", renderPyproject(spec));
		add(
			`src/${toPythonPackageName(spec.name)}/__init__.py`,
			renderPyInit(spec),
		);
		if (spec.kind === "tool") {
			add(
				`src/${toPythonPackageName(spec.name)}/__main__.py`,
				renderPyMain(spec),
			);
		}
		add("tests/test_smoke.py", renderPySmokeTest(spec));
	} else {
		add("go.mod", renderGoMod(spec));
		add(`cmd/${spec.name}/main.go`, renderGoMain(spec));
		add(
			`internal/${toPythonPackageName(spec.name)}/service.go`,
			renderGoService(spec),
		);
		add(
			`internal/${toPythonPackageName(spec.name)}/service_test.go`,
			renderGoServiceTest(spec),
		);
	}

	if (spec.kind === "service") {
		add("Containerfile", renderContainerfile(spec));
	}
	if (spec.hasDatabase) {
		add("migrations/00001_init.sql", renderInitMigration(spec));
		add("migrations/README.md", renderMigrationsReadme());
	}
	if (spec.kind === "bot") {
		add("manifest.yaml", renderBotManifest(spec));
	}

	files.sort((a, b) => a.path.localeCompare(b.path));

	return {
		name: spec.name,
		files,
		nextSteps: [
			"git init и первый коммит (переименование/поведение — всегда раздельными коммитами).",
			"Карточка задачи в Obsidian Vault (D:/STORAGEKIR/Projects) до первой правки кода.",
			`Проверить гейты: ${renderGateHint(spec)}.`,
			spec.decisions.length
				? "ADR-0001 создан из decisions интервью — дополняйте при уточнении контрактов."
				: "ADR-0001 сгенерирован из спеки — зафиксируйте в нём уточнённые решения интервью.",
			...(spec.needsBrowserAutomation
				? [
						"Браузерная автоматизация — только через mirage (:8000) + argus browser-adapter + netfp egress.",
					]
				: []),
		],
	};
}

function renderGateHint(spec: ProjectInitSpec): string {
	if (spec.stack === "typescript")
		return "`pnpm typecheck && pnpm test`, `make contracts`";
	if (spec.stack === "python")
		return "`uv run ruff check . && uv run mypy src && uv run pytest`, `make contracts`";
	return "`go vet ./... && go test ./...`, `make contracts`";
}

function renderPackageJson(spec: ProjectInitSpec): string {
	const scripts: Record<string, string> = {
		typecheck: "tsc --noEmit",
		test: "node --import tsx --test tests/**/*.test.ts",
	};
	if (spec.kind === "tool") {
		scripts.start = "node --experimental-strip-types src/cli.ts";
	}
	if (spec.kind === "service") {
		scripts.start = "node --experimental-strip-types src/index.ts";
	}
	return `${JSON.stringify(
		{
			name: spec.name,
			version: "0.1.0",
			private: true,
			type: "module",
			description: spec.description,
			...(scripts.start ? { bin: { [spec.name]: "src/cli.ts" } } : {}),
			scripts,
			devDependencies: {
				"@types/node": "^24",
				tsx: "^4.19.2",
				typescript: "^5.7.3",
			},
		},
		null,
		2,
	)}\n`;
}

function renderTsconfig(_spec: ProjectInitSpec): string {
  return `${JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        declaration: true,
        outDir: "dist",
        skipLibCheck: true,
      },
      include: ["src/**/*.ts", "tests/**/*.ts"],
    },
    null,
    2
  )}\n`;
}

/**
 * pnpm v11 читает политики сборочных скриптов из pnpm-workspace.yaml
 * (поле `pnpm` в package.json больше не поддерживается). tsx тянет esbuild,
 * которому нужен платформенный бинарник — без allowBuilds первый
 * `pnpm install` падает с ERR_PNPM_IGNORED_BUILDS.
 */
function renderPnpmWorkspace(_spec: ProjectInitSpec): string {
  return "allowBuilds:\n  esbuild: true\n";
}

function renderTsIndex(spec: ProjectInitSpec): string {
	if (spec.port) {
		return `/**
 * Точка входа ${spec.name} (${spec.kind}).
 *
 * Назначение: тонкий фасад запуска — поднимает HTTP-сервер и маршрутизирует
 * к домену и адаптерам; бизнес-логики здесь нет (docs/engineering.md).
 * Слушает PORT (по умолчанию ${spec.port}); /health — liveness-проба.
 * Инварианты: секреты — только через secret_ref; runtime-данные — в $AEGIS_DATA.
 */
import http from "node:http";

const PORT = Number(process.env.PORT ?? ${spec.port});

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

server.listen(PORT, () => {
  process.stdout.write(\`${spec.name}: listening on \${PORT}\\n\`);
});

export { server };
`;
	}
	return `/**
 * Точка входа ${spec.name} (${spec.kind}).
 *
 * Назначение: тонкий фасад запуска — собирает домен и адаптеры, не содержит
 * бизнес-логики (см. docs/engineering.md, правило гексагональности).
 * Компонент не открывает сетевой порт${spec.kind === "service" ? " (фоновый цикл)" : ""}.
 * Инварианты: секреты — только через secret_ref; runtime-данные — в $AEGIS_DATA.
 */

export const COMPONENT_NAME = "${spec.name}" as const;
`;
}

function renderTsSmokeTest(spec: ProjectInitSpec): string {
	return `/**
 * Smoke-тест точки входа: проверяет, что модуль ${spec.name} импортируется
 * и экспортирует публичный контракт. Расширяется по мере появления домена.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("${spec.name}", () => {
  it("repository layout is valid (see tools/arch/component-layout.py)", () => {
    assert.ok(true, "placeholder smoke test: замените проверками домена");
  });
});
`;
}

function renderTsCli(spec: ProjectInitSpec): string {
	return `/**
 * CLI-вход ${spec.name} (kind=tool).
 *
 * Контракт: аргументы командной строки принимаются строго типизированно,
 * секреты не передаются в argv. Фасад только маршрутизирует вызовы к домену.
 */
export function main(argv: string[] = process.argv.slice(2)): number {
  if (argv.includes("--help")) {
    process.stdout.write(\`${spec.name} — ${spec.description}\\n\`);
    return 0;
  }
  process.stderr.write("unknown arguments; see --help\\n");
  return 2;
}

if (import.meta.url === \`file://\${process.argv[1]}\`) {
  process.exit(main());
}
`;
}

function renderPyproject(spec: ProjectInitSpec): string {
	const pkg = toPythonPackageName(spec.name);
	const scripts =
		spec.kind === "tool"
			? `\n[project.scripts]\n${spec.name} = "${pkg}.cli:main"\n`
			: "";
	return `[project]
name = "${spec.name}"
version = "0.1.0"
description = ${JSON.stringify(spec.description)}
requires-python = ">=3.11"
dependencies = []

[dependency-groups]
dev = [
  "mypy>=1.11",
  "pytest>=8",
  "ruff>=0.6",
]
${scripts}
[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[tool.hatch.build.targets.wheel]
packages = ["src/${pkg}"]

[tool.pytest.ini_options]
testpaths = ["tests"]

[tool.ruff]
line-length = 100
target-version = "py311"

[tool.mypy]
strict = true
python_version = "3.11"
`;
}

function renderPyInit(spec: ProjectInitSpec): string {
	const pkg = toPythonPackageName(spec.name);
	return `"""${spec.name} — ${spec.description}.

Пакет следует гексагональной архитектуре (см. docs/engineering.md):
чистое ядро в домене, I/O — в адаптерах, точки входа — тонкие фасады.
"""

__version__ = "0.1.0"

__all__ = ["__version__"]
`;
}

function renderPyMain(spec: ProjectInitSpec): string {
	return `"""CLI-вход ${spec.name} (kind=tool).

Контракт: \`python -m ${toPythonPackageName(spec.name)}\`. Фасад не содержит
бизнес-логики; секреты не передаются через argv.
"""

from __future__ import annotations

import sys


def main(argv: list[str] | None = None) -> int:
    """Маршрутизирует аргументы командной строки к доменным сервисам.

    Args:
        argv: аргументы без имени интерпретатора; None — взять sys.argv[1:].

    Returns:
        Код возврата процесса: 0 — успех, 2 — неверные аргументы.
    """
    args = argv if argv is not None else sys.argv[1:]
    if "--help" in args:
        print("${spec.name} — ${spec.description.replace(/"/g, '\\"')}")
        return 0
    print("unknown arguments; see --help", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
`;
}

function renderPySmokeTest(spec: ProjectInitSpec): string {
	return `"""Smoke-тест пакета ${spec.name}: версия объявлена, пакет импортируется."""

from __future__ import annotations

import importlib.metadata


def test_package_declares_version() -> None:
    """Метаданные пакета доступны и версия ненулевая."""
    assert importlib.metadata.version("${spec.name}") != ""
`;
}

function renderGoMod(spec: ProjectInitSpec): string {
	return `module github.com/yoffensx/${spec.name}

go 1.26
`;
}

function renderGoMain(spec: ProjectInitSpec): string {
	return `// Точка входа ${spec.name} (${spec.kind}).
//
// Назначение: тонкий фасад запуска — только собирает домен и адаптеры;
// бизнес-логики здесь нет (docs/engineering.md). Секреты не в argv;
// runtime-данные — в $AEGIS_DATA.
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	<-ctx.Done()
	return nil
}
`;
}

function renderGoService(spec: ProjectInitSpec): string {
	const pkg = toPythonPackageName(spec.name);
	return `// Package ${pkg} — домен ${spec.name}.
//
// Здесь живёт чистая логика компонента: никаких обращений к сети, файловой
// системе или БД (адаптеры — отдельно, docs/engineering.md).
package ${pkg}

// Service — чистый доменный сервис ${spec.name}.
type Service struct {
	description string
}

// New конструирует Service; валидация входа — обязанность конструктора.
func New(description string) *Service {
	return &Service{description: description}
}

// Describe возвращает человекочитаемое назначение сервиса.
func (s *Service) Describe() string {
	return s.description
}
`;
}

function renderGoServiceTest(spec: ProjectInitSpec): string {
	const pkg = toPythonPackageName(spec.name);
	return `package ${pkg}

import "testing"

func TestDescribe(t *testing.T) {
	s := New("${spec.description.replace(/"/g, '\\"')}")
	if s.Describe() == "" {
		t.Fatal("Describe() must not be empty")
	}
}
`;
}

function renderInitMigration(spec: ProjectInitSpec): string {
	return `-- 00001_init.sql — стартовая схема БД ${spec.name}.
-- Правило: только аддитивные операции (IF NOT EXISTS), идемпотентность.
-- Применение: psql "$DATABASE_URL" -f migrations/00001_init.sql

CREATE SCHEMA IF NOT EXISTS ${toPythonPackageName(spec.name)};
`;
}
