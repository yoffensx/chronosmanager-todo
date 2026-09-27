/**
 * Тесты builtin `gateway__demo_deploy`: валидация аргументов (чистое ядро),
 * сборка argv, структурный результат выполнения с fake-runner'ом
 * (реальный процесс не запускается).
 */

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import {
	demoDeployToolDefinition,
	executeDemoDeploy,
} from "../src/domain/tools/builtin/demo-deploy/index.js";
import {
	buildCommands,
	parseDemoArgs,
} from "../src/domain/tools/builtin/demo-deploy/spec.js";

const OPS = path.resolve("/tmp/ops-meta");

const baseArgs = { action: "pack" as const, opsMetaDir: OPS };

describe("demo_deploy: определение", () => {
	it("зарегистрировано под обоими именами", () => {
		assert.equal(demoDeployToolDefinition.name, "gateway__demo_deploy");
		assert.equal(demoDeployToolDefinition.originalName, "demo_deploy");
		assert.equal(demoDeployToolDefinition.category, "process");
	});
});

describe("demo_deploy: валидация аргументов", () => {
	it("ошибка без action", () => {
		assert.throws(() => parseDemoArgs({}), /action/);
	});

	it("ошибка с неизвестным action", () => {
		assert.throws(() => parseDemoArgs({ action: "destroy" }), /action/);
	});

	it("pack без opsMetaDir — ошибка с подсказкой про env", () => {
		delete process.env.AEGIS_OPS_META_DIR;
		assert.throws(
			() => parseDemoArgs({ action: "pack" }),
			/AEGIS_OPS_META_DIR/,
		);
	});

	it("pack: env fallback для opsMetaDir", () => {
		process.env.AEGIS_OPS_META_DIR = OPS;
		const args = parseDemoArgs({ action: "pack" });
		assert.equal(args.action, "pack");
		assert.equal(args.opsMetaDir, OPS);
		delete process.env.AEGIS_OPS_META_DIR;
	});

	it("deploy без hosts — ошибка", () => {
		assert.throws(
			() => parseDemoArgs({ ...baseArgs, action: "deploy" }),
			/hosts/,
		);
	});

	it("deploy с пустой строкой в hosts — ошибка", () => {
		assert.throws(
			() => parseDemoArgs({ ...baseArgs, action: "deploy", hosts: [""] }),
			/hosts/,
		);
	});
});

describe("demo_deploy: сборка команд", () => {
	it("pack — одна команда bash pack.sh", () => {
		const cmds = buildCommands(parseDemoArgs({ ...baseArgs }));
		assert.equal(cmds.length, 1);
		assert.equal(cmds[0][0], "bash");
		assert.ok(cmds[0][1]!.endsWith("pack.sh"));
	});

	it("deploy — pack + (scp, ssh) на каждый хост; skipPack убирает pack", () => {
		const withPack = buildCommands(
			parseDemoArgs({
				...baseArgs,
				action: "deploy",
				hosts: ["root@h1", "root@h2"],
			}),
		);
		assert.equal(withPack.length, 5); // pack + 2×(scp+ssh)
		assert.equal(withPack[0]![0], "bash");
		assert.equal(withPack[1]![0], "scp");
		assert.equal(withPack[2]![0], "ssh");
		assert.ok(withPack[2]!.at(-1)!.includes("./deploy.sh"));

		const skip = buildCommands(
			parseDemoArgs({
				...baseArgs,
				action: "deploy",
				hosts: ["root@h1"],
				skipPack: true,
			}),
		);
		assert.equal(skip.length, 2);
		assert.equal(skip[0]![0], "scp");
	});

	it("identity попадает в ssh/scp, секретов в argv нет", () => {
		const cmds = buildCommands(
			parseDemoArgs({
				...baseArgs,
				action: "deploy",
				hosts: ["root@h1"],
				identity: "/keys/id",
				skipPack: true,
			}),
		);
		const flat = cmds.flat().join(" ");
		assert.ok(flat.includes("-i /keys/id"));
		assert.ok(!/[A-Za-z0-9_]{32,}/.test(flat.replace("/keys/id", "")));
	});
});

describe("demo_deploy: выполнение (fake runner)", () => {
	it("успех — ok:true и шаги по порядку", async () => {
		const seen: string[][] = [];
		const res = await executeDemoDeploy(
			{ ...baseArgs, action: "deploy", hosts: ["root@h1"], skipPack: true },
			async (cmd) => {
				seen.push([...cmd]);
				return { code: 0, stdout: "ok", stderr: "" };
			},
		);
		assert.equal(res.isError, undefined);
		const parsed = JSON.parse(res.content[0]!.text ?? "{}") as {
			ok: boolean;
			steps: unknown[];
		};
		assert.equal(parsed.ok, true);
		assert.equal(parsed.steps.length, 2);
		assert.equal(seen.length, 2);
	});

	it("неудача шага — isError:true с failedStep, цепочка остановлена", async () => {
		const seen: string[][] = [];
		const res = await executeDemoDeploy(
			{ ...baseArgs, action: "deploy", hosts: ["root@h1"], skipPack: true },
			async (cmd) => {
				seen.push([...cmd]);
				return cmd[0] === "scp"
					? { code: 255, stdout: "", stderr: "ssh: connect refused" }
					: { code: 0, stdout: "ok", stderr: "" };
			},
		);
		assert.equal(res.isError, true);
		const parsed = JSON.parse(res.content[0]!.text ?? "{}") as {
			ok: boolean;
			failedStep: { exitCode: number };
			steps: unknown[];
		};
		assert.equal(parsed.ok, false);
		assert.equal(parsed.failedStep.exitCode, 255);
		assert.equal(parsed.steps.length, 1); // ssh не запускался
		assert.equal(seen.length, 1);
	});
});
