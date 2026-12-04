import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { parseWorkflowSpec } from "../src/core/run/workflow-spec.ts";
import { loadContractRelease } from "../src/core/skills/contract-release.ts";
import {
	assessBinding,
	type ContractRegistry,
	contractFingerprint,
	skillContractContext,
	validateContractRegistry,
} from "../src/core/skills/skill-contracts.ts";
import { serve } from "../src/modes/http/index.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import {
	freezeExecution,
	readJournal,
	saveJournal,
} from "../src/services/run-journal.ts";
import { createSkillContractService } from "../src/services/skill-contract-service.ts";
import { createRoleRequests } from "../src/workflows/page/role-requests.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

function present<T>(value: T | undefined): T {
	if (value === undefined) throw new Error("Missing fixture value");
	return value;
}
const repo = resolve("../..");
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});
async function baseline() {
	return validateContractRegistry(
		parse(await readFile(join(repo, "config/ontology/contracts.yaml"), "utf8")),
	);
}
function flight(graph: ContractRegistry) {
	const b = graph.bindings.find((b) => b.skill === "ceair-flight-search");
	const impl = graph.implementations.find((p) => p.id === b?.implementation);
	if (!b || !impl) throw new Error("Missing flight fixture");
	return { b, impl };
}
function renamed(graph: ContractRegistry) {
	const { b, impl } = flight(graph);
	impl.version = "2.0.0";
	impl.inputs = { selectedDate: { type: "date", required: true } };
	impl.outputs = { selectedDate: { type: "date", required: true } };
	graph.adapters.push({
		id: "date-rename",
		version: "1.0.0",
		implementation: impl.id,
		inputMap: { date: "selectedDate" },
		outputMap: { date: "selectedDate" },
		defaults: {},
	});
	b.adapter = "date-rename";
	b.scenarios = [
		{
			id: "date-roundtrip",
			input: { date: "2026-12-01" },
			expectedInput: { selectedDate: "2026-12-01" },
			providerOutput: { selectedDate: "2026-12-01" },
			expectedOutput: { date: "2026-12-01" },
		},
	];
	return validateContractRegistry(graph);
}
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-contracts-"));
	cleanup.push(() => rm(root, { recursive: true, force: true }));
	await cp(join(repo, "config/ontology"), join(root, "config/ontology"), {
		recursive: true,
	});
	await cp(join(repo, "config/workflows"), join(root, "config/workflows"), {
		recursive: true,
	});
	for (const skill of [
		"ceair-flight-search",
		"ceair-finance-demo",
		"ceair-service-demo",
		"ceair-brand-compliance",
		"ceair-page-delivery",
		"ceair-ui-quality-check",
	])
		await cp(
			join(repo, "config/skills", skill),
			join(root, "config/skills", skill),
			{ recursive: true },
		);
	const config = {
		...(await loadConfig({
			cwd: root,
			root,
			values: {
				skillRoots: ["config/skills"],
				skillPolicy: {
					namespace: "ceair",
					publisher: "rendering-ceair",
					ontologyFile: "ceair.yaml",
				},
				experts: [
					{
						id: "page-designer",
						title: "页面专家",
						brief: "实现页面",
						skills: [],
						mcp: [],
					},
				],
			},
		})),
		runtime: fakeRuntime({}),
	};
	const store = new SqliteRunStore(openDatabase(config.databasePath));
	const rendering = await createRendering({ config, store });
	cleanup.push(() => rendering.close());
	return {
		root,
		config,
		rendering,
		store,
		service: createSkillContractService(rendering),
	};
}

