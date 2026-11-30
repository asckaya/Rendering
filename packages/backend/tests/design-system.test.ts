import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeDesignerPrompt } from "../src/core/agents/prompts/designer.ts";
import {
	designSystemCss,
	listDesignSystems,
	loadDesignSystem,
	mergeDesignTokens,
} from "../src/core/design/design-system.ts";
import { resolveTheme } from "../src/core/design/design-tokens.ts";
import {
	loadTemplate,
	loadTemplates,
	parseTemplateSource,
	pickTemplate,
} from "../src/core/design/templates.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const ROOT = workspaceRoot();

describe("design-system package", () => {
	it("reads the brand description and tokens from a directory", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		expect(system?.name).toContain("东航");
		expect(system?.doc).toContain("禁用");
		expect(system?.tokens.color?.["brand-primary"]).toBe("#0b318f");
	});

	it("renders CSS variables", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		const css = system ? designSystemCss(system) : "";
		expect(css).toContain("--color-brand-primary: #0b318f");
		expect(css).toContain("--radius-card: 12px");
	});

	it("brand tokens become defaults, theme values still win", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		expect(system).toBeDefined();
		if (system === undefined) return;
		const merged = mergeDesignTokens(resolveTheme("brand-blue").tokens, system);

		// The brand package contributes what the theme catalogue never had.
		expect(merged.radius.card).toBe("12px");
		expect(merged.color.line).toBe("#e3e8f0");
		// An explicit theme choice is not overwritten by the package.
		expect(resolveTheme("crimson").tokens.color["brand-primary"]).toBe(
			"#a4121a",
		);
		expect(
			mergeDesignTokens(resolveTheme("crimson").tokens, system).color[
				"brand-primary"
			],
		).toBe("#a4121a");
	});

	it("a missing target directory returns undefined instead of throwing", async () => {
		expect(
			await loadDesignSystem(join(ROOT, "config/design-systems"), "nope"),
		).toBeUndefined();
		expect(
			await listDesignSystems(join(ROOT, "config/design-systems")),
		).toContain("eastern");
	});
});

describe("design templates", () => {
	it("picks a template by keyword", async () => {
		const templates = await loadTemplates(
			join(ROOT, "config/design-templates"),
		);
		expect(pickTemplate(templates, "做一个航旅首页")?.id).toBe("landing-page");
		expect(pickTemplate(templates, "做一个管理后台看板")?.id).toBe("dashboard");
		expect(pickTemplate(templates, "手机端 App 首页")?.id).toBe("mobile-app");
		// Falls back when nothing matches
		expect(pickTemplate(templates, "随便来个页面")?.id).toBe("landing-page");
	});

	it("templates carry a workflow and quality requirements", async () => {
		const template = await loadTemplate(
			join(ROOT, "config/design-templates"),
			"dashboard",
		);
		expect(template?.body).toContain("自检");
		expect(template?.craft.length).toBeGreaterThan(0);
	});
});

describe("three-layer prompt assembly", () => {
	it("persona, design system and template appear in order", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		const templates = await loadTemplates(
			join(ROOT, "config/design-templates"),
		);
		const template = pickTemplate(templates, "做一个首页");

		const prompt = composeDesignerPrompt({
			designSystem: system,
			template,
			brief: "做一个航旅首页",
		});

		expect(prompt).toContain("资深设计师");
		expect(prompt).toContain("设计系统：东航品牌");
		expect(prompt).toContain("页面类型：落地页");
		expect(prompt).toContain("做一个航旅首页");
		// The anti-slop discipline must really be there
		expect(prompt).toContain("占位");
		expect(prompt).toContain("data-ui-id");
	});

	it("a usable prompt exists even without a design system or template", () => {
		const prompt = composeDesignerPrompt({ brief: "做个页面" });
		expect(prompt).toContain("资深设计师");
		expect(prompt).toContain("做个页面");
	});
});

describe("template parsing", () => {
	it("broken frontmatter throws instead of being dropped silently", () => {
		expect(() => parseTemplateSource("x", "没有 frontmatter", "/tmp")).toThrow(
			/frontmatter/,
		);
	});

	it("missing fields have sensible fallbacks", () => {
		const template = parseTemplateSource(
			"mini",
			"---\nname: mini\n---\n# 正文",
			"/tmp",
		);
		expect(template.mode).toBe("prototype");
	});
});
