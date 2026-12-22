import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	CreateAgentSessionOptions,
	ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import { channel } from "../../utils/channel.ts";
import { createDesignTools } from "../design/tools/pi-design-tools.ts";
import { OutputBudgetError } from "../run/errors.ts";
import { normalizeUsage } from "../run/usage.ts";
import type {
	AgentEvent,
	AgentRequest,
	AgentRuntime,
} from "./agent-runtime.ts";
import { createAskTool } from "./ask-tool.ts";
import { selectMcpServers } from "./mcp-servers.ts";
import { type ModelConfig, resolveModel } from "./model-registry.ts";
import { renderingExtension } from "./rendering-extension.ts";

/**
 * The agent SDK is the heaviest dependency in the server and only a run needs it. Importing it at
 * module scope made every process pay ~700 ms of loading and its whole graph in RSS before the
 * first request; the promise keeps later calls on the same instance.
 */
type AgentSdk = typeof import("@earendil-works/pi-coding-agent");
let sdk: Promise<AgentSdk> | undefined;

function agentSdk(): Promise<AgentSdk> {
	sdk ??= import("@earendil-works/pi-coding-agent");
	return sdk;
}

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
	/** Tool whitelist for this session; empty uses pi's defaults. */
	readonly tools?: readonly string[];
	readonly noTools?: NonNullable<CreateAgentSessionOptions["noTools"]>;
	/** Model registry used to resolve aliases into provider/modelId. */
	readonly models?: readonly ModelConfig[];
}

/**
 * pi adapter: translates AgentSession events into this project's AgentEvent.
 *
 * Credentials always come from pi's agent directory. A task may pass its own model catalog;
 * otherwise pi's models.json and default-model selection apply.
 * Swapping the kernel (Codex, Claude Code) only requires another AgentRuntime implementation.
 */
