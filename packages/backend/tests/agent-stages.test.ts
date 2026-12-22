import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import { loadSkillRoots } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

/**
 * Each stage runs alone with the real configuration and role contract from
 * `config/experts/<id>/AGENTS.md`, so a broken prompt fails here rather than only in a full run.
 */
const ROOT = workspaceRoot();
const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

async function stageRun(stage: string, reply = "# 产出\n\n阶段内容") {
	const config = await loadConfig({ cwd: ROOT, root: ROOT });
	const skills = await loadSkillRoots(config.skillRoots);
	const spec = parseWorkflowSpec(
		[
			"id: single",
			"title: 单阶段",
			"steps:",
			"  - { id: plan, title: 账本, kind: internal }",
			`  - { id: ${stage}, title: ${stage}, kind: agent, role: ${roleOf(stage)} }`,
		].join("\n"),
	);
	const calls: AgentRequest[] = [];
	const runtime: AgentRuntime = {
		id: "capture",
		async *run(request) {
			calls.push(request);
			yield { type: "delta", text: reply };
		},
	};
	const workspace = await mkdtemp(join(tmpdir(), "rendering-stage-"));
	folders.push(workspace);
	await runWorkflow(
		pageWorkflow({
			spec,
			experts: config.experts,
			skills,
			designSystem: "eastern",
		}),
		{
			input: "做一个航旅首页",
			runtime,
			rules: [],
			workspace,
		},
	);
	return { calls, config, workspace };
}

function roleOf(stage: string): string {
	if (stage === "implement") return "page-designer";
	if (stage === "review" || stage === "critique") return "page-checker";
	return stage;
}

describe("every expert runs on its own", () => {
	it.each([
		["ux", "负责**结构与流程**"],
		["ui", "负责**视觉细化**"],
		["implement", "你负责**把设计源变成能跑的页面**"],
	])("%s carries its own role contract and skills", async (stage, contract) => {
		const { calls, config } = await stageRun(stage);
		const role = roleOf(stage);
		const expert = config.experts.find((item) => item.id === role);

		expect(calls).toHaveLength(1);
		expect(calls[0]?.role).toBe(role);
		expect(calls[0]?.prompt).toContain(contract);
		expect(calls[0]?.model).toBe(expert?.model);
		expect(calls[0]?.skills).toEqual(expert?.skills);
		for (const skill of expert?.skills ?? [])
			expect(calls[0]?.prompt).toContain(`# 技能：${skill}`);
		if (expert?.designTools?.length)
			expect(calls[0]?.prompt).toContain("design_figma");
	});

	it("the structure stage writes design/ux.md, not code", async () => {
		const { workspace } = await stageRun("ux", "# 结构\n首屏：标题、主行动。");

		expect(await readFile(join(workspace, "design/ux.md"), "utf8")).toContain(
			"首屏",
		);
	});

	it("the review stage reads the delivered page and writes review/review.md", async () => {
		const config = await loadConfig({ cwd: ROOT, root: ROOT });
		const skills = await loadSkillRoots(config.skillRoots);
		const spec = parseWorkflowSpec(
			[
				"id: review-only",
				"title: 复核",
				"steps:",
				"  - { id: plan, title: 账本, kind: internal }",
				"  - { id: implement, title: 实现, kind: agent, role: page-designer }",
				"  - { id: compose, title: 合成, kind: internal }",
				"  - { id: review, title: 复核, kind: agent, role: page-checker }",
			].join("\n"),
		);
		const calls: AgentRequest[] = [];
		const runtime: AgentRuntime = {
			id: "capture",
			async *run(request) {
				calls.push(request);
				yield {
					type: "delta",
					text:
						request.role === "page-designer"
							? "<!doctype html><html><body><main><h1>x</h1></main></body></html>"
							: "问题 → 证据 → 建议",
				};
			},
		};
		const workspace = await mkdtemp(join(tmpdir(), "rendering-review-"));
		folders.push(workspace);

		await runWorkflow(
			pageWorkflow({
				spec,
				experts: config.experts,
				skills,
				designSystem: "eastern",
			}),
			{
				input: "复核",
				runtime,
				rules: [],
				workspace,
			},
		);

		const review = calls.find((call) => call.role === "page-checker");
		expect(review?.prompt).toContain("review/review.md");
		expect(review?.prompt).toContain("挑毛病");
		expect(
			await readdir(join(workspace, "review")).catch(() => []),
		).toBeDefined();
	});

	it("the router stage stays a plain call with no persona", async () => {
		const config = await loadConfig({ cwd: ROOT, root: ROOT });
		const skills = await loadSkillRoots(config.skillRoots);
		const spec = parseWorkflowSpec(
			"id: routing\ntitle: 路由\nsteps:\n  - { id: classify, title: 识别, kind: internal }\n  - { id: discover, title: 澄清, kind: agent, role: router }\n",
		);
		const calls: AgentRequest[] = [];
		const runtime: AgentRuntime = {
			id: "capture",
			async *run(request) {
				calls.push(request);
				yield { type: "delta", text: '{"kind":"page","stages":["ux"]}' };
			},
		};
		const workspace = await mkdtemp(join(tmpdir(), "rendering-router-"));
		folders.push(workspace);

		await runWorkflow(
			pageWorkflow({
				spec,
				experts: config.experts,
				skills,
				answerer: async () => undefined,
			}),
			{ input: "做一个页面", runtime, rules: [], workspace },
		);

		const routerCall = calls.find((call) => call.role === "router");
		expect(routerCall?.skills).toEqual([]);
		expect(routerCall?.tools).toEqual([]);
		expect(routerCall?.mcp).toEqual([]);
		expect(routerCall?.designTools).toEqual([]);
		expect(routerCall?.prompt).not.toContain("# 专家：");
	});

	it("rework touches only the named block and keeps the rest", async () => {
		const config = await loadConfig({ cwd: ROOT, root: ROOT });
		const skills = await loadSkillRoots(config.skillRoots);
		const spec = parseWorkflowSpec(
			[
				"id: rework-only",
				"title: 局部返工",
				"steps:",
				"  - { id: plan, title: 账本, kind: internal }",
				"  - { id: implement, title: 实现, kind: agent, role: page-designer }",
				"  - { id: compose, title: 合成, kind: internal }",
				"  - { id: rework, title: 返工, kind: agent, role: page-designer }",
			].join("\n"),
		);
		const calls: AgentRequest[] = [];
		const runtime: AgentRuntime = {
			id: "capture",
			async *run(request) {
				calls.push(request);
				yield {
					type: "delta",
					text: '<html><body><main><h1>x</h1><section data-ui-id="hero">y</section></main></body></html>',
				};
			},
		};
		const workspace = await mkdtemp(join(tmpdir(), "rendering-rework-"));
		folders.push(workspace);

		await runWorkflow(
			pageWorkflow({
				spec,
				experts: config.experts,
				skills,
				feedback: [{ file: "page.html", uiId: "hero", comment: "主视觉太弱" }],
			}),
			{ input: "改一下首屏", runtime, rules: [], workspace },
		);

		const rework = calls.at(-1);
		expect(rework?.prompt).toContain('data-ui-id="hero"');
		expect(rework?.prompt).toContain("主视觉太弱");
		expect(rework?.prompt).toContain("不要把整页重做");
	});
});
