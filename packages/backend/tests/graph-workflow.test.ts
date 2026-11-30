import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import { DEFAULT_EXPERTS } from "../src/core/config/expert-config.ts";
import {
	createEventBus,
	type RenderingEvent,
} from "../src/core/run/event-bus.ts";
import { GraphCheckpointer } from "../src/core/run/graph-checkpointer.ts";
import { WorkflowPaused } from "../src/core/run/graph-workflow.ts";
import { defineWorkflow, runWorkflow } from "../src/core/run/workflow.ts";
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import { step } from "../src/core/run/workflow-step.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const directories: string[] = [];
const savers: GraphCheckpointer[] = [];
afterEach(async () => {
	for (const saver of savers.splice(0)) saver.close();
	for (const directory of directories.splice(0))
		await rm(directory, { recursive: true, force: true });
});
async function fixture() {
	const directory = await mkdtemp(join(tmpdir(), "rendering-graph-"));
	directories.push(directory);
	const path = join(directory, "checkpoint.sqlite");
	const saver = new GraphCheckpointer(path);
	savers.push(saver);
	return { directory, path, saver };
}
const form = {
	id: "approve",
	title: "确认方案",
	questions: [
		{
			id: "notes",
			label: "补充",
			type: "text" as const,
			options: [],
			required: false,
		},
	],
};
const runtime = fakeRuntime({});

describe("persistent graph execution", () => {
	it("survives saver and workflow recreation without repeating a completed expert", async () => {
		const { path, saver, directory } = await fixture();
		let designCalls = 0;
		let implementationCalls = 0;
		const workflow = () =>
			defineWorkflow({
				id: "demo",
				title: "协作",
				engine: "langgraph",
				init: () => ({ requirements: ["最初需求"] }),
				approval: {
					before: "implement",
					form: () => form,
					async accept(ctx, answers) {
						ctx.state.requirements.push(answers.notes ?? "");
					},
				},
				steps: [
					step("design", "设计", async () => {
						designCalls++;
					}),
					step("implement", "实现", async () => {
						implementationCalls++;
					}),
				],
			});
		const options = {
			input: "财务工作台",
			runtime,
			rules: [],
			workspace: directory,
			graph: { threadId: "task", checkpointer: saver },
		};
		await expect(runWorkflow(workflow(), options)).rejects.toBeInstanceOf(
			WorkflowPaused,
		);
		expect(designCalls).toBe(1);
		expect(implementationCalls).toBe(0);
		saver.close();
		savers.splice(savers.indexOf(saver), 1);
		const reopened = new GraphCheckpointer(path);
		savers.push(reopened);
		const result = await runWorkflow(workflow(), {
			...options,
			graph: { threadId: "task", checkpointer: reopened, resume: true },
			answerer: async () => ({ notes: "新增导出，不移除预算" }),
		});
		expect(result.state.requirements).toEqual([
			"最初需求",
			"新增导出，不移除预算",
		]);
		expect(result.trace.map((entry) => entry.step)).toEqual([
			"design",
			"implement",
		]);
		expect(designCalls).toBe(1);
		expect(implementationCalls).toBe(1);
	});

	it("resumes a failed node while retaining completed nodes and rejects changed requests", async () => {
		const { saver, directory } = await fixture();
		let first = 0;
		let second = 0;
		const workflow = defineWorkflow<{ count: number }>({
			id: "retry",
			title: "恢复",
			engine: "langgraph",
			init: () => ({ count: 0 }),
			steps: [
				step("first", "首步", async ({ state }) => {
					first++;
					state.count++;
				}),
				step("second", "末步", async ({ state }) => {
					second++;
					state.count++;
					if (second === 1) throw new Error("受控失败");
				}),
			],
		});
		const options = {
			input: "需求",
			runtime,
			rules: [],
			workspace: directory,
			graph: { threadId: "retry", checkpointer: saver },
		};
		await expect(runWorkflow(workflow, options)).rejects.toThrow("受控失败");
		await expect(
			runWorkflow(workflow, {
				...options,
				input: "其他需求",
				graph: { ...options.graph, resume: true },
			}),
		).rejects.toThrow("不一致");
		const result = await runWorkflow(workflow, {
			...options,
			graph: { ...options.graph, resume: true },
		});
		expect([first, second, result.state.count]).toEqual([1, 2, 2]);
		await expect(runWorkflow(workflow, options)).rejects.toThrow("已存在");
	});

	it("does not continue after a skipped approval or a cancellation in optional work", async () => {
		const { saver, directory } = await fixture();
		let implemented = false;
		const workflow = defineWorkflow({
			id: "guard",
			title: "确认",
			engine: "langgraph",
			init: () => ({}),
			approval: { before: "implement", form: () => form, async accept() {} },
			steps: [
				step("implement", "实现", async () => {
					implemented = true;
				}),
			],
		});
		await expect(
			runWorkflow(workflow, {
				input: "需求",
				runtime,
				rules: [],
				workspace: directory,
				graph: { threadId: "guard", checkpointer: saver },
				answerer: async () => undefined,
			}),
		).rejects.toBeInstanceOf(WorkflowPaused);
		expect(implemented).toBe(false);
		const controller = new AbortController();
		const optional = defineWorkflow({
			id: "cancel",
			title: "取消",
			engine: "langgraph",
			init: () => ({}),
			steps: [
				step(
					"optional",
					"可选步骤",
					async () => {
						controller.abort(new Error("停止"));
					},
					{ optional: true },
				),
				step("later", "后续", async () => {
					implemented = true;
				}),
			],
		});
		await expect(
			runWorkflow(optional, {
				input: "需求",
				runtime,
				rules: [],
				workspace: directory,
				signal: controller.signal,
			}),
		).rejects.toThrow();
		expect(implemented).toBe(false);
	});
});

