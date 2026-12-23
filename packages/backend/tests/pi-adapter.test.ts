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
	applyOverrides: vi.fn(),
	getModel: vi.fn(),
	reload: vi.fn(),
	getExtensions: vi.fn(),
	createSession: vi.fn(),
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
	SettingsManager: { create: () => ({ applyOverrides: sdk.applyOverrides }) },
	ModelRuntime: { create: sdk.create },
	SessionManager: { inMemory: (cwd: string) => ({ cwd }) },
	getAgentDir: () => "/test/agent",
	DefaultResourceLoader: class {
		constructor(options: Record<string, unknown>) {
			sdk.loaders.push(options);
		}
		reload = sdk.reload;
		getExtensions = sdk.getExtensions;
	},
	createAgentSession: sdk.createSession,
	createMcpExtension: (options: typeof sdk.mcpOptions) => {
		sdk.mcpOptions = options;
		return () => undefined;
	},
}));

beforeEach(() => {
	vi.resetAllMocks();
	sdk.listener = undefined;
	sdk.loaders.length = 0;
	sdk.mcpOptions = undefined;
	sdk.create.mockResolvedValue({
		getModel: sdk.getModel,
	});
	sdk.getModel.mockReturnValue({ id: "physical", provider: "test" });
	sdk.reload.mockResolvedValue(undefined);
	sdk.getExtensions.mockReturnValue({ errors: [] });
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
			extensionRunner: { emit: vi.fn() },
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

function invokeTool(
	id: number,
	name: string,
	args: Record<string, unknown>,
	text: string,
	isError = false,
) {
	const call = { toolName: name, toolCallId: String(id) };
	sdk.listener?.({ type: "tool_execution_start", ...call, args });
	sdk.listener?.({
		type: "tool_execution_end",
		...call,
		result: { content: [{ type: "text", text }] },
		isError,
	});
}

describe("real session arguments and lifecycle of the pi adapter", () => {
	it.each(["error", "aborted"])(
		"rejects partial text after a provider stop of %s",
		async (stopReason) => {
			sdk.prompt.mockImplementation(async () => {
				sdk.listener?.({
					type: "message_end",
					message: {
						role: "assistant",
						stopReason,
						content: [{ type: "text", text: "partial report" }],
						usage: {
							input: 1,
							output: 1,
							cacheRead: 0,
							cacheWrite: 0,
							totalTokens: 2,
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
			});
			await expect(
				collect(createPiRuntime().run({ role: "review", prompt: "review" })),
			).rejects.toMatchObject({
				code: stopReason === "error" ? "EXTERNAL_SERVICE" : "MODEL_ABORTED",
			});
			expect(sdk.dispose).toHaveBeenCalledOnce();
		},
	);

	it("disposes an unbound session without prompting", async () => {
		sdk.bindExtensions.mockRejectedValueOnce(new Error("unbound"));
		await expect(
			collect(createPiRuntime().run({ role: "review", prompt: "review" })),
		).rejects.toThrow("unbound");
		expect(sdk.prompt).not.toHaveBeenCalled();
		expect(sdk.dispose).toHaveBeenCalledOnce();
	});
	it.each(["read", "edit", "text", "diagnose", "format_html"])(
		"stops consecutive identical observations or failures for %s, retaining the evidence",
		async (name) => {
			sdk.prompt.mockImplementation(async () => {
				for (let n = 0; n < 3; n++)
					invokeTool(
						n,
						name,
						{ path: "dist/index.html" },
						"unchanged",
						name === "edit",
					);
			});
			const completed: AgentEvent[] = [];
			async function consume() {
				for await (const event of createPiRuntime().run({
					role: "expert",
					prompt: "x",
				})) {
					if (event.type === "tool" && event.phase === "completed")
						completed.push(event);
				}
			}
			await expect(consume()).rejects.toMatchObject({ code: "TOOL_LOOP" });
			expect(completed).toHaveLength(3);
			expect(sdk.abort).toHaveBeenCalledOnce();
			expect(sdk.dispose).toHaveBeenCalledOnce();
		},
	);

	it("distinguishes chunks, changes after trace truncation and intervening writes", async () => {
		sdk.prompt.mockImplementation(async () => {
			for (let n = 0; n < 5; n++)
				invokeTool(n, "read", { path: "app", offset: n * 100 }, "same");
			for (let n = 5; n < 9; n++)
				invokeTool(n, "read", { path: "app" }, "a".repeat(13000) + n);
			for (let n = 9; n < 15; n++)
				invokeTool(
					n,
					n === 11 || n === 14 ? "edit" : "read",
					{ path: "app" },
					"same",
				);
			sdk.listener?.({
				type: "message_update",
				assistantMessageEvent: { type: "text_delta", delta: "progress" },
			});
			sdk.listener?.({
				type: "message_end",
				message: {
					role: "assistant",
					stopReason: "stop",
					content: [{ type: "text", text: "final" }],
					usage: {
						input: 1,
						output: 1,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 2,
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
		});
		const events = await collect(
			createPiRuntime().run({ role: "expert", prompt: "x" }),
		);
		expect(events.at(-1)).toEqual({ type: "end", text: "final" });
		expect(sdk.abort).not.toHaveBeenCalled();
	});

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
			const events = await collect(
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
			expect(events).toContainEqual({ type: "images", attached: true });
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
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
		expect(events).toContainEqual({ type: "images", attached: false });
	});

	it("passes this call's tool whitelist and the low thinking level and stops the SDK from substituting its own skill library", async () => {
		const runtime = createPiRuntime({
			thinkingLevel: "low",
			tools: ["read", "bash"],
		});
		const events = await collect(
			runtime.run({
				role: "writer",
				prompt: "当前任务",
				skills: [
					{ name: "selected", dir: "/a/selected", description: "选择的技能" },
				],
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
			noExtensions: true,
			noContextFiles: true,
			noPromptTemplates: true,
			disabledBuiltinExtensions: ["mcp"],
		});
		expect(events.filter((event) => event.type === "end")).toHaveLength(1);
		expect(events.at(-1)).toEqual({ type: "end", text: "actual response" });
		expect(sdk.dispose).toHaveBeenCalledOnce();
		expect(sdk.unsubscribe).toHaveBeenCalledOnce();
	});

	it("fails before session creation if the guard failed to load", async () => {
		sdk.getExtensions.mockReturnValue({
			errors: [{ error: "guard unavailable" }],
		});
		await expect(
			collect(
				createPiRuntime().run({
					role: "writer",
					prompt: "x",
					tools: ["write"],
				}),
			),
		).rejects.toThrow("guard unavailable");
		expect(sdk.createSession).not.toHaveBeenCalled();
	});

	it("keeps defaults, modifiers and unrestricted backends out of scoped calls", async () => {
		const runtime = createPiRuntime();
		await collect(runtime.run({ role: "router", prompt: "x" }));
		expect(sdk.createSession).toHaveBeenLastCalledWith(
			expect.objectContaining({ tools: [] }),
		);
		await collect(
			runtime.run({ role: "writer", prompt: "x", tools: ["bash"] }),
		);
		expect(sdk.createSession).toHaveBeenLastCalledWith(
			expect.objectContaining({ tools: [] }),
		);
		const tools = [
			"read",
			"grep",
			"ls",
			"write",
			"edit",
			"import_asset",
			"bash",
			"browser",
			"*",
			"+bash",
			"codemode",
		];
		await collect(
			runtime.run({ role: "writer", prompt: "x", writePaths: ["src/"], tools }),
		);
		expect(sdk.createSession).toHaveBeenLastCalledWith(
			expect.objectContaining({
				tools: ["read", "grep", "ls", "write", "edit", "import_asset"],
				customTools: [expect.objectContaining({ name: "import_asset" })],
			}),
		);
		await collect(
			runtime.run({
				role: "qa",
				prompt: "x",
				tools,
				readOnly: true,
				mcp: ["docs"],
				designTools: ["figma"],
			}),
		);
		expect(sdk.createSession).toHaveBeenLastCalledWith(
			expect.objectContaining({ tools: ["read", "grep", "ls"] }),
		);
		expect(sdk.mcpOptions).toBeUndefined();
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

	it("does not launch a browser from a tool string without a host preview", async () => {
		await collect(
			createPiRuntime().run({
				role: "tester",
				prompt: "test",
				tools: ["read", "browser"],
			}),
		);
		expect(sdk.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ tools: ["read"], excludeTools: ["mcp__*"] }),
		);
		expect(sdk.mcpOptions).toBeUndefined();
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
