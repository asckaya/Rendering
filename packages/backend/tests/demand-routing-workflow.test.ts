import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_EXPERTS } from "../src/core/config/expert-config.ts";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs.ts";
import type { RuleLayer } from "../src/core/config/rule-resolver.ts";
import { createEventBus } from "../src/core/run/event-bus.ts";
import { runWorkflow } from "../src/core/run/workflow.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { pageWorkflow } from "../src/workflows/page/index.ts";
import { workspaceRoot } from "../src/workspace-root.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const ROOT = workspaceRoot();

const RULES: readonly RuleLayer[] = [
	{ id: "brand", priority: 10, values: { theme: "brand" } },
	{ id: "policy", priority: 100, values: {}, forbid: ["raw-hex"] },
];

async function runWith(input: string) {
	const skills = await loadSkills(join(ROOT, PRODUCT_DIRS.builtinSkills));
	const bus = createEventBus();
	const skips: { step: string; reason: string }[] = [];
	bus.subscribe((event) => {
		if (event.type === "step:skip")
			skips.push({ step: event.step, reason: event.reason });
	});

	const result = await runWorkflow(
		pageWorkflow({
			experts: DEFAULT_EXPERTS,
			skills,
			policiesRoot: join(ROOT, PRODUCT_DIRS.policies),
			standardsRoot: join(ROOT, PRODUCT_DIRS.standards),
		}),
		{
			input,
			runtime: fakeRuntime({
				router: "page",
				ux: "# 结构\n首屏。",
				ui: "# 视觉\n主色。",
				"page-designer":
					'<section class="hero"><h1>航旅首页</h1><p>中国东方航空让旅程更从容，380 条航线覆盖 18 个国家和地区，会员可在线值机、选座与升舱，客服电话 95530 全天在线。</p><p>热门航线有上海到北京每天 32 班，飞行 2 小时 15 分；上海到香港每天 18 班；昆明到上海每天 12 班。行李直挂、机上网络与贵宾休息室可以随票预订，会员积分可以兑换升舱券，改签与退票规则以购票时的舱位条款为准。p><article>上海到北京每天 32 班，飞行 2 小时 15 分。</article></section>',
			}),
			rules: RULES,
			bus,
		},
	);

	return { result, skips };
}

describe("demand routing inside a run", () => {
	it("a manual route delivers a transfer note and skips the design work", async () => {
		const { result, skips } = await runWith(
			"下个版本要上线航班查询页，先出一版",
		);

		expect(result.state.handoff).toBeDefined();
		expect(result.state.handoff?.department).toBe("UX 设计中心");
		// The design work is reported as skipped, not as done.
		expect(skips.map((entry) => entry.step)).toContain("ux");
		expect(skips.every((entry) => entry.reason.includes("人工"))).toBe(true);
		expect(result.trace.find((entry) => entry.step === "ux")?.status).toBe(
			"skipped",
		);

		const names = result.state.artifacts.map((artifact) => artifact.name);
		expect(names).toEqual(["handoff.md", "handoff.json"]);
		expect(result.state.html).toBe("");
	});

	it("an unmatched request runs the normal pipeline", async () => {
		const { result, skips } = await runWith("出一版航班列表页，带价格日历");

		expect(result.state.handoff).toBeUndefined();
		expect(skips.map((entry) => entry.step)).not.toContain("ux");
		expect(
			result.state.artifacts.some((artifact) => artifact.name === "page.html"),
		).toBe(true);
	});
});
