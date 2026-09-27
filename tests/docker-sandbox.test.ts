import assert from "node:assert/strict";
import { test } from "node:test";
import {
	buildDockerSandboxCommand,
	DEFAULT_SANDBOX_IMAGE,
	normalizeMountPath,
} from "../packages/host-control/src/docker-sandbox.js";
import { hostControlTools } from "../packages/host-control/src/index.js";

test("docker-sandbox: normalizeMountPath преобразует пути Windows и POSIX", () => {
	const winPath = "C:\\Projects\\repo\\submodule";
	const normalizedWin = normalizeMountPath(winPath);
	assert.equal(normalizedWin, "/c/Projects/repo/submodule");

	const posixPath = "/opt/aegis/data/workspace";
	const normalizedPosix = normalizeMountPath(posixPath);
	assert.equal(normalizedPosix, "/opt/aegis/data/workspace");
});

test("docker-sandbox: buildDockerSandboxCommand формирует безопасную команду изоляции", () => {
	const cmd = buildDockerSandboxCommand("pnpm test", {
		workspaceDir: "D:\\git\\aegis-platform",
		network: "none",
	});

	assert.equal(cmd.image, DEFAULT_SANDBOX_IMAGE);
	assert.ok(cmd.dockerCommand.startsWith("docker run --rm"));
	assert.ok(
		cmd.dockerCommand.includes('-v "/d/git/aegis-platform:/workspace"'),
	);
	assert.ok(cmd.dockerCommand.includes("-w /workspace"));
	assert.ok(cmd.dockerCommand.includes("--net=none"));
	assert.ok(cmd.dockerCommand.includes("--memory=1g"));
	assert.ok(cmd.dockerCommand.includes('sh -c "pnpm test"'));
});

test("docker-sandbox: кастомный образ, переменные окружения и экранирование кавычек", () => {
	const cmd = buildDockerSandboxCommand('echo "Hello World"', {
		workspaceDir: "/app",
		image: "python:3.11-alpine",
		network: "bridge",
		env: { CI: "true", NODE_ENV: "test" },
		readOnlyRoot: true,
	});

	assert.equal(cmd.image, "python:3.11-alpine");
	assert.ok(cmd.dockerCommand.includes("--read-only"));
	assert.ok(cmd.dockerCommand.includes("--net=bridge"));
	assert.ok(cmd.dockerCommand.includes('-e CI="true"'));
	assert.ok(cmd.dockerCommand.includes('-e NODE_ENV="test"'));
	assert.ok(cmd.dockerCommand.includes('sh -c "echo \\"Hello World\\""'));
});

test("docker-sandbox: инструменты host__sandbox_exec и host__bash_exec зарегистрированы с параметрами песочницы", () => {
	const sandboxTool = hostControlTools.find(
		(t) => t.name === "host__sandbox_exec",
	);
	assert.ok(
		sandboxTool,
		"host__sandbox_exec должен быть в списке инструментов",
	);
	assert.deepEqual(sandboxTool.inputSchema.required, [
		"command",
		"workspaceDir",
	]);

	const bashTool = hostControlTools.find((t) => t.name === "host__bash_exec");
	assert.ok(bashTool, "host__bash_exec должен существовать");
	assert.ok(
		bashTool.inputSchema.properties.useSandbox,
		"useSandbox параметр должен быть доступен",
	);
	assert.ok(
		bashTool.inputSchema.properties.sandboxImage,
		"sandboxImage параметр должен быть доступен",
	);
});
