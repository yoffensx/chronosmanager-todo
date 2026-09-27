/**
 * index.ts
 *
 * MCP-инструмент `gateway__demo_deploy` — деплой демонстрационного стенда
 * sybil-recon + netfp (+ behemoth) на временные серверы.
 *
 * Назначение: AI-агент одной командой собирает бандл (`aegis demo pack`) и
 * разворачивает его по SSH на перечисленные хосты (`aegis demo deploy`),
 * не запуская шаги руками. Исполнитель — `aegis` CLI (ops-meta): единственный
 * SSOT деплоя платформы; инструмент лишь валидирует аргументы и стримит
 * результат. Инвариант №12 (скан-трафик только через netfp) соблюдается
 * самим deploy.sh — он провижинит TUNNEL_RUNNER_TOKEN и печатает ручные
 * шаги владельца (exit-конфиг + egress-сессия).
 *
 * Разделение ответственности (гексагональность): валидация и сборка команд —
 * чистое ядро (этот файл), запуск процесса — единственный адаптер (runner.ts).
 */

import type { ToolDefinition, ToolExecutionResult } from "../../types.js";
import { runCommand } from "./runner.js";
import { buildCommands, type DemoDeployArgs, parseDemoArgs } from "./spec.js";

export const DEMO_DEPLOY_TIMEOUT_MS = 15 * 60 * 1000;

export const demoDeployToolDefinition: ToolDefinition = {
	name: "gateway__demo_deploy",
	originalName: "demo_deploy",
	serverName: "mcp-gateway-internal",
	category: "process",
	description:
		"Деплой demo-стенда sybil-recon + netfp (+ behemoth) на временные серверы. action=pack — собрать бандл (образы+схемы+скрипты) локально; action=deploy — собрать (если не --skip-pack) и развернуть по SSH на перечисленные хосты (scp + ssh ./deploy.sh: Postgres+схемы, NATS, netfp node-plane с провижинингом TUNNEL_RUNNER_TOKEN, sybil-сервисы, health-smoke). Требует uv и SSH-доступ к хостам; exit-конфиг владельца и egress-сессия — ручные шаги (инструкция печатается deploy.sh).",
	inputSchema: {
		type: "object",
		properties: {
			action: {
				type: "string",
				enum: ["pack", "deploy"],
				description:
					"pack — только сборка бандла; deploy — сборка + деплой по SSH",
			},
			hosts: {
				type: "array",
				items: { type: "string" },
				description:
					"Цели SSH вида user@host (для action=deploy, минимум одна). SSH-алиасы ~/.ssh/config допустимы",
			},
			opsMetaDir: {
				type: "string",
				description:
					"Абсолютный путь к каталогу ops-meta (по умолчанию — env AEGIS_OPS_META_DIR; иначе ошибка с подсказкой)",
			},
			identity: {
				type: "string",
				description: "Путь к SSH-ключу (опционально; иначе дефолтный агент)",
			},
			skipPack: {
				type: "boolean",
				description:
					"Не пересобирать бандл (ожидается готовый deploy/demo/dist/sybil-demo.tar.gz)",
			},
		},
		required: ["action"],
	},
};

export type DemoCommandRunner = (
	cmd: readonly string[],
	cwd: string,
	timeoutMs: number,
) => Promise<{ code: number; stdout: string; stderr: string }>;

const STDOUT_TAIL = 4000;

function tail(text: string): string {
	const trimmed = text.trim();
	return trimmed.length > STDOUT_TAIL
		? `…${trimmed.slice(-STDOUT_TAIL)}`
		: trimmed;
}

export async function executeDemoDeploy(
	rawArgs: Record<string, unknown>,
	runner: DemoCommandRunner = runCommand,
): Promise<ToolExecutionResult> {
	const args: DemoDeployArgs = parseDemoArgs(rawArgs);
	const commands = buildCommands(args);
	const steps: Array<{
		command: string[];
		code: number;
		stdout: string;
		stderr: string;
	}> = [];

	for (const cmd of commands) {
		const res = await runner(cmd, args.opsMetaDir, DEMO_DEPLOY_TIMEOUT_MS);
		steps.push({
			command: cmd,
			code: res.code,
			stdout: tail(res.stdout),
			stderr: tail(res.stderr),
		});
		if (res.code !== 0) {
			return {
				content: [
					{
						type: "text",
						text: JSON.stringify(
							{
								ok: false,
								failedStep: { command: cmd, exitCode: res.code },
								steps,
							},
							null,
							2,
						),
					},
				],
				isError: true,
			};
		}
	}

	return {
		content: [
			{
				type: "text",
				text: JSON.stringify({ ok: true, steps }, null, 2),
			},
		],
	};
}
