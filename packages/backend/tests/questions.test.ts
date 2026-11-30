import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	drift,
	fingerprint,
	splitPrompt,
} from "../src/core/agents/prompt-cache.ts";
import { stableDesignerPrefix } from "../src/core/agents/prompts/designer.ts";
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
	parseQuestionForm,
	renderAnswers,
	stripQuestionForm,
} from "../src/core/run/questions.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const form = `<question-form id="discovery" title="快速对齐">
{ "questions": [
  { "id": "goal", "label": "这一页要促成什么动作？", "type": "text", "required": true },
  { "id": "audience", "label": "给谁看？", "type": "radio", "options": ["旅客", "内部员工"] }
] }
</question-form>`;

describe("structured questions", () => {
	it("parses questions", () => {
		const parsed = parseQuestionForm(form);
		expect(parsed?.id).toBe("discovery");
		expect(parsed?.questions).toHaveLength(2);
		expect(parsed?.questions[1]?.options).toEqual(["旅客", "内部员工"]);
	});

	it("all choices stay multi even when the model requests exclusive radio", () => {
		const parsed = parseQuestionForm(`<question-form id="scope">{"questions":[
			{"id":"modules","label":"计算功能","type":"radio","options":["贷款","预算"]},
			{"id":"audience","label":"使用者","type":"multi","options":["财务","管理层"]},
			{"id":"logo","label":"是否使用标识","type":"radio","exclusive":true,"options":["是","否"]}
		]}</question-form>`);
		expect(parsed?.questions.map((question) => question.type)).toEqual([
			"multi",
			"multi",
			"multi",
		]);
		if (parsed === undefined) throw new Error("parse failed");
		expect(
			renderAnswers(parsed, {
				modules: "贷款\n预算",
				audience: "财务\n管理层",
				logo: "是",
			}),
		).toContain("贷款\n预算");
	});

	it("no form or broken JSON returns undefined", () => {
		expect(parseQuestionForm("就是一段普通回复")).toBeUndefined();
		expect(
			parseQuestionForm("<question-form>{坏}</question-form>"),
		).toBeUndefined();
	});

	it("missing required answers are reported", () => {
		const parsed = parseQuestionForm(form);
		if (parsed === undefined) throw new Error("parse failed");
		expect(missingAnswers(parsed, {})).toEqual(["goal"]);
		expect(missingAnswers(parsed, { goal: "促成预订" })).toEqual([]);
	});

	it("answers fold back into text and the form is stripped from the body", () => {
		const parsed = parseQuestionForm(form);
		if (parsed === undefined) throw new Error("parse failed");
		const rendered = renderAnswers(parsed, {
			goal: "促成预订",
			audience: "旅客",
		});
		expect(rendered).toContain("促成预订");
		expect(stripQuestionForm(`开头的说明\n${form}\n结尾`)).toBe(
			"开头的说明\n\n结尾",
		);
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
			brief: "做一个首页",
			artifact: "<h1>x</h1>",
		});
		expect(prompt).toContain("只输出 JSON");
		expect(prompt).toContain("做一个首页");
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
		expect(findings.every((finding) => finding.owner === "page-designer")).toBe(
			true,
		);
	});
});

describe("prompt cache attribution", () => {
	it("identical content hashes identically", () => {
		const a = fingerprint(splitPrompt("# 一\ntext\n---\n# 二\nmore"));
		const b = fingerprint(splitPrompt("# 一\ntext\n---\n# 二\nmore"));
		expect(a.hash).toBe(b.hash);
		expect(drift(a, b)).toEqual([]);
	});

	it("changing one section names that section", () => {
		const before = fingerprint(
			splitPrompt("# 设计系统\n品牌A\n---\n# 需求\n做一个首页"),
		);
		const after = fingerprint(
			splitPrompt("# 设计系统\n品牌B\n---\n# 需求\n做一个首页"),
		);
		expect(drift(before, after)).toEqual(["设计系统"]);
	});
});

describe("stable prefix", () => {
	it("the prefix holds no request content, so the cache stays reusable", () => {
		const prefix = stableDesignerPrefix();
		expect(prefix).toContain("资深设计师");
		expect(prefix).not.toContain("航旅首页");
	});
});

describe("clarification and caching inside the workflow", () => {
	it("question, answer, advisor notes and a recorded prefix fingerprint", async () => {
		const { pageWorkflow } = await import("../src/workflows/page/index.ts");
		const { runWorkflow } = await import("../src/core/run/workflow.ts");
		const { DEFAULT_EXPERTS } = await import(
			"../src/core/config/expert-config.ts"
		);
		const { loadSkills } = await import("../src/core/skills/skill-registry.ts");
		const { parseQuestionForm: parseForm } = await import(
			"../src/core/run/questions.ts"
		);

		const form = parseForm(`<question-form id="discovery" title="快速对齐">
{ "questions": [ { "id": "goal", "label": "要促成什么动作？", "type": "text", "required": true } ] }
</question-form>`);
		if (form === undefined) throw new Error("parse failed");

		const asked: string[] = [];
		const events: string[] = [];

		const runtime = {
			id: "fake",
			async *run(request: { role: string; prompt: string }) {
				// consume only accumulates deltas, so the fake must emit them like the real adapter
				const text = request.prompt.includes("判断这个需求还缺哪些关键信息")
					? '<question-form id="discovery" title="快速对齐">{"questions":[{"id":"goal","label":"要促成什么动作？","type":"text","required":true}]}</question-form>'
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
			experts: DEFAULT_EXPERTS,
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
		expect(result.state.clarifications.join("")).toContain("促成预订");
		expect(result.state.promptFingerprint?.hash).toHaveLength(16);
		expect(events).toContain("prompt:cache");
	});
});
