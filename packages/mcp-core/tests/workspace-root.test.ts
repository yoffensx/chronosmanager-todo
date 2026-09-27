/**
 * workspace-root.test.ts
 *
 * Юнит-тесты resolveWorkspaceRoot — резолвер корня aegis-workspace для
 * dev-фолбэков данных.
 *
 * Фиксируемые контракты:
 *  - env-алиасы (AEGIS_ROOT → AEGIS_PLATFORM_DIR → PLATFORM_ROOT) сильнее
 *    маркеров, алиас с несуществующим путём пропускается;
 *  - без env корень ищется по маркерам-соседям (sybil-recon | ops-meta)
 *    вверх по дереву от startDir — независимо от cwd процесса;
 *  - без маркеров корнем считается родитель ближайшего предка с .git
 *    (данные — рядом с репозиторием, не внутри исходников);
 *  - в вырожденном случае (нет ни .git, ни маркеров) результат лежит вне
 *    поддерева startDir.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { resolveWorkspaceRoot } from "../src/config/workspace-root.js";

const ALIAS_KEYS = [
	"AEGIS_ROOT",
	"AEGIS_PLATFORM_DIR",
	"PLATFORM_ROOT",
] as const;

/** Подменяет env-алиасы на время теста с гарантированным восстановлением. */
function withEnv(
	values: Record<string, string | undefined>,
	run: () => void,
): void {
	const saved = new Map(ALIAS_KEYS.map((key) => [key, process.env[key]]));
	try {
		for (const key of ALIAS_KEYS) {
			const value = values[key];
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		run();
	} finally {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

function makeTempDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "aegis-ws-"));
}

test("env-алиас сильнее маркеров; несуществующий алиас пропускается", () => {
	withEnv(
		{
			AEGIS_ROOT: undefined,
			AEGIS_PLATFORM_DIR: undefined,
			PLATFORM_ROOT: undefined,
		},
		() => {
			const workspace = makeTempDir();
			fs.mkdirSync(path.join(workspace, "ops-meta"), { recursive: true });
			const nested = path.join(workspace, "repo", "src");
			fs.mkdirSync(nested, { recursive: true });

			assert.equal(resolveWorkspaceRoot(nested), path.resolve(workspace));

			const aliasDir = makeTempDir();
			withEnv({ AEGIS_ROOT: aliasDir }, () => {
				assert.equal(resolveWorkspaceRoot(nested), path.resolve(aliasDir));
			});

			withEnv(
				{
					AEGIS_ROOT: path.join(os.tmpdir(), "aegis-ws-missing"),
					AEGIS_PLATFORM_DIR: aliasDir,
				},
				() => {
					assert.equal(resolveWorkspaceRoot(nested), path.resolve(aliasDir));
				},
			);
		},
	);
});

test("маркеры workspace (sybil-recon | ops-meta) ищутся вверх по дереву", () => {
	withEnv(
		{
			AEGIS_ROOT: undefined,
			AEGIS_PLATFORM_DIR: undefined,
			PLATFORM_ROOT: undefined,
		},
		() => {
			const workspace = makeTempDir();
			fs.mkdirSync(path.join(workspace, "ops-meta"), { recursive: true });
			const nested = path.join(workspace, "repo", "services", "svc", "src");
			fs.mkdirSync(nested, { recursive: true });
			assert.equal(resolveWorkspaceRoot(nested), path.resolve(workspace));
		},
	);
});

test("без маркеров: родитель ближайшего предка с .git — вне исходников", () => {
	withEnv(
		{
			AEGIS_ROOT: undefined,
			AEGIS_PLATFORM_DIR: undefined,
			PLATFORM_ROOT: undefined,
		},
		() => {
			const outside = makeTempDir();
			const repo = path.join(outside, "hephaestus-tools");
			const nested = path.join(repo, "packages", "pkg", "src");
			fs.mkdirSync(nested, { recursive: true });
			fs.mkdirSync(path.join(repo, ".git"));
			assert.equal(resolveWorkspaceRoot(nested), path.resolve(outside));
		},
	);
});
