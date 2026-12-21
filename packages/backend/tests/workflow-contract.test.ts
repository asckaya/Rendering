import { describe, expect, it } from "bun:test";
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";

describe("workflow and executor contract", () => {
	it("runs only declared steps in configured order", () => {
		const spec = parseWorkflowSpec(
			"id: custom\ntitle: 定制协作\nsteps:\n  - {id: classify, title: 识别, kind: internal}\n  - {id: deliver, title: 交付, kind: deliver}\n",
		);
		expect(
			pageWorkflow({ spec, experts: [], skills: [] }).steps.map(
				(step) => step.id,
			),
		).toEqual(["classify", "deliver"]);
	});
	it("a step kind with no implementation fails explicitly", () => {
		const spec = parseWorkflowSpec(
			"id: custom\ntitle: 定制协作\nsteps:\n  - {id: unknown, title: 未实现的步骤, kind: agent}\n",
		);
		expect(() => pageWorkflow({ spec, experts: [], skills: [] })).toThrow(
			"尚未实现",
		);
	});
});
