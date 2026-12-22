import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import type { ExpertConfig } from "../src/core/config/expert-config.ts";
import { loadDesignSystem } from "../src/core/design/design-system.ts";
import {
	createEventBus,
	type RenderingEvent,
} from "../src/core/run/event-bus.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import type { Skill } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { createRoleRequests } from "../src/workflows/page/role-requests.ts";

const skills: Skill[] = [
	"visual-skill",
	"code-skill",
	"qa-skill",
	"responsive",
].map((name) => ({
	meta: { name, description: `description:${name}` },
	dir: `/test/skills/${name}`,
	body: `BODY:${name}`,
}));
const experts: ExpertConfig[] = [
	{
		id: "visual",
		title: "视觉专家",
		brief: "以品牌规范约束这次设计",
		model: "visual-model",
		skills: ["visual-skill", "responsive"],
		mcp: [],
		designTools: ["figma"],
		thinkingLevel: "high",
	},
	{
		id: "writer",
		title: "实现专家",
		brief: "生成可运行页面并保留可访问性",
		model: "code-model",
		skills: ["code-skill", "responsive"],
		mcp: [],
		tools: ["read", "write"],
	},
	{
		id: "qa",
		title: "复核专家",
		brief: "按规范检查交付结果",
		model: "qa-model",
		skills: ["qa-skill", "responsive"],
		mcp: [],
	},
];
const spec = parseWorkflowSpec(
	[
		"id: custom",
		"title: 自定义三专家",
		"steps:",
		"  - { id: plan, title: 计划, kind: internal }",
		"  - { id: brief, title: 任务说明, kind: internal }",
		"  - { id: ux, title: 结构设计, kind: agent, role: visual }",
		"  - { id: implement, title: 页面实现, kind: agent, role: writer, model: stage-model, tools: [read, write, edit] }",
		"  - { id: compose, title: 整理页面, kind: internal }",
		"  - { id: review, title: 复核, kind: agent, role: qa }",
	].join("\n"),
);
const folders: string[] = [];
afterEach(async () => {
	for (const folder of folders.splice(0))
		await rm(folder, { recursive: true, force: true });
});