describe("page graph integration", () => {
	it("routes element feedback straight to local rework and keeps the check stages", async () => {
		const spec = await import("../src/core/run/workflow-spec.ts").then(
			({ loadWorkflowSpec }) =>
				loadWorkflowSpec(
					join(workspaceRoot(), "config/workflows"),
					"adaptive-page",
				),
		);
		const workflow = pageWorkflow({
			spec,
			experts: DEFAULT_EXPERTS,
			skills: await loadSkills(join(workspaceRoot(), "config/skills")),
			feedback: [
				{ file: "page.html", uiId: "budget", comment: "调整预算卡片" },
			],
		});
		const state = workflow.init("局部修改");
		expect(
			workflow.steps.find((item) => item.id === "discover")?.when?.(state),
		).toBeDefined();
		for (const id of ["ux", "ui", "implement"])
			expect(
				workflow.steps.find((item) => item.id === id)?.when?.(state),
			).toContain("局部批注修改");
		for (const id of [
			"rework",
			"compose",
			"verify",
			"verify-browser",
			"deliver",
		])
			expect(
				workflow.steps.find((item) => item.id === id)?.when?.(state),
			).toBeUndefined();
		expect(
			workflow.steps.find((item) => item.id === "build")?.when?.(state),
		).toBe("静态页面没有构建命令");
	});

	it("shows real route skips, confirms the design once and forwards cumulative requirements to implementation", async () => {
		const { directory, saver, path } = await fixture();
		const calls: AgentRequest[] = [];
		const scripted = fakeRuntime({
			router: JSON.stringify({
				kind: "page",
				stages: ["ux", "ui", "implement"],
				reason: "生成完整财务工作台",
			}),
			ux: "# 结构\n预算总览和审批记录",
			ui: "# 视觉\n遵循东航规范",
			"page-designer":
				"<!doctype html><html><body><h1>预算总览</h1></body></html>",
		});
		const runtime: AgentRuntime = {
			id: "controlled",
			run(request) {
				calls.push(request);
				return scripted.run(request);
			},
		};
		const spec = parseWorkflowSpec(
			`id: graph-page\ntitle: 协作\nengine: langgraph\napprovalBefore: implement\nsteps:\n${["classify", "match-skills", "assemble", "plan", "brief", "discover", "ux", "ui", "spec", "implement", "rework", "compose", "deliver"].map((id) => `  - {id: ${id}, title: ${id}, kind: internal}`).join("\n")}`,
		);
		const events: RenderingEvent[] = [];
		const bus = createEventBus();
		bus.subscribe((event) => events.push(event));
		let approvals = 0;
		const options = {
			spec,
			experts: DEFAULT_EXPERTS,
			skills: await loadSkills(join(workspaceRoot(), "config/skills")),
			designSystemRoot: join(workspaceRoot(), "config/design-systems"),
			templateRoot: join(workspaceRoot(), "config/design-templates"),
		};
		const runOptions = {
			input: "东航财务工作台，保留审批记录",
			runtime,
			rules: [],
			workspace: directory,
			bus,
			graph: { threadId: "page", checkpointer: saver },
		};
		await expect(
			runWorkflow(pageWorkflow(options), runOptions),
		).rejects.toBeInstanceOf(WorkflowPaused);
		saver.close();
		savers.splice(savers.indexOf(saver), 1);
		const reopened = new GraphCheckpointer(path);
		savers.push(reopened);
		const result = await runWorkflow(pageWorkflow(options), {
			...runOptions,
			graph: { threadId: "page", checkpointer: reopened, resume: true },
			answerer: async () => {
				approvals++;
				expect(calls.map((call) => call.role)).not.toContain("page-designer");
				return { decision: "确认", notes: "增加导出功能" };
			},
		});
		expect(calls.filter((call) => call.role === "ux")).toHaveLength(1);
		expect(calls.filter((call) => call.role === "ui")).toHaveLength(1);
		expect(result.state.effectiveTokens?.font.body).toContain("Noto Sans SC");
		expect(approvals).toBe(1);
		expect(
			events
				.filter((event) => event.type === "step:skip")
				.map((event) => event.step),
		).toEqual(["discover", "rework"]);
		const implementation = calls.find((call) => call.role === "page-designer");
		expect(implementation?.prompt).toContain("保留审批记录");
		expect(implementation?.prompt).toContain("增加导出功能");
		expect(await readFile(join(directory, "brief.md"), "utf8")).toContain(
			"增加导出功能",
		);
		expect(result.state.html).toContain("预算总览");
	});
});
