import { describe, expect, it } from "bun:test";
import { resolveTarget, TARGETS } from "../src/core/design/target.ts";

describe("delivery targets", () => {
	it("authorizes only source files for each delivery target", () => {
		expect(resolveTarget("static-html").writePaths).toEqual([
			"dist/index.html",
			"dist/assets/",
		]);
		for (const id of ["react-vite", "vue-vite"]) {
			const target = resolveTarget(id);
			expect(target.writePaths).toEqual(["src/"]);
			expect(target.source).toBe("src");
			expect(target.vite).toBe(true);
		}
		const ark = resolveTarget("arkts");
		expect(ark.checks).not.toContain("browser");
		expect(ark.writePaths).toEqual(["entry/src/main/ets/"]);
	});
	it("rejects an unknown delivery target", () => {
		expect(() => resolveTarget("nope")).toThrow("未知交付目标");
		expect(TARGETS.length).toBeGreaterThanOrEqual(4);
	});
});
