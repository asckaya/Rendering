import { expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { PAGE_ROUTE, TEST_EXPERTS } from "./fixtures/experts.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

it("classifies the employee request rather than production keywords inside attached HTML", async () => {
	const folder = await mkdtemp(join(tmpdir(), "attachment-route-"));
	try {
		const request = "在当前网页上修改背景和价格日历，使用模拟数据";
		const workflow = pageWorkflow({
			experts: TEST_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
			skills: [],
			policiesRoot: join(workspaceRoot(), "config/policies"),
			requestText: request,
		});
		const prompts: string[] = [];
		const fake = fakeRuntime({
			router: PAGE_ROUTE,
		});
		const result = await runWorkflow(
			{
				...workflow,
				steps: workflow.steps.filter((step) =>
					["classify", "route-demand"].includes(step.id),
				),
			},
			{
				workspace: folder,
				input:
					request +
					"\n\n# 本轮可引用的附件\n网页文字包含：发布、上线、生产环境、回滚",
				rules: [],
				runtime: {
					id: "controlled",
					async *run(input) {
						prompts.push(input.prompt);
						yield* fake.run(input);
					},
				},
			},
		);
		expect(result.state.demand?.route).toBe("auto");
		expect(result.state.handoff).toBeUndefined();
		expect(prompts[0]).toContain(request);
		expect(prompts[0]).not.toContain("网页文字包含");
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});
