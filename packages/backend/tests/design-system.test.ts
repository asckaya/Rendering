import { describe, expect, it } from "bun:test";
import {
	access,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeDesignerPrompt } from "../src/core/agents/prompts/designer.ts";
import type { ExpertConfig } from "../src/core/config/expert-config.ts";
import {
	designSystemContext,
	designSystemCss,
	listDesignSystemCatalog,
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
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import { loadSkills } from "../src/core/skills/skill-registry.ts";
import { createRoleRequests } from "../src/workflows/page/role-requests.ts";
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

	it("injects the component index and required demos for the implementer", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		expect(system?.references?.map((reference) => reference.path)).toEqual([
			"assets/manifest.json",
			"knowledge/rules.json",
		]);
		expect(system?.catalog?.map((entry) => entry.path)).toEqual([
			"components/index.json",
			"components/README.md",
			"components/VISUAL.md",
			"components/tokens.json",
			"components/ui.css",
			"components/ui.js",
			"references/official-home/README.md",
			"components/catalog.json",
			"components/search-panel.html",
			"components/10-quick-links.html",
			"components/11-service-notice.html",
			"components/12-media-card.html",
		]);
		expect(system?.requiredComponents?.map((entry) => entry.id)).toEqual([
			"search-panel",
			"quick-links",
			"service-notice",
			"media-card",
		]);

		const context = system ? designSystemContext(system, "page-designer") : "";
		expect(context).toContain("可用资料");
		expect(context).toContain("components/index.json");
		expect(context).toContain(".ui-demo__stage");
		expect(context).toContain('"brand-primary": "#0b318f"');
		expect(context).toContain("已注入资料：");
		expect(context).toContain('"anatomy"');
		expect(context).toContain('data-component="search-panel"');
		expect(context).toContain('data-component="media-card"');

		const ui = system ? designSystemContext(system, "ui") : "";
		expect(ui).toContain("components/index.json");
		expect(ui).not.toContain("已注入资料：");
		expect(ui).not.toContain('"anatomy"');
	});

	it("only gives a role the catalog files the package opens to it", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		expect(system).toBeDefined();
		if (system === undefined) return;

		const ux = designSystemContext(system, "ux");
		expect(ux).not.toContain("components/index.json");
		expect(ux).toContain("东航品牌");

		const ui = designSystemContext(system, "ui");
		expect(ui).toContain(join(system.dir, "components/index.json"));
		expect(ui).toContain("读取方式：先读 usage");
		expect(ui).toContain(join(system.dir, "components/tokens.json"));
	});

	it("gives the implementer the catalog path and the demo reuse rule", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		expect(system).toBeDefined();
		if (system === undefined) return;
		const skills = await loadSkills(join(ROOT, "config/skills"));
		const expert: ExpertConfig = {
			id: "page-designer",
			title: "页面实现专家",
			brief: "实现页面",
			model: "deepseek",
			skills: ["ceair-web-system"],
			mcp: [],
			designTools: [],
		};
		const request = createRoleRequests({
			spec: parseWorkflowSpec(
				[
					"id: component-catalog",
					"title: 组件目录",
					"steps:",
					"  - { id: implement, title: 页面实现, kind: agent, role: page-designer }",
				].join("\n"),
			),
			experts: [expert],
			skills,
			designSystem: "eastern",
		}).prepare(
			"implement",
			{ role: "page-designer", prompt: "做一个东航首页" },
			system,
		);
		expect(request.prompt.startsWith("# 实现前必须使用设计系统组件库")).toBe(
			true,
		);
		expect(request.prompt).toContain(join(system.dir, "components/index.json"));
		expect(request.prompt).toContain(join(system.dir, "components/VISUAL.md"));
		expect(request.prompt).toContain(
			join(system.dir, "components/search-panel.html"),
		);
		expect(request.prompt).toContain(".ui-demo__stage");
		expect(request.prompt).toContain('"anatomy"');
		expect(request.prompt).toContain('data-component="search-panel"');
	});

	it("hides a brand-scoped skill when another design system is active", async () => {
		const skills = await loadSkills(join(ROOT, "config/skills"));
		const expert: ExpertConfig = {
			id: "page-designer",
			title: "页面实现专家",
			brief: "实现页面",
			skills: ["ceair-web-system", "frontend-design"],
			mcp: [],
		};
		const spec = parseWorkflowSpec(
			[
				"id: scoped-skill",
				"title: 技能作用域",
				"steps:",
				"  - { id: implement, title: 页面实现, kind: agent, role: page-designer }",
			].join("\n"),
		);
		const prompt = (designSystem?: string) =>
			createRoleRequests({
				spec,
				experts: [expert],
				skills,
				...(designSystem === undefined ? {} : { designSystem }),
			}).prepare("implement", {
				role: "page-designer",
				prompt: "做一个页面",
			}).prompt;

		const eastern = prompt("eastern");
		expect(eastern).toContain("# 技能：ceair-web-system");
		expect(eastern).toContain("# 技能：frontend-design");

		const other = prompt("other");
		expect(other).not.toContain("# 技能：ceair-web-system");
		expect(other).toContain("# 技能：frontend-design");

		const none = prompt();
		expect(none).not.toContain("# 技能：ceair-web-system");
	});

	it("publishes runnable component demos", async () => {
		const dir = join(ROOT, "config/design-systems/eastern/components");
		const catalog = JSON.parse(
			await readFile(join(dir, "index.json"), "utf8"),
		) as {
			usage: { entry: string; markup: string; reuse: string; visual: string };
			components: {
				id: string;
				demo: string;
				files: { markup: string; css: string; js?: string };
			}[];
			compositions: { id: string; demo: string }[];
		};
		expect(catalog.usage.entry).toContain("本文件");
		expect(catalog.usage.markup).toContain(".ui-demo__stage");
		expect(catalog.usage.reuse).toContain("media-card");
		expect(catalog.usage.visual).toContain("VISUAL.md");
		expect(catalog.components).toHaveLength(12);
		expect(
			new Set(catalog.components.map((component) => component.id)).size,
		).toBe(12);
		for (const component of catalog.components) {
			for (const path of [
				component.demo,
				component.files.markup,
				component.files.css,
				...(component.files.js ? [component.files.js] : []),
			]) {
				await access(join(dir, path));
			}
		}
		await access(join(dir, "VISUAL.md"));
		const mediaCard = await readFile(join(dir, "12-media-card.html"), "utf8");
		expect(mediaCard).toContain('data-component="media-card"');
		const dateRange = await readFile(join(dir, "01-date-range.html"), "utf8");
		expect(dateRange).toContain('class="ui-demo__stage"');
		expect(catalog.compositions.map((composition) => composition.demo)).toEqual(
			["search-panel.html"],
		);
		await access(join(dir, "search-panel.html"));
	});

	it("opens a package without a component catalog to every role", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-plain-system-"));
		const dir = join(root, "plain");
		try {
			await mkdir(dir);
			await writeFile(join(dir, "DESIGN.md"), "# 纯规范\n\n只用 token。\n");
			await writeFile(
				join(dir, "tokens.json"),
				JSON.stringify({ name: "纯规范", color: { ink: "#111111" } }),
			);
			const system = await loadDesignSystem(root, "plain");
			expect(system).toBeDefined();
			if (!system) return;
			expect(designSystemContext(system, "page-designer")).not.toContain(
				"## 可用资料",
			);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	it("honours a package manifest instead of injecting every reference", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-design-"));
		try {
			await writeFile(join(root, "DESIGN.md"), "# 测试设计系统");
			await writeFile(join(root, "tokens.json"), "{}");
			await writeFile(
				join(root, "references.json"),
				JSON.stringify({
					inject: ["brand.md"],
					catalog: [
						{
							path: "pages/spec.md",
							summary: "只在需要时查",
							audience: ["page-designer"],
						},
					],
				}),
			);
			await mkdir(join(root, "pages"), { recursive: true });
			await writeFile(join(root, "brand.md"), "品牌事实");
			await writeFile(join(root, "pages/spec.md"), "页面细节正文");

			const system = await loadDesignSystem(root, ".");
			expect(system?.references).toEqual([
				{ path: "brand.md", content: "品牌事实" },
			]);
			expect(system?.catalog).toEqual([
				{
					path: "pages/spec.md",
					summary: "只在需要时查",
					audience: ["page-designer"],
				},
			]);

			const context = system
				? designSystemContext(system, "page-designer")
				: "";
			expect(context).toContain("品牌事实");
			expect(context).not.toContain("页面细节正文");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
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
		expect(
			await listDesignSystemCatalog(join(ROOT, "config/design-systems")),
		).toContainEqual({ id: "eastern", title: "东航品牌" });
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
		expect(pickTemplate(templates, "做一个移动端页面")?.id).toBe("mobile-app");
		expect(
			pickTemplate(
				templates,
				"做一个响应式官网首页，适配桌面、平板和手机，包含移动端抽屉导航与 APP 下载入口",
			)?.id,
		).toBe("landing-page");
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
			designSystemAudience: "page-designer",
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
		expect(prompt).toContain("components/index.json");
		expect(prompt).toContain(".ui-demo__stage");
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
