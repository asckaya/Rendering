import { beforeEach, describe, expect, it, vi } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "../src/core/agents/agent-runtime.ts";
import { createPiRuntime } from "../src/core/agents/pi-adapter.ts";

type SdkEvent = {
	type: string;
	assistantMessageEvent?: { type: string; delta?: string };
	toolName?: string;
	toolCallId?: string;
	args?: Record<string, unknown>;
	result?: unknown;
	durationMs?: number;
	isError?: boolean;
	message?: {
		role: string;
		stopReason?: string;
		provider?: string;
		model?: string;
		responseModel?: string;
		content?: unknown[];
		usage?: Record<string, unknown>;
	};
};
const sdk = vi.hoisted(() => ({
	create: vi.fn(),
	getModel: vi.fn(),
	reload: vi.fn(),
	createSession: vi.fn(),
	createSettings: vi.fn(),
	getModels: vi.fn(),
	getAvailable: vi.fn(),
	getAvailableSnapshot: vi.fn(),
	hasConfiguredAuth: vi.fn(),
	subscribe: vi.fn(),
	prompt: vi.fn(),
	abort: vi.fn(),
	bindExtensions: vi.fn(),
	dispose: vi.fn(),
	unsubscribe: vi.fn(),
	listener: undefined as ((event: SdkEvent) => void) | undefined,
	loaders: [] as Record<string, unknown>[],
	mcpOptions: undefined as
		| {
				loadConfig?: () => {
					servers: readonly { name: string }[];
					errors: readonly string[];
					autoEnableCodemode?: boolean;
				};
				logPath?: string;
				startupWaitMs?: number;
		  }
		| undefined,
}));
vi.mock("@earendil-works/pi-coding-agent", () => ({
	ModelRuntime: { create: sdk.create },
	SettingsManager: { create: sdk.createSettings },
	getAgentDir: () => "/test/agent",
	DefaultResourceLoader: class {
		constructor(options: Record<string, unknown>) {
			sdk.loaders.push(options);
		}
		reload = sdk.reload;
	},
	createAgentSession: sdk.createSession,
	createMcpExtension: (options: typeof sdk.mcpOptions) => {
		sdk.mcpOptions = options;
		return () => undefined;
	},
	createBashTool: () => ({ name: "bash", execute: vi.fn() }),
}));

beforeEach(() => {
	vi.resetAllMocks();
	sdk.listener = undefined;
	sdk.loaders.length = 0;
	sdk.mcpOptions = undefined;
	sdk.create.mockResolvedValue({
		getModel: sdk.getModel,
		getModels: sdk.getModels,
		getAvailable: sdk.getAvailable,
		getAvailableSnapshot: sdk.getAvailableSnapshot,
		hasConfiguredAuth: sdk.hasConfiguredAuth,
	});
	sdk.getModel.mockReturnValue({ id: "physical", provider: "test" });
	sdk.getModels.mockReturnValue([]);
	sdk.getAvailable.mockResolvedValue([]);
	sdk.getAvailableSnapshot.mockReturnValue([]);
	sdk.hasConfiguredAuth.mockReturnValue(true);
	sdk.createSettings.mockReturnValue({
		getDefaultProvider: () => undefined,
		getDefaultModel: () => undefined,
	});
	sdk.reload.mockResolvedValue(undefined);
	sdk.subscribe.mockImplementation((listener: (event: SdkEvent) => void) => {
		sdk.listener = listener;
		return sdk.unsubscribe;
	});
	sdk.abort.mockResolvedValue(undefined);
	sdk.bindExtensions.mockResolvedValue(undefined);
	sdk.prompt.mockImplementation(async () => {
		sdk.listener?.({
			type: "message_update",
			assistantMessageEvent: { type: "text_delta", delta: "actual response" },
		});
		sdk.listener?.({ type: "agent_settled" });
	});
	sdk.createSession.mockResolvedValue({
		session: {
			subscribe: sdk.subscribe,
			prompt: sdk.prompt,
			abort: sdk.abort,
			bindExtensions: sdk.bindExtensions,
			dispose: sdk.dispose,
		},
	});
});

