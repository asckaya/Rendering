import { describe, expect, it } from "bun:test";
import { amendmentFor } from "../src/services/run-questions.ts";
import { PAGE_AMENDMENT_POLICY } from "../src/workflows/page/policy.ts";

describe("workflow amendment policy", () => {
	it("maps page scope words through the page policy", () => {
		const amendment = amendmentFor(
			"form-1",
			{ decision: "修改方案", scope: "视觉\n页面代码" },
			PAGE_AMENDMENT_POLICY,
		);
		expect(amendment?.nodes).toEqual(["ui", "implement"]);
	});

	it("uses the page fallback and refinement nodes", () => {
		expect(
			amendmentFor("form-2", { decision: "修改方案" }, PAGE_AMENDMENT_POLICY)
				?.nodes,
		).toEqual(["ux"]);
		expect(
			amendmentFor("form-3", { decision: "继续修复" }, PAGE_AMENDMENT_POLICY)
				?.nodes,
		).toEqual(["refine"]);
	});

	it("accepts actions and stages from another workflow", () => {
		const amendment = amendmentFor(
			"form-4",
			{ decision: "重做", scope: "copy" },
			{
				modifyActions: ["重做"],
				repairActions: ["修补"],
				scope: { copy: "writer" },
				fallback: ["planner"],
				refine: ["polish"],
			},
		);
		expect(amendment?.nodes).toEqual(["writer"]);
	});

	it("ignores a decision outside the policy", () => {
		expect(
			amendmentFor(
				"form-5",
				{ decision: "修改方案" },
				{
					modifyActions: ["重做"],
					repairActions: ["修补"],
					scope: {},
					fallback: ["planner"],
					refine: ["polish"],
				},
			),
		).toBeUndefined();
	});
});
