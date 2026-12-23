import { describe, expect, it, vi } from "bun:test";
import { mkdtempSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRuntime } from "../src/core/agents/agent-runtime.ts";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs.ts";
import type { RuleLayer } from "../src/core/config/rule-resolver.ts";
import { loadDesignSystem } from "../src/core/design/design-system.ts";
import * as browserChecks from "../src/core/infra/browser-checks.ts";
import { writeArtifacts } from "../src/core/run/artifacts.ts";
import { OutputBudgetError } from "../src/core/run/errors.ts";
import {
	createEventBus,
	type RenderingEvent,
} from "../src/core/run/event-bus.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { pageChecks, runPageChecks } from "../src/workflows/page/checks.ts";
import { isUsableDocument, pageWorkflow } from "../src/workflows/page/index.ts";
import { initialPageState } from "../src/workflows/page/state.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { PAGE_ROUTE, TEST_EXPERTS } from "./fixtures/experts.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const ROOT = workspaceRoot();

const RULES: readonly RuleLayer[] = [
	{ id: "brand", priority: 10, values: { theme: "brand" } },
	{ id: "policy", priority: 100, values: {}, forbid: ["raw-hex"] },
];

/** Copy long enough to pass the "页面有实质内容" gate. */
const COPY =
	"中国东方航空让旅程更从容，380 条航线覆盖 18 个国家和地区，东方万里行会员都能在线办理值机、选座与升舱。" +
	"热门航线有上海到北京每天 32 班，上海到香港每天 18 班，昆明到上海每天 12 班，客服电话 95530 全天在线。" +
	"行李直挂、机上网络与贵宾休息室可以随票预订，会员积分也能直接兑换升舱券。" +
	"订票前请确认证件与签证有效期，改签与退票规则以购票时的舱位条款为准，行程单可以在官网下载，超过 24 小时的订单请到我的行程里处理。";

const REPLIES: Readonly<Record<string, string>> = {
	router: PAGE_ROUTE,
	ux: "# 结构\n首屏：标题、副标题、主行动。三档断点，375 下折叠导航。",
	ui: "# 视觉\n主色 #0b318f，字阶 48/16，间距 8 的倍数。",
	"page-designer": [
		"<title>中国东方航空 · 让旅程更从容</title>",
		'<header class="site-header"><nav class="nav">机票预订 航班动态 增值服务</nav></header>',
		'<main><section class="hero"><h1 class="hero-title">中国东方航空 · 让旅程更从容</h1>',
		'<p class="hero-lead">380+ 航线覆盖 18 个国家和地区，东方万里行会员体系为您提供全流程服务，从值机、选座到升舱都能在线办理。</p>',
		'<a class="cta" href="#search">立即查询</a></section>',
		'<section class="cards"><article class="card">上海到北京每天 32 班，飞行 2 小时 15 分，经济舱与公务舱同时候补。</article>',
		'<article class="card">上海到香港每天 18 班，昆明到上海每天 12 班，会员可用积分兑换升舱。</article>',
		'<article class="card">客服电话 95530 全天在线，行李直挂、机上网络与贵宾休息室随票预订。</article></section></main>',
	].join(""),
};

async function run(
	overrides: Record<string, string> = {},
	runtime?: AgentRuntime,
) {
	const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
	const bus = createEventBus();
	const events: RenderingEvent[] = [];
	bus.subscribe((event) => events.push(event));

	const result = await runWorkflow(
		pageWorkflow({ experts: TEST_EXPERTS, skills }),
		{
			input: "做一个航旅首页",
			runtime: runtime ?? fakeRuntime({ ...REPLIES, ...overrides }),
			rules: RULES,
			bus,
		},
	);

	return { result, events, skills };
}

