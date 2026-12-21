import { describe, expect, it } from "bun:test";
import {
	resolveTheme,
	THEMES,
	toCssVariables,
} from "../src/core/design/design-tokens.ts";
import {
	buildRamp,
	DEFAULT_TIERS,
	rampPixels,
	scaleFonts,
} from "../src/core/design/type-scale.ts";

describe("theme catalog", () => {
	it("six themes exist with unique ids", () => {
		expect(THEMES).toHaveLength(6);
		expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(6);
		expect(THEMES.map((theme) => theme.name)).toEqual([
			"蓝色系",
			"紫色系",
			"灰蓝系",
			"红色系",
			"橙色系",
			"深色系",
		]);
	});

	it("an unknown theme falls back to the default", () => {
		expect(resolveTheme("nope").id).toBe("brand-blue");
	});

	it("the dark family flips background and text colours", () => {
		const dark = resolveTheme("midnight").tokens.color;
		expect(dark.surface).toBe("#16181c");
		expect(dark.ink).toBe("#e6e8ea");
	});
});

describe("type tiers", () => {
	it("all three tiers rewrite the ramp, not one base size", () => {
		const base = resolveTheme("brand-blue").tokens;
		const sm = scaleFonts(base, DEFAULT_TIERS.sm).font;
		const lg = scaleFonts(base, DEFAULT_TIERS.lg).font;

		expect(sm["body-size"]).toBe("calc(1rem * 0.875)");
		expect(lg["body-size"]).toBe("calc(1rem * 1.125)");
		expect(sm["title-size"]).not.toBe(lg["title-size"]);
		// Relative units survive browser text scaling; px would not.
		expect(sm["body-size"]).not.toMatch(/px$/u);
	});

	it("a ramp keeps five ordered steps with shorter display line heights", () => {
		const ramp = buildRamp(DEFAULT_TIERS.md);
		expect(ramp.caption.lineHeight).toBeGreaterThan(ramp.display.lineHeight);
		expect(rampPixels(DEFAULT_TIERS.md).body).toBe(16);
		expect(rampPixels(DEFAULT_TIERS.md).display).toBeGreaterThan(
			rampPixels(DEFAULT_TIERS.md).title,
		);
	});

	it("CSS variables include theme colours and the ramp", () => {
		const css = toCssVariables(
			scaleFonts(resolveTheme("violet").tokens, DEFAULT_TIERS.lg),
		);
		expect(css).toContain("--color-brand-primary: #5b3fa8;");
		expect(css).toContain("--font-body-size: calc(1rem * 1.125);");
	});
});

describe("delivery targets", () => {
	it("four targets exist and checks are tailored per target", async () => {
		const { TARGETS, resolveTarget } = await import(
			"../src/core/design/target.ts"
		);
		expect(TARGETS.map((t) => t.id)).toEqual([
			"static-html",
			"react-vite",
			"vue-vite",
			"arkts",
		]);

		const react = resolveTarget("react-vite");
		// The framework owns the document, so the static-document check does not apply to it.
		expect(react.checks).not.toContain("structure");
		expect(resolveTarget("static-html").checks).toContain("structure");
		expect(react.artifacts).toEqual(["dist"]);
		expect(resolveTarget("nope").id).toBe("static-html");
	});
});
