import { describe, expect, it } from "bun:test";
import {
	DESIGN_TOOLS,
	describeTools,
} from "../src/core/design/tools/design-tools.ts";

describe("design tools for experts", () => {
	it("the tool catalog matches the three design sources", () => {
		expect(DESIGN_TOOLS.map((tool) => tool.id)).toEqual([
			"figma",
			"penpot",
			"opendesign",
		]);
		expect(
			DESIGN_TOOLS.every((tool) => tool.name === `design_${tool.id}`),
		).toBe(true);
	});

	it("the prompt lists only the tools this role owns", () => {
		const text = describeTools(["figma"]);
		expect(text).toContain("Figma");
		expect(text).toContain("design_figma");
		expect(text).not.toContain("bash");
		expect(text).not.toContain("令牌已在");
		expect(text).not.toContain("Penpot");
		expect(describeTools([])).toBe("");
	});
});
