import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { fileConfigSchema } from "../src/core/config/config-schema.ts";
import {
	activeSteps,
	loadWorkflowSpec,
	parseWorkflowSpec,
} from "../src/core/run/workflow-spec.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const raw = `
id: demo
title: 演示团
steps:
  - id: plan
    title: 计划
    kind: internal
  - id: implement
    title: 实现
    kind: agent
    role: page-designer
    model: qwen-max
    tools: [read, write, bash]
    read: [ledger/task.md]
    write: [dist/index.html]
  - id: old
    title: 关掉的步骤
    kind: internal
    enabled: false
`;

describe("orchestration spec", () => {
	it("has no default total deadline and rejects negative values", () => {
		expect(fileConfigSchema.parse({}).timeoutMs).toBe(0);
		expect(fileConfigSchema.parse({ timeoutMs: 0 }).timeoutMs).toBe(0);
		expect(fileConfigSchema.parse({ timeoutMs: 25 }).timeoutMs).toBe(25);
		expect(() => fileConfigSchema.parse({ timeoutMs: -1 })).toThrow();
	});
	it("leaves normal expert execution uncapped in both bundled graph workflows", async () => {
		for (const id of ["page", "adaptive-page"]) {
			const spec = await loadWorkflowSpec(
				join(workspaceRoot(), "config/workflows"),
				id,
			);
			expect(spec.engine).toBe("langgraph");
			expect(spec.steps.every((step) => step.budget === undefined)).toBe(true);
		}
	});
	it("requires an enabled approval target and a graph engine", () => {
		const raw =
			"id: gate\ntitle: 确认\napprovalBefore: implement\nsteps:\n  - {id: implement, title: 实现, kind: agent}\n";
		expect(() => parseWorkflowSpec(raw)).toThrow("langgraph");
		expect(parseWorkflowSpec(`engine: langgraph\n${raw}`).approvalBefore).toBe(
			"implement",
		);
		expect(() =>
			parseWorkflowSpec(
				`engine: langgraph\n${raw.replace("kind: agent", "kind: agent, enabled: false")}`,
			),
		).toThrow("已启用");
	});
	it("parses and preserves order", () => {
		const spec = parseWorkflowSpec(raw);
		expect(spec.steps.map((step) => step.id)).toEqual([
			"plan",
			"implement",
			"old",
		]);
		expect(spec.description).toBe("");
	});

	it("steps with enabled: false do not run", () => {
		const spec = parseWorkflowSpec(raw);
		expect(activeSteps(spec).map((step) => step.id)).toEqual([
			"plan",
			"implement",
		]);
	});

	it("agent steps keep model and read/write declarations", () => {
		const step = parseWorkflowSpec(raw).steps.find(
			(item) => item.id === "implement",
		);
		expect(step?.model).toBe("qwen-max");
		expect(step?.write).toEqual(["dist/index.html"]);
	});

	it("malformed files name the field", () => {
		expect(() => parseWorkflowSpec("id: x\nsteps: []")).toThrow(/steps/);
		expect(() =>
			parseWorkflowSpec(`
id: dup
title: 重复
steps:
  - { id: a, title: A, kind: internal }
  - { id: a, title: B, kind: internal }
`),
		).toThrow(/步骤 id 重复/);
	});

	it("the bundled team loads with structure and visual stages", async () => {
		const page = await loadWorkflowSpec(
			join(workspaceRoot(), "config/workflows"),
			"page",
		);

		expect(page.steps.length).toBeGreaterThan(10);
		expect(page.steps.find((step) => step.id === "ux")?.role).toBe("ux");
		expect(page.steps.find((step) => step.id === "ui")?.role).toBe("ui");
		expect(page.steps.find((step) => step.id === "implement")?.role).toBe(
			"page-designer",
		);
	});

	it("the solo team runs one expert with the structure and visual skills too", async () => {
		const solo = await loadWorkflowSpec(
			join(workspaceRoot(), "config/workflows"),
			"solo",
		);
		const build = solo.steps.find((step) => step.id === "implement");

		// One expert writes the page; the reviewer is a second, independent reading.
		expect(solo.steps.filter((step) => step.kind === "agent")).toHaveLength(2);
		expect(build?.role).toBe("page-designer");
		expect(build?.skills).toEqual(
			expect.arrayContaining([
				"information-architecture",
				"user-flow-diagram",
				"wireframe-spec",
				"visual-design-foundations",
				"layout-grid",
			]),
		);
		expect(solo.steps.find((step) => step.id === "review")?.role).toBe(
			"page-checker",
		);
	});
});
