import { join } from "node:path";
import type {
	CreateAgentSessionOptions,
	ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { createDesignTools } from "../design/tools/pi-design-tools.ts";
import type { AgentRequest } from "./agent-runtime.ts";
import { appendTool } from "./append.ts";
import { createAskTool } from "./ask-tool.ts";
import {
	type BrowserPreview,
	browserPrefix,
	browserTools,
	playwrightMcpServer,
} from "./browser-mcp.ts";
import { diagnoseTool } from "./diagnose.ts";
import { registerEdit } from "./edit.ts";
import { formatHtmlTool } from "./format-html.ts";
import { importAssetTool } from "./import-asset.ts";
import { selectMcpServers } from "./mcp-servers.ts";
import { type ModelConfig, resolveModel } from "./model-registry.ts";
import { registerDesignReads, textTool } from "./text-tools.ts";
import { workspaceGuard } from "./workspace-guard.ts";

export const READ_TOOLS: ReadonlySet<string> = new Set([
	"read",
	"grep",
	"ls",
	"find",
	"text",
	"diagnose",
]);
export interface PiRuntimeOptions {
	/** Working directory, which decides project-level resource discovery. Defaults to process.cwd(). */
	readonly cwd?: string;
	/** Per-run immutable model catalog; credentials still use agentDir/auth.json. */
	readonly modelsPath?: string;
	/** Global configuration directory, defaults to ~/.pi/agent (models, credentials, settings). */
	readonly agentDir?: string;
	readonly thinkingLevel?: NonNullable<
		CreateAgentSessionOptions["thinkingLevel"]
	>;
	/** Local tools require an explicit grant. */
	readonly tools?: readonly string[];
	readonly noTools?: NonNullable<CreateAgentSessionOptions["noTools"]>;
	/** Model registry used to resolve aliases into provider/modelId. */
	readonly models?: readonly ModelConfig[];
}

/** One credential and model catalog per run. Each expert gets a fresh in-memory session. */
export function createSessionFactory(options: PiRuntimeOptions) {
	let cached: Promise<ModelRuntime> | undefined;

	return async (request: AgentRequest, browser?: BrowserPreview) => {
		request.signal?.throwIfAborted();
		const sdk = await import("@earendil-works/pi-coding-agent");
		const agentDir = options.agentDir ?? sdk.getAgentDir();
		const cwd = request.cwd ?? options.cwd ?? process.cwd();
		const requestedTools = request.tools ?? options.tools ?? [];
		const tools = requestedTools.filter((name) => {
			if (READ_TOOLS.has(name)) return true;
			if (request.readOnly) return false;
			return [
				"write",
				"append",
				"edit",
				"format_html",
				"import_asset",
			].includes(name);
		});
		const mcp = browser
			? {
					servers: [await playwrightMcpServer(browser)],
					errors: [],
					autoEnableCodemode: false,
				}
			: request.readOnly || !request.mcp?.length
				? undefined
				: await selectMcpServers(agentDir, request.mcp);
		const customTools = [
			...(tools.includes("text") ? [textTool(cwd, request)] : []),
			...(tools.includes("append") ? [appendTool(cwd, request)] : []),
			...(tools.includes("format_html") ? [formatHtmlTool(cwd, request)] : []),
			...(tools.includes("diagnose") ? [diagnoseTool(cwd)] : []),
			...createDesignTools({
				ids: request.readOnly ? [] : (request.designTools ?? []),
				agentDir,
				...(request.designToolBaseUrls === undefined
					? {}
					: { baseUrls: request.designToolBaseUrls }),
			}),
			...(tools.includes("import_asset")
				? [importAssetTool(cwd, request)]
				: []),
			...(request.ask === undefined ? [] : [createAskTool(request.ask)]),
		];
		if (options.models !== undefined && options.models.length === 0)
			throw new Error("没有配置可用模型");
		const target =
			options.models === undefined
				? undefined
				: resolveModel(options.models, request.model);
		if (request.model !== undefined && target === undefined)
			throw new Error(`未配置模型别名：${request.model}`);
		cached ??= sdk.ModelRuntime.create({
			authPath: join(agentDir, "auth.json"),
			modelsPath: options.modelsPath ?? join(agentDir, "models.json"),
		});
		const models = await cached;
		request.signal?.throwIfAborted();
		const model = target
			? models.getModel(target.provider, target.modelId)
			: undefined;
		if (target !== undefined && model === undefined)
			throw new Error(`模型未注册：${target.provider}/${target.modelId}`);

		const {
			createAgentSession,
			createMcpExtension,
			DefaultResourceLoader,
			SettingsManager,
			SessionManager,
		} = sdk;
		const settingsManager = SettingsManager.create(cwd, agentDir);
		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir,
			settingsManager,
			extensionFactories: [
				async (pi) => {
					if (tools.includes("edit")) await registerEdit(pi, cwd);
					if (request.designRoot)
						await registerDesignReads(pi, cwd, request, tools);
				},
				workspaceGuard(cwd, {
					...request,
					...(browser ? { browser } : {}),
				}),
				...(mcp === undefined
					? []
					: [
							createMcpExtension({
								loadConfig: () => mcp,
								logPath: join(agentDir, "mcp.log"),
								startupWaitMs: 15_000,
							}),
						]),
			],
			// Only the host supplies extensions, role contracts and skills for this session.
			noExtensions: true,
			noContextFiles: true,
			noPromptTemplates: true,
			noSkills: true,
			noThemes: true,
			systemPrompt:
				request.systemPrompt ??
				"按当前任务给出的要求直接回复。仅使用明确授权的工具。",
			appendSystemPrompt: [],
			skillsOverride: () => ({
				skills: (request.skills ?? []).map(({ name, description, dir }) => {
					const filePath = join(dir, "SKILL.md");
					return {
						name,
						description,
						filePath,
						baseDir: dir,
						disableModelInvocation: false,
						sourceInfo: {
							path: filePath,
							source: "rendering",
							scope: "temporary",
							origin: "top-level",
							baseDir: dir,
						},
					};
				}),
				diagnostics: [],
			}),
			...(mcp === undefined ? { disabledBuiltinExtensions: ["mcp"] } : {}),
		});
		await resourceLoader.reload();
		// reload() replaces settings. Apply the turn-level retry budget after it so writes are never replayed.
		settingsManager.applyOverrides({
			retry: {
				enabled: true,
				maxRetries: 5,
				baseDelayMs: 2000,
				maxAgentDelayMs: 30_000,
				provider: { maxRetries: 0 },
			},
		});
		const failures = resourceLoader.getExtensions().errors;
		if (failures.length)
			throw new Error(
				`工具扩展加载失败：${failures.map(({ error }) => error).join("；")}`,
			);
		request.signal?.throwIfAborted();
		const selectedTools = [
			...new Set([
				...tools,
				...customTools.map((tool) => tool.name),
				...(browser
					? browserTools.map((name) => browserPrefix + name)
					: (mcp?.servers.map(({ name }) => `mcp__${name}__*`) ?? [])),
			]),
		];
		const thinkingLevel = request.thinkingLevel ?? options.thinkingLevel;
		const { session } = await createAgentSession({
			sessionManager: SessionManager.inMemory(cwd),
			settingsManager,
			cwd,
			resourceLoader,
			modelRuntime: models,
			...(model ? { model } : {}),
			agentDir,
			...(thinkingLevel ? { thinkingLevel } : {}),
			tools: selectedTools,
			...(customTools.length ? { customTools } : {}),
			...(mcp === undefined ? { excludeTools: ["mcp__*"] } : {}),
			...(options.noTools === undefined ? {} : { noTools: options.noTools }),
		});

		async function close() {
			try {
				if (mcp)
					await session.extensionRunner.emit({
						type: "session_shutdown",
						reason: "quit",
					});
			} finally {
				session.dispose();
			}
		}
		try {
			await session.bindExtensions({});
			request.signal?.throwIfAborted();
			return { session, model: session.model ?? model, close };
		} catch (error) {
			await close();
			throw error;
		}
	};
}
