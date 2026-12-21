import { describe, expect, it } from "bun:test";
import {
	type RuleLayer,
	resolveRules,
	stringRule,
} from "../src/core/config/rule-resolver.ts";

describe("resolveRules", () => {
	it("higher priority overrides lower", () => {
		const layers: RuleLayer[] = [
			{
				id: "base",
				priority: 10,
				values: { theme: "brand", density: "comfortable" },
			},
			{ id: "project", priority: 20, values: { theme: "travel" } },
		];

		const resolved = resolveRules(layers);

		expect(resolved.values.theme).toBe("travel");
		expect(resolved.values.density).toBe("comfortable");
		expect(resolved.provenance.theme).toBe("project");
		expect(resolved.provenance.density).toBe("base");
	});

	it("on equal priority the later layer wins", () => {
		const resolved = resolveRules([
			{ id: "a", priority: 10, values: { theme: "one" } },
			{ id: "b", priority: 10, values: { theme: "two" } },
		]);

		expect(resolved.values.theme).toBe("two");
	});

	it("a prohibition vetoes and keeps its list", () => {
		const resolved = resolveRules([
			{ id: "base", priority: 10, values: { "raw-hex": true, theme: "brand" } },
			{ id: "policy", priority: 100, values: {}, forbid: ["raw-hex"] },
		]);

		expect(resolved.values["raw-hex"]).toBeUndefined();
		expect(resolved.provenance["raw-hex"]).toBeUndefined();
		expect(resolved.forbidden).toEqual(["raw-hex"]);
		expect(resolved.values.theme).toBe("brand");
	});

	it("stringRule falls back when the type is wrong", () => {
		const resolved = resolveRules([
			{ id: "base", priority: 1, values: { scale: 12 } },
		]);

		expect(stringRule(resolved, "scale", "default")).toBe("default");
		expect(stringRule(resolved, "missing", "default")).toBe("default");
	});
});