describe("design document gate", () => {
	it("accepts a headed, sectioned document", () => {
		expect(isUsableDocument("# 结构\n\n## 主任务\n查航班")).toBe(true);
	});

	it("rejects narration, headings without content, and empty replies", () => {
		expect(isUsableDocument("Let me read the design system.")).toBe(false);
		expect(isUsableDocument("# 只有标题")).toBe(false);
		expect(isUsableDocument("")).toBe(false);
	});

	it("a narrator expert fails the stage instead of marking it done", async () => {
		const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
		await expect(
			runWorkflow(pageWorkflow({ experts: TEST_EXPERTS, skills }), {
				input: "x",
				runtime: fakeRuntime({
					router: PAGE_ROUTE,
					ux: "Let me read the design system first.",
					ui: "# 视觉\n主色。",
					"page-designer": "<h1>页面</h1>",
				}),
				rules: RULES,
			}),
		).rejects.toThrow(/没有产出可用文档/u);
	});

	it("keeps a document whose write landed before the output budget ran out", async () => {
		const { result } = await run(
			{},
			fakeRuntime(REPLIES, {
				before: async (request) => {
					if (request.role !== "ux") return;
					await writeFile(
						join(request.cwd ?? "", "design/ux.md"),
						"# 结构\n\n## 首屏\n标题、副标题与主行动，375 下折叠导航。\n",
						"utf8",
					);
					throw new OutputBudgetError("这一轮把输出预算用完了");
				},
			}),
		);

		expect(result.trace.find((entry) => entry.step === "ux")?.status).toBe(
			"done",
		);
	});
});

