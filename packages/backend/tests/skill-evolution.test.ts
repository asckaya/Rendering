import { afterEach, describe, expect, it } from "bun:test";
import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { createRunQuestions } from "../src/core/run/questions.ts";
import {
	bindSkillOntology,
	loadOntology,
	matchOntology,
	ontologyImpact,
} from "../src/core/skills/skill-ontology.ts";
import {
	packageFiles,
	snapshotEnterpriseSkills,
} from "../src/core/skills/skill-package.ts";
import { loadSkillRoots } from "../src/core/skills/skill-registry.ts";
import type { Rendering } from "../src/services/rendering-service.ts";
import { createSkillEvolutionService } from "../src/services/skill-evolution-service.ts";
import { createSkillLibraryService } from "../src/services/skill-library-service.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(
		directories
			.splice(0)
			.map((dir) => rm(dir, { recursive: true, force: true })),
	);
});
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-ceair-save-"));
	directories.push(root);
	await mkdir(join(root, "config"));
	await cp(resolve("../../config/skills"), join(root, "config/skills"), {
		recursive: true,
	});
	await cp(resolve("../../config/ontology"), join(root, "config/ontology"), {
		recursive: true,
	});
	const config = {
		rootDir: root,
		skillRoots: [join(root, "config/skills")],
		skillPolicy: {
			namespace: "ceair",
			publisher: "rendering-ceair",
			ontologyFile: "ceair.yaml",
		},
	} as unknown as RenderingConfig;
	let skills = await snapshotEnterpriseSkills(
		root,
		await loadSkillRoots(config.skillRoots),
		"rendering-ceair",
	);
	let failRefresh = false;
	const rendering = {
		configuration: () => config,
		get skills() {
			return skills;
		},
		configure: async () => {
			if (failRefresh) throw new Error("reload failed");
			skills = await snapshotEnterpriseSkills(
				root,
				await loadSkillRoots(config.skillRoots),
				"rendering-ceair",
			);
		},
	} as unknown as Rendering;
	return {
		root,
		rendering,
		service: createSkillEvolutionService(rendering),
		failRefresh: () => {
			failRefresh = true;
		},
	};
}
async function editFixture() {
	const value = await fixture();
	const base = (await value.service.catalog()).skills.find(
		(s) => s.name === "ceair-finance-demo",
	);
	if (!base) throw new Error("missing");
	const input = {
		name: base.name,
		sourceName: base.name,
		description: base.description,
		body: `${base.body}\n预算金额统一显示单位。`,
		expectedHash: base.hash,
		concepts: ["finance.budget"],
		stages: ["business"],
	};
	return { ...value, base, input };
}
describe("semantic concept matching", () => {
	it("uses canonical semantic concepts even when aliases do not appear, without adding unrelated relatedTo concepts", async () => {
		const graph = await loadOntology(
			resolve("../../config/ontology"),
			"ceair.yaml",
		);
		const text = "帮我做个东航界面，对比各单位今年能花的钱和已花出去的钱";
		expect(matchOntology(graph, text, true).byStage.business).toBeUndefined();
		const matched = matchOntology(graph, text, true, [
			"finance.budget",
			"invented.concept",
		]);
		expect(matched.byStage.business).toEqual(["ceair-finance-demo"]);
		expect(matched.concepts).toContain("business.finance");
		expect(matched.concepts).toContain("ui.page");
		expect(matched.concepts).not.toContain("finance.loan");
		expect(matched.unknownConcepts).toEqual(["invented.concept"]);
		expect(
			matchOntology(
				graph,
				"历史预算需求\n# 本轮用户指令\n生成用户服务工单页面",
				true,
			).byStage.business,
		).toEqual(["ceair-service-demo"]);
		expect(matchOntology(graph, "普通财务页面", false).byStage).toEqual({});
		expect(
			ontologyImpact(graph, ["logo-usage.md"]).map((i) => i.skill),
		).toEqual(
			expect.arrayContaining([
				"ceair-brand-compliance",
				"ceair-page-delivery",
				"ceair-ui-quality-check",
			]),
		);
	});
	it("rejects cycles and missing semantic definitions", async () => {
		const { root } = await fixture();
		const path = join(root, "config/ontology/ceair.yaml");
		const graph = parseYaml(await readFile(path, "utf8"));
		graph.concepts[0].parents = [graph.concepts[0].id];
		await writeFile(path, JSON.stringify(graph));
		await expect(
			loadOntology(join(root, "config/ontology"), "ceair.yaml"),
		).rejects.toThrow("循环");
		graph.concepts[0].parents = [];
		delete graph.concepts[0].definition;
		await writeFile(path, JSON.stringify(graph));
		await expect(
			loadOntology(join(root, "config/ontology"), "ceair.yaml"),
		).rejects.toThrow();
	});
});
describe("save CEAir skills", () => {
	it("saves directly to config, keeps references and old runtime snapshots, and rejects stale saves", async () => {
		const { root, rendering, service, base, input } = await editFixture();
		const old = rendering.skills.find((s) => s.meta.name === base.name);
		if (!old) throw new Error("missing");
		const oldText = await readFile(join(old.dir, "SKILL.md"), "utf8");
		const saved = await service.save(input);
		expect(saved.version).toBe("1.0.1");
		expect(await readFile(join(root, saved.path), "utf8")).toContain(
			"预算金额统一显示单位",
		);
		expect(await readFile(join(old.dir, "SKILL.md"), "utf8")).toBe(oldText);
		const updated = rendering.skills.find((s) => s.meta.name === base.name);
		expect(updated?.dir).not.toBe(old.dir);
		expect(
			await readFile(
				join(updated?.dir ?? "", "references/evidence.md"),
				"utf8",
			),
		).toContain("预算");
		await expect(service.save(input)).rejects.toMatchObject({ status: 409 });
		const graph = bindSkillOntology(
			await loadOntology(join(root, "config/ontology"), "ceair.yaml"),
			rendering.skills,
			"rendering-ceair",
		);
		expect(matchOntology(graph, "预算", true).byStage.business).toContain(
			base.name,
		);
	});
	it("saves a derivative with concept bindings and preserves its source", async () => {
		const { root, rendering, service, base, input } = await editFixture();
		const before = await readFile(
			join(root, "config/skills", base.name, "SKILL.md"),
			"utf8",
		);
		const saved = await service.save({
			...input,
			name: "ceair-budget-analysis",
		});
		expect(saved.version).toBe("1.0.0");
		expect(
			await readFile(
				join(root, "config/skills", base.name, "SKILL.md"),
				"utf8",
			),
		).toBe(before);
		const graph = bindSkillOntology(
			await loadOntology(join(root, "config/ontology"), "ceair.yaml"),
			rendering.skills,
			"rendering-ceair",
		);
		expect(matchOntology(graph, "预算页面", true).byStage.business).toContain(
			"ceair-budget-analysis",
		);
		expect(
			(await service.catalog()).skills.find((s) => s.name === saved.name)
				?.editable,
		).toBe(true);
	});
	it("restores the product file if refreshing the catalog fails", async () => {
		const { root, service, base, input, failRefresh } = await editFixture();
		const path = join(root, "config/skills", base.name, "SKILL.md");
		const before = await readFile(path, "utf8");
		failRefresh();
		await expect(service.save(input)).rejects.toThrow("reload failed");
		expect(await readFile(path, "utf8")).toBe(before);
	});
	it("rejects external edits, unknown concepts and linked resources", async () => {
		const { root, service, base, input } = await editFixture();
		await expect(
			service.save({ ...input, concepts: ["unknown"] }),
		).rejects.toThrow("已定义");
		const dir = join(root, "config/skills", base.name);
		await writeFile(
			join(dir, "SKILL.md"),
			`${await readFile(join(dir, "SKILL.md"), "utf8")}\nOther editor change`,
		);
		await expect(service.save(input)).rejects.toMatchObject({ status: 409 });
		await symlink(
			join(root, "config/ontology/ceair.yaml"),
			join(dir, "references/bad-link"),
			"file",
		);
		await expect(packageFiles(dir)).rejects.toThrow("符号链接");
	});
	it("removes publish actions and shares saving through the library service", async () => {
		const { rendering, input } = await editFixture();
		const library = createSkillLibraryService(rendering);
		try {
			await expect(library.evolve("publish", {})).rejects.toMatchObject({
				status: 400,
			});
			expect(await library.evolve("save", input)).toMatchObject({
				name: input.name,
				version: "1.0.1",
			});
		} finally {
			await library.close();
		}
	});
});
it("routes ordinary pages from the full skill catalog without loading or interpreting the update ontology", async () => {
	const { root, rendering } = await fixture();
	const { pageWorkflow } = await import("../src/workflows/page/index.ts");
	const { resolveRules } = await import("../src/core/config/rule-resolver.ts");
	const input = "帮我做个东航界面，对比各单位今年能花的钱和已花出去的钱";
	await writeFile(
		join(root, "config/ontology/ceair.yaml"),
		"invalid update ontology",
	);
	const workflow = pageWorkflow({
		experts: TEST_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
		skills: rendering.skills,
		designSystem: "eastern",
	});
	const state = workflow.init(input);
	const prompts: string[] = [];
	const context = {
		questions: createRunQuestions(),
		input,
		state,
		workspace: root,
		signal: new AbortController().signal,
		rules: resolveRules([]),
		emit: () => {},
		publish: () => {},
		runtime: {
			id: "controlled-router",
			async *run(
				request: import("../src/core/agents/agent-runtime.ts").AgentRequest,
			) {
				prompts.push(request.prompt);
				const text = JSON.stringify({
					kind: "page",
					mode: "create",
					stages: ["business", "brand", "implement", "review"],
					concepts: ["finance.budget"],
					skills: { business: ["ceair-service-demo"] },
					reason: "按概念定义理解资金计划与花费比较",
				});
				yield { type: "delta" as const, text };
				yield { type: "end" as const, text };
			},
		},
	};
	for (const id of ["classify", "match-skills"]) {
		const step = workflow.steps.find((s) => s.id === id);
		if (!step) throw new Error("missing");
		await step.run(context);
	}
	expect(prompts).toHaveLength(1);
	expect(prompts[0]).not.toContain("本体语义概念表");
	expect(prompts[0]).toContain("- ceair-service-demo");
	expect(prompts[0]).toContain("- ceair-finance-demo");
	expect(state.skillPlan?.byStage.business).toEqual(["ceair-service-demo"]);
	expect(state.skillPlan?.reason).not.toContain("本体");
});
