import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AgentRequest,
	AgentRuntime,
} from "../src/core/agents/agent-runtime";
import type { RenderingConfig } from "../src/core/config/spec";
import { snapshotEnterpriseSkills } from "../src/core/skills/skill-package";
import { loadSkillRoots } from "../src/core/skills/skill-registry";
import type { Rendering } from "../src/services/rendering-service";
import {
	createSkillAssistantService,
	skillUpdateIntent,
} from "../src/services/skill-assistant-service";
import { createSkillEvolutionService } from "../src/services/skill-evolution-service";
import { createSkillLibraryService } from "../src/services/skill-library-service";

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
		runtime,
	} as unknown as RenderingConfig;
	let skills = await snapshotEnterpriseSkills(
		root,
		await loadSkillRoots(config.skillRoots),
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
					stages: ["business"],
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
		["生成东航预算管理页面", "page"],
		["修改财务页面的金额显示单位", "page"],
		["用 Skill 生成一个页面", "page"],
		["更新财务 Skill：以后金额统一标注单位", "skill-update"],
		["完善品牌技能中的 Logo 规范", "skill-update"],
		["不要更新技能，只修改页面", "page"],
		["更新财务技能，并生成预算页面", "clarify"],
		["以后每次生成预算都标注金额单位", "clarify"],
		["补充品牌规范的字体要求", "clarify"],
	])("dispatches %s as %s", (text, kind) => {
		expect(skillUpdateIntent(text)).toBe(kind);
	});
});
describe("automatic selection and rewriting", () => {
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
		const manual = (await readFile(f.path, "utf8")) + "\nOther editor change";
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
