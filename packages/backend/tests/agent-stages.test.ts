import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import { resolveTarget } from "../src/core/design/target.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import {
	loadWorkflowSpec,
	parseWorkflowSpec,
} from "../src/core/run/workflow-spec.ts";
import { loadSkillRoots } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { createRoleRequests } from "../src/workflows/page/role-requests.ts";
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
	it("stops an invalid route before any page expert is called", async () => {
		const config = await loadConfig({ cwd: ROOT, root: ROOT });
		const workspace = await mkdtemp(join(tmpdir(), "invalid-route-"));
		folders.push(workspace);
		const calls: AgentRequest[] = [];
		const workflow = pageWorkflow({
			spec: await loadWorkflowSpec(join(ROOT, "config/workflows"), "solo"),
			experts: config.experts,
			skills: await loadSkillRoots(config.skillRoots),
		});
		await expect(
			runWorkflow(workflow, {
				input: "仅检查页面",
				rules: [],
				workspace,
				runtime: {
					id: "invalid",
					async *run(request) {
						calls.push(request);
						yield { type: "end", text: "直接写一个页面" };
					},
				},
			}),
		).rejects.toThrow("任务路由");
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({
			role: "router",
			tools: [],
			writePaths: [],
			skills: [],
		});
	});

	it.each(["solo", "page", "adaptive-page"])(
		"%s grants local tools by task even when an expert asks for a shell",
		async (id) => {
			const config = await loadConfig({ cwd: ROOT, root: ROOT });
			const requests = createRoleRequests({
				target: "react-vite",
				spec: await loadWorkflowSpec(join(ROOT, "config/workflows"), id),
				experts: config.experts.map((expert) => ({
					...expert,
					mcp: ["server"],
					tools: ["*", "+bash", "bash", "browser", "read", "edit"],
				})),
				skills: await loadSkillRoots(config.skillRoots),
			});
			const source = {
				role: requests.designer,
				prompt: "修改",
				writePaths: resolveTarget("react-vite").writePaths,
			};
			const code = requests.prepare("implement", source);
			expect(code.tools).toEqual([
				"read",
				"grep",
				"ls",
				"text",
				"write",
				"append",
				"edit",
				"import_asset",
				"diagnose",
			]);
			expect(code.preview).toBeUndefined();
			expect(code.systemPrompt).not.toContain("Playwright");
			expect(code.writePaths).toEqual(["src/"]);
			expect(code.mcp).toEqual([]);
			for (const stage of ["refine", "rework"]) {
				expect(requests.prepare(stage, source).tools).toEqual(["read", "edit"]);
			}
			const check = requests.prepare("refine", {
				role: requests.reviewer,
				prompt: "复查",
				readOnly: true,
			});
			expect(check).toMatchObject({
				tools: ["browser", "read"],
				preview: "dist",
				writePaths: [],
				mcp: [],
				designTools: [],
			});
			const html = createRoleRequests({
				target: "static-html",
				spec: await loadWorkflowSpec(join(ROOT, "config/workflows"), id),
				experts: config.experts,
				skills: await loadSkillRoots(config.skillRoots),
			});
			for (const step of ["implement", "rework", "refine"]) {
				const request = html.prepare(step, {
					role: html.designer,
					prompt: "实现",
					writePaths: ["dist/"],
				});
				expect(request.tools).toEqual(
					expect.arrayContaining(["append", "text", "format_html", "diagnose"]),
				);
				expect(request.tools).not.toContain("browser");
				expect(request.preview).toBeUndefined();
				expect(request.systemPrompt).toContain("不要循环自检");
				expect(request.systemPrompt).toContain("修正后直接重试整组");
			}
		},
	);

	it.each(["ux", "ui", "implement"])(
		"%s carries its own role contract and skills",
		async (stage) => {
			const { calls, config } = await stageRun(stage);
			const role = roleOf(stage);
			const expert = config.experts.find((item) => item.id === role);

			expect(calls).toHaveLength(1);
			expect(calls[0]?.role).toBe(role);
			if (!expert?.instructions) throw new Error(`missing contract: ${role}`);
			expect(calls[0]?.systemPrompt).toContain(expert.instructions);
			expect(calls[0]?.model).toBe(expert?.model);
			expect(calls[0]?.skills?.map(({ name }) => name)).toEqual(
				expert?.skills.slice(),
			);
			expect(calls[0]?.prompt).not.toContain("# 技能：");
			expect(calls[0]?.prompt.split("做一个航旅首页")).toHaveLength(2);
			if (expert?.designTools?.length)
				expect(calls[0]?.systemPrompt).toContain("design_figma");
		},
	);

	it("the structure stage writes design/ux.md, not code", async () => {
		const { workspace, calls } = await stageRun(
			"ux",
			"# 结构\n首屏：标题、主行动。",
		);
		expect(calls[0]?.writePaths).toEqual(["design/ux.md"]);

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
				"  - { id: review, title: 复核, kind: agent, role: page-checker, tools: [read, grep, ls, bash, browser, edit, write], mcp: [foreign] }",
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
		await mkdir(join(workspace, "review"));
		await writeFile(join(workspace, "review/review.md"), "上一轮旧报告");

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
		const contract = config.experts.find(
			(e) => e.id === "page-checker",
		)?.instructions;
		if (!contract) throw new Error("missing review contract");
		expect(review?.systemPrompt).toContain(contract);
		expect(review).toMatchObject({
			readOnly: true,
			tools: ["read", "grep", "ls", "browser"],
			preview: "dist",
			writePaths: [],
			mcp: [],
			designTools: [],
		});
		expect(review?.prompt).not.toContain("design_figma");
		expect(await readFile(join(workspace, "review/review.md"), "utf8")).toBe(
			"问题 → 证据 → 建议",
		);
		expect(calls[0]?.writePaths).toEqual(["dist/"]);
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
				yield {
					type: "delta",
					text: '{"kind":"page","mode":"create","stages":["ux"],"reason":"设计"}',
				};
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
