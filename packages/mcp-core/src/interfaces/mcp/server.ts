import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
	CallToolRequestSchema,
	type CallToolResult,
	GetPromptRequestSchema,
	ListPromptsRequestSchema,
	ListResourcesRequestSchema,
	ListToolsRequestSchema,
	ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { SkillsManager } from "../../domain/skills/manager.js";
import type { UpstreamManager } from "../../infrastructure/upstream/manager.js";

export function createMcpServer(
	skillsManager: SkillsManager,
	upstreamManager: UpstreamManager,
	categoryFilter?: string[],
	options: { enablePrompts?: boolean } = {},
): Server {
	const enablePrompts = options.enablePrompts ?? true;
	const capabilities: Record<string, unknown> = {
		tools: {},
		resources: {},
	};
	if (enablePrompts) {
		capabilities.prompts = {};
	}

	const server = new Server(
		{
			name: "aegis-mcp-gateway",
			version: "0.1.0",
		},
		{
			capabilities,
		},
	);

	// 1. Prompts (Skills as Prompts) - only if enabled
	if (enablePrompts) {
		server.setRequestHandler(ListPromptsRequestSchema, async () => {
			const skills = skillsManager.listSkills();
			return {
				prompts: skills.map((s) => ({
					name: s.metadata.name,
					description: s.metadata.description || s.metadata.title,
					arguments: s.metadata.parameters.map((p) => ({
						name: p.name,
						description: p.description,
						required: p.required,
					})),
				})),
			};
		});

		server.setRequestHandler(GetPromptRequestSchema, async (request) => {
			const skillName = request.params.name;
			const skill = skillsManager.getSkill(skillName);

			if (!skill) {
				throw new Error(`Skill "${skillName}" not found in MCP Gateway.`);
			}

			const userArgs =
				(request.params.arguments as Record<string, string>) || {};
			return skillsManager.formatSkillForMcpPrompt(skill, userArgs);
		});
	}

	// 2. Tools (Aggregated from Upstream MCP Servers, filtered by category if requested)
	server.setRequestHandler(ListToolsRequestSchema, async () => {
		const tools = upstreamManager.listTools(categoryFilter);
		return {
			tools: tools.map((t) => ({
				name: t.name,
				description: t.description,
				inputSchema: t.inputSchema,
			})),
		};
	});

	server.setRequestHandler(
		CallToolRequestSchema,
		async (request): Promise<CallToolResult> => {
			const { name, arguments: args } = request.params;
			const result = await upstreamManager.executeTool(
				name,
				(args as Record<string, unknown>) || {},
			);
			return {
				content: (result.content as CallToolResult["content"]) || [],
				isError: result.isError,
			};
		},
	);

	// 3. Resources (Read skill markdown contents)
	server.setRequestHandler(ListResourcesRequestSchema, async () => {
		const skills = skillsManager.listSkills();
		return {
			resources: skills.map((s) => ({
				uri: `skill://${s.metadata.name}`,
				name: s.metadata.title || s.metadata.name,
				description: s.metadata.description,
				mimeType: "text/markdown",
			})),
		};
	});

	server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
		const uri = request.params.uri;
		const match = /^skill:\/\/(.+)$/.exec(uri);

		if (!match) {
			throw new Error(`Invalid resource URI: ${uri}`);
		}

		const skillName = match[1];
		const skill = skillsManager.getSkill(skillName);

		if (!skill) {
			throw new Error(`Skill resource "${skillName}" not found.`);
		}

		return {
			contents: [
				{
					uri,
					mimeType: "text/markdown",
					text: skill.instructions,
				},
			],
		};
	});

	return server;
}
