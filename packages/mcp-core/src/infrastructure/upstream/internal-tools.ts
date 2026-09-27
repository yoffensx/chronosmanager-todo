/**
 * internal-tools.ts
 *
 * Реестр встроенных инструментов гейтвея (serverName `mcp-gateway-internal`):
 * регистрация определений в общем кэше инструментов и диспетчеризация
 * выполнения. Инструменты доступны сразу, до подключения upstream'ов.
 *
 * search_tools / call_tool работают против фасада гейтвея (список и вызов
 * инструментов поверх всего менеджера), остальные — самодостаточные функции.
 */

import type { AuditLogger } from "../../domain/audit/logger.js";
import {
	adrCreateToolDefinition,
	executeAdrCreate,
} from "../../domain/tools/builtin/adr-generator.js";
import {
	changelogToolDefinition,
	executeChangelog,
} from "../../domain/tools/builtin/changelog/index.js";
import {
	codeSkeletonToolDefinition,
	executeCodeSkeleton,
} from "../../domain/tools/builtin/code-skeleton.js";
import {
	contextResolverToolDefinition,
	executeGetContext,
} from "../../domain/tools/builtin/context-resolver.js";
import {
	diffReviewToolDefinition,
	executeDiffReview,
} from "../../domain/tools/builtin/diff-review/index.js";
import {
	demoDeployToolDefinition,
	executeDemoDeploy,
} from "../../domain/tools/builtin/demo-deploy/index.js";
import {
	executeMigrationAudit,
	migrationAuditToolDefinition,
} from "../../domain/tools/builtin/migration-audit/index.js";
import {
	executeProjectInit,
	projectInitToolDefinition,
} from "../../domain/tools/builtin/project-init/index.js";
import {
	executePromptEnhance,
	promptEnhanceToolDefinition,
} from "../../domain/tools/builtin/prompt-enhancer.js";
import {
	executeRepoMap,
	repoMapToolDefinition,
} from "../../domain/tools/builtin/repo-map/index.js";
import {
	executeSyncRulesTool,
	syncRulesToolDefinition,
} from "../../domain/tools/builtin/sync-rules.js";
import {
	callToolProxyDefinition,
	executeCallToolProxy,
	executeSearchTools,
	searchToolsDefinition,
} from "../../domain/tools/builtin/tool-search.js";
import type {
	ToolDefinition,
	ToolExecutionResult,
} from "../../domain/tools/types.js";

/** Минимальная поверхность менеджера, нужная прокси-инструментам. */
export interface GatewayFacade {
	listTools(categories?: string[]): ToolDefinition[];
	executeTool(
		toolName: string,
		args?: Record<string, unknown>,
	): Promise<ToolExecutionResult>;
}

const INTERNAL_TOOLS: readonly ToolDefinition[] = [
	promptEnhanceToolDefinition,
	contextResolverToolDefinition,
	searchToolsDefinition,
	callToolProxyDefinition,
	codeSkeletonToolDefinition,
	adrCreateToolDefinition,
	syncRulesToolDefinition,
	projectInitToolDefinition,
	demoDeployToolDefinition,
	repoMapToolDefinition,
	changelogToolDefinition,
	diffReviewToolDefinition,
	migrationAuditToolDefinition,
];

export type CustomToolHandler = (
	args: Record<string, unknown>,
	gateway: GatewayFacade,
) => Promise<ToolExecutionResult> | ToolExecutionResult;

interface CustomToolEntry {
	definition: ToolDefinition;
	handler: CustomToolHandler;
}

export class InternalToolRegistry {
	private readonly customTools: Map<string, CustomToolEntry> = new Map();

	/** Регистрирует кастомный инструмент в реестре внутренних инструментов */
	registerCustomTool(
		definition: ToolDefinition,
		handler: CustomToolHandler,
	): void {
		this.customTools.set(definition.name, { definition, handler });
		if (
			definition.originalName &&
			definition.originalName !== definition.name
		) {
			this.customTools.set(definition.originalName, { definition, handler });
		}
	}

	/** Проверяет, зарегистрирован ли инструмент как внутренний */
	has(toolName: string): boolean {
		return (
			INTERNAL_TOOLS.some(
				(t) => t.name === toolName || t.originalName === toolName,
			) || this.customTools.has(toolName)
		);
	}

	/** Регистрирует все встроенные и кастомные инструменты под обоими именами (name и originalName). */
	registerInto(toolsCache: Map<string, ToolDefinition>): void {
		for (const tool of INTERNAL_TOOLS) {
			toolsCache.set(tool.name, tool);
			toolsCache.set(tool.originalName, tool);
		}
		for (const [name, entry] of this.customTools.entries()) {
			toolsCache.set(name, entry.definition);
		}
	}

	/**
	 * Выполняет встроенный инструмент и пишет событие аудита.
	 *
	 * @throws Ошибка для неизвестного имени или от самого инструмента.
	 */
	async execute(
		tool: ToolDefinition,
		args: Record<string, unknown>,
		gateway: GatewayFacade,
		auditLogger: AuditLogger,
	): Promise<ToolExecutionResult> {
		const startTime = Date.now();
		try {
			let result: ToolExecutionResult;
			if (this.customTools.has(tool.name)) {
				result = await this.customTools.get(tool.name)!.handler(args, gateway);
			} else if (this.customTools.has(tool.originalName)) {
				result = await this.customTools
					.get(tool.originalName)!
					.handler(args, gateway);
			} else if (tool.originalName === "prompt_enhance") {
				result = executePromptEnhance(args);
			} else if (tool.originalName === "get_context") {
				result = executeGetContext(args);
			} else if (tool.originalName === "search_tools") {
				result = executeSearchTools(gateway, args);
			} else if (tool.originalName === "call_tool") {
				result = await executeCallToolProxy(gateway, args);
			} else if (tool.originalName === "code_skeleton") {
				result = executeCodeSkeleton(args);
			} else if (tool.originalName === "adr_create") {
				result = executeAdrCreate(args);
			} else if (tool.originalName === "sync_rules") {
				result = executeSyncRulesTool(args);
			} else if (tool.originalName === "project_init") {
				result = executeProjectInit(args);
			} else if (tool.originalName === "demo_deploy") {
				result = await executeDemoDeploy(args);
			} else if (tool.originalName === "repo_map") {
				result = executeRepoMap(args);
			} else if (tool.originalName === "changelog") {
				result = executeChangelog(args);
			} else if (tool.originalName === "diff_review") {
				result = await executeDiffReview(args);
			} else if (tool.originalName === "migration_audit") {
				result = executeMigrationAudit(args);
			} else {
				throw new Error(`Unknown internal tool: ${tool.originalName}`);
			}

			const durationMs = Date.now() - startTime;
			auditLogger.log({
				action: "tool_call",
				target: tool.name,
				status: "success",
				durationMs,
				details: {
					server: "mcp-gateway-internal",
					originalName: tool.originalName,
				},
			});

			return result;
		} catch (err: unknown) {
			const durationMs = Date.now() - startTime;
			const errorMsg = err instanceof Error ? err.message : String(err);
			auditLogger.log({
				action: "tool_call",
				target: tool.name,
				status: "error",
				durationMs,
				error: errorMsg,
				details: {
					server: "mcp-gateway-internal",
					originalName: tool.originalName,
				},
			});
			throw err;
		}
	}
}
