/**
 * runner.ts — единственный адаптер I/O: запуск процесса с таймаутом.
 *
 * stdout/stderr собираются полностью (CLI стримит прогресс) — наружу отдаются
 * хвосты (index.ts обрезает). Секретов в argv нет: deploy.sh генерирует их
 * на хосте; env наследуется как есть.
 */

import { execFile } from "node:child_process";

export interface CommandResult {
	code: number;
	stdout: string;
	stderr: string;
}

export function runCommand(
	cmd: readonly string[],
	cwd: string,
	timeoutMs: number,
): Promise<CommandResult> {
	return new Promise((resolve) => {
		execFile(
			cmd[0],
			cmd.slice(1),
			{
				cwd,
				timeout: timeoutMs,
				maxBuffer: 16 * 1024 * 1024,
				windowsHide: true,
			},
			(error, stdout, stderr) => {
				const code =
					error &&
					typeof (error as NodeJS.ErrnoException & { code?: unknown }).code ===
						"number"
						? (error as unknown as { code: number }).code
						: error
							? 1
							: 0;
				resolve({
					code: typeof code === "number" ? code : 1,
					stdout: typeof stdout === "string" ? stdout : "",
					stderr: typeof stderr === "string" ? stderr : "",
				});
			},
		);
	});
}
