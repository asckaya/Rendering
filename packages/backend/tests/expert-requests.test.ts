import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentRequest, AgentRuntime } from "../src/core/agent-runtime.ts";
import { createEventBus, type RenderingEvent } from "../src/core/event-bus.ts";
import type { ExpertConfig } from "../src/core/expert-config.ts";
import type { Skill } from "../src/core/skill-registry.ts";
import { runWorkflow } from "../src/core/workflow.ts";
import { parseWorkflowSpec } from "../src/core/workflow-spec.ts";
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
		"  - { id: design, title: 视觉设计, kind: fanout, roles: [visual] }",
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
						: `${request.role} 的实际建议`;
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
		expect(calls[0]?.prompt).not.toContain("node src/modes/cli/tools.ts");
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
			"没有配置负责设计的专家",
		);
	});

	it("an unwired MCP is not passed off as a live connection, and dispatch validates against experts that really exist", () => {
		expect(() =>
			pageWorkflow({
				spec,
				experts: experts.map((expert) =>
					expert.id === "qa" ? { ...expert, mcp: ["docs"] } : expert,
				),
				skills,
			}),
		).toThrow("MCP");
		const requests = createRoleRequests({ spec, experts, skills });
		expect(requests.repairRole("adaptation")).toBe("writer");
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