describe("pageWorkflow", () => {
	it("runs all five stages in order", async () => {
		const { result } = await run();

		expect(result.trace.map((entry) => entry.step)).toEqual([
			"classify",
			"match-skills",
			"route-demand",
			"discover",
			"assemble",
			"plan",
			"brief",
			"ux",
			"ui",
			"spec",
			"scaffold",
			"install",
			"implement",
			"rework",
			"build",
			"compose",
			"verify",
			"verify-browser",
			"review",
			"critique",
			"refine",
			"deliver",
		]);
		// Four stages have nothing to do in a headless static run, and say so instead of showing a
		// green tick: nobody can answer a clarifying question, there is no element feedback, a static
		// page needs no scaffold and has no build.
		const skipped = result.trace.filter((entry) => entry.status === "skipped");
		expect(skipped.map((entry) => entry.step)).toEqual([
			"discover",
			"scaffold",
			"install",
			"rework",
			"build",
		]);
		expect(
			result.trace
				.filter((entry) => entry.status !== "skipped")
				.every((entry) => entry.status === "done"),
		).toBe(true);
	});

	it("a must-fix review item becomes a blocking finding", async () => {
		const { result } = await run({
			"page-checker": JSON.stringify({
				findings: [
					{
						level: "fail",
						owner: "page-designer",
						message: "主任务走不通。",
						evidence: "提交后没有响应",
					},
					{
						level: "warn",
						owner: "page-designer",
						message: "统一图标风格。",
						evidence: "导航区",
					},
				],
			}),
		});

		const blocking = result.state.findings.filter(
			(finding) => finding.check === "专家复核" && finding.level === "fail",
		);
		expect(blocking.map((finding) => finding.message)).toEqual([
			"主任务走不通。",
		]);
		expect(result.state.report?.summary.fail).toBeGreaterThan(0);
	});

	it("a routed-out stage is recorded as skipped, never as done work", async () => {
		const workspace = mkdtempSync(join(tmpdir(), "rendering-route-"));
		const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
		const bus = createEventBus();
		const events: RenderingEvent[] = [];
		bus.subscribe((event) => events.push(event));

		const result = await runWorkflow(
			pageWorkflow({ experts: TEST_EXPERTS, skills }),
			{
				input: "给这个落地页补一段价格区块",
				runtime: fakeRuntime({
					router:
						'{"kind":"page","mode":"create","stages":["ui","implement"],"reason":"结构与内容已逐块给定"}',
					ui: "# 视觉\n主色 #0b318f，字阶 48/16。",
					"page-designer": `${COPY}<h1 class="hero-title">标题</h1><section class="cards"></section>`,
				}),
				rules: RULES,
				bus,
				workspace,
			},
		);

		expect(result.trace.find((entry) => entry.step === "ux")?.status).toBe(
			"skipped",
		);
		expect(
			events.find((event) => event.type === "step:skip" && event.step === "ux"),
		).toMatchObject({ title: "结构：信息架构与流程" });
		expect(
			events.some((event) => event.type === "step:done" && event.step === "ux"),
		).toBe(false);

		const tasks = JSON.parse(
			await readFile(join(workspace, "ledger", "tasks.json"), "utf8"),
		) as { readonly id: string }[];
		expect(tasks.map((task) => task.id)).not.toContain("ux");

		// The ledger is the plan the experts read, so its order has to be the route's order.
		const plan = await readFile(join(workspace, "ledger", "plan.md"), "utf8");
		expect(plan).toContain("顺序：ui → implement");
		expect(plan).not.toContain("ux");
	});

	it("the design stage writes structure and visual documents", async () => {
		const { result } = await run();

		expect(result.state.experts.ux).toContain("首屏");
		expect(result.state.experts.ui).toContain("#0b318f");
		expect(result.state.design?.notes.join("")).toContain("首屏");
		expect(result.state.experts["page-designer"]).toContain("hero-title");
	});

	it("rule resolution yields prohibitions", async () => {
		const { result } = await run();

		expect(result.rules.forbidden).toEqual(["raw-hex"]);
		expect(result.rules.values["raw-hex"]).toBeUndefined();
	});

	it("check findings are explainable", async () => {
		const { result } = await run();

		expect(
			result.state.findings.every((finding) => finding.check.length > 0),
		).toBe(true);
		expect(result.state.findings.some((finding) => finding.evidence)).toBe(
			true,
		);
	});

	// The fake page has no styling at all, so the adaptation check must say so rather than be
	// replaced by "all pass" during repair.
	it("an empty shell is a missing deliverable, not a pass", async () => {
		// A blank page must end the run with the reason: delivering it would put a white preview in
		// front of the user and still label the run done.
		await expect(
			run({ "page-designer": "<html><body></body></html>" }),
		).rejects.toThrow(/交付内容为空/u);
	});

	it("narration is not a page: prose in the transcript never becomes the body", async () => {
		// The model talks through its plan and may end the turn without writing. That talk must not be
		// measured as delivered content, or a blank page passes the content gate.
		await expect(
			run({
				"page-designer": `${COPY}我先读一下 design/ui.md，再确认 token 和断点，然后开始实现整个首页的五个区块。`,
			}),
		).rejects.toThrow(/交付内容为空/u);
	});

	it("keeps a failing browser verdict through repair", async () => {
		const browser = vi
			.spyOn(browserChecks, "runBrowserChecks")
			.mockResolvedValue([
				{
					check: "浏览器 · 明暗双模式",
					level: "fail",
					message: "暗色模式未生效",
					owner: "adaptation",
				},
			]);
		try {
			const { result } = await run();
			const failing = result.state.findings.filter(
				(finding) => finding.level === "fail",
			);

			expect(
				failing.some((finding) => finding.check === "浏览器 · 明暗双模式"),
			).toBe(true);
			expect(result.state.report?.ok).toBe(false);
		} finally {
			browser.mockRestore();
		}
	});

	it("hard-coded colour values are detected", async () => {
		const { result } = await run({
			"page-designer": `<h1 class="hero-title" style="color:#ff0000">标题</h1>${COPY}`,
		});
		const finding = result.state.findings.find(
			(item) => item.check === "颜色来自 token",
		);

		expect(finding?.level).toBe("warn");
		expect(finding?.evidence).toContain("#ff0000");
	});

	it("a fragment is composed into a renderable document", async () => {
		const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
		const result = await runWorkflow(
			pageWorkflow({ experts: TEST_EXPERTS, skills }),
			{
				input: "x",
				runtime: fakeRuntime({
					router: PAGE_ROUTE,
					ux: "# 结构\n首屏。",
					ui: "# 视觉\n主色。",
					// A bare fragment: the document skeleton is the composition step's job.
					"page-designer": `${COPY}<section class="cards"></section>`,
				}),
				rules: RULES,
				// Isolated workspace: a delivered page in the product's own directory would win over the reply.
				workspace: mkdtempSync(join(tmpdir(), "rendering-fragment-")),
			},
		);
		const structure = result.state.findings.find(
			(item) => item.check === "文档结构可渲染",
		);

		expect(structure?.level).toBe("pass");
		expect(result.state.html).toContain("<body");
	});

	it("artifacts are written to disk", async () => {
		const { result } = await run();
		const dir = join(tmpdir(), `rendering-test-${Date.now().toString(36)}`);
		const delivery = await writeArtifacts(dir, result.state.artifacts);

		// page + tokens + report (plus conflicts.md when a repair happened)
		expect(delivery.files.length).toBeGreaterThanOrEqual(3);
		expect(delivery.files.some((file) => file.endsWith("report.md"))).toBe(
			true,
		);

		const html = await readFile(join(dir, "page.html"), "utf8");
		expect(html).toContain("--color-brand-primary");

		const tokens = JSON.parse(
			await readFile(join(dir, "tokens.json"), "utf8"),
		) as {
			color: Record<string, string>;
		};
		expect(tokens.color["brand-primary"]).toBe("#0b318f");
	});

	it("theme and font scale reach the delivery", async () => {
		const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
		const bus = createEventBus();
		const result = await runWorkflow(
			pageWorkflow({
				experts: TEST_EXPERTS,
				skills,
				theme: "midnight",
				fontScale: "lg",
			}),
			{
				input: "做一个航旅首页",
				runtime: fakeRuntime({
					router: PAGE_ROUTE,
					ux: "# 结构\n首屏。",
					ui: "# 视觉\n主色。",
					// A silent implementation expert that writes no file fails, so give it a real fragment
					"page-designer": `${COPY}<section class="hero"><h1>x</h1></section>`,
				}),
				rules: RULES,
				bus,
			},
		);

		const html =
			result.state.artifacts.find((a) => a.name === "page.html")?.contents ??
			"";
		expect(html).toContain("--color-surface: #16181c;");
		expect(html).toContain("--font-body-size: calc(1rem * 1.125);");
	});

	it("the event stream covers every step start and end", async () => {
		const { events } = await run();
		const started = events.filter((event) => event.type === "step:start");
		const done = events.filter((event) => event.type === "step:done");

		expect(started.length).toBeGreaterThan(15);
		expect(done).toHaveLength(started.length);
		expect(events.at(0)?.type).toBe("run:start");
		expect(events.at(-1)?.type).toBe("step:done");
		expect(events.some((event) => event.type === "run:done")).toBe(false);
	});
});

