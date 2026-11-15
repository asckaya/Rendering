import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeArtifacts } from "../src/core/artifacts.ts";
import { createEventBus, type RenderingEvent } from "../src/core/event-bus.ts";
import { DEFAULT_EXPERTS } from "../src/core/expert-config.ts";
import type { RuleLayer } from "../src/core/rule-resolver.ts";
import { loadSkills } from "../src/core/skill-registry.ts";
import { runWorkflow } from "../src/core/workflow.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const ROOT = workspaceRoot();

const RULES: readonly RuleLayer[] = [
	{ id: "brand", priority: 10, values: { theme: "brand" } },
	{ id: "policy", priority: 100, values: {}, forbid: ["raw-hex"] },
];

async function run(overrides: Record<string, string> = {}) {
	const skills = await loadSkills(join(ROOT, "skills"));
	const bus = createEventBus();
	const events: RenderingEvent[] = [];
	bus.subscribe((event) => events.push(event));

	const result = await runWorkflow(
		pageWorkflow({ experts: DEFAULT_EXPERTS, skills }),
		{
			input: "做一个航旅首页",
			runtime: fakeRuntime({
				router: "page",
				"brand-vis":
					'{"tokens":{"brand-primary":"#0b318f","ink":"#10233f"},"notes":["禁用 raw hex"]}',
				layout:
					'{"layout":[{"name":"首屏","blocks":["标题","副标题","主行动"]}],"notes":["三档断点"]}',
				components:
					'{"components":[{"name":"服务卡","fields":["标题","描述"],"count":4}],"copy":{"title":"航旅首页"}}',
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

describe("pageWorkflow", () => {
	it("runs all five stages in order", async () => {
		const { result } = await run();

		expect(result.trace.map((entry) => entry.step)).toEqual([
			"classify",
			"discover",
			"assemble",
			"plan",
			"brief",
			"design",
			"spec",
			"implement",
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
		expect(result.trace.every((entry) => entry.status === "done")).toBe(true);
	});

	it("the design stage produces advisor notes", async () => {
		const { result } = await run();

		// The design stage now produces advisor notes; structured layout only exists with an external design source
		expect(result.state.consultation.length).toBeGreaterThan(0);
		expect(result.state.consultation.join("")).toContain("首屏");
		expect(result.state.experts["page-designer"]).toContain("hero-title");
	});

	it("rule resolution yields prohibitions", async () => {
		const { result } = await run();

		expect(result.rules.forbidden).toEqual(["raw-hex"]);
		expect(result.rules.values["raw-hex"]).toBeUndefined();
	});

	it("check findings are explainable and pass", async () => {
		const { result } = await run();

		expect(result.state.report?.ok).toBe(true);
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

	it("missing structure fails", async () => {
		const skills = await loadSkills(join(ROOT, "skills"));
		const result = await runWorkflow(
			pageWorkflow({ experts: DEFAULT_EXPERTS, skills }),
			{
				input: "x",
				runtime: fakeRuntime({
					router: "page",
					"brand-vis": '{"tokens":{"brand-primary":"#0b318f"},"notes":[]}',
					layout: '{"layout":[{"name":"首屏","blocks":["标题"]}],"notes":[]}',
					components:
						'{"components":[{"name":"卡片","fields":["标题"],"count":2}],"copy":{}}',
					// The h1 is deliberately missing: the structure check must fail
					"page-designer": '<section class="cards"></section>',
				}),
				rules: RULES,
			},
		);
		const structure = result.state.findings.find(
			(item) => item.check === "页面结构完整",
		);

		expect(structure?.level).toBe("fail");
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
		const skills = await loadSkills(join(ROOT, "skills"));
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
					"brand-vis": "<h1>x</h1>",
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
		expect(html).toContain("--font-scale-base: 18px;");
	});

	it("the event stream covers every step start and end", async () => {
		const { events } = await run();
		const started = events.filter((event) => event.type === "step:start");
		const done = events.filter((event) => event.type === "step:done");

		expect(started).toHaveLength(17);
		expect(done).toHaveLength(17);
		expect(events.at(0)?.type).toBe("run:start");
		expect(events.at(-1)?.type).toBe("step:done");
		expect(events.some((event) => event.type === "run:done")).toBe(false);
	});
});
