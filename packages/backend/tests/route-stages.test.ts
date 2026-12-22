import { describe, expect, it } from "bun:test";
import { wantsStage } from "../src/workflows/page/prompts.ts";

describe("which stages a route can drop", () => {
	it("runs every stage when the router never ran", () => {
		expect(wantsStage(undefined, "business")).toBe(true);
		expect(wantsStage(undefined, "review")).toBe(true);
	});

	it("honours the router for stages that decide the design", () => {
		const route = {
			kind: "page" as const,
			mode: "create" as const,
			stages: ["implement" as const],
			reason: "只改文案",
			skills: {},
		};
		expect(wantsStage(route, "ux")).toBe(false);
		expect(wantsStage(route, "business")).toBe(false);
	});

	it("keeps the reviewer and the repair loop even when the router omits them", () => {
		const route = {
			kind: "page" as const,
			mode: "create" as const,
			stages: ["ux" as const, "ui" as const, "implement" as const],
			reason: "需求已完整，无需评审",
			skills: {},
		};
		expect(wantsStage(route, "review")).toBe(true);
		expect(wantsStage(route, "refine")).toBe(true);
	});
});