describe("contract compatibility and executable adaptation fixtures", () => {
	it("executes amount equations with explicit precision and rejects invalid balances", async () => {
		const graph = await baseline();
		const b = present(
			graph.bindings.find((b) => b.contract === "money-display"),
		);
		const c = present(graph.contracts.find((c) => c.id === b.contract));
		const impl = present(
			graph.implementations.find((p) => p.id === b.implementation),
		);
		c.outputs = {
			planned: { type: "number", required: true },
			spent: { type: "number", required: true },
			remaining: { type: "number", required: true },
		};
		impl.outputs = structuredClone(c.outputs);
		c.constraints = ["budget-balance"];
		impl.constraints = ["budget-balance"];
		graph.constraintRules = [
			{
				id: "budget-balance",
				scope: "output",
				kind: "sum-equals",
				fields: ["spent", "remaining", "planned"],
				tolerance: 0.001,
			},
		];
		const sample = present(b.scenarios[0]);
		sample.providerOutput = { planned: 0.3, spent: 0.1, remaining: 0.2 };
		sample.expectedOutput = structuredClone(sample.providerOutput);
		b.scenarios.push({
			...structuredClone(sample),
			id: "invalid-balance",
			providerOutput: { planned: 100, spent: 80, remaining: 40 },
			expectedValid: false,
		});
		expect(assessBinding(validateContractRegistry(graph), b).status).toBe(
			"compatible",
		);
		present(b.scenarios[1]).expectedValid = true;
		expect(assessBinding(graph, b).status).toBe("incompatible");
	});
	it("requires executable semantic rules and both accepting and rejecting examples", async () => {
		const graph = await baseline();
		const { b, impl } = flight(graph);
		const c = present(graph.contracts.find((c) => c.id === b.contract));
		c.inputs.returnDate = { type: "date", required: true };
		impl.inputs.returnDate = { type: "date", required: true };
		c.constraints = ["date-order"];
		impl.constraints = ["date-order"];
		present(b.scenarios[0]).input.returnDate = "2026-12-02";
		present(b.scenarios[0]).expectedInput.returnDate = "2026-12-02";
		expect(assessBinding(graph, b).status).toBe("unknown");
		graph.constraintRules = [
			{
				id: "date-order",
				scope: "input",
				kind: "less-or-equal",
				fields: ["date", "returnDate"],
			},
		];
		expect(assessBinding(validateContractRegistry(graph), b).status).toBe(
			"unknown",
		);
		b.scenarios.push({
			...structuredClone(present(b.scenarios[0])),
			id: "reversed-dates",
			expectedValid: false,
			input: { date: "2026-12-03", returnDate: "2026-12-02" },
		});
		expect(assessBinding(graph, b)).toMatchObject({
			status: "compatible",
			tests: [{ passed: true }, { passed: true }],
		});
	});
	it("rejects invented business defaults and a suite containing only negative samples", async () => {
		const graph = renamed(await baseline());
		const { b, impl } = flight(graph);
		impl.inputs.passport = { type: "string", required: true };
		present(graph.adapters[0]).defaults.passport = "unknown";
		expect(() => validateContractRegistry(graph)).toThrow("明确声明");
		delete impl.inputs.passport;
		delete present(graph.adapters[0]).defaults.passport;
		b.scenarios = [
			{
				...present(b.scenarios[0]),
				expectedValid: false,
				input: { date: "2026-02-30" },
			},
		];
		expect(assessBinding(graph, b).status).toBe("unknown");
	});
	it("validates the bundled pilot contracts", async () => {
		const graph = await baseline();
		expect(graph.bindings.map((b) => assessBinding(graph, b).status)).toEqual([
			"compatible",
			"compatible",
			"compatible",
		]);
	});
	it("keeps the skill contract after a parameter rename and checks actual transformed records", async () => {
		const graph = renamed(await baseline());
		expect(assessBinding(graph, flight(graph).b)).toMatchObject({
			status: "adaptable",
			tests: [{ id: "date-roundtrip", passed: true }],
		});
		present(flight(graph).b.scenarios[0]).expectedOutput.date = "2026-12-02";
		expect(assessBinding(graph, flight(graph).b).status).toBe("incompatible");
	});
	it("blocks new required business fields until a typed explicit default can supply them", async () => {
		const graph = renamed(await baseline());
		const { b, impl } = flight(graph);
		impl.inputs.locale = {
			type: "string",
			required: true,
			values: ["zh-CN"],
			defaultValue: "zh-CN",
		};
		expect(assessBinding(graph, b).reasons).toContain(
			"组件新增必填输入：locale",
		);
		present(graph.adapters[0]).defaults.locale = "zh-CN";
		present(b.scenarios[0]).expectedInput.locale = "zh-CN";
		expect(assessBinding(validateContractRegistry(graph), b).status).toBe(
			"adaptable",
		);
	});
	it("does not infer support from incomplete evidence or absent validation", async () => {
		const graph = await baseline();
		const { b, impl } = flight(graph);
		impl.complete = false;
		impl.capabilities = [];
		expect(assessBinding(graph, b).status).toBe("unknown");
		impl.complete = true;
		b.scenarios = [];
		expect(assessBinding(graph, b).status).toBe("incompatible");
		impl.capabilities = ["date-selection"];
		expect(assessBinding(graph, b).status).toBe("unknown");
	});
	it("rejects a removed capability, incompatible output type and invalid calendar date", async () => {
		const graph = await baseline();
		const { b, impl } = flight(graph);
		impl.capabilities = [];
		expect(assessBinding(graph, b).status).toBe("incompatible");
		impl.capabilities = ["date-selection"];
		present(impl.outputs.date).type = "string";
		expect(assessBinding(graph, b).status).toBe("incompatible");
		present(impl.outputs.date).type = "date";
		present(b.scenarios[0]).input.date = "2026-02-30";
		expect(assessBinding(graph, b).tests[0]?.passed).toBe(false);
	});
	it("checks input and output value ranges with opposite variance", async () => {
		const graph = await baseline();
		const b = graph.bindings.find((b) => b.contract === "money-display");
		const c = graph.contracts.find((c) => c.id === "money-display");
		const impl = graph.implementations.find(
			(p) => p.contract === "money-display",
		);
		if (!b || !c || !impl) throw new Error("missing money fixture");
		present(impl.inputs.amount).minimum = 0;
		expect(assessBinding(graph, b).reasons).toContain("输入不兼容：amount");
		present(c.inputs.amount).minimum = 0;
		expect(assessBinding(graph, b).status).toBe("compatible");
	});
	it("rejects ambiguous mappings, invalid references, duplicate identities and defaults of the wrong type", async () => {
		const graph = renamed(await baseline());
		present(flight(graph).impl.inputs.selectedDate).defaultValue = "2026-12-01";
		present(graph.adapters[0]).defaults.selectedDate = "2026-12-01";
		expect(() => validateContractRegistry(graph)).toThrow("覆盖");
		delete present(graph.adapters[0]).defaults.selectedDate;
		present(graph.adapters[0]).defaults.missing = 1;
		expect(() => validateContractRegistry(graph)).toThrow("未知输入");
		delete present(graph.adapters[0]).defaults.missing;
		graph.bindings.push({ ...flight(graph).b });
		expect(() => validateContractRegistry(graph)).toThrow("重复");
	});
});

