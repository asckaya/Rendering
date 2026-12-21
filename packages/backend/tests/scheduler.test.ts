import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExternalServiceError } from "../src/core/run/errors.ts";
import {
	createEventBus,
	type RenderingEvent,
} from "../src/core/run/event-bus.ts";
import { GraphCheckpointer } from "../src/core/run/graph-checkpointer.ts";
import {
	NodeBudgetExceeded,
	WorkflowPaused,
} from "../src/core/run/graph-workflow.ts";
import { defineWorkflow, runWorkflow } from "../src/core/run/workflow.ts";
import { type Step, step } from "../src/core/run/workflow-step.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});
async function environment() {
	const workspace = await mkdtemp(join(tmpdir(), "scheduler-"));
	cleanup.push(() => rm(workspace, { recursive: true, force: true }));
	const checkpointer = new GraphCheckpointer(join(workspace, "graph.sqlite"));
	cleanup.push(async () => checkpointer.close());
	return {
		input: "原始要求",
		runtime: fakeRuntime({}),
		rules: [],
		workspace,
		graph: { threadId: "test", checkpointer },
	};
}

describe("dependency scheduler", () => {
	it("excludes human response time while retaining the node execution deadline", async () => {
		const options = await environment();
		const workflow = defineWorkflow({
			id: "human-budget",
			title: "人工等待不计入节点预算",
			engine: "langgraph",
			init: () => ({ answered: false }),
			steps: [
				{
					...step<{ answered: boolean }>("ask", "等待回答", async (ctx) => {
						if (!ctx.waitForHuman)
							throw new Error("Missing human wait boundary");
						await ctx.waitForHuman(
							() => new Promise<void>((resolve) => setTimeout(resolve, 180)),
						);
						ctx.signal.throwIfAborted();
						ctx.state.answered = true;
					}),
					budget: { timeoutMs: 70 },
				},
			],
		});
		expect((await runWorkflow(workflow, options)).state.answered).toBe(true);
		const waitingStep = workflow.steps[0];
		if (!waitingStep) throw new Error("Missing fixture step");
		await expect(
			runWorkflow(
				{
					...workflow,
					steps: [
						{
							...waitingStep,
							id: "active",
							run: async (ctx) => {
								await new Promise((resolve) => setTimeout(resolve, 100));
								ctx.signal.throwIfAborted();
							},
						},
					],
				},
				{ ...options, graph: { ...options.graph, threadId: "active-timeout" } },
			),
		).rejects.toThrow("本节点预算");
	});
	it("executes independent nodes concurrently and joins their separate state changes", async () => {
		const options = await environment();
		const started: string[] = [];
		let release: () => void = () => {};
		const barrier = new Promise<void>((resolve) => {
			release = resolve;
		});
		type State = { experts: Record<string, string>; joined: boolean };
		const child = (id: string): Step<State> => ({
			...step<State>(id, id, async ({ state }) => {
				started.push(id);
				if (started.length === 2) release();
				await barrier;
				state.experts[id] = id;
			}),
			dependsOn: [],
			resources: [`design/${id}.md`],
		});
		const workflow = defineWorkflow<State>({
			id: "parallel",
			title: "并行",
			engine: "langgraph",
			concurrency: 2,
			init: () => ({ experts: {}, joined: false }),
			steps: [
				child("business"),
				child("brand"),
				{
					...step<State>("ux", "汇合", async ({ state }) => {
						expect(Object.keys(state.experts).sort()).toEqual([
							"brand",
							"business",
						]);
						state.joined = true;
					}),
					dependsOn: ["business", "brand"],
				},
			],
		});
		const result = await runWorkflow(workflow, options);
		expect(result.state.joined).toBe(true);
		expect(started.sort()).toEqual(["brand", "business"]);
	});
	it("rejects cycles and unordered writers before executing them", async () => {
		const options = await environment();
		let called = false;
		const a = {
			...step("a", "A", async () => {
				called = true;
			}),
			dependsOn: ["b"],
		};
		const b = { ...step("b", "B", async () => {}), dependsOn: ["a"] };
		const workflow = defineWorkflow({
			id: "bad",
			title: "bad",
			engine: "langgraph",
			init: () => ({}),
			steps: [a, b],
		});
		await expect(runWorkflow(workflow, options)).rejects.toThrow("循环");
		for (const resource of ["dist/index.html", "dist\\index.html"])
			await expect(
				runWorkflow(
					{
						...workflow,
						steps: [
							{ ...a, dependsOn: [], resources: ["dist"] },
							{ ...b, dependsOn: [], resources: [resource] },
						],
					},
					options,
				),
			).rejects.toThrow("写入资源冲突");
		expect(called).toBe(false);
	});
	it("bounds tools and retries only eligible provider failures with explicit attempt events", async () => {
		const options = await environment();
		const events: RenderingEvent[] = [];
		const bus = createEventBus();
		bus.subscribe((event) => events.push(event));
		let calls = 0;
		const task = {
			...step<{ n: number }>("network", "网络节点", async ({ state }) => {
				calls++;
				state.n++;
				if (calls === 1)
					throw new ExternalServiceError("controlled", "temporary", {
						status: 503,
					});
			}),
			budget: { retries: 1 },
			retrySafe: true,
		};
		const result = await runWorkflow(
			defineWorkflow({
				id: "retry",
				title: "retry",
				engine: "langgraph",
				init: () => ({ n: 0 }),
				steps: [task],
			}),
			{ ...options, bus },
		);
		expect([calls, result.state.n]).toEqual([2, 1]);
		expect(
			events
				.filter((event) => event.type === "step:start")
				.map((event) => event.attempt),
		).toEqual([1, 2]);
		const toolTask = {
			...step("tools", "工具节点", async ({ runtime }) => {
				for await (const event of runtime.run({ role: "x", prompt: "x" }))
					void event;
			}),
			budget: { maxTools: 1 },
		};
		await expect(
			runWorkflow(
				defineWorkflow({
					id: "tools",
					title: "tools",
					engine: "langgraph",
					init: () => ({}),
					steps: [toolTask],
				}),
				{
					...options,
					graph: { ...options.graph, threadId: "tools" },
					runtime: {
						id: "controlled",
						async *run() {
							yield { type: "tool", name: "read" };
							yield { type: "tool", name: "read" };
						},
					},
				},
			),
		).rejects.toBeInstanceOf(NodeBudgetExceeded);
	});
	it("invalidates only a human-selected node and its descendants, retaining completed independent work", async () => {
		const options = await environment();
		const counts = { ux: 0, ui: 0, implement: 0 };
		type State = { notes: string[]; ux: string; ui: string };
		const form = {
			id: "approval",
			title: "确认",
			questions: [
				{
					id: "decision",
					label: "确认",
					type: "text" as const,
					required: true,
					options: [],
				},
			],
		};
		const workflow = () =>
			defineWorkflow<State>({
				id: "amend",
				title: "修订",
				engine: "langgraph",
				init: () => ({ notes: ["原始要求"], ux: "", ui: "" }),
				approval: { before: "implement", form: () => form, async accept() {} },
				async amend(ctx, answers) {
					ctx.state.notes.push(answers.notes ?? "");
				},
				steps: [
					step<State>("ux", "结构", async ({ state }) => {
						counts.ux++;
						state.ux = "结构";
					}),
					step<State>("ui", "视觉", async ({ state }) => {
						counts.ui++;
						state.ui = state.notes.join("+");
					}),
					step<State>("implement", "实现", async () => {
						counts.implement++;
					}),
				],
			});
		await expect(runWorkflow(workflow(), options)).rejects.toBeInstanceOf(
			WorkflowPaused,
		);
		await expect(
			runWorkflow(workflow(), {
				...options,
				graph: {
					...options.graph,
					resume: true,
					amendment: {
						id: "change-1",
						nodes: ["ui"],
						answers: { notes: "颜色改浅" },
					},
				},
			}),
		).rejects.toBeInstanceOf(WorkflowPaused);
		expect(counts).toEqual({ ux: 1, ui: 2, implement: 0 });
		const result = await runWorkflow(workflow(), {
			...options,
			graph: { ...options.graph, resume: true },
			answerer: async () => ({ decision: "确认" }),
		});
		expect(counts).toEqual({ ux: 1, ui: 2, implement: 1 });
		expect(result.state.ui).toBe("原始要求+颜色改浅");
	});
	it("enforces the concurrency cap with more ready nodes than execution slots", async () => {
		const options = await environment();
		let active = 0;
		let peak = 0;
		const workflow = defineWorkflow({
			id: "bounded",
			title: "并发上限",
			engine: "langgraph",
			concurrency: 2,
			init: () => ({}),
			steps: [0, 1, 2, 3].map((index) => ({
				...step(`n${index}`, `节点${index}`, async () => {
					active++;
					peak = Math.max(peak, active);
					await new Promise((resolve) => setTimeout(resolve, 5));
					active--;
				}),
				dependsOn: [],
			})),
		});
		await runWorkflow(workflow, options);
		expect(peak).toBe(2);
		expect(active).toBe(0);
	});
});
