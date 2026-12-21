import { afterEach, describe, expect, it, vi } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime.ts";
import type { RenderingConfig } from "../src/core/config/spec.ts";
import { snapshotEnterpriseSkills } from "../src/core/skills/skill-package.ts";
import { loadSkillRoots } from "../src/core/skills/skill-registry.ts";
import type { Rendering } from "../src/services/rendering-service.ts";
import {
	createSkillAssistantService,
	skillUpdateIntent,
} from "../src/services/skill-assistant-service.ts";
import { createSkillEvolutionService } from "../src/services/skill-evolution-service.ts";
import { createSkillLibraryService } from "../src/services/skill-library-service.ts";

const folders: string[] = [];
afterEach(async () => {
	await Promise.all(
		folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});
async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "rendering-skill-assistant-"));
	folders.push(root);
	await mkdir(join(root, "config"));
	await cp(resolve("../../config/skills"), join(root, "config/skills"), {
		recursive: true,
	});
	await cp(resolve("../../config/ontology"), join(root, "config/ontology"), {
		recursive: true,
	});
	const replies: string[] = [];
	const requests: AgentRequest[] = [];
	const runtime: AgentRuntime = {
		id: "controlled-skill-update",
		async *run(request) {
			requests.push(request);
			request.signal?.throwIfAborted();
			const text = replies.shift();
			if (text === undefined) throw new Error("No controlled reply");
			yield { type: "delta", text };
			yield { type: "end", text };
		},
	};
	const config = {
		rootDir: root,
		skillRoots: [join(root, "config/skills")],
		skillPolicy: {
			namespace: "ceair",
			publisher: "rendering-ceair",
			ontologyFile: "ceair.yaml",
		},
		runtime,
	} as unknown as RenderingConfig;
	let skills = await snapshotEnterpriseSkills(
		root,
		await loadSkillRoots(config.skillRoots),
		"rendering-ceair",
	);
	const rendering = {
		configuration: () => config,
		get skills() {
			return skills;
		},
		configure: async () => {
			skills = await snapshotEnterpriseSkills(
				root,
				await loadSkillRoots(config.skillRoots),
				"rendering-ceair",
			);
		},
	} as unknown as Rendering;
	const evolution = createSkillEvolutionService(rendering);
	const assistant = createSkillAssistantService(rendering, evolution);
	const foundFinance = (await evolution.catalog()).skills.find(
		(s) => s.name === "ceair-finance-demo",
	);
	if (!foundFinance) throw new Error("missing");
	const finance = foundFinance;
	const catalog = await evolution.catalog();
	const path = join(root, "config/skills", finance.name, "SKILL.md");
	function stage(names = [finance.name]) {
		replies.push(
			JSON.stringify({
				intent: "skill-update",
				summary: "完善金额单位规则",
				concepts: ["finance.budget"],
				targets: names.map((name) => ({
					name,
					reason: "财务业务交接负责金额字段与导出口径",
				})),
			}),
		);
		replies.push(
			JSON.stringify({
				changes: names.map((name) => ({
					name,
					description: finance.description,
					body:
						finance.body +
						"\n预算金额必须注明元或万元，并保持计算与导出单位一致。",
					concepts: ["finance.budget"],
					stages: [
						...new Set(
							catalog.skills
								.find((s) => s.name === name)
								?.bindings.flatMap((b) => b.stages),
						),
					],
					summary: "补充金额单位和导出一致性要求",
				})),
			}),
		);
	}
	return {
		root,
		rendering,
		evolution,
		assistant,
		finance,
		path,
		replies,
		requests,
		stage,
	};
}
describe("natural-language skill update dispatch", () => {
	it.each([
		[
			"日期组件的 date 参数改成 selectedDate，请适配并保留原技能",
			"skill-update",
		],
		["日期组件升级后 date 改为 selectedDate", "skill-update"],
		["修改当前页面的日期组件，把参数改成 selectedDate", "page"],
		["不要升级组件，只修改页面", "page"],
		["生成东航预算管理页面", "page"],
		["修改财务页面的金额显示单位", "page"],
		["用 Skill 生成一个页面", "page"],
		["更新财务 Skill：以后金额统一标注单位", "skill-update"],
		["完善品牌技能中的 Logo 规范", "skill-update"],
		["不要更新技能，只修改页面", "page"],
		["更新财务技能，并生成预算页面", "clarify"],
		["以后每次生成预算都标注金额单位", "clarify"],
		["补充品牌规范的字体要求", "clarify"],
	] as const)("dispatches %s as %s", (text, kind) => {
		expect(skillUpdateIntent(text)).toBe(kind);
	});
});
describe("automatic selection and rewriting", () => {
	it("uses ontology bindings to reject a real but unrelated target before calling the writer", async () => {
		const f = await fixture();
		f.stage(["ceair-service-demo"]);
		await expect(
			f.assistant.assist({ text: "更新预算金额单位" }),
		).rejects.toMatchObject({ status: 422 });
		expect(f.requests.map((r) => r.role)).toEqual(["skill-update-router"]);
	});
	it("lists source-derived dependents for retesting without rewriting them", async () => {
		const f = await fixture();
		const derivative = await f.evolution.save({
			name: "ceair-budget-department",
			sourceName: f.finance.name,
			description: f.finance.description,
			body: f.finance.body,
			expectedHash: f.finance.hash,
			concepts: ["finance.budget"],
			stages: ["business"],
		});
		const path = join(f.root, derivative.path);
		const before = await readFile(path, "utf8");
		f.stage();
		const result = await f.assistant.assist({
			text: "更新财务 Skill 的预算金额单位",
		});
		if (result.kind !== "proposal") throw new Error("missing");
		expect(result.proposal.impact).toEqual(
			expect.arrayContaining([
				{
					skill: derivative.name,
					direct: false,
					path: [derivative.name, f.finance.name],
					concepts: ["finance.budget"],
					checks: expect.any(Array),
					experts: expect.any(Array),
				},
			]),
		);
		expect(result.proposal.changes.map((c) => c.name)).toEqual([
			f.finance.name,
		]);
		await f.assistant.apply({ id: result.proposal.id });
		expect(await readFile(path, "utf8")).toBe(before);
	});
	it.each(["ontology", "contracts"])(
		"refuses a stale proposal after %s changes",
		async (kind) => {
			const f = await fixture();
			f.stage();
			const result = await f.assistant.assist({ text: "更新财务技能单位" });
			if (result.kind !== "proposal") throw new Error("missing");
			const path = join(
				f.root,
				"config/ontology",
				kind === "ontology" ? "ceair.yaml" : "contracts.yaml",
			);
			const before = await readFile(f.path, "utf8");
			const { parse } = await import("yaml");
			const data = parse(await readFile(path, "utf8"));
			data.source += " Updated by another editor";
			await writeFile(path, JSON.stringify(data));
			await expect(
				f.assistant.apply({ id: result.proposal.id }),
			).rejects.toMatchObject({ status: 409 });
			expect(await readFile(f.path, "utf8")).toBe(before);
		},
	);
	it("rejects context changes during model generation", async () => {
		const f = await fixture();
		f.stage();
		const run = f.rendering
			.configuration()
			.runtime.run.bind(f.rendering.configuration().runtime);
		vi.spyOn(f.rendering.configuration().runtime, "run").mockImplementation(
			async function* (request) {
				if (request.role === "skill-update-writer") {
					const path = join(f.root, "config/ontology/ceair.yaml");
					await writeFile(
						path,
						(await readFile(path, "utf8")).replace('"2.0.0"', '"2.0.1"'),
					);
				}
				yield* run(request);
			},
		);
		await expect(
			f.assistant.assist({ text: "更新财务规则" }),
		).rejects.toMatchObject({ status: 409 });
	});
	it("previews a revert without model calls, then restores old rules as a new version", async () => {
		const f = await fixture();
		f.stage();
		const result = await f.assistant.assist({ text: "更新预算金额单位" });
		if (result.kind !== "proposal") throw new Error("missing");
		const oldRuntime = f.rendering.skills.find(
			(s) => s.meta.name === f.finance.name,
		);
		const saved = await f.assistant.apply({ id: result.proposal.id });
		const updated = await readFile(f.path, "utf8");
		const reverted = await f.assistant.revert({ id: saved.id });
		expect(reverted.reverts).toBe(saved.id);
		expect(reverted.changes[0]?.after).toBe(f.finance.body);
		expect(await readFile(f.path, "utf8")).toBe(updated);
		const receipt = await f.assistant.apply({ id: reverted.id });
		expect(receipt.skills[0]?.version).toBe("1.0.2");
		expect(
			f.rendering.skills
				.find((s) => s.meta.name === f.finance.name)
				?.body.trim(),
		).toBe(f.finance.body.trim());
		expect(oldRuntime?.body).toBe(f.finance.body);
		expect(f.requests).toHaveLength(2);
		expect(await f.assistant.apply({ id: reverted.id })).toEqual(receipt);
		await expect(f.assistant.revert({ id: saved.id })).rejects.toMatchObject({
			status: 409,
		});
	});
	it("does not silently split a combined skill and contract upgrade", async () => {
		const f = await fixture();
		f.replies.push(
			JSON.stringify({
				intent: "contract-update",
				summary: "combined",
				concepts: ["finance.budget"],
				targets: [{ name: f.finance.name, reason: "同步升级" }],
				contracts: ["money-display"],
			}),
		);
		expect(
			await f.assistant.assist({ text: "同步升级正文与规范" }),
		).toMatchObject({
			kind: "clarification",
			message: expect.stringContaining("不支持组合生效"),
		});
		expect(f.requests).toHaveLength(1);
	});
	it("rejects writer changes that drop existing execution stages", async () => {
		const f = await fixture();
		f.stage(["ceair-page-delivery"]);
		const writer = JSON.parse(f.replies[1] ?? "{}");
		writer.changes[0].stages = ["business"];
		f.replies[1] = JSON.stringify(writer);
		await expect(
			f.assistant.assist({ text: "更新页面交付中的金额单位" }),
		).rejects.toMatchObject({ status: 422 });
	});
	it("serializes simultaneous confirmations and leaves no update lock", async () => {
		const f = await fixture();
		f.stage();
		const result = await f.assistant.assist({ text: "更新预算规则" });
		if (result.kind !== "proposal") throw new Error("missing");
		const results = await Promise.allSettled([
			f.assistant.apply({ id: result.proposal.id }),
			f.assistant.apply({ id: result.proposal.id }),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
		expect(
			f.rendering.skills.find((s) => s.meta.name === f.finance.name)?.meta
				.metadata?.version,
		).toBe("1.0.1");
		await expect(
			readFile(join(f.root, ".rendering/skill-edits/apply.lock")),
		).rejects.toMatchObject({ code: "ENOENT" });
	});
	it("selects and rewrites from one request, saves only on confirmation and handles repeated confirmation idempotently", async () => {
		const f = await fixture();
		f.stage();
		const before = await readFile(f.path, "utf8");
		const result = await f.assistant.assist({
			text: "更新财务 Skill，预算金额统一标注单位",
		});
		if (result.kind !== "proposal") throw new Error("missing proposal");
		expect(f.requests.map((r) => r.role)).toEqual([
			"skill-update-router",
			"skill-update-writer",
		]);
		expect(
			f.requests.every(
				(r) => r.readOnly && r.tools?.length === 0 && r.skills?.length === 0,
			),
		).toBe(true);
		expect(result.proposal.changes[0]).toMatchObject({
			name: f.finance.name,
			before: f.finance.body,
		});
		expect(result.proposal.changes[0]?.after).toContain(
			"预算金额必须注明元或万元",
		);
		expect(await readFile(f.path, "utf8")).toBe(before);
		const receipt = await f.assistant.apply({ id: result.proposal.id });
		expect(receipt.skills[0]?.version).toBe("1.0.1");
		expect(await readFile(f.path, "utf8")).toContain(
			"预算金额必须注明元或万元",
		);
		expect(await f.assistant.apply({ id: result.proposal.id })).toEqual(
			receipt,
		);
	});
	it("refuses a stale generated edit and preserves the newer manual change", async () => {
		const f = await fixture();
		f.stage();
		const result = await f.assistant.assist({
			text: "更新财务 Skill 的金额口径",
		});
		if (result.kind !== "proposal") throw new Error("missing");
		const manual = `${await readFile(f.path, "utf8")}\nOther editor change`;
		await writeFile(f.path, manual);
		await expect(
			f.assistant.apply({ id: result.proposal.id }),
		).rejects.toMatchObject({ status: 409 });
		expect(await readFile(f.path, "utf8")).toBe(manual);
	});
	it("refuses unrelated targets and reports clarification without writing files", async () => {
		const f = await fixture();
		const before = await readFile(f.path, "utf8");
		f.replies.push(
			JSON.stringify({
				intent: "page-change",
				summary: "这是本次页面调整，请选择只修改页面",
				concepts: [],
				targets: [],
			}),
		);
		expect(
			await f.assistant.assist({ text: "把这次页面金额改成万元" }),
		).toMatchObject({ kind: "clarification" });
		f.replies.push(
			JSON.stringify({
				intent: "skill-update",
				summary: "错误目标",
				concepts: ["finance.budget"],
				targets: [{ name: "ceair-not-installed", reason: "bad" }],
			}),
		);
		await expect(
			f.assistant.assist({ text: "更新财务技能" }),
		).rejects.toMatchObject({ status: 403 });
		expect(await readFile(f.path, "utf8")).toBe(before);
	});
	it("rejects a writer that changes another skill instead of the selected one", async () => {
		const f = await fixture();
		f.stage();
		const writer = JSON.parse(f.replies[1] ?? "{}");
		writer.changes[0].name = "ceair-brand-compliance";
		f.replies[1] = JSON.stringify(writer);
		await expect(
			f.assistant.assist({ text: "完善财务技能" }),
		).rejects.toMatchObject({ status: 422 });
	});
	it("restores earlier skills if saving a later skill in the same update fails", async () => {
		const f = await fixture();
		const second = "ceair-page-delivery";
		f.stage([f.finance.name, second]);
		const result = await f.assistant.assist({
			text: "完善财务业务和页面交付的金额单位规则",
		});
		if (result.kind !== "proposal") throw new Error("missing");
		const before = await readFile(f.path, "utf8");
		const original = f.evolution.save.bind(f.evolution);
		let saves = 0;
		vi.spyOn(f.evolution, "save").mockImplementation(async (input) => {
			saves++;
			if (saves === 2) throw new Error("controlled second save failure");
			return original(input);
		});
		await expect(f.assistant.apply({ id: result.proposal.id })).rejects.toThrow(
			"controlled second save failure",
		);
		expect(await readFile(f.path, "utf8")).toBe(before);
		expect(
			f.rendering.skills.find((s) => s.meta.name === f.finance.name)?.meta
				.metadata?.version,
		).toBe("1.0.0");
	});
	it("preserves a concurrent edit during recovery and refreshes the runtime catalog", async () => {
		const f = await fixture();
		f.stage([f.finance.name, "ceair-page-delivery"]);
		const result = await f.assistant.assist({ text: "完善财务和页面金额规则" });
		if (result.kind !== "proposal") throw new Error("missing");
		const original = f.evolution.save.bind(f.evolution);
		let saves = 0;
		vi.spyOn(f.evolution, "save").mockImplementation(async (input) => {
			if (++saves === 2) throw new Error("controlled second save failure");
			const saved = await original(input);
			await writeFile(
				f.path,
				`${await readFile(f.path, "utf8")}\nConcurrent editor requirement`,
			);
			return saved;
		});
		await expect(f.assistant.apply({ id: result.proposal.id })).rejects.toThrow(
			"部分文件恢复失败",
		);
		expect(await readFile(f.path, "utf8")).toContain(
			"Concurrent editor requirement",
		);
		expect(
			f.rendering.skills.find((s) => s.meta.name === f.finance.name)?.body,
		).toContain("Concurrent editor requirement");
	});
	it("does not call the model for dispatch or after cancellation", async () => {
		const f = await fixture();
		const library = createSkillLibraryService(f.rendering);
		try {
			expect(
				await library.evolve("dispatch", { text: "生成预算网页" }),
			).toEqual({ kind: "page" });
			expect(f.requests).toHaveLength(0);
			const controller = new AbortController();
			controller.abort(new Error("cancelled"));
			await expect(
				library.evolve("assist", { text: "更新财务 Skill" }, controller.signal),
			).rejects.toThrow("cancelled");
			expect(f.requests).toHaveLength(0);
		} finally {
			await library.close();
		}
	});
});

it("cancels an in-flight assistant model call when the library closes", async () => {
	const f = await fixture();
	let entered = () => {};
	const started = new Promise<void>((resolve) => {
		entered = resolve;
	});
	vi.spyOn(f.rendering.configuration().runtime, "run").mockImplementation(
		async function* (request) {
			const signal = request.signal;
			if (!signal) throw new Error("Missing cancellation signal");
			const cancelled = new Promise<never>((_resolve, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason), {
					once: true,
				});
			});
			entered();
			await cancelled;
		},
	);
	const library = createSkillLibraryService(f.rendering);
	const pending = library
		.evolve("assist", { text: "更新财务 Skill" })
		.catch((error) => error);
	await started;
	await library.close();
	expect(await pending).toBeInstanceOf(Error);
});