it("checks dependencies of actual HTML component instances without requiring unrelated homepage widgets", async () => {
	const system = await loadDesignSystem(
		join(ROOT, "config/design-systems"),
		"eastern",
	);
	const check = pageChecks({ designer: "dev" }, false, async () => system).find(
		(item) => item.id === "component-library",
	);
	if (!check) throw new Error("missing component-library");
	const state = initialPageState();
	state.html = `<h1>预算审批</h1><!-- data-component="search-panel" --><script>const sample='data-component="quick-links"'</script>`;
	expect(await runPageChecks([check], state, ROOT)).toEqual([]);
	state.html += `<div data-component='service-notice'>.cw-notice setupNotice</div>`;
	const failed = await runPageChecks([check], state, ROOT);
	expect(failed[0]).toMatchObject({ level: "fail", owner: "dev" });
	expect(failed[0]?.evidence).toContain("setupNotice");
	expect(failed[0]?.evidence).toContain(".cw-notice");
	expect(failed[0]?.evidence).not.toContain("search-panel");
	state.html +=
		"<style>.cw-notice{display:block}</style><script>setupNotice()</script>";
	expect((await runPageChecks([check], state, ROOT))[0]?.level).toBe("pass");
});

it("accepts numbered CSS color tokens while still detecting literal component colors", async () => {
	const check = pageChecks({ designer: "dev", ux: "ux", ui: "ui" }).find(
		(item) => item.id === "token-source",
	);
	if (!check) throw new Error("Missing token check");
	const state = initialPageState();
	state.html =
		"<style>:root{--color-chart-1: #0b318f;--color-chart-2:#2e5cb8} .bar{color:var(--color-chart-1)}</style>";
	expect((await runPageChecks([check], state, ROOT))[0]?.level).toBe("pass");
	state.html += '<div style="color:#abcdef">literal</div>';
	expect((await runPageChecks([check], state, ROOT))[0]?.level).toBe("warn");
});
