import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type { RunState } from "../src/core/run/run-state.ts";
import { defineWorkflow } from "../src/core/run/workflow.ts";
import type { WorkflowBuildContext } from "../src/core/run/workflow-plugin.ts";
import { WorkflowRegistry } from "../src/core/run/workflow-plugin.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const state: RunState = {
	artifacts: [],
	artifactDir: undefined,
	findings: [],
	report: undefined,
	clarifications: [],
};

function workflow(id: string) {
	return defineWorkflow<RunState>({
		id,
		title: id,
		init: () => state,
		steps: [],
	});
}

describe("workflow registry", () => {
	it("dispatches by registered id and rejects duplicates", () => {
		const registry = new WorkflowRegistry<RunState>();
		registry.register({ id: "one", create: () => workflow("one") });
		expect(registry.ids()).toEqual(["one"]);
		expect(() =>
			registry.register({ id: "one", create: () => workflow("one") }),
		).toThrow("工作流插件重复注册：one");
	});

	it("reports the registered ids for an unknown workflow", async () => {
		const root = workspaceRoot();
		const config = await loadConfig({
			cwd: root,
			root,
			values: { experts: [] },
		});
		const context: WorkflowBuildContext = {
			id: "run",
			spec: undefined,
			config,
			experts: [],
			skills: [],
			contracts: undefined,
			devices: [],
			resourceRoot: root,
			workspace: join(root, ".rendering"),
			projectDir: "project",
			artifactsDir: join(root, ".rendering", "artifacts"),
			continuationSource: undefined,
			feedback: undefined,
			answerer: undefined,
			revision: undefined,
			parentTokens: undefined,
		};
		const registry = new WorkflowRegistry<RunState>().register({
			id: "one",
			create: () => workflow("one"),
		});
		expect(() => registry.create("missing", context)).toThrow(
			"未注册的工作流：missing。已注册：one",
		);
	});
});
