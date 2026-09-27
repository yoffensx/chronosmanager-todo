import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";
import { hostControlTools } from "../packages/host-control/src/index.js";
import {
	detectQualityCommand,
	runSelfReflectiveGate,
} from "../packages/host-control/src/quality-gate.js";

test("quality-gate: авто-определение команды проверки для репозитория Node/pnpm", async () => {
	// Корень hephaestus-tools содержит package.json со скриптом test
	const workspace = path.resolve(import.meta.dirname, "..");
	const cmd = await detectQualityCommand(workspace);
	assert.ok(cmd.includes("pnpm test") || cmd.includes("make check"));
});

test("quality-gate: успешный прогон разрешает финализацию (canFinalize: true)", async () => {
	const mockExec: any = async () => ({
		stdout: "All 15 tests passed. Coverage: 98%",
		stderr: "",
	});

	const res = await runSelfReflectiveGate(
		{
			workspaceDir: "/app",
			command: "pnpm test",
		},
		mockExec,
	);

	assert.equal(res.passed, true);
	assert.equal(res.canFinalize, true);
	assert.equal(res.exitCode, 0);
	assert.ok(res.output.includes("15 tests passed"));
	assert.equal(res.reflectionAdvice, undefined);
});

test("quality-gate: при падении тестов блокирует закрытие подзадачи (canFinalize: false) и выдает рефлексивный совет", async () => {
	const mockExec: any = async () => {
		const err: any = new Error("Command failed: pnpm test");
		err.code = 1;
		err.stdout = "FAIL tests/logic.test.ts";
		err.stderr = "AssertionError: expected true to be false at line 42";
		throw err;
	};

	const res = await runSelfReflectiveGate(
		{
			workspaceDir: "/app",
			command: "pnpm test",
		},
		mockExec,
	);

	assert.equal(res.passed, false);
	assert.equal(
		res.canFinalize,
		false,
		"Запрещено закрывать задачу при упавших тестах",
	);
	assert.equal(res.exitCode, 1);
	assert.ok(res.output.includes("AssertionError"));
	assert.ok(res.reflectionAdvice?.includes("QUALITY GATE FAILED"));
	assert.ok(
		res.reflectionAdvice?.includes(
			"Категорически запрещено закрывать подзадачу",
		),
	);
});

test("quality-gate: инструмент host__quality_gate_run зарегистрирован в hostControlTools", () => {
	const tool = hostControlTools.find(
		(t) => t.name === "host__quality_gate_run",
	);
	assert.ok(tool, "host__quality_gate_run должен быть зарегистрирован");
	assert.deepEqual(tool.inputSchema.required, ["workspaceDir"]);
});