describe("real expert configuration reaches execution requests", () => {
	it("three real experts pass their role, responsibilities, model, skill body and tools into their own calls", async () => {
		const workspace = await mkdtemp(join(tmpdir(), "rendering-experts-"));
		folders.push(workspace);
		const calls: AgentRequest[] = [];
		const events: RenderingEvent[] = [];
		const bus = createEventBus();
		bus.subscribe((event) => events.push(event));
		const runtime: AgentRuntime = {
			id: "capture",
			async *run(request) {
				calls.push(request);
				if (request.role === "writer") yield { type: "tool", name: "write" };
				const text =
					request.role === "writer"
						? '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><main><h1>真实实现</h1></main></body></html>'
						: `# ${request.role} 的产出\n\n${request.role} 的实际建议`;
				yield { type: "delta", text };
				yield { type: "end", text };
			},
		};
		const result = await runWorkflow(pageWorkflow({ spec, experts, skills }), {
			input: "做一个首页",
			runtime,
			rules: [],
			workspace,
			bus,
		});
		expect(calls.map((call) => call.role)).toEqual(["visual", "writer", "qa"]);
		expect(events).toContainEqual({
			type: "agent:tool",
			step: "implement",
			name: "write",
		});
		expect(calls.map((call) => call.model)).toEqual([
			"visual-model",
			"stage-model",
			"qa-model",
		]);
		for (const [index, expert] of experts.entries()) {
			expect(calls[index]?.prompt).toContain(expert.title);
			expect(calls[index]?.prompt).toContain(expert.brief);
			expect(calls[index]?.skills).toEqual(expert.skills);
			for (const name of expert.skills)
				expect(calls[index]?.prompt).toContain(`BODY:${name}`);
		}
		expect(calls[0]?.prompt).not.toContain("BODY:code-skill");
		expect(calls[0]?.prompt).toContain("Figma");
		expect(calls[0]?.prompt).toContain("design_figma");
		expect(calls[0]?.designTools).toEqual(["figma"]);
		expect(calls[1]?.designTools).toEqual([]);
		expect(calls[0]?.thinkingLevel).toBe("high");
		expect(calls[1]?.thinkingLevel).toBeUndefined();
		expect(calls[1]?.tools).toEqual(["read", "write", "edit"]);
		expect(result.state.experts.writer).toContain("真实实现");
		expect(result.state.experts.qa).toContain("实际建议");
		const ledger = await readFile(join(workspace, "ledger/tasks.json"), "utf8");
		expect(ledger).toContain("writer");
		expect(ledger).not.toContain("page-designer");
	});

	it("all four stages receive the selected brand evidence outside their workspace, while the router stays plain", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-brand-"));
		folders.push(root);
		const brand = join(root, "brands", "custom-brand");
		const workspace = join(root, "task");
		await mkdir(join(brand, "assets"), { recursive: true });
		await mkdir(join(brand, "knowledge"), { recursive: true });
		await mkdir(workspace);
		await writeFile(join(brand, "DESIGN.md"), "CUSTOM-BRAND-DOCUMENT");
		await writeFile(join(brand, "tokens.json"), '{"name":"测试品牌"}');
		await writeFile(
			join(brand, "references.json"),
			'{"inject":["assets/manifest.json","knowledge/rules.json"]}',
		);
		await writeFile(
			join(brand, "assets/manifest.json"),
			'{"assets":[{"id":"original-mark","path":"assets/mark.png"}]}',
		);
		await writeFile(
			join(brand, "knowledge/rules.json"),
			'{"rule":"keep-original-mark","sourcePage":7}',
		);
		const fourStages = parseWorkflowSpec(
			"id: brand-team\ntitle: 品牌协作\nsteps:\n" +
				"  - {id: plan, title: 计划, kind: internal}\n" +
				"  - {id: brief, title: 需求, kind: internal}\n" +
				"  - {id: ux, title: 结构, kind: agent, role: visual}\n" +
				"  - {id: ui, title: 视觉, kind: agent, role: visual}\n" +
				"  - {id: implement, title: 实现, kind: agent, role: writer}\n" +
				"  - {id: compose, title: 整理, kind: internal}\n" +
				"  - {id: review, title: 复核, kind: agent, role: qa}\n",
		);
		const calls: AgentRequest[] = [];
		const runtime: AgentRuntime = {
			id: "brand-capture",
			async *run(request) {
				calls.push(request);
				const text =
					request.role === "writer"
						? "<html><body><h1>交付</h1></body></html>"
						: "# 设计意见\n\n## 页面规格\n\n保留品牌区域与主任务。";
				yield { type: "delta", text };
				yield { type: "end", text };
			},
		};
		await runWorkflow(
			pageWorkflow({
				spec: fourStages,
				experts,
				skills,
				designSystemRoot: join(root, "brands"),
				designSystem: "custom-brand",
			}),
			{ input: "设计品牌页面", runtime, workspace, rules: [] },
		);
		expect(calls.map((call) => call.role)).toEqual([
			"visual",
			"visual",
			"writer",
			"qa",
		]);
		for (const call of calls) {
			expect(call.prompt).toContain(brand);
			expect(call.prompt.match(/CUSTOM-BRAND-DOCUMENT/g)).toHaveLength(1);
			expect(call.prompt).toContain("original-mark");
			expect(call.prompt).toContain("keep-original-mark");
			expect(call.prompt).not.toContain("config/design-systems/eastern");
		}
		expect(calls[3]?.prompt).toContain("design/ui.md");
		const system = await loadDesignSystem(join(root, "brands"), "custom-brand");
		const requests = createRoleRequests({ spec: fourStages, experts, skills });
		const repair = requests.prepare(
			"implement",
			{ role: "writer", prompt: "修复品牌问题" },
			system,
		);
		expect(repair.prompt).toContain("original-mark");
		expect(repair.prompt).toContain("keep-original-mark");
		const route = requests.prepare(
			"route",
			{ role: "router", prompt: "任务分类" },
			system,
		);
		expect(route.prompt).toBe("任务分类");
	});

	it("supplements with the same question id accumulate before the expert resumes and reach every later stage and delivery", async () => {
		const workspace = await mkdtemp(join(tmpdir(), "rendering-requirements-"));
		folders.push(workspace);
		const cumulative = parseWorkflowSpec(
			"id: cumulative\ntitle: 累计需求\nsteps:\n" +
				"  - {id: discover, title: 澄清, kind: agent, role: router}\n" +
				"  - {id: plan, title: 计划, kind: internal}\n" +
				"  - {id: brief, title: 需求, kind: internal}\n" +
				"  - {id: ux, title: 结构, kind: agent, role: visual}\n" +
				"  - {id: ui, title: 视觉, kind: agent, role: visual}\n" +
				"  - {id: implement, title: 实现, kind: agent, role: writer}\n" +
				"  - {id: compose, title: 整理, kind: internal}\n" +
				"  - {id: review, title: 复核, kind: agent, role: qa}\n" +
				"  - {id: deliver, title: 交付, kind: internal}\n",
		);
		let discoveryTurns = 0;
		let designTurns = 0;
		const calls: AgentRequest[] = [];
		const form = (id: string) =>
			`<question-form id="${id}">{"questions":[{"id":"modules","label":"需要哪些功能","type":"radio","options":["预算收支","图表导出","贷款试算","方案对比"],"required":true}]}</question-form>`;
		const runtime: AgentRuntime = {
			id: "cumulative-capture",
			async *run(request) {
				calls.push(request);
				let text = "# 设计文档\n\n## 功能\n\n按累计需求交付。";
				if (request.role === "router")
					text = ++discoveryTurns === 1 ? form("first") : "SKIP";
				else {
					expect(request.prompt).toContain("预算收支\n图表导出");
					const brief = await readFile(join(workspace, "brief.md"), "utf8");
					expect(brief).toContain("预算收支\n图表导出");
					if (request.role === "visual" && ++designTurns === 1)
						text = form("second");
					else {
						expect(request.prompt).toContain("贷款试算\n方案对比");
						expect(brief).toContain("贷款试算\n方案对比");
					}
					if (request.role === "writer")
						text =
							"<!doctype html><html><head></head><body><main>财务工具</main></body></html>";
				}
				yield { type: "delta", text };
				yield { type: "end", text };
			},
		};
		const result = await runWorkflow(
			pageWorkflow({
				spec: cumulative,
				experts,
				skills,
				answerer: async (received) => {
					expect(received.questions[0]?.type).toBe("multi");
					return {
						modules:
							received.id === "first"
								? "预算收支\n图表导出"
								: "贷款试算\n方案对比",
					};
				},
			}),
			{ input: "财务计算页面", runtime, rules: [], workspace },
		);
		expect(result.state.clarifications).toHaveLength(2);
		expect(result.state.consultation).toEqual([]);
		expect(calls.map((call) => call.role)).toEqual([
			"router",
			"router",
			"visual",
			"visual",
			"visual",
			"writer",
			"qa",
		]);
		const requirements = result.state.artifacts.find(
			(artifact) => artifact.name === "requirements.md",
		);
		expect(requirements?.contents).toContain("预算收支\n图表导出");
		expect(requirements?.contents).toContain("贷款试算\n方案对比");
		expect(requirements?.contents).toContain("第 1 轮补充");
		expect(requirements?.contents).toContain("第 2 轮补充");
	});

	it("an expert can ask before it builds, and the answer reaches the next stage", async () => {
		const implementation = parseWorkflowSpec(
			"id: direct\ntitle: 直接实现\nsteps:\n  - {id: plan, title: 账本, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: writer}\n",
		);
		const prompts: string[] = [];
		let turn = 0;
		const runtime: AgentRuntime = {
			id: "asking",
			async *run(request) {
				prompts.push(request.prompt);
				turn += 1;
				const text =
					turn === 1
						? '<question-form id="scope">{"questions":[{"id":"goal","label":"主任务","type":"text","required":true}]}</question-form>'
						: "<h1>页面</h1>";
				yield { type: "delta", text };
			},
		};
		const asked: string[] = [];
		const result = await runWorkflow(
			pageWorkflow({
				spec: implementation,
				experts,
				skills,
				answerer: async (form) => {
					asked.push(form.id);
					return { goal: "查看订单" };
				},
			}),
			{ input: "做一个页面", runtime, rules: [] },
		);

		expect(asked).toEqual(["scope"]);
		expect(prompts).toHaveLength(2);
		expect(prompts[1]).toContain("查看订单");
		expect(result.state.clarifications.join("")).toContain("查看订单");
	});

	it("the implementation stage can use real experts alone without silently skipping for a missing design stage", async () => {
		const implementation = parseWorkflowSpec(
			"id: direct\ntitle: 直接实现\nsteps:\n  - {id: plan, title: 账本, kind: internal}\n  - {id: implement, title: 实现, kind: agent, role: writer}\n",
		);
		const calls: AgentRequest[] = [];
		const runtime: AgentRuntime = {
			id: "capture",
			async *run(request) {
				calls.push(request);
				yield { type: "delta", text: "<h1>页面</h1>" };
			},
		};
		await runWorkflow(pageWorkflow({ spec: implementation, experts, skills }), {
			input: "做一个页面",
			runtime,
			rules: [],
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.role).toBe("writer");
		expect(calls[0]?.model).toBe("code-model");
		expect(calls[0]?.tools).toEqual(["read", "write"]);
	});

	it("missing team roles, skills or duplicate expert ids fail before execution", () => {
		expect(() =>
			pageWorkflow({
				spec,
				experts: experts.filter((expert) => expert.id !== "visual"),
				skills,
			}),
		).toThrow("未配置的专家：visual");
		expect(() =>
			pageWorkflow({
				spec,
				experts,
				skills: skills.filter((skill) => skill.meta.name !== "responsive"),
			}),
		).toThrow("不存在的技能：responsive");
		expect(() =>
			pageWorkflow({
				spec,
				experts: [...experts, experts[0] as ExpertConfig],
				skills,
			}),
		).toThrow("专家标识重复");
		expect(() => pageWorkflow({ experts: [], skills: [] })).toThrow(
			"未配置的专家：ux",
		);
	});

	it("MCP server names are validated, and dispatch checks experts that really exist", () => {
		expect(() =>
			pageWorkflow({
				spec,
				experts: experts.map((expert) =>
					expert.id === "qa" ? { ...expert, mcp: ["Not Valid"] } : expert,
				),
				skills,
			}),
		).toThrow("MCP");
		const requests = createRoleRequests({ spec, experts, skills });
		expect(requests.repairRole("adaptation")).toBe("visual");
		expect(requests.repairRole(undefined)).toBe("writer");
		expect(() => requests.repairRole("unregistered-owner")).toThrow(
			"未配置的专家",
		);
	});

	it("a user-supplied design reference URL enters the read-only tool context, never the prompt or model arguments", () => {
		const requests = createRoleRequests({
			spec,
			experts,
			skills,
			designProvider: {
				id: "penpot",
				ref: "file-id",
				baseUrl: "https://trusted.example/penpot",
			},
		});
		const request = requests.prepare("implement", {
			role: "writer",
			prompt: "读取文件",
		});
		expect(request.designToolBaseUrls).toEqual({
			penpot: "https://trusted.example/penpot",
		});
		expect(request.prompt).not.toContain("https://trusted.example");
	});
});
