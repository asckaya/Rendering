import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_EXPERTS } from "../src/core/config/expert-config";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs";
import type { RuleLayer } from "../src/core/config/rule-resolver";
import { writeArtifacts } from "../src/core/run/artifacts";
import { createEventBus, type RenderingEvent } from "../src/core/run/event-bus";
import { runWorkflow } from "../src/core/run/workflow";
import { loadSkills } from "../src/core/skills/skill-registry";
import { pageChecks } from "../src/workflows/page/checks";
import { isUsableDocument, pageWorkflow } from "../src/workflows/page/index";
import { initialPageState } from "../src/workflows/page/state";
import { workspaceRoot } from "../src/workspace-root";
import { fakeRuntime } from "./support/fake-runtime";

const ROOT = workspaceRoot();

const RULES: readonly RuleLayer[] = [
	{ id: "brand", priority: 10, values: { theme: "brand" } },
	{ id: "policy", priority: 100, values: {}, forbid: ["raw-hex"] },
];

async function run(overrides: Record<string, string> = {}) {
	const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
	const bus = createEventBus();
	const events: RenderingEvent[] = [];
	bus.subscribe((event) => events.push(event));

	const result = await runWorkflow(
		pageWorkflow({ experts: DEFAULT_EXPERTS, skills }),
		{
			input: "做一个航旅首页",
			runtime: fakeRuntime({
				router: "page",
				ux: "# 结构\n首屏：标题、副标题、主行动。三档断点，375 下折叠导航。",
				ui: "# 视觉\n主色 #0b318f，字阶 48/16，间距 8 的倍数。",
				"page-designer":
					'<h1 class="hero-title">标题</h1><section class="cards"></section>',
				...overrides,
			}),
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
			runWorkflow(pageWorkflow({ experts: DEFAULT_EXPERTS, skills }), {
				input: "x",
				runtime: fakeRuntime({
					router: "page",
					ux: "Let me read the design system first.",
					ui: "# 视觉\n主色。",
					"page-designer": "<h1>页面</h1>",
				}),
				rules: RULES,
			}),
		).rejects.toThrow(/没有产出可用文档/u);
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
			"implement",
			"rework",
			"scaffold",
			"build",
			"compose",
			"verify",
			"verify-browser",
			"review",
			"critique",
			"refine",
			"deliver",
		]);
		expect(
			result.trace
				.filter((entry) => entry.status === "skipped")
				.map((entry) => entry.step),
		).toEqual(["rework"]);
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

	it("check findings preserve unresolved review evidence after repair", async () => {
		const { result } = await run();

		expect(result.state.report?.ok).toBe(false);
		expect(
			result.state.findings.every((finding) => finding.check.length > 0),
		).toBe(true);
		expect(result.state.findings.some((finding) => finding.evidence)).toBe(
			true,
		);
	});

	it("hard-coded colour values are detected", async () => {
		const { result } = await run({
			"page-designer": '<h1 class="hero-title" style="color:#ff0000">标题</h1>',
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
			pageWorkflow({ experts: DEFAULT_EXPERTS, skills }),
			{
				input: "x",
				runtime: fakeRuntime({
					router: "page",
					ux: "# 结构\n首屏。",
					ui: "# 视觉\n主色。",
					// A bare fragment: the document skeleton is the composition step's job.
					"page-designer": '<section class="cards"></section>',
				}),
				rules: RULES,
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
				experts: DEFAULT_EXPERTS,
				skills,
				theme: "midnight",
				fontScale: "lg",
			}),
			{
				input: "做一个航旅首页",
				runtime: fakeRuntime({
					router: "page",
					ux: "# 结构\n首屏。",
					ui: "# 视觉\n主色。",
					// A silent implementation expert that writes no file now fails, so give it a real fragment
					"page-designer": '<section class="hero"><h1>x</h1></section>',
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

it("accepts numbered CSS color tokens while still detecting literal component colors", async () => {
	const check = pageChecks({ designer: "dev", ux: "ux", ui: "ui" }).find(
		(item) => item.id === "token-source",
	);
	if (!check) throw new Error("Missing token check");
	const state = initialPageState();
	state.html =
		"<style>:root{--color-chart-1: #0b318f;--color-chart-2:#2e5cb8} .bar{color:var(--color-chart-1)}</style>";
	expect((await check.run(state))[0]?.level).toBe("pass");
	state.html += '<div style="color:#abcdef">literal</div>';
	expect((await check.run(state))[0]?.level).toBe("warn");
});
