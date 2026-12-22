import { afterEach, describe, expect, it } from "bun:test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { loadConfig } from "../src/config.ts";
import type { AgentRequest } from "../src/core/agents/agent-runtime.ts";
import { openDatabase } from "../src/core/run/database.ts";
import { SqliteRunStore } from "../src/core/run/sqlite-run-store.ts";
import { loadContractRelease } from "../src/core/skills/contract-release.ts";
import {
	type ContractRegistry,
	validateContractRegistry,
} from "../src/core/skills/skill-contracts.ts";
import { serve } from "../src/modes/http/index.ts";
import { createRendering } from "../src/services/rendering-service.ts";
import { createSkillAssistantService } from "../src/services/skill-assistant-service.ts";
import type { SkillAssistantResult } from "../src/services/skill-assistant-types.ts";
import { createSkillContractService } from "../src/services/skill-contract-service.ts";
import { createSkillEvolutionService } from "../src/services/skill-evolution-service.ts";
import { fakeRuntime } from "./support/fake-runtime.ts";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
	for (const close of cleanup.splice(0).reverse()) await close();
});
function present<T>(value: T | undefined): T {
	if (value === undefined) throw new Error("Missing fixture");
	return value;
}
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-natural-contract-"));
	cleanup.push(() => rm(root, { recursive: true, force: true }));
	for (const directory of ["ontology", "workflows"])
		await cp(
			resolve("../../config", directory),
			join(root, "config", directory),
			{ recursive: true },
		);
	for (const name of [
		"ceair-flight-search",
		"ceair-finance-demo",
		"ceair-service-demo",
		"ceair-brand-compliance",
		"ceair-page-delivery",
		"ceair-ui-quality-check",
	])
		await cp(
			resolve("../../config/skills", name),
			join(root, "config/skills", name),
			{ recursive: true },
		);
	const before = validateContractRegistry(
		parse(await readFile(join(root, "config/ontology/contracts.yaml"), "utf8")),
	);
	const candidate = structuredClone(before);
	const binding = present(
		candidate.bindings.find((b) => b.skill === "ceair-flight-search"),
	);
	const impl = present(
		candidate.implementations.find((p) => p.id === binding.implementation),
	);
	impl.version = "2.0.0";
	impl.inputs = { selectedDate: { type: "date", required: true } };
	impl.outputs = { selectedDate: { type: "date", required: true } };
	candidate.adapters.push({
		id: "date-rename",
		version: "1.0.0",
		implementation: impl.id,
		inputMap: { date: "selectedDate" },
		outputMap: { date: "selectedDate" },
		defaults: {},
	});
	binding.adapter = "date-rename";
	binding.scenarios = [
		{
			id: "valid-input",
			input: { date: "2026-12-01" },
			expectedInput: { selectedDate: "2026-12-01" },
			providerOutput: { selectedDate: "2026-12-01" },
			expectedOutput: { date: "2026-12-01" },
		},
	];
	const router = {
		intent: "contract-update",
		summary: "适配日期组件升级，保留原技能",
		concepts: ["flight.search"],
		targets: [],
		contracts: ["travel-date-selection"],
	};
	const replies: Record<string, string> = {
		"skill-update-router": JSON.stringify(router),
		"contract-update-writer": JSON.stringify({
			summary: "系统已将日期字段映射到新组件参数，保留原业务与技能",
			candidate,
		}),
	};
	const requests: AgentRequest[] = [];
	let beforeWriter: (() => Promise<void>) | undefined;
	const runtime = fakeRuntime(replies, {
		before: async (request) => {
			requests.push(request);
			if (request.role === "contract-update-writer") await beforeWriter?.();
		},
	});
	const config = {
		...(await loadConfig({
			root,
			cwd: root,
			values: {
				skillRoots: ["config/skills"],
				experts: [],
				skillPolicy: {
					namespace: "ceair",
					publisher: "rendering-ceair",
					ontologyFile: "ceair.yaml",
				},
			},
		})),
		runtime,
	};
	const rendering = await createRendering({
		config,
		store: new SqliteRunStore(openDatabase(config.databasePath)),
	});
	cleanup.push(() => rendering.close());
	const contracts = createSkillContractService(rendering);
	const assistant = createSkillAssistantService(
		rendering,
		createSkillEvolutionService(rendering),
		contracts,
	);
	return {
		root,
		before,
		candidate,
		binding,
		impl,
		router,
		replies,
		requests,
		config,
		contracts,
		assistant,
		setCandidate(value: ContractRegistry) {
			replies["contract-update-writer"] = JSON.stringify({
				summary: "按用户要求完成修改",
				candidate: value,
			});
		},
		beforeWriter(operation: () => Promise<void>) {
			beforeWriter = operation;
		},
	};
}
const requestText =
	"日期组件升级后 date 参数改成 selectedDate，业务含义不变，请自动适配并保留原技能";

