import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { AgentRequest } from "../src/core/agents/agent-runtime.ts";
import { drift, fingerprint } from "../src/core/agents/prompt-cache.ts";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs.ts";
import {
	converge,
	critiqueFindings,
	DEFAULT_CRITIQUE,
	PANEL_ROLES,
	panelPrompt,
	parseVerdict,
} from "../src/core/run/critique.ts";
import {
	missingAnswers,
	type QuestionForm,
	renderAnswers,
} from "../src/core/run/questions.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const form: QuestionForm = {
	id: "discovery",
	title: "快速对齐",
	questions: [
		{ id: "goal", label: "目标", type: "text", required: true, options: [] },
		{
			id: "audience",
			label: "受众",
			type: "multi",
			required: false,
			options: ["员工", "旅客"],
		},
	],
};
describe("structured questions", () => {
	it("keeps required and multi-select answers in the next stage's context", () => {
		expect(missingAnswers(form, {})).toEqual(["goal"]);
		const answers = { goal: "促成预订", audience: "员工\n旅客" };
		expect(missingAnswers(form, answers)).toEqual([]);
		expect(renderAnswers(form, answers)).toContain("员工\n旅客");
		expect(renderAnswers(form, answers)).toContain("促成预订");
	});
});
describe("review panel", () => {
	it("five perspectives exist with distinct jobs", () => {
		expect(PANEL_ROLES.map((role) => role.id)).toEqual([
			"designer",
			"brand",
			"critic",
			"a11y",
			"copy",
		]);
		expect(new Set(PANEL_ROLES.map((role) => role.focus)).size).toBe(5);
	});

	it("review prompts demand JSON only", () => {
		const prompt = panelPrompt({
			role: PANEL_ROLES[0] as (typeof PANEL_ROLES)[number],

			artifact: "<h1>x</h1>",
		});
		expect(prompt).toContain("只输出 JSON");
		expect(prompt).toContain("<h1>x</h1>");
	});

	it("scores parse and unparseable output counts as 0, never a pass", () => {
		expect(
			parseVerdict("designer", '{"score": 88, "mustFix": [], "notes": "好"}')
				.score,
		).toBe(88);
		expect(parseVerdict("designer", "我觉得还行").score).toBe(0);
		expect(parseVerdict("designer", '{"score": 120}').score).toBe(100);
	});

	it("no convergence while must-fix items remain above the threshold", () => {
		const verdicts = [
			parseVerdict("a", '{"score": 90, "mustFix": ["首屏没有重点"]}'),
			parseVerdict("b", '{"score": 90, "mustFix": []}'),
		];
		expect(converge(1, verdicts, DEFAULT_CRITIQUE).converged).toBe(false);

		const clean = [
			parseVerdict("a", '{"score": 90}'),
			parseVerdict("b", '{"score": 85}'),
		];
		expect(converge(1, clean, DEFAULT_CRITIQUE).converged).toBe(true);
	});

	it("verdicts become check findings", () => {
		const result = converge(
			1,
			[parseVerdict("designer", '{"score": 60, "mustFix": ["层级平"]}')],
			{
				maxRounds: 2,
				scoreThreshold: 80,
			},
		);
		const findings = critiqueFindings(result);
		expect(findings.some((finding) => finding.level === "fail")).toBe(true);
		expect(findings.every((finding) => finding.owner === undefined)).toBe(true);
	});
});

describe("prompt cache attribution", () => {
	it("identical content hashes identically", () => {
		const sections = [
			{ name: "角色", text: "text" },
			{ name: "任务", text: "more" },
		];
		const a = fingerprint(sections);
		const b = fingerprint(sections);
		expect(a.hash).toBe(b.hash);
		expect(drift(a, b)).toEqual([]);
	});

	it("changing one section names that section", () => {
		const request = { name: "需求", text: "做一个首页" };
		const before = fingerprint([{ name: "设计系统", text: "品牌A" }, request]);
		const after = fingerprint([{ name: "设计系统", text: "品牌B" }, request]);
		expect(drift(before, after)).toEqual(["设计系统"]);
	});
});

describe("clarification and caching inside the workflow", () => {
	it("question, answer and a recorded prefix fingerprint", async () => {
		const { pageWorkflow } = await import("../src/workflows/page/index.ts");
		const { runWorkflow } = await import("../src/core/run/workflow.ts");
		const { PAGE_ROUTE, TEST_EXPERTS } = await import("./fixtures/experts.ts");
		const { loadSkills } = await import("../src/core/skills/skill-registry.ts");
		const asked: string[] = [];
		const events: string[] = [];

		const runtime = {
			id: "fake",
			async *run(request: AgentRequest) {
				expect(request.ask).toBeFunction();
				if (request.prompt.includes("判断这个需求还缺哪些关键信息"))
					await request.ask?.(form);
				const text =
					request.role === "router"
						? PAGE_ROUTE
						: request.role === "page-designer"
							? '<!DOCTYPE html><html><head><title>航旅首页</title></head><body><main data-ui-id="hero"><h1>首页</h1><p>中国东方航空让旅程更从容，380 条航线覆盖 18 个国家和地区，会员可在线值机、选座与升舱，客服电话 95530 全天在线。</p><p>热门航线有上海到北京每天 32 班，飞行 2 小时 15 分；上海到香港每天 18 班；昆明到上海每天 12 班。行李直挂、机上网络与贵宾休息室可以随票预订，会员积分可以兑换升舱券，改签与退票规则以购票时的舱位条款为准。p><section class="cards"><article>上海到北京每天 32 班，飞行 2 小时 15 分。</article></section></main></body></html>'
							: request.role === "page-checker"
								? '{"score":90,"mustFix":[],"notes":"可以"}'
								: "# 设计文档\n\n结论";

				yield { type: "delta" as const, text };
				yield { type: "end" as const, text };
			},
		};

		const skills = await loadSkills(
			join(workspaceRoot(), PRODUCT_DIRS.builtinSkills),
		);
		const workflow = pageWorkflow({
			experts: TEST_EXPERTS,
			skills,
			designSystemRoot: join(workspaceRoot(), PRODUCT_DIRS.designSystems),
			templateRoot: join(workspaceRoot(), PRODUCT_DIRS.templates),
			answerer: async (received) => {
				asked.push(received.questions[0]?.label ?? "");
				return { goal: "促成预订" };
			},
		});

		const bus = {
			emit: (event: { type: string }) => events.push(event.type),
			subscribe: () => () => undefined,
		};

		const result = await runWorkflow(workflow, {
			input: "做一个首页",
			runtime: runtime as never,
			rules: [],
			bus: bus as never,
		});

		expect(asked).toHaveLength(1);
		expect(Object.values(result.state.clarifications).join("")).toContain(
			"促成预订",
		);
		expect(result.state.promptFingerprint?.hash).toHaveLength(16);
		expect(events).toContain("prompt:cache");
	});
});