describe("ontology-driven change assessment and atomic activation", () => {
	it("includes saved derivatives without rewriting them or requiring duplicate contract declarations", async () => {
		const { root, rendering, service } = await fixture();
		const source = join(root, "config/skills/ceair-flight-search");
		const derivative = join(root, "config/skills/ceair-flight-copy");
		await cp(source, derivative, { recursive: true });
		const text = (await readFile(join(derivative, "SKILL.md"), "utf8"))
			.replace("name: ceair-flight-search", "name: ceair-flight-copy")
			.replace(
				'  version: "1.0.0"',
				'  version: "1.0.0"\n  derived-from: "ceair-flight-search"',
			);
		await writeFile(join(derivative, "SKILL.md"), text);
		await rendering.configure(rendering.configuration());
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		expect(
			plan.affected.find((s) => s.skill === "ceair-flight-copy"),
		).toMatchObject({
			direct: false,
			action: "retest",
			path: ["ceair-flight-copy", "ceair-flight-search"],
		});
		expect(await readFile(join(derivative, "SKILL.md"), "utf8")).toBe(text);
	});
	it("locates only affected skills, experts and workflows and preserves skill files", async () => {
		const { root, service } = await fixture();
		const source = join(root, "config/skills/ceair-flight-search/SKILL.md");
		const before = await readFile(source, "utf8");
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		expect(plan.canActivate).toBe(true);
		expect(plan.affected).toHaveLength(1);
		expect(present(plan.affected[0])).toMatchObject({
			skill: "ceair-flight-search",
			action: "adapt",
			experts: ["page-designer"],
		});
		expect(present(plan.affected[0]).workflows).toContain("page");
		await service.activate({ id: plan.id, revision: plan.revision });
		expect(await readFile(source, "utf8")).toBe(before);
		expect((await loadContractRelease(root))?.adapters[0]?.id).toBe(
			"date-rename",
		);
		expect(
			await service.activate({ id: plan.id, revision: plan.revision }),
		).toMatchObject({ alreadyActive: true });
	});
	it("reports dependency paths without rewriting downstream skills", async () => {
		const { root, service } = await fixture();
		const path = join(root, "config/ontology/ceair.yaml");
		const { parse } = await import("yaml");
		const ontology = parse(await readFile(path, "utf8"));
		ontology.dependencies.push({
			skill: "ceair-page-delivery",
			dependsOn: "ceair-flight-search",
		});
		await writeFile(path, JSON.stringify(ontology));
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		expect(
			plan.affected.find((a) => a.skill === "ceair-ui-quality-check"),
		).toMatchObject({
			action: "retest",
			path: [
				"ceair-ui-quality-check",
				"ceair-page-delivery",
				"ceair-flight-search",
			],
		});
		expect(plan.affected.some((a) => a.skill === "ceair-finance-demo")).toBe(
			false,
		);
	});
	it("blocks unreviewed business contract upgrades, removed bindings and same-version edits", async () => {
		const { service } = await fixture();
		const graph = await baseline();
		flight(graph).impl.inputs.passport = { type: "string", required: true };
		let plan = await service.evaluate({ candidate: graph });
		expect(plan.canActivate).toBe(false);
		await expect(
			service.activate({ id: plan.id, revision: plan.revision }),
		).rejects.toMatchObject({ status: 422 });
		const clean = await baseline();
		clean.bindings = clean.bindings.filter(
			(b) => b.skill !== "ceair-flight-search",
		);
		plan = await service.evaluate({ candidate: clean });
		expect(plan.blockers.join()).toContain("删除绑定");
		const upgraded = await baseline();
		const c = upgraded.contracts.find((c) => c.id === "travel-date-selection");
		if (!c) throw new Error("missing contract");
		c.version = "2.0.0";
		flight(upgraded).b.version = "2.0.0";
		plan = await service.evaluate({ candidate: upgraded });
		expect(plan.blockers.join()).toContain("审阅技能包");
		flight(upgraded).b.reviewedSkillHash = (
			await service.catalog()
		).skillHashes["ceair-flight-search"];
		expect((await service.evaluate({ candidate: upgraded })).canActivate).toBe(
			true,
		);
	});
	it("rejects stale assessments after a skill, ontology, or active release changes", async () => {
		const { root, service } = await fixture();
		const one = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		const two = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		await service.activate({ id: one.id, revision: one.revision });
		await expect(
			service.activate({ id: two.id, revision: two.revision }),
		).rejects.toMatchObject({ status: 409 });
		const next = renamed(await baseline());
		present(next.implementations[0]).version = "2.1.0";
		const plan = await service.evaluate({ candidate: next });
		await writeFile(
			join(root, "config/skills/ceair-flight-search/SKILL.md"),
			`${await readFile(
				join(root, "config/skills/ceair-flight-search/SKILL.md"),
				"utf8",
			)}\nchanged\n`,
		);
		await expect(
			service.activate({ id: plan.id, revision: plan.revision }),
		).rejects.toMatchObject({ status: 409 });
	});
	it("does not overwrite a corrupt snapshot or bypass a process lock", async () => {
		const { root, service } = await fixture();
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		await writeFile(
			join(root, ".rendering/contract-update.lock"),
			"another process",
		);
		await expect(
			service.activate({ id: plan.id, revision: plan.revision }),
		).rejects.toMatchObject({ status: 409 });
		await rm(join(root, ".rendering/contract-update.lock"));
		await mkdir(join(root, ".rendering/contract-releases"), {
			recursive: true,
		});
		await writeFile(
			join(root, ".rendering/contract-releases", `${plan.revision}.json`),
			"{}",
		);
		await expect(
			service.activate({ id: plan.id, revision: plan.revision }),
		).rejects.toThrow("损坏");
		expect(await loadContractRelease(root)).toEqual(await baseline());
	});
	it("verifies the exact reviewed candidate and never falls back from corrupt active state", async () => {
		const { root, service } = await fixture();
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		await expect(
			service.activate({ id: plan.id, revision: "0".repeat(64) }),
		).rejects.toMatchObject({ status: 409 });
		await service.activate({ id: plan.id, revision: plan.revision });
		await writeFile(
			join(root, ".rendering/contract-releases", `${plan.revision}.json`),
			JSON.stringify(await baseline()),
		);
		await expect(loadContractRelease(root)).rejects.toThrow("损坏");
	});
	it("persists the original contract in a resumable run and gates selected skills", async () => {
		const { root, config, rendering, store, service } = await fixture();
		const memory = {
			version: 1 as const,
			project: "pilot",
			runId: "contract-run",
			task: {},
			turns: [],
		};
		// Derive the real memory shape through its boundary schema.
		const { conversationMemorySchema } = await import(
			"../src/services/conversation-memory.ts"
		);
		const validMemory = conversationMemorySchema.parse(memory);
		const journal = await freezeExecution({
			config,
			id: "contract-run",
			project: "pilot",
			text: "航班查询",
			effectiveInput: "航班查询",
			task: {},
			spec: parseWorkflowSpec(
				"id: pilot\ntitle: pilot\nsteps:\n  - {id: deliver, title: 交付, kind: deliver}",
			),
			skills: rendering.skills,
			workspace: root,
			memory: validMemory,
		});
		const plan = await service.evaluate({
			candidate: renamed(await baseline()),
		});
		await service.activate({ id: plan.id, revision: plan.revision });
		store.create({
			id: "contract-run",
			project: "pilot",
			workflow: "pilot",
			input: "航班查询",
			startedAt: Date.now(),
		});
		saveJournal(store, journal);
		expect((await readJournal(store, "contract-run"))?.contracts).toEqual(
			await baseline(),
		);
		expect(contractFingerprint(journal.contracts)).not.toBe(plan.revision);
		const graph = await baseline();
		flight(graph).impl.complete = false;
		expect(() => skillContractContext(graph, ["ceair-flight-search"])).toThrow(
			"未通过",
		);
		expect(skillContractContext(graph, ["frontend-design"])).toBe("");
	});
	it("injects frozen contract mappings into real expert requests", async () => {
		const graph = renamed(await baseline());
		const { rendering, config } = await fixture();
		const parent = present(
			rendering.skills.find((s) => s.meta.name === "ceair-flight-search"),
		);
		const derivative = {
			...parent,
			meta: {
				...parent.meta,
				name: "ceair-flight-copy",
				metadata: {
					...parent.meta.metadata,
					"derived-from": "ceair-flight-search",
				},
			},
		};
		const roles = createRoleRequests({
			experts: config.experts,
			skills: [...rendering.skills, derivative],
			contracts: graph,
			designSystem: "eastern",
			matchedSkills: () => ["ceair-flight-copy"],
			spec: parseWorkflowSpec(
				"id: pilot\ntitle: pilot\nsteps:\n  - {id: implement, title: 实现, kind: agent, role: page-designer}",
			),
		});
		const requests: string[] = [];
		const runtime = fakeRuntime(
			{},
			{
				before: async (request) => {
					requests.push(request.prompt);
				},
			},
		);
		const adapter = roles.runtime(
			"implement",
			runtime,
			() => {},
			resolve(tmpdir()),
			async () => undefined,
			() => "",
		);
		for await (const _event of adapter.run({
			role: "page-designer",
			prompt: "生成查询页面",
		})) {
			/* consume */
		}
		expect(requests[0]).toContain("selectedDate");
		expect(requests[0]).toContain("本轮冻结的规范契约");
	});
	it("uses the authenticated HTTP and library service path for evaluation and activation", async () => {
		const { config } = await fixture();
		const server = await serve({ config, port: 0 });
		cleanup.push(() => server.close());
		const endpoint = `${server.url}/library/evolution/contract-evaluate`;
		expect((await fetch(endpoint, { method: "POST", body: "{}" })).status).toBe(
			401,
		);
		const headers = {
			Authorization: `Bearer ${server.token}`,
			"Content-Type": "application/json",
		};
		const response = await fetch(endpoint, {
			method: "POST",
			headers,
			body: JSON.stringify({ candidate: renamed(await baseline()) }),
		});
		expect(response.status).toBe(200);
		const plan = z
			.object({ id: z.string(), revision: z.string() })
			.parse(await response.json());
		const active = await fetch(
			`${server.url}/library/evolution/contract-activate`,
			{
				method: "POST",
				headers,
				body: JSON.stringify({ id: plan.id, revision: plan.revision }),
			},
		);
		expect(active.status).toBe(200);
		expect(
			z.object({ revision: z.string() }).parse(await active.json()).revision,
		).toBe(plan.revision);
	});
});
