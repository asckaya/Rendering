import { describe, expect, it } from "vitest";
import {
	FONT_SCALES,
	resolveTheme,
	scaleFonts,
	THEMES,
	toCssVariables,
} from "../src/core/design/design-tokens";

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

describe("font steps", () => {
	it("all three steps change the base size", () => {
		const base = resolveTheme("brand-blue").tokens;
		expect(scaleFonts(base, "sm").font["scale-base"]).toBe(FONT_SCALES.sm);
		expect(scaleFonts(base, "lg").font["scale-base"]).toBe(FONT_SCALES.lg);
	});

	it("CSS variables include theme colours and font scale", () => {
		const css = toCssVariables(scaleFonts(resolveTheme("violet").tokens, "lg"));
		expect(css).toContain("--color-brand-primary: #5b3fa8;");
		expect(css).toContain("--font-scale-base: 18px;");
	});
});

describe("delivery targets", () => {
	it("four targets exist and checks are tailored per target", async () => {
		const { TARGETS, resolveTarget } = await import(
			"../src/core/design/target"
		);
		expect(TARGETS.map((t) => t.id)).toEqual([
			"static-html",
			"react-vite",
			"vue-vite",
			"arkts",
		]);

		const react = resolveTarget("react-vite");
		expect(react.checks).not.toContain("no-inline-style");
		expect(react.checks).not.toContain("structure");
		expect(react.artifacts).toEqual(["dist"]);
		expect(resolveTarget("nope").id).toBe("static-html");
	});
});
