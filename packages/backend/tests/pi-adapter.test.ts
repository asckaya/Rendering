import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "../src/core/agents/agent-runtime.ts";
import { createPiRuntime } from "../src/core/agents/pi-adapter.ts";

type SdkEvent = {
	type: string;
	assistantMessageEvent?: { type: string; delta: string };
	toolName?: string;
};
const sdk = vi.hoisted(() => ({
	create: vi.fn(),
	getModel: vi.fn(),
	reload: vi.fn(),
	createSession: vi.fn(),
	subscribe: vi.fn(),
	prompt: vi.fn(),
	abort: vi.fn(),
	dispose: vi.fn(),
	unsubscribe: vi.fn(),
	listener: undefined as ((event: SdkEvent) => void) | undefined,
	loaders: [] as Record<string, unknown>[],
}));
vi.mock("@earendil-works/pi-coding-agent", () => ({
	ModelRuntime: { create: sdk.create },
	getAgentDir: () => "/test/agent",
	DefaultResourceLoader: class {
		constructor(options: Record<string, unknown>) {
			sdk.loaders.push(options);
		}
		reload = sdk.reload;
	},
	createAgentSession: sdk.createSession,
}));

beforeEach(() => {
	vi.resetAllMocks();
	sdk.listener = undefined;
	sdk.loaders.length = 0;
	sdk.create.mockResolvedValue({ getModel: sdk.getModel });
	sdk.getModel.mockReturnValue({ id: "physical", provider: "test" });
	sdk.reload.mockResolvedValue(undefined);
	sdk.subscribe.mockImplementation((listener: (event: SdkEvent) => void) => {
		sdk.listener = listener;
		return sdk.unsubscribe;
	});
	sdk.abort.mockResolvedValue(undefined);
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