export function createPiRuntime(options: PiRuntimeOptions = {}): AgentRuntime {
	let cached: Promise<ModelRuntime> | undefined;

	/** One ModelRuntime per adapter instance: it owns credentials and the model catalog. */
	const runtime = (): Promise<ModelRuntime> => {
		cached ??= agentSdk().then(({ ModelRuntime }) =>
			ModelRuntime.create({
				...(options.agentDir === undefined
					? {}
					: {
							authPath: join(options.agentDir, "auth.json"),
							modelsPath:
								options.modelsPath ?? join(options.agentDir, "models.json"),
						}),
			}),
		);
		return cached;
	};

	return {
		id: "pi",
		async canReadImages(alias) {
			const models = await runtime();
			let target: ReturnType<ModelRuntime["getModel"]>;
			if (options.models === undefined) {
				target = await resolveCatalogModel(
					models,
					alias,
					options.agentDir ?? (await agentSdk()).getAgentDir(),
					options.cwd ?? process.cwd(),
				);
			} else {
				const resolved = resolveModel(options.models, alias);
				target =
					resolved === undefined
						? undefined
						: models.getModel(resolved.provider, resolved.modelId);
			}
			return target?.input.includes("image") === true;
		},
		async *run(request: AgentRequest): AsyncIterable<AgentEvent> {
			request.signal?.throwIfAborted();
			const agentDir = options.agentDir ?? (await agentSdk()).getAgentDir();
			const cwd = request.cwd ?? options.cwd ?? process.cwd();
			const requestedTools = request.tools ?? options.tools;
			const wantsBrowser = requestedTools?.includes("browser") === true;
			const tools = requestedTools?.filter((name) => name !== "browser");
			// Only the servers this expert was granted; empty means MCP stays off for this call.
			const externalMcp =
				request.mcp === undefined || request.mcp.length === 0
					? undefined
					: await selectMcpServers(agentDir, request.mcp);
			// The browser server is registered by our pi extension; the MCP extension still needs
			// to be active for its direct tools to connect.
			const mcp =
				externalMcp ??
				(wantsBrowser
					? { servers: [], errors: [], autoEnableCodemode: false }
					: undefined);
			const customTools = [
				...createDesignTools({
					ids: request.designTools ?? [],
					agentDir,
					...(request.designToolBaseUrls === undefined
						? {}
						: { baseUrls: request.designToolBaseUrls }),
				}),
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
			const models = await runtime();
			request.signal?.throwIfAborted();
			const model = target
				? models.getModel(target.provider, target.modelId)
				: undefined;
			if (target !== undefined && model === undefined)
				throw new Error(`模型未注册：${target.provider}/${target.modelId}`);

			const { createAgentSession, createMcpExtension, DefaultResourceLoader } =
				await agentSdk();
			const resourceLoader = new DefaultResourceLoader({
				cwd,
				agentDir,
				extensionFactories: [
					renderingExtension(cwd, {
						...(request.readRoots === undefined
							? {}
							: { readRoots: request.readRoots }),
						browser: wantsBrowser,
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
				// Selected skill bodies are included by the role request builder. Do not
				// silently load a different global/project skill set over that selection.
				noSkills: request.skills !== undefined,
				...(mcp === undefined ? { disabledBuiltinExtensions: ["mcp"] } : {}),
			});
			await resourceLoader.reload();
			request.signal?.throwIfAborted();
			const customToolNames = customTools.map((tool) =>
				tools?.some((name) => name.startsWith("+") || name.startsWith("-"))
					? `+${tool.name}`
					: tool.name,
			);
			const selectedTools =
				tools === undefined
					? undefined
					: [
							...new Set([
								...tools,
								...customToolNames,
								...(wantsBrowser ? ["mcp__playwright__*"] : []),
							]),
						];
			const { session } = await createAgentSession({
				cwd,
				resourceLoader,
				modelRuntime: models,
				...(model === undefined
					? {}
					: {
							model: model as NonNullable<CreateAgentSessionOptions["model"]>,
						}),
				...(options.agentDir === undefined
					? {}
					: { agentDir: options.agentDir }),
				...(request.thinkingLevel === undefined &&
				options.thinkingLevel === undefined
					? {}
					: { thinkingLevel: request.thinkingLevel ?? options.thinkingLevel }),
				...(selectedTools === undefined ? {} : { tools: selectedTools }),
				...(customTools.length ? { customTools } : {}),
				...(mcp === undefined ? { excludeTools: ["mcp__*"] } : {}),
				...(options.noTools === undefined ? {} : { noTools: options.noTools }),
			});

			// Connects the granted servers before the first prompt; tools appear as mcp__<server>__<tool>.
			await session.bindExtensions({});

			// When no product model is configured, pi selects its own default. `session.model`
			// is the model that will actually receive the prompt, so it decides vision support.
			const selectedModel = session.model ?? model;
			const stream = channel<AgentEvent>();
			let text = "";
			let finished = false;
			let aborting: Promise<void> | undefined;
			const abort = () => {
				aborting ??= session.abort();
				stream.fail(
					request.signal?.reason ??
						new DOMException("运行已取消", "AbortError"),
				);
				void aborting.catch((error: unknown) => stream.fail(error));
			};

			// Tool calls are the only record of what an expert actually did. The call's input names the
			// target; the end event carries the outcome, so pair them and emit once.
			const targets = new Map<string, string>();
			const toolStarts = new Map<string, number>();
			const toolInputs = new Map<
				string,
				{ readonly input?: string; readonly inputTruncated?: boolean }
			>();
			// The provider's stop verdict decides whether a turn produced anything at all.
			let stopped: string | undefined;
			const unsubscribe = session.subscribe((event) => {
				if (
					event.type === "message_end" &&
					event.message.role === "assistant"
				) {
					const message = event.message;
					stopped = message.stopReason;
					const model = message.responseModel ?? message.model;
					const thinking = contentText(message.content, "thinking", "thinking");
					const finalText = contentText(message.content, "text", "text");
					stream.push({
						type: "turn",
						stopReason: message.stopReason,
						...(typeof model === "string" && model.length > 0 ? { model } : {}),
						...(typeof message.provider === "string" &&
						message.provider.length > 0
							? { provider: message.provider }
							: {}),
						...(thinking === undefined || thinking.length === 0
							? {}
							: { thinking }),
						...(finalText === undefined || finalText.length === 0
							? {}
							: { text: finalText }),
						...normalizeUsage(message.usage),
					});
					return;
				}

				if (event.type === "message_update") {
					if (event.assistantMessageEvent.type === "text_delta") {
						const delta = event.assistantMessageEvent.delta;
						text += delta;
						stream.push({ type: "delta", text: delta });
						return;
					}
					if (event.assistantMessageEvent.type === "thinking_delta") {
						stream.push({
							type: "thinking",
							text: event.assistantMessageEvent.delta,
						});
						return;
					}
				}

				if (event.type === "tool_execution_start") {
					const target = describeToolTarget(event.args);
					if (target !== undefined) targets.set(event.toolCallId, target);
					const startedAt = Date.now();
					toolStarts.set(event.toolCallId, startedAt);
					const input = formatToolInput(event.args);
					if (input.input !== undefined)
						toolInputs.set(event.toolCallId, input);
					stream.push({
						type: "tool",
						name: event.toolName,
						callId: event.toolCallId,
						phase: "started",
						startedAt,
						...(target === undefined ? {} : { target }),
						...input,
					});
					return;
				}

				if (event.type === "tool_execution_end") {
					const target =
						targets.get(event.toolCallId) ?? describeToolTarget(event.result);
					targets.delete(event.toolCallId);
					const startedAt = toolStarts.get(event.toolCallId);
					toolStarts.delete(event.toolCallId);
					const input = toolInputs.get(event.toolCallId) ?? { input: "{}" };
					toolInputs.delete(event.toolCallId);
					const output = formatToolResult(event.result);
					const durationMs =
						typeof event.durationMs === "number"
							? event.durationMs
							: startedAt === undefined
								? undefined
								: Date.now() - startedAt;
					stream.push({
						type: "tool",
						name: event.toolName,
						callId: event.toolCallId,
						phase: "completed",
						...(startedAt === undefined
							? {}
							: {
									startedAt,
									...(durationMs === undefined ? {} : { durationMs }),
								}),
						ok: !event.isError,
						...(target === undefined ? {} : { target }),
						...input,
						...output,
					});
					return;
				}
			});

			request.signal?.addEventListener("abort", abort, { once: true });
			const prompt = (async () => {
				try {
					request.signal?.throwIfAborted();
					const screenshots = request.imagePaths ?? [];
					const imageCapable = selectedModel?.input?.includes("image") === true;
					const images = imageCapable
						? await Promise.all(
								screenshots.map(async (path) => ({
									type: "image" as const,
									mimeType: "image/png",
									data: (await readFile(path)).toString("base64"),
								})),
							)
						: [];
					const evidence =
						screenshots.length === 0
							? ""
							: imageCapable
								? "\n本次附上当前页面截图，顺序为 " +
									screenshots.join("、") +
									"。根据实际图片评价构图与视觉层次。"
								: "\n截图视觉复核未完成：当前模型没有声明图片输入能力。明确报告此限制，仅检查文本与代码，不得声称已看截图。";
					if (screenshots.length)
						stream.push({ type: "delta", text: evidence });
					if (images.length)
						await session.prompt(request.prompt + evidence, { images });
					else await session.prompt(request.prompt + evidence);
					request.signal?.throwIfAborted();
					if (stopped === "length")
						throw new OutputBudgetError(
							"这一轮把输出预算用完了，没来得及写完内容或调用工具；提高模型的 maxTokens 后重试",
						);
					stream.push({ type: "end", text });
					stream.close();
				} catch (error) {
					stream.fail(error);
				} finally {
					finished = true;
				}
			})();

			try {
				yield* stream;
			} finally {
				request.signal?.removeEventListener("abort", abort);
				try {
					if (!finished) {
						aborting ??= session.abort();
						await aborting;
					}
					await prompt;
				} finally {
					unsubscribe();
					session.dispose();
				}
			}
		},
	};
}

/**
 * Resolve the model pi would use when this project supplies no registry. The settings default
 * wins when it has a credential; otherwise the first available catalog model matches pi's own
 * fallback for custom providers.
 */
async function resolveCatalogModel(
	models: ModelRuntime,
	alias: string | undefined,
	agentDir: string,
	cwd: string,
) {
	if (alias !== undefined) {
		const catalog = models.getModels();
		const exact = catalog.find(
			(model) =>
				model.id === alias || `${model.provider}/${model.id}` === alias,
		);
		return exact ?? catalog.find((model) => model.name === alias);
	}
	const { SettingsManager } = await agentSdk();
	const settings = SettingsManager.create(cwd, agentDir);
	const provider = settings.getDefaultProvider();
	const modelId = settings.getDefaultModel();
	if (provider !== undefined && modelId !== undefined) {
		const found = models.getModel(provider, modelId);
		if (found !== undefined && models.hasConfiguredAuth(found.provider))
			return found;
	}
	if (modelId !== undefined) {
		const found = models
			.getModels()
			.find(
				(model) =>
					model.id === modelId || `${model.provider}/${model.id}` === modelId,
			);
		if (found !== undefined && models.hasConfiguredAuth(found.provider))
			return found;
	}
	const snapshot = models.getAvailableSnapshot();
	if (snapshot.length > 0) return snapshot[0];
	const available = await models.getAvailable();
	return available[0];
}

// Tool input and result text is kept for the expandable per-round UI, bounded so one file read or
// shell dump cannot blow up the event log. Images are summarized rather than carrying base64.
const TOOL_DETAIL_LIMIT = 12_000;

function stringField(value: unknown, key: string): string | undefined {
	if (typeof value !== "object" || value === null || !(key in value))
		return undefined;
	const field = (value as Record<string, unknown>)[key];
	return typeof field === "string" ? field : undefined;
}

function contentText(
	content: unknown,
	blockType: string,
	field: string,
): string | undefined {
	if (!Array.isArray(content)) return undefined;
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		if (stringField(block, "type") !== blockType) continue;
		const text = stringField(block, field);
		if (text !== undefined) parts.push(text);
	}
	return parts.length > 0 ? parts.join("") : undefined;
}

function printable(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function clipped(text: string): {
	readonly text: string;
	readonly truncated: boolean;
} {
	return text.length > TOOL_DETAIL_LIMIT
		? { text: text.slice(0, TOOL_DETAIL_LIMIT), truncated: true }
		: { text, truncated: false };
}

function formatToolInput(args: unknown): {
	readonly input: string;
	readonly inputTruncated?: boolean;
} {
	const detail = clipped(printable(args) ?? "{}");
	return {
		input: detail.text,
		...(detail.truncated ? { inputTruncated: true } : {}),
	};
}

function formatToolResult(result: unknown): {
	readonly output: string;
	readonly outputTruncated?: boolean;
} {
	let readable: unknown = result;
	if (typeof result === "object" && result !== null) {
		const content = (result as { content?: unknown }).content;
		if (Array.isArray(content)) {
			const parts: string[] = [];
			for (const item of content) {
				if (typeof item !== "object" || item === null) {
					parts.push(String(item));
					continue;
				}
				const type = stringField(item, "type");
				if (type === "text") {
					const text = stringField(item, "text");
					if (text !== undefined) parts.push(text);
				} else if (type === "image") parts.push("[image]");
				else {
					const text = printable(item);
					if (text !== undefined) parts.push(text);
				}
			}
			if (parts.length > 0) readable = parts.join("\n");
		}
	}
	const detail = clipped(printable(readable) ?? "");
	return {
		output: detail.text,
		...(detail.truncated ? { outputTruncated: true } : {}),
	};
}

/**
 * Best-effort one-line summary of what a tool call addressed: the input carries the path, the
 * command or the URL, which is what makes a recorded tool call readable later.
 */
function describeToolTarget(input: unknown): string | undefined {
	const record =
		input !== null && typeof input === "object"
			? (input as Record<string, unknown>)
			: undefined;
	const details =
		record?.details !== null && typeof record?.details === "object"
			? (record.details as Record<string, unknown>)
			: record;
	const target =
		details?.path ??
		details?.file ??
		details?.command ??
		details?.url ??
		undefined;

	if (typeof target !== "string" || target.length === 0) return undefined;
	const line = target.split("\n")[0]?.trim() ?? "";
	return (details?.command === target ? commandHead(line) : line).slice(0, 160);
}

/**
 * A shell command's leading `NAME=value` words are plumbing the agent sets up; the action is what
 * follows them. Showing the assignment made every bash chip an unreadable absolute path.
 */
function commandHead(line: string): string {
	const stripped = line.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/u, "");
	return stripped.length > 0 ? stripped : line;
}