async function collect(events: AsyncIterable<AgentEvent>) {
	const result: AgentEvent[] = [];
	for await (const event of events) result.push(event);
	return result;
}

describe("real session arguments and lifecycle of the pi adapter", () => {
	it("emits every reported token counter for each finished model call", async () => {
		sdk.prompt.mockImplementation(async () => {
			sdk.listener?.({
				type: "message_end",
				message: {
					role: "assistant",
					stopReason: "stop",
					provider: "llab",
					model: "luban/Qwen3.8-27B",
					usage: {
						input: 120,
						output: 30,
						cacheRead: 500,
						cacheWrite: 40,
						cacheWrite1h: 5,
						reasoning: 12,
						imageOutput: 0,
						totalTokens: 690,
						cost: {
							input: 0.0001,
							output: 0.0002,
							cacheRead: 0.00005,
							cacheWrite: 0.00001,
							total: 0.00036,
							totalFromProvider: true,
						},
					},
				},
			});
			sdk.listener?.({ type: "agent_settled" });
		});
		const events = await collect(
			createPiRuntime().run({ role: "writer", prompt: "生成", cwd: "/task" }),
		);
		expect(events).toContainEqual({
			type: "turn",
			stopReason: "stop",
			model: "luban/Qwen3.8-27B",
			provider: "llab",
			input: 120,
			output: 30,
			cacheRead: 500,
			cacheWrite: 40,
			cacheWrite1h: 5,
			reasoning: 12,
			imageOutput: 0,
			totalTokens: 690,
			cost: {
				input: 0.0001,
				output: 0.0002,
				cacheRead: 0.00005,
				cacheWrite: 0.00001,
				total: 0.00036,
				providerReported: true,
			},
		});
	});

	it("streams thinking deltas and records the final thinking and text on the turn", async () => {
		sdk.prompt.mockImplementation(async () => {
			sdk.listener?.({ type: "message_start", message: { role: "assistant" } });
			sdk.listener?.({
				type: "message_update",
				assistantMessageEvent: { type: "thinking_delta", delta: "先看需求" },
			});
			sdk.listener?.({
				type: "message_update",
				assistantMessageEvent: { type: "text_delta", delta: "完成" },
			});
			sdk.listener?.({
				type: "message_end",
				message: {
					role: "assistant",
					stopReason: "stop",
					content: [
						{ type: "thinking", thinking: "先看需求，再写代码" },
						{ type: "text", text: "完成" },
					],
					usage: {
						input: 10,
						output: 5,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 15,
						cost: {
							input: 0,
							output: 0,
							cacheRead: 0,
							cacheWrite: 0,
							total: 0,
						},
					},
				},
			});
			sdk.listener?.({ type: "agent_settled" });
		});
		const events = await collect(
			createPiRuntime().run({ role: "writer", prompt: "生成", cwd: "/task" }),
		);
		expect(events).toContainEqual({ type: "thinking", text: "先看需求" });
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "turn",
				stopReason: "stop",
				thinking: "先看需求，再写代码",
				text: "完成",
			}),
		);
	});

	it("keeps tool arguments and readable result text, including truncation", async () => {
		sdk.prompt.mockImplementation(async () => {
			sdk.listener?.({
				type: "tool_execution_start",
				toolName: "bash",
				toolCallId: "call-1",
				args: { command: "ls -la" },
			});
			sdk.listener?.({
				type: "tool_execution_end",
				toolName: "bash",
				toolCallId: "call-1",
				result: { content: [{ type: "text", text: "file1\nfile2" }] },
				durationMs: 25,
				isError: false,
			});
			sdk.listener?.({
				type: "tool_execution_start",
				toolName: "read",
				toolCallId: "call-2",
				args: { path: "big.txt" },
			});
			sdk.listener?.({
				type: "tool_execution_end",
				toolName: "read",
				toolCallId: "call-2",
				result: { content: [{ type: "text", text: "x".repeat(13000) }] },
				isError: false,
			});
			sdk.listener?.({ type: "agent_settled" });
		});
		const events = await collect(
			createPiRuntime().run({ role: "writer", prompt: "生成", cwd: "/task" }),
		);
		const started = events.find(
			(event) =>
				event.type === "tool" &&
				event.callId === "call-1" &&
				event.phase === "started",
		);
		expect(started).toMatchObject({
			input: expect.stringContaining('"command": "ls -la"'),
		});
		const completed = events.find(
			(event) =>
				event.type === "tool" &&
				event.callId === "call-1" &&
				event.phase === "completed",
		);
		expect(completed).toMatchObject({
			target: "ls -la",
			input: expect.stringContaining('"command": "ls -la"'),
			output: "file1\nfile2",
			ok: true,
			durationMs: 25,
		});
		const truncated = events.find(
			(event) =>
				event.type === "tool" &&
				event.callId === "call-2" &&
				event.phase === "completed",
		);
		expect(truncated).toMatchObject({ outputTruncated: true });
		if (truncated?.type === "tool") {
			expect(truncated.output).toHaveLength(12000);
			expect(truncated.inputTruncated).toBeUndefined();
		}
	});

	it("reports a pending tool before it completes and pairs the final result by call id", async () => {
		let finish: (() => void) | undefined;
		sdk.prompt.mockImplementation(async () => {
			sdk.listener?.({
				type: "tool_execution_start",
				toolCallId: "search",
				toolName: "bash",
				args: { command: "find . -name brief.md" },
			});
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
			sdk.listener?.({
				type: "tool_execution_end",
				toolCallId: "search",
				toolName: "bash",
				isError: false,
			});
		});
		const stream = createPiRuntime()
			.run({ role: "writer", prompt: "生成", cwd: "/task" })
			[Symbol.asyncIterator]();
		const started = (await stream.next()).value;
		expect(started).toMatchObject({
			type: "tool",
			phase: "started",
			callId: "search",
			target: "find . -name brief.md",
			startedAt: expect.any(Number),
		});
		finish?.();
		const ended = (await stream.next()).value;
		expect(ended).toMatchObject({
			type: "tool",
			phase: "completed",
			callId: "search",
			ok: true,
			durationMs: expect.any(Number),
		});
		await stream.next();
		await stream.next();
		expect(sdk.bindExtensions).toHaveBeenCalledOnce();
	});
	it("passes current PNG bytes only to image-capable models", async () => {
		const folder = await mkdtemp(join(tmpdir(), "rendering-vision-"));
		try {
			const screenshot = join(folder, "desktop.png");
			await writeFile(screenshot, Buffer.from([137, 80, 78, 71]));
			sdk.getModel.mockReturnValue({
				id: "vision",
				provider: "test",
				input: ["text", "image"],
			});
			const runtime = createPiRuntime({
				models: [
					{
						alias: "vision",
						provider: "test",
						baseUrl: "http://localhost",
						api: "openai-completions",
						modelId: "vision",
					},
				],
			});
			await collect(
				runtime.run({
					role: "review",
					prompt: "复核",
					imagePaths: [screenshot],
				}),
			);
			expect(sdk.prompt).toHaveBeenCalledWith(
				expect.stringContaining("本次附上当前页面截图"),
				{
					images: [
						{
							type: "image",
							mimeType: "image/png",
							data: Buffer.from([137, 80, 78, 71]).toString("base64"),
						},
					],
				},
			);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

	it("uses the session's selected model for vision when no product registry is configured", async () => {
		const folder = await mkdtemp(join(tmpdir(), "rendering-default-vision-"));
		try {
			const screenshot = join(folder, "desktop.png");
			await writeFile(screenshot, Buffer.from([137, 80, 78, 71]));
			sdk.createSession.mockResolvedValueOnce({
				session: {
					model: {
						id: "selected",
						provider: "test",
						input: ["text", "image"],
					},
					subscribe: sdk.subscribe,
					prompt: sdk.prompt,
					abort: sdk.abort,
					bindExtensions: sdk.bindExtensions,
					dispose: sdk.dispose,
				},
			});
			await collect(
				createPiRuntime().run({
					role: "review",
					prompt: "复核",
					imagePaths: [screenshot],
				}),
			);
			expect(sdk.prompt).toHaveBeenCalledWith(
				expect.stringContaining("本次附上当前页面截图"),
				expect.objectContaining({ images: expect.any(Array) }),
			);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

	it("reports image support from pi's default model when no product registry exists", async () => {
		sdk.getModels.mockReturnValue([
			{
				id: "selected",
				provider: "test",
				name: "selected",
				input: ["text", "image"],
			},
		]);
		sdk.getModel.mockReturnValue({
			id: "selected",
			provider: "test",
			input: ["text", "image"],
		});
		sdk.createSettings.mockReturnValue({
			getDefaultProvider: () => "test",
			getDefaultModel: () => "selected",
		});
		const runtime = createPiRuntime({ agentDir: "/test/agent", cwd: "/task" });
		const canReadImages = runtime.canReadImages;
		if (canReadImages === undefined) throw new Error("canReadImages 缺失");
		await expect(canReadImages()).resolves.toBe(true);
		await expect(canReadImages("selected")).resolves.toBe(true);
	});

	it("discloses unavailable visual review without submitting images to text-only models", async () => {
		sdk.getModel.mockReturnValue({
			id: "text",
			provider: "test",
			input: ["text"],
		});
		const runtime = createPiRuntime({
			models: [
				{
					alias: "text",
					provider: "test",
					baseUrl: "http://localhost",
					api: "openai-completions",
					modelId: "text",
				},
			],
		});
		const events = await collect(
			runtime.run({
				role: "review",
				prompt: "复核",
				imagePaths: ["/not-read.png"],
			}),
		);
		expect(sdk.prompt).toHaveBeenCalledWith(
			expect.stringContaining("截图视觉复核未完成"),
		);
		expect(
			events.some(
				(event) =>
					event.type === "delta" && event.text.includes("截图视觉复核未完成"),
			),
		).toBe(true);
	});

	it("passes this call's tool whitelist and the low thinking level and stops the SDK from substituting its own skill library", async () => {
		const runtime = createPiRuntime({
			thinkingLevel: "low",
			tools: ["read", "bash"],
		});
		const events = await collect(
			runtime.run({
				role: "writer",
				prompt: "任务与已选择技能正文",
				skills: ["selected"],
				tools: [],
				mcp: [],
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				thinkingLevel: "low",
				tools: [],
				excludeTools: ["mcp__*"],
			}),
		);
		expect(sdk.loaders[0]).toMatchObject({
			noSkills: true,
			disabledBuiltinExtensions: ["mcp"],
		});
		expect(events.filter((event) => event.type === "end")).toHaveLength(1);
		expect(events.at(-1)).toEqual({ type: "end", text: "actual response" });
		expect(sdk.dispose).toHaveBeenCalledOnce();
		expect(sdk.unsubscribe).toHaveBeenCalledOnce();
	});

	it("an expert-level thinking override wins while an omitted tool list inherits the default", async () => {
		await collect(
			createPiRuntime({ thinkingLevel: "low", tools: ["read"] }).run({
				role: "qa",
				prompt: "复核",
				thinkingLevel: "high",
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ thinkingLevel: "high", tools: ["read"] }),
		);
	});

	it("cancellation really terminates the SDK session, returns the reason and cleans up once", async () => {
		let finish = () => {};
		sdk.prompt.mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		sdk.abort.mockImplementation(async () => {
			finish();
		});
		const controller = new AbortController();
		const pending = collect(
			createPiRuntime().run({
				role: "writer",
				prompt: "生成",
				signal: controller.signal,
			}),
		);
		await vi.waitFor(() => expect(sdk.prompt).toHaveBeenCalled());
		const stopped = new DOMException("user stopped", "AbortError");
		const rejected = expect(pending).rejects.toBe(stopped);
		controller.abort(stopped);
		await rejected;
		expect(sdk.abort).toHaveBeenCalledOnce();
		expect(sdk.dispose).toHaveBeenCalledOnce();
		expect(sdk.unsubscribe).toHaveBeenCalledOnce();
	});

	it("an early cancel or an unwired MCP creates no model session", async () => {
		const controller = new AbortController();
		controller.abort(new Error("already stopped"));
		await expect(
			collect(
				createPiRuntime().run({
					role: "qa",
					prompt: "x",
					signal: controller.signal,
				}),
			),
		).rejects.toThrow("already stopped");
		await expect(
			collect(
				createPiRuntime().run({ role: "qa", prompt: "x", mcp: ["docs"] }),
			),
		).rejects.toThrow("MCP");
		expect(sdk.create).not.toHaveBeenCalled();
		expect(sdk.createSession).not.toHaveBeenCalled();
	});

	it("an explicitly empty model registry never falls back to the SDK's global models", async () => {
		await expect(
			collect(createPiRuntime({ models: [] }).run({ role: "qa", prompt: "x" })),
		).rejects.toThrow("没有配置可用模型");
		expect(sdk.create).not.toHaveBeenCalled();
		expect(sdk.createSession).not.toHaveBeenCalled();
	});

	it("enables MCP and only the Playwright tool namespace when the browser capability is present", async () => {
		await collect(
			createPiRuntime().run({
				role: "page-designer",
				prompt: "实现页面",
				cwd: "/tmp/browser-workspace",
				tools: ["read", "write", "browser"],
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				tools: ["read", "write", "mcp__playwright__*"],
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.not.objectContaining({ excludeTools: ["mcp__*"] }),
		);
		expect(sdk.loaders[0]).not.toHaveProperty("disabledBuiltinExtensions");
		expect(sdk.mcpOptions?.loadConfig?.()).toEqual({
			servers: [],
			errors: [],
			autoEnableCodemode: false,
		});
		expect(sdk.mcpOptions?.logPath).toBe("/test/agent/mcp.log");
	});

	it("keeps pi credentials, models, settings and sessions inside the configured project agentDir", async () => {
		await collect(
			createPiRuntime({
				agentDir: "/project/.pi/agent",
				cwd: "/project/workspace",
			}).run({ role: "qa", prompt: "复核" }),
		);
		expect(sdk.create).toHaveBeenCalledWith({
			authPath: "/project/.pi/agent/auth.json",
			modelsPath: "/project/.pi/agent/models.json",
		});
		expect(sdk.loaders[0]).toMatchObject({
			cwd: "/project/workspace",
			agentDir: "/project/.pi/agent",
		});
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ agentDir: "/project/.pi/agent" }),
		);
	});

	it("design tools register as SDK customTools and an explicit plain tool list keeps the expert's design permissions", async () => {
		await collect(
			createPiRuntime().run({
				role: "visual",
				prompt: "设计",
				tools: [],
				designTools: ["figma", "penpot"],
				designToolBaseUrls: { penpot: "https://penpot.example" },
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				tools: ["design_figma", "design_penpot"],
				customTools: [
					expect.objectContaining({
						name: "design_figma",
						execute: expect.any(Function),
					}),
					expect.objectContaining({
						name: "design_penpot",
						execute: expect.any(Function),
					}),
				],
			}),
		);
		expect(sdk.prompt).toHaveBeenCalledWith("设计");
	});

	it("an unverified design tool raises a configuration error before any model call", async () => {
		await expect(
			collect(
				createPiRuntime().run({
					role: "visual",
					prompt: "设计",
					designTools: ["opendesign"],
				}),
			),
		).rejects.toThrow("接口协议尚未验证");
		expect(sdk.create).not.toHaveBeenCalled();
		expect(sdk.createSession).not.toHaveBeenCalled();
	});
});
