import type { Plugin } from "@opencode-ai/plugin";
import { spawnSync } from "child_process";
import path from "path";

// Единый универсальный раннер Plan Keeper: резолвинг vault, выбор активной
// задачи и рендер баннера инкапсулированы в adapters/common/plan_keeper_cli.py.
const RUNNER_PATH = path.resolve(
	__dirname,
	"../../adapters/common/plan_keeper_cli.py",
);

export const PlanKeeperPlugin: Plugin = async () => {
	// Резолв интерпретатора: явный env → python3 → python (кросс-платформенно).
	// Отсутствие бинарника (ENOENT) — переход к следующему кандидату; иная
	// ошибка раннера — fail-open (пустая строка), не блокирует чат.
	const getCandidates = (): string[] =>
		[process.env.PLAN_KEEPER_PYTHON, "python3", "python"].filter(
			(candidate): candidate is string => Boolean(candidate),
		);

	const getStickyPlan = (cwd?: string): string => {
		const args = ["-X", "utf8", RUNNER_PATH, "--format", "plain"];
		if (cwd) {
			args.push("--cwd", cwd);
		}
		for (const pythonBin of getCandidates()) {
			try {
				const result = spawnSync(pythonBin, args, {
					encoding: "utf8",
					timeout: 3000,
					windowsHide: true,
				});
				if (result.error && result.error.code === "ENOENT") {
					continue;
				}
				if (result.status === 0 && result.stdout) {
					return result.stdout.trim();
				}
				return "";
			} catch {}
		}
		return "";
	};

	return {
		"experimental.chat.system.transform": async (input, output) => {
			try {
				if (!Array.isArray(output.system)) return;
				const stickyPlan = getStickyPlan(process.cwd());
				if (stickyPlan) {
					// Avoid duplicate injection if already present
					if (
						!output.system.some(
							(s) =>
								typeof s === "string" && s.includes("[STICKY PLAN ENFORCEMENT"),
						)
					) {
						output.system.push(stickyPlan);
					}
				}
			} catch {
				// fail-open
			}
		},

		"experimental.session.compacting": async (_input, output) => {
			try {
				if (!Array.isArray(output.context)) return;
				const stickyPlan = getStickyPlan(process.cwd());
				if (stickyPlan) {
					output.context.push(stickyPlan);
				}
			} catch {
				// fail-open
			}
		},
	};
};

export default PlanKeeperPlugin;
