import assert from "node:assert";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import {
	AuditLogger,
	createHttpApp,
	type GatewayConfig,
	SkillsManager,
	SkillsStorage,
	UpstreamManager,
} from "@aegis/mcp-core";

describe("Client Setup & Endpoint Test", () => {
	const rootDir = process.cwd();
	const scriptPath = path.resolve(
		rootDir,
		"tools",
		"client-setup",
		"connect-client.py",
	);
	const cliPath = path.resolve(
		rootDir,
		"tools",
		"client-setup",
		"aegis_cli.py",
	);

	it("should have connect-client.py script in tools/client-setup", () => {
		assert.ok(fs.existsSync(scriptPath), "connect-client.py must exist");
		const stat = fs.statSync(scriptPath);
		assert.ok(stat.size > 500, "connect-client.py must not be empty");
	});

	it("should have aegis_cli.py script in tools/client-setup", () => {
		assert.ok(fs.existsSync(cliPath), "aegis_cli.py must exist");
		const stat = fs.statSync(cliPath);
		assert.ok(stat.size > 500, "aegis_cli.py must not be empty");
	});

	it("should execute connect-client.py --help cleanly and support --full", () => {
		const stdout = execFileSync(
			"python",
			["-X", "utf8", scriptPath, "--help"],
			{
				encoding: "utf-8",
			},
		);
		assert.ok(
			stdout.includes("Aegis Platform"),
			"Help must mention Aegis Platform",
		);
		assert.ok(stdout.includes("--server"), "Help must contain --server option");
		assert.ok(stdout.includes("--full"), "Help must contain --full option");
	});

	it("should execute aegis_cli.py --help cleanly with all platform subcommands", () => {
		const stdout = execFileSync("python", ["-X", "utf8", cliPath, "--help"], {
			encoding: "utf-8",
		});
		assert.ok(stdout.includes("aegis"), "Help must mention aegis");
		assert.ok(stdout.includes("ping"), "Help must contain ping command");
		assert.ok(stdout.includes("status"), "Help must contain status command");
		assert.ok(stdout.includes("exec"), "Help must contain exec command");
		assert.ok(stdout.includes("docker"), "Help must contain docker command");
		assert.ok(
			stdout.includes("choirboy"),
			"Help must contain choirboy command",
		);
		assert.ok(stdout.includes("skills"), "Help must contain skills command");
		assert.ok(stdout.includes("tools"), "Help must contain tools command");
	});

	it("should execute aegis_cli.py config without errors", () => {
		const stdout = execFileSync("python", ["-X", "utf8", cliPath, "config"], {
			encoding: "utf-8",
		});
		assert.ok(
			stdout.includes("Client Connection Profile"),
			"Config output must header",
		);
	});

	it("should serve connect-client.py and aegis_cli.py via Hono endpoints", async () => {
		const tempDir = path.join(os.tmpdir(), `test-gw-setup-${Date.now()}`);
		fs.mkdirSync(tempDir, { recursive: true });

		const config: GatewayConfig = {
			port: 8791,
			host: "localhost",
			apiToken: null,
			dataDir: tempDir,
			skillsDir: path.join(tempDir, "skills"),
			builtinSkillsDir: path.resolve(
				rootDir,
				"services",
				"dev-gateway",
				"builtin-skills",
			),
			serversConfigPath: path.resolve(
				rootDir,
				"services",
				"dev-gateway",
				"config",
				"servers.dev.json",
			),
			auditLogPath: path.join(tempDir, "audit.log"),
			logLevel: "error",
		};

		const auditLogger = new AuditLogger(config.auditLogPath);
		const skillsStorage = new SkillsStorage(
			config.skillsDir,
			config.builtinSkillsDir,
		);
		const skillsManager = new SkillsManager(skillsStorage, auditLogger);
		const upstreamManager = new UpstreamManager(
			config.serversConfigPath,
			auditLogger,
		);

		const app = createHttpApp(config, skillsManager, upstreamManager);

		// Mount /setup.py and /aegis.py identical to dev-gateway index.ts
		app.get("/setup.py", (c) => {
			if (fs.existsSync(scriptPath)) {
				const script = fs.readFileSync(scriptPath, "utf-8");
				return c.text(script, 200, {
					"Content-Type": "text/x-python; charset=utf-8",
				});
			}
			return c.text("Not found", 404);
		});

		app.get("/aegis.py", (c) => {
			if (fs.existsSync(cliPath)) {
				const script = fs.readFileSync(cliPath, "utf-8");
				return c.text(script, 200, {
					"Content-Type": "text/x-python; charset=utf-8",
				});
			}
			return c.text("Not found", 404);
		});

		const resSetup = await app.request("/setup.py");
		assert.strictEqual(resSetup.status, 200);
		const textSetup = await resSetup.text();
		assert.ok(
			textSetup.includes("connect-client.py"),
			"Served script must contain connect-client.py",
		);
		assert.ok(
			textSetup.includes("aegis-hephaestus"),
			"Served script must contain aegis-hephaestus",
		);

		const resAegis = await app.request("/aegis.py");
		assert.strictEqual(resAegis.status, 200);
		const textAegis = await resAegis.text();
		assert.ok(textAegis.includes("aegis"), "Served CLI must contain aegis");
		assert.ok(
			textAegis.includes("cmd_ping"),
			"Served CLI must contain cmd_ping",
		);

		// Cleanup
		fs.rmSync(tempDir, { recursive: true, force: true });
	});
});