describe("one natural-language request to a checked contract change", () => {
	it("selects the right contract, generates mapping changes, checks them and applies without editing a skill", async () => {
		const f = await fixture();
		const path = join(f.root, "config/skills/ceair-flight-search/SKILL.md");
		const text = await readFile(path, "utf8");
		expect(await f.assistant.dispatch({ text: requestText })).toEqual({
			kind: "skill-update",
		});
		const result = await f.assistant.assist({ text: requestText });
		if (result.kind !== "contract-proposal")
			throw new Error("Missing proposal");
		expect(result.report.canActivate).toBe(true);
		expect(result.report.affected.map((a) => a.skill)).toEqual([
			"ceair-flight-search",
		]);
		expect(
			result.report.assessments.find((a) => a.skill === "ceair-flight-search")
				?.status,
		).toBe("adaptable");
		expect(await loadContractRelease(f.root)).toEqual(f.before);
		await f.contracts.activate({
			id: result.report.id,
			revision: result.report.revision,
		});
		expect((await loadContractRelease(f.root))?.adapters[0]?.id).toBe(
			"date-rename",
		);
		expect(await readFile(path, "utf8")).toBe(text);
		expect(f.requests.map((r) => r.role)).toEqual([
			"skill-update-router",
			"contract-update-writer",
		]);
		for (const request of f.requests) {
			expect(request.tools).toEqual([]);
			expect(request.skills).toEqual([]);
			expect(request.mcp).toEqual([]);
			expect(request.readOnly).toBe(true);
		}
		expect(
			await readFile(
				join(f.root, ".rendering/contract-plans", `${result.report.id}.json`),
				"utf8",
			),
		).toContain(requestText);
	});
	it("shows an incompatibility without silently applying a required business field", async () => {
		const f = await fixture();
		f.impl.inputs.passport = { type: "string", required: true };
		f.setCandidate(f.candidate);
		const result = await f.assistant.assist({ text: requestText });
		if (result.kind !== "contract-proposal") throw new Error("missing");
		expect(result.report.canActivate).toBe(false);
		expect(result.report.blockers.join()).toContain("passport");
		await expect(
			f.contracts.activate({
				id: result.report.id,
				revision: result.report.revision,
			}),
		).rejects.toMatchObject({ status: 422 });
		expect(await loadContractRelease(f.root)).toEqual(f.before);
	});
	it("rejects unrelated business edits even if the model calls them improvements", async () => {
		const f = await fixture();
		present(f.candidate.contracts.find((c) => c.id === "money-display")).title =
			"unrelated change";
		f.setCandidate(f.candidate);
		await expect(f.assistant.assist({ text: requestText })).rejects.toThrow(
			"无关业务",
		);
		expect(await loadContractRelease(f.root)).toEqual(f.before);
	});
	it("does not let generated fixtures rewrite the original business expectations", async () => {
		const f = await fixture();
		present(f.binding.scenarios[0]).expectedOutput.date = "2026-12-02";
		present(f.binding.scenarios[0]).providerOutput.selectedDate = "2026-12-02";
		f.setCandidate(f.candidate);
		await expect(f.assistant.assist({ text: requestText })).rejects.toThrow(
			"验收条件",
		);
	});
	it("never lets a model manufacture a human review fingerprint", async () => {
		const f = await fixture();
		f.binding.reviewedSkillHash = "a".repeat(64);
		f.setCandidate(f.candidate);
		await expect(f.assistant.assist({ text: requestText })).rejects.toThrow(
			"代替业务审阅",
		);
	});
	it("rejects a stale model result when the ontology changes during generation", async () => {
		const f = await fixture();
		f.beforeWriter(async () => {
			const path = join(f.root, "config/ontology/ceair.yaml");
			const graph = parse(await readFile(path, "utf8"));
			graph.source += " updated";
			await writeFile(path, JSON.stringify(graph));
		});
		await expect(
			f.assistant.assist({ text: requestText }),
		).rejects.toMatchObject({ status: 409 });
	});
	it("stops cancelled or malformed generation without applying changes", async () => {
		const f = await fixture();
		f.replies["contract-update-writer"] = "not-json";
		await expect(
			f.assistant.assist({ text: requestText }),
		).rejects.toMatchObject({ status: 502 });
		const controller = new AbortController();
		controller.abort();
		await expect(
			f.assistant.assist({ text: requestText }, controller.signal),
		).rejects.toBeDefined();
		expect(await loadContractRelease(f.root)).toEqual(f.before);
	});
	it("refuses unknown contract IDs before the writer runs", async () => {
		const f = await fixture();
		f.replies["skill-update-router"] = JSON.stringify({
			...f.router,
			contracts: ["unknown"],
		});
		await expect(
			f.assistant.assist({ text: requestText }),
		).rejects.toMatchObject({ status: 422 });
		expect(f.requests).toHaveLength(1);
	});
	it("supports the real authenticated HTTP assist and apply path from natural language", async () => {
		const f = await fixture();
		const server = await serve({ config: f.config, port: 0 });
		cleanup.push(() => server.close());
		const headers = {
			Authorization: `Bearer ${server.token}`,
			"Content-Type": "application/json",
		};
		const response = await fetch(`${server.url}/library/evolution/assist`, {
			method: "POST",
			headers,
			body: JSON.stringify({ text: requestText }),
		});
		expect(response.status).toBe(200);
		const result = (await response.json()) as SkillAssistantResult;
		if (result.kind !== "contract-proposal") throw new Error("missing");
		const applied = await fetch(
			`${server.url}/library/evolution/contract-activate`,
			{
				method: "POST",
				headers,
				body: JSON.stringify({
					id: result.report.id,
					revision: result.report.revision,
				}),
			},
		);
		expect(applied.status).toBe(200);
		expect(
			z.object({ revision: z.string() }).parse(await applied.json()).revision,
		).toBe(result.report.revision);
	});
	it("supports authenticated body updates and reviewed reverts through the real HTTP service", async () => {
		const f = await fixture();
		const path = join(f.root, "config/skills/ceair-finance-demo/SKILL.md");
		const { parseSkill } = await import("../src/core/skills/skill-registry.ts");
		const original = parseSkill(
			await readFile(path, "utf8"),
			join(f.root, "config/skills/ceair-finance-demo"),
		);
		f.replies["skill-update-router"] = JSON.stringify({
			intent: "skill-update",
			summary: "补充预算单位",
			concepts: ["finance.budget"],
			targets: [{ name: original.meta.name, reason: "财务金额口径" }],
		});
		f.replies["skill-update-writer"] = JSON.stringify({
			changes: [
				{
					name: original.meta.name,
					description: original.meta.description,
					body: `${original.body}\n预算金额注明单位。`,
					concepts: ["finance.budget"],
					stages: ["business"],
					summary: "补充预算单位",
				},
			],
		});
		const server = await serve({ config: f.config, port: 0 });
		cleanup.push(() => server.close());
		const headers = {
			Authorization: `Bearer ${server.token}`,
			"Content-Type": "application/json",
		};
		const post = async (action: string, input: unknown) =>
			fetch(`${server.url}/library/evolution/${action}`, {
				method: "POST",
				headers,
				body: JSON.stringify(input),
			});
		const response = await post("assist", {
			text: "更新财务 Skill 的预算单位",
		});
		expect(response.status).toBe(200);
		const result = (await response.json()) as SkillAssistantResult;
		if (result.kind !== "proposal") throw new Error("missing");
		expect(
			result.proposal.impact.some(
				(i) => i.skill === original.meta.name && i.direct,
			),
		).toBe(true);
		expect((await post("apply", { id: result.proposal.id })).status).toBe(200);
		const saved = await readFile(path, "utf8");
		expect(
			(
				await fetch(`${server.url}/library/evolution/revert`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ id: result.proposal.id }),
				})
			).status,
		).toBe(401);
		const reversal = await post("revert", { id: result.proposal.id });
		expect(reversal.status).toBe(200);
		const proposal = z
			.object({ id: z.string(), reverts: z.string() })
			.parse(await reversal.json());
		expect(proposal.reverts).toBe(result.proposal.id);
		expect(await readFile(path, "utf8")).toBe(saved);
		expect((await post("apply", { id: proposal.id })).status).toBe(200);
		const reverted = parseSkill(
			await readFile(path, "utf8"),
			join(f.root, "config/skills/ceair-finance-demo"),
		);
		expect(reverted.body.trim()).toBe(original.body.trim());
		expect(reverted.meta.metadata?.version).toBe("1.0.2");
	});
});
