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

	it("gives static tasks a compact index and read access to the demos, without their bodies", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		if (!system) throw new Error("missing brand");
		expect(system.components?.items).toHaveLength(13);
		const { prompt, readRoots } = designSystemContext(
			system,
			"implement",
			"static-html",
		);
		for (const component of system.components?.items ?? []) {
			expect(prompt).toContain(component.demo);
			expect(readRoots).toContain(
				join(system.dir, "components", component.demo),
			);
		}
		expect(prompt).toContain("assets/manifest.json");
		expect(prompt).toContain("#0B318F");
		expect(prompt).not.toContain('"anatomy"');
		expect(prompt).not.toContain('data-component="search-panel"');
		expect(prompt).not.toContain("sourceCropBox");
		expect(prompt).not.toContain("<!DOCTYPE");
		expect(prompt.length).toBeLessThan(5000);
		for (const file of ["ui.css", "ui.js", "VISUAL.md", "index.json"])
			expect(readRoots).toContain(join(system.dir, "components", file));
	});

	it("gates HTML guidance and file grants by actual stage and delivery target, independent of expert id", async () => {
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		if (!system) throw new Error("missing brand");
		const expert: ExpertConfig = {
			id: "custom",
			title: "自定义",
			brief: "测试",
			instructions: "写出设计文档",
			skills: [],
			mcp: [],
		};
		const spec = parseWorkflowSpec(
			"id: custom\ntitle: 专家\nsteps:\n" +
				["business", "brand", "ux", "ui", "implement", "review"]
					.map(
						(stage) =>
							`  - {id: ${stage}, title: 测试, kind: agent, role: custom}`,
					)
					.join("\n"),
		);
		for (const target of ["static-html", "react-vite", "vue-vite", "arkts"]) {
			const roles = createRoleRequests({
				spec,
				experts: [expert],
				skills: [],
				target,
				designSystem: "eastern",
			});
			for (const step of spec.steps) {
				const request = roles.prepare(
					step.id,
					{
						role: expert.id,
						prompt: "任务",
						writePaths: step.id === "implement" ? ["src/"] : [],
					},
					system,
				);
				const html =
					target === "static-html" &&
					["ui", "implement", "review"].includes(step.id);
				expect(request.prompt.includes("search-panel.html")).toBe(html);
				expect(
					request.readRoots?.some((path) => path.includes("/components/")),
				).toBe(html);
				expect(request.readRoots).not.toContain(system.dir);
				expect(request.prompt.includes("东航品牌")).toBe(
					step.id !== "business",
				);
				if (["brand", "business"].includes(step.id))
					expect(request.systemPrompt).not.toContain("写出设计文档");
				if (step.id === "implement" && target === "react-vite")
					expect(request.prompt).toContain("Base UI");
				if (target === "arkts") expect(request.tools).not.toContain("browser");
			}
		}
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
			})
				.prepare("implement", {
					role: "page-designer",
					prompt: "做一个页面",
				})
				.skills?.map(({ name }) => name);
		expect(prompt("eastern")).toEqual(["ceair-web-system", "frontend-design"]);
		expect(prompt("other")).toEqual(["frontend-design"]);
		expect(prompt()).toEqual(["frontend-design"]);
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
		expect(catalog.usage.entry).toContain("所选组件");
		expect(catalog.usage.markup).toContain(".ui-demo__stage");
		expect(catalog.usage.reuse).toContain("media-card");
		expect(catalog.usage.visual).toContain("VISUAL.md");
		expect(catalog.components).toHaveLength(12);
		expect(
			new Set(catalog.components.map((component) => component.id)).size,
		).toBe(12);
		const system = await loadDesignSystem(
			join(ROOT, "config/design-systems"),
			"eastern",
		);
		const css = await readFile(join(dir, "ui.css"), "utf8");
		const js = await readFile(join(dir, "ui.js"), "utf8");
		for (const { id, demo, check } of system?.components?.items ?? []) {
			expect(await readFile(join(dir, demo), "utf8")).toContain(
				`data-component="${id}"`,
			);
			expect(css).toContain(check.style);
			if (check.script) expect(js).toContain(check.script);
		}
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
			expect(
				designSystemContext(system, "implement", "static-html").prompt,
			).not.toContain("## 可用资料");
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
							stages: ["implement"],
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
					stages: ["implement"],
				},
			]);

			const context = system
				? designSystemContext(system, "implement", "static-html").prompt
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

describe("implementation task", () => {
	it("keeps template guidance separate from identity and the user request", async () => {
		const templates = await loadTemplates(
			join(ROOT, "config/design-templates"),
		);
		const prompt = composeDesignerPrompt({
			template: pickTemplate(templates, "做一个首页"),
		});
		expect(prompt).toContain("页面类型：落地页");
		expect(prompt).toContain("data-ui-id");
		expect(prompt).not.toContain("资深设计师");
		expect(prompt).not.toContain("# 本次需求");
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
