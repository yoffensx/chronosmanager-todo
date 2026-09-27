/**
 * spec.ts — чистое ядро: валидация аргументов и сборка argv для `aegis demo`.
 *
 * Без I/O: ничего не запускает, только превращает сырые аргументы инструмента
 * в валидированную структуру и последовательность команд. Запуск — runner.ts.
 */

import path from "node:path";

export interface DemoDeployArgs {
	action: "pack" | "deploy";
	/** Абсолютный путь к каталогу ops-meta (проверяется на существование runner'ом). */
	opsMetaDir: string;
	hosts: string[];
	identity: string;
	skipPack: boolean;
}

export class DemoArgsError extends Error {}

function requireString(value: unknown, field: string, fallback = ""): string {
	if (value === undefined || value === null) {
		if (fallback) {
			return fallback;
		}
		throw new DemoArgsError(`Аргумент '${field}' обязателен`);
	}
	if (typeof value !== "string" || value.trim() === "") {
		throw new DemoArgsError(`Аргумент '${field}' должен быть непустой строкой`);
	}
	return value.trim();
}

export function parseDemoArgs(raw: Record<string, unknown>): DemoDeployArgs {
	const action = raw.action;
	if (action !== "pack" && action !== "deploy") {
		throw new DemoArgsError(
			"Аргумент 'action' должен быть 'pack' или 'deploy'",
		);
	}

	const opsMetaDirRaw =
		typeof raw.opsMetaDir === "string" && raw.opsMetaDir.trim() !== ""
			? raw.opsMetaDir.trim()
			: (process.env.AEGIS_OPS_META_DIR ?? "");
	if (opsMetaDirRaw === "") {
		throw new DemoArgsError(
			"Не задан каталог ops-meta: передайте 'opsMetaDir' или установите env AEGIS_OPS_META_DIR",
		);
	}
	const opsMetaDir = path.resolve(opsMetaDirRaw);

	let hosts: string[] = [];
	if (action === "deploy") {
		if (!Array.isArray(raw.hosts) || raw.hosts.length === 0) {
			throw new DemoArgsError(
				"Для action=deploy нужен непустой массив 'hosts' (user@host)",
			);
		}
		hosts = raw.hosts.map((h) => {
			if (typeof h !== "string" || h.trim() === "") {
				throw new DemoArgsError(
					"Элементы 'hosts' — непустые строки вида user@host",
				);
			}
			return h.trim();
		});
	}

	const identity =
		typeof raw.identity === "string" && raw.identity.trim() !== ""
			? raw.identity.trim()
			: "";
	const skipPack = raw.skipPack === true;

	return { action, opsMetaDir, hosts, identity, skipPack };
}

/** Путь к каталогу demo-бандла внутри ops-meta. */
export function demoDir(opsMetaDir: string): string {
	return path.join(opsMetaDir, "deploy", "demo");
}

/**
 * Последовательность команд деплоя: pack (если не skipPack) → на каждый хост
 * scp бандла + ssh запуск deploy.sh. Секретов в argv нет — они генерируются
 * deploy.sh на хосте.
 */
export function buildCommands(args: DemoDeployArgs): string[][] {
	const demo = demoDir(args.opsMetaDir);
	const dist = path.join(demo, "dist");
	const bundle = path.join(dist, "sybil-demo.tar.gz");
	const sshOpts = [
		"-o",
		"StrictHostKeyChecking=accept-new",
		...(args.identity ? ["-i", args.identity] : []),
	];

	const cmds: string[][] = [];
	if (!args.skipPack) {
		cmds.push(["bash", path.join(demo, "pack.sh")]);
	}
	for (const host of args.hosts) {
		const remoteDir = `/tmp/aegis-demo-${host.replace(/[@:]/g, "_")}`;
		cmds.push(["scp", ...sshOpts, bundle, `${host}:${remoteDir}.tar.gz`]);
		cmds.push([
			"ssh",
			...sshOpts,
			host,
			`mkdir -p ${remoteDir} && tar xzf ${remoteDir}.tar.gz -C ${remoteDir} --strip-components=1 && cd ${remoteDir} && ./deploy.sh`,
		]);
	}
	return cmds;
}
